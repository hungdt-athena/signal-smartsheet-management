// lib/console-data.ts — reads the logs behind the Console page and computes each
// flow's status. Server only.
import { sql } from '@/lib/db'
import { readFlowLog, readRealtimeStatus, readYtbUploaded, type FlowLogRow } from '@/lib/google-sheets'
import {
  CONSOLE_LOG_NAME, FLOWS, LOG_DAYS, computeFlowStatus, dailyCounts, describeResult, parseVnDate,
  type DayCount, type FlowDef, type FlowId, type FlowStatus, type LogLevel, type LogLine, type UploadQueue,
} from '@/lib/console-flows'

export interface ConsoleFlow extends FlowStatus {
  id: FlowDef['id']
  title: string
  what: string
  schedule: string
  unit?: string
  actions: FlowDef['actions']
  /** Output per day, oldest first; absent when the flow keeps no history. */
  days?: DayCount[]
  /** For a flow without history: the size of what it maintains. */
  total?: number
}

/** One line of the log. `flow` is 'console' for buttons pressed on this page. */
export interface ConsoleLogEntry { at: string; flow: FlowId | 'console'; text: string; level: LogLevel; quiet: boolean }

export interface ConsoleSnapshot {
  generated_at: string
  flows: ConsoleFlow[]
  /** Newest first, last LOG_DAYS days. */
  log: ConsoleLogEntry[]
  /** Sources that could not be read; their flows are judged without them. */
  warnings: string[]
}

// Rows of flow_log to look at. The flows write a few hundred rows a day at most.
const MAX_LOG_ENTRIES = 3000
const LOG_DEPTH = 20000  // whole sheet (~5.4k rows on 15/12); readFlowLog reads it all anyway

function toLines(rows: FlowLogRow[], name: string): LogLine[] {
  const out: LogLine[] = []
  for (const r of rows) {
    if (r.name.trim() !== name) continue
    const at = parseVnDate(r.date)
    if (at) out.push({ at, status: r.status, note: r.note })
  }
  return out
}

/**
 * Remember when a lock was first seen in its current state, so "running" can be
 * aged. The realtime sheet only stores the state, not when it changed. This is a
 * lower bound (it only moves when someone opens the Console), which errs toward
 * calling a lock stuck later rather than sooner.
 */
async function observeLocks(locks: Record<string, string>): Promise<Record<string, Date>> {
  const since: Record<string, Date> = {}
  for (const [workflow, status] of Object.entries(locks)) {
    const rows = await sql<{ updated_at: Date; inserted: boolean }[]>`
      INSERT INTO workflow_status (workflow, status, updated_at)
      VALUES (${workflow}, ${status}, NOW())
      ON CONFLICT (workflow) DO UPDATE
        SET status = EXCLUDED.status,
            updated_at = CASE WHEN workflow_status.status = EXCLUDED.status
                              THEN workflow_status.updated_at ELSE NOW() END
      RETURNING updated_at, (xmax = 0) AS inserted
    `
    // First sighting: we do not know when it started, so leave it to the last log line.
    if (rows[0] && !rows[0].inserted) since[workflow] = new Date(rows[0].updated_at)
  }
  return since
}

