// lib/console-flows.ts — the automatic flows the Console page watches, and the rules
// that turn their logs into one plain status.
//
// Sources are the app's own logs only (no n8n API):
//   - sheet `flow_log`        one row per run/event, written by each n8n flow
//   - sheet `realtime`        the lock a flow sets to `running` while it works
//   - sheet `ytb_uploaded`    the upload queue (PENDING / IN_BATCH / PROCESSING / DONE / FAILED)
//   - table assignment_history, ytb_uploads.synced_at
//
// What logs alone cannot see: a workflow switched off in n8n, or one that fails before
// it writes any log. Those show up here as "late" (no activity for too long), which is
// why every flow with a schedule has a lateAfterMin.

export type FlowId = 'push-assign' | 'append-sheet' | 'upload-youtube' | 'drive-video-link-sync' | 'ytb-mirror'
export type FlowAction = 'run' | 'unlock'
export type FlowState = 'running' | 'idle' | 'late' | 'stuck' | 'error'

export interface FlowDef {
  id: FlowId
  title: string
  what: string
  schedule: string
  /** `name` this flow writes into flow_log. */
  logName?: string
  /** Row in the `realtime` sheet this flow locks while it runs. */
  lock?: string
  /** A lock held this long with no log line in between is treated as stuck. */
  stuckAfterMin?: number
  /** No activity for this long means the flow probably stopped. */
  lateAfterMin?: number
  /** What the daily bars count ("28 uploaded"). Absent when the flow keeps no history. */
  unit?: string
  actions: FlowAction[]
}

export const FLOWS: FlowDef[] = [
  {
    id: 'push-assign',
    title: 'Push + assign',
    unit: 'assigned',
    what: 'Adds new store games and splits them among the evaluators who are on today.',
    schedule: 'Daily, 12:00',
    // The live flow stopped writing flow_log after 21/09; assignment_history (one row
    // per evaluator per daily run) is the real sign of life.
    logName: 'db-push-assign',
    lateAfterMin: 26 * 60,
    actions: ['run'],
  },
  {
    id: 'append-sheet',
    title: 'Find videos',
    unit: 'found',
    what: 'Checks the Drive record folder and queues new videos for upload.',
    schedule: 'Every 10 min',
    logName: 'append-sheet',
    // No lock: the realtime tab has no `append-sheet` row (checked 15/12), and this
    // flow writes flow_log only when it finds files, so silence is normal. A stopped
    // chain shows on "Upload to YouTube" as videos waiting.
    actions: ['run'],
  },
  {
    id: 'upload-youtube',
    title: 'Upload to YouTube',
    unit: 'uploaded',
    what: 'Uploads queued videos one by one.',
    schedule: 'After Find videos',
    logName: 'upload-youtube',
    lock: 'upload-youtube',
    stuckAfterMin: 120,
    actions: ['run', 'unlock'],
  },
  {
    id: 'drive-video-link-sync',
    title: 'Demo links',
    unit: 'linked',
    what: 'Puts the Drive link of a demo video on its game.',
    schedule: 'On new Drive file',
    logName: 'drive-video-link-sync',
    actions: [],
  },
  {
    id: 'ytb-mirror',
    title: 'YouTube list',
    what: 'Keeps the Record tab in step with the YouTube upload sheet.',
    schedule: 'When Record opens',
    actions: ['run'],
  },
]

export const FLOW_BY_ID: Record<FlowId, FlowDef> = Object.fromEntries(FLOWS.map(f => [f.id, f])) as Record<FlowId, FlowDef>

/** Name used for the Console's own rows in flow_log, kept apart from the flows' rows. */
export const CONSOLE_LOG_NAME = 'console'

export interface LogLine { at: Date; status: string; note: string }

export interface UploadQueue { pending: number; inBatch: number; processing: number; failed: number }