export async function loadConsoleSnapshot(now = new Date()): Promise<ConsoleSnapshot> {
  const warnings: string[] = []
  const soft = <T,>(label: string, p: Promise<T>, fallback: T) =>
    p.catch(err => { console.error(`[console] ${label}`, err); warnings.push(label); return fallback })

  const [logRows, realtime, ytbRows, assignRows, mirrorRows] = await Promise.all([
    soft('flow_log sheet', readFlowLog(LOG_DEPTH), [] as FlowLogRow[]),
    soft('realtime sheet', readRealtimeStatus(), [] as { workflow: string; status: string }[]),
    soft('ytb_uploaded sheet', readYtbUploaded(), [] as Awaited<ReturnType<typeof readYtbUploaded>>),
    soft('assignment history', sql<{ last: Date; games: string; people: string }[]>`
      SELECT max(run_at) AS last, sum(game_count) AS games, count(DISTINCT evaluator_name) AS people
      FROM assignment_history
      WHERE action = 'assign' AND run_at > ${new Date(now.getTime() - LOG_DAYS * 86400_000)}
      GROUP BY run_date
      ORDER BY run_date DESC
    `, [] as { last: Date; games: string; people: string }[]),
    soft('YouTube mirror', sql<{ last: Date | null; rows: string }[]>`
      SELECT max(synced_at) AS last, count(*) AS rows FROM ytb_uploads
    `, [] as { last: Date | null; rows: string }[]),
  ])

  const locks: Record<string, string> = {}
  for (const r of realtime) locks[r.workflow.trim()] = r.status.trim().toLowerCase()
  // Only the locks a flow here uses: each one is a round trip to a database far away.
  const watched = Object.fromEntries(
    FLOWS.flatMap(f => (f.lock && locks[f.lock] ? [[f.lock, locks[f.lock]]] : [])),
  ) as Record<string, string>
  const lockSince = await soft('lock history', observeLocks(watched), {} as Record<string, Date>)

  const queue: UploadQueue = { pending: 0, inBatch: 0, processing: 0, failed: 0 }
  for (const r of ytbRows) {
    const s = r.status.trim().toUpperCase()
    if (s === 'PENDING') queue.pending++
    else if (s === 'IN_BATCH') queue.inBatch++
    else if (s === 'PROCESSING') queue.processing++
    else if (s === 'FAILED') queue.failed++
  }

  const lastAssign = assignRows[0]?.last ? new Date(assignRows[0].last) : null
  const lastMirror = mirrorRows[0]?.last ? new Date(mirrorRows[0].last) : null

  const assignRuns = assignRows.map(r => ({
    at: new Date(r.last),
    amount: Number(r.games),
    text: `${Number(r.games).toLocaleString('en-US')} games assigned to ${Number(r.people)} people`,
  }))

  const since = now.getTime() - LOG_DAYS * 86400_000
  const log: ConsoleLogEntry[] = []

  const flows: ConsoleFlow[] = FLOWS.map(def => {
    const lines = def.logName ? toLines(logRows, def.logName) : []
    const status = computeFlowStatus(def, {
      now,
      logs: lines,
      lock: def.lock ? locks[def.lock] ?? null : null,
      lockSince: def.lock ? lockSince[def.lock] ?? null : null,
      otherActivity: def.id === 'push-assign' ? lastAssign : def.id === 'ytb-mirror' ? lastMirror : null,
      queue: def.id === 'upload-youtube' && !warnings.includes('ytb_uploaded sheet') ? queue : undefined,
    })

    const events = lines
      .filter(l => l.at.getTime() > since)
      .map(l => ({ at: l.at, ...describeResult(def.id, l.status, l.note) }))
    for (const e of events) log.push({ at: e.at.toISOString(), flow: def.id, text: e.text, level: e.level, quiet: e.quiet })
    if (def.id === 'push-assign') {
      for (const r of assignRuns) log.push({ at: r.at.toISOString(), flow: def.id, text: r.text, level: 'ok', quiet: false })
    }

    return {
      id: def.id, title: def.title, what: def.what, schedule: def.schedule, unit: def.unit, actions: def.actions,
      days: def.unit
        ? dailyCounts(now, def.id === 'push-assign' ? assignRuns : events.map(e => ({ at: e.at, amount: e.amount, failed: e.level === 'bad' })))
        : undefined,
      total: def.id === 'ytb-mirror' && mirrorRows[0] ? Number(mirrorRows[0].rows) : undefined,
      ...status,
    }
  })

  for (const l of toLines(logRows, CONSOLE_LOG_NAME)) {
    if (l.at.getTime() <= since) continue
    log.push({ at: l.at.toISOString(), flow: 'console', text: `${l.status}: ${l.note}`, level: /failed/i.test(l.status) ? 'bad' : 'ok', quiet: false })
  }
  log.sort((a, b) => b.at.localeCompare(a.at))

  return { generated_at: now.toISOString(), flows, log: log.slice(0, MAX_LOG_ENTRIES), warnings }
}