export interface FlowInputs {
  now: Date
  /** flow_log rows of this flow, any order. */
  logs: LogLine[]
  /** `running` / `idle` from the realtime sheet; null when the flow has no lock or no row. */
  lock?: string | null
  /** When the Console first saw the lock in its current state (lower bound of "running since"). */
  lockSince?: Date | null
  /** Other activity timestamps (assignment_history, mirror sync). */
  otherActivity?: Date | null
  /** What that other activity was, shown when it is newer than the last log line. */
  otherNote?: string
  queue?: UploadQueue
}

export interface FlowStatus {
  state: FlowState
  /** A few words: what is going on. */
  headline: string
  lastActivity: string | null
  lastLog: { at: string; status: string; note: string } | null
  queue?: UploadQueue
  canUnlock: boolean
}

const FAIL_STATUSES = new Set(['fail', 'failed', 'error'])

/** flow_log dates are written as 'yyyy-MM-dd HH:mm:ss' in Vietnam time. */
export function parseVnDate(s: string): Date | null {
  const m = s.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?/)
  if (!m) return null
  const d = new Date(`${m[1]}T${m[2]}${m[3] ?? ':00'}+07:00`)
  return Number.isNaN(d.getTime()) ? null : d
}

function span(from: Date, now: Date): string {
  const min = Math.max(0, Math.round((now.getTime() - from.getTime()) / 60000))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)} days`
}

export function ago(from: Date, now: Date): string {
  return now.getTime() - from.getTime() < 60000 ? 'just now' : `${span(from, now)} ago`
}

const minutesSince = (d: Date, now: Date) => (now.getTime() - d.getTime()) / 60000

function latest(...dates: (Date | null | undefined)[]): Date | null {
  let best: Date | null = null
  for (const d of dates) if (d && (!best || d > best)) best = d
  return best
}

export function computeFlowStatus(def: FlowDef, inp: FlowInputs): FlowStatus {
  const { now } = inp
  const sorted = [...inp.logs].sort((a, b) => b.at.getTime() - a.at.getTime())
  const last = sorted[0] ?? null
  const lastActivity = latest(last?.at, inp.otherActivity)
  // A log line older than the other activity says nothing about the latest run.
  const logIsLatest = !!last && (!inp.otherActivity || last.at >= inp.otherActivity)
  const base = {
    lastActivity: lastActivity ? lastActivity.toISOString() : null,
    lastLog: logIsLatest && last
      ? { at: last.at.toISOString(), status: last.status, note: last.note }
      : inp.otherActivity ? { at: inp.otherActivity.toISOString(), status: '', note: inp.otherNote ?? '' } : null,
    queue: inp.queue,
  }
  const queue = inp.queue
  const inFlight = queue ? queue.inBatch + queue.processing : 0

  // 1. Lock held too long: the run died without releasing it, and every later run skips.
  if (def.lock && inp.lock === 'running') {
    const since = latest(inp.lockSince, last?.at)
    const quietMin = since ? minutesSince(since, now) : 0
    if (def.stuckAfterMin && since && quietMin > def.stuckAfterMin) {
      return {
        ...base, state: 'stuck', canUnlock: true,
        headline: `No progress for ${span(since, now)}`,
      }
    }
    return {
      ...base, state: 'running', canUnlock: false,
      headline: 'Running',
    }
  }

  // 2. Upload queue rows left "in progress" with no run holding the lock.
  if (def.id === 'upload-youtube' && inFlight > 0 && (!last || minutesSince(last.at, now) > 15)) {
    return {
      ...base, state: 'stuck', canUnlock: true,
      headline: `${plural(inFlight, 'video')} left half-done`,
    }
  }

  // 3. The last run reported a failure.
  if (last && logIsLatest && FAIL_STATUSES.has(last.status.trim().toLowerCase())) {
    return {
      ...base, state: 'error', canUnlock: false,
      headline: [`Failed ${ago(last.at, now)}`, describeResult(def.id, last.status, last.note).text].filter(Boolean).join(': '),
    }
  }

  // 4. Videos waiting with nothing uploaded for an hour: the chain has stopped.
  if (def.id === 'upload-youtube' && queue && queue.pending > 0 && (!last || minutesSince(last.at, now) > 60)) {
    return {
      ...base, state: 'late', canUnlock: false,
      headline: `${plural(queue.pending, 'video')} waiting, ${last ? `last upload ${ago(last.at, now)}` : 'none uploaded'}. n8n may be off`,
    }
  }

  // 5. Scheduled flow with no sign of life.
  if (def.lateAfterMin && (!lastActivity || minutesSince(lastActivity, now) > def.lateAfterMin)) {
    return {
      ...base, state: 'late', canUnlock: false,
      headline: `${lastActivity ? `Last run ${ago(lastActivity, now)}` : 'No run found'}. n8n may be off`,
    }
  }

  return { ...base, state: 'idle', canUnlock: false, headline: 'Idle' }
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
}

export type LogLevel = 'ok' | 'warn' | 'bad'

export interface Result {
  text: string
  /** How much the run produced, in the flow's own unit. */
  amount: number
  level: LogLevel
  /** The run changed nothing; hidden from the log by default. */
  quiet: boolean
}

// Per-file notices: the flow itself is fine, one file needs a person.
const NOTICE = /^(held_|code_not_found|code_lookup_failed|rename_failed|ambiguous_code|link_exists)/

/** flow_log notes are written for machines (a bare count, or JSON). Say what they mean. */
export function describeResult(id: FlowId, status: string, note: string): Result {
  const raw = note.trim()
  const st = status.trim().toLowerCase()
  const failed = FAIL_STATUSES.has(st)
  const level: LogLevel = failed ? 'bad' : NOTICE.test(st) ? 'warn' : 'ok'
  const result = (text: string, amount = 0, quiet = false): Result => ({ text, amount, level, quiet: quiet && level === 'ok' })

  if (/^\d+$/.test(raw)) {
    const n = Number(raw)
    if (failed) return result(`${plural(n, 'video')} in this run`)
    return result(`${plural(n, 'video')} ${FLOW_BY_ID[id].unit ?? ''}`.trim(), n, n === 0)
  }

  if (raw.startsWith('{')) {
    let j: Record<string, unknown>
    try { j = JSON.parse(raw) } catch { return result(st.replace(/_/g, ' ')) }
    const num = (k: string) => Number(j[k]) || 0
    if ('total_files' in j) {
      const links = num('matched_updated')
      const toConfirm = num('suggested')
      const text = [links ? `${plural(links, 'video')} linked` : '', toConfirm ? `${toConfirm} to confirm` : ''].filter(Boolean).join(', ')
      return result(text || 'No change', links, !text)
    }
    if ('renamed' in j) {
      const bad = num('failed')
      return result([`${plural(num('renamed'), 'video')} linked`, bad ? `${bad} not renamed` : ''].filter(Boolean).join(', '), num('renamed'))
    }
    if (typeof j.file === 'string') return result(`${j.file}${typeof j.reason === 'string' ? `: ${j.reason}` : ` (${st.replace(/_/g, ' ')})`}`)
    return result(st.replace(/_/g, ' '))
  }

  return result(raw.split('\n')[0])
}

// ── Daily bars ───────────────────────────────────────────────────────────────

export const DAYS_SHOWN = 14

/** How far back the log goes. */
export const LOG_DAYS = 30

export interface DayCount { day: string; count: number; failed: boolean }

/** Calendar day in Vietnam, 'yyyy-MM-dd'. */
export function vnDay(d: Date): string {
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10)
}

/** The last DAYS_SHOWN days, oldest first, with empty days kept as zero. */
export function dailyCounts(now: Date, events: { at: Date; amount: number; failed?: boolean }[]): DayCount[] {
  const days: DayCount[] = Array.from({ length: DAYS_SHOWN }, (_, i) => ({
    day: vnDay(new Date(now.getTime() - (DAYS_SHOWN - 1 - i) * 86400_000)), count: 0, failed: false,
  }))
  const byDay = new Map(days.map(d => [d.day, d]))
  for (const e of events) {
    const d = byDay.get(vnDay(e.at))
    if (!d) continue
    d.count += e.amount
    if (e.failed) d.failed = true
  }
  return days
}
