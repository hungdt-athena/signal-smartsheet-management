import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-guard'
import { getSession } from '@/lib/session'
import { appendFlowLog, requeueInFlightYtb, setRealtimeStatus } from '@/lib/google-sheets'
import { mirrorYtbUploads } from '@/lib/ytb-mirror'
import { loadGenreTargets } from '@/lib/genre-config-db'
import { CONSOLE_LOG_NAME, FLOW_BY_ID, type FlowAction, type FlowId } from '@/lib/console-flows'
import { loadConsoleSnapshot } from '@/lib/console-data'
import { POST as pushEvaluations } from '@/app/api/cron/push-evaluations/route'
import { POST as assignEvaluators } from '@/app/api/cron/assign-evaluators/route'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// POST /api/console/action  { flow, action: 'run' | 'unlock' }  (admin only)
//
// run    — start the flow now: call its n8n webhook, or run the app's own job.
// unlock — free a lock a dead run left as `running` (and, for uploads, put rows
//          left "in progress" back to PENDING). Refused unless the Console itself
//          judges the flow stuck, so it cannot cut a live run in half.
//
// Every action adds a `console` row to flow_log: who did what, and the outcome.

const WEBHOOKS: Partial<Record<FlowId, string | undefined>> = {
  'append-sheet': process.env.WEBHOOK_APPEND_SHEET,
  'upload-youtube': process.env.WEBHOOK_YTB_TRIGGER,
}

function vnNow(): string {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
}

/** n8n webhooks here are GET and answer only when the run ends; a timeout means it started. */
async function callWebhook(url: string): Promise<string> {
  try {
    const res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(8000) })
    if (!res.ok) throw new Error(`n8n answered ${res.status}`)
    return 'Started.'
  } catch (err) {
    if ((err as Error).name === 'TimeoutError' || (err as Error).name === 'AbortError') return 'Started (still running in n8n).'
    throw err
  }
}

/** The same pipeline n8n runs at 12:00: for each live genre, push then assign. */
async function runPushAssign(): Promise<string> {
  const secret = process.env.WEBHOOK_SECRET
  if (!secret) throw new Error('WEBHOOK_SECRET is not set')
  const targets = (await loadGenreTargets()).filter(g => g.active).map(g => g.bucket)
  if (targets.length === 0) return 'No genre is on today (or nobody is available). Nothing to do.'

  const call = async (handler: (r: NextRequest) => Promise<Response>, path: string, category: string) => {
    const req = new NextRequest(`http://console.local${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-webhook-secret': secret },
      body: JSON.stringify({ category }),
    })
    const res = await handler(req)
    const body = await res.json().catch(() => ({}))
    if (!res.ok || body.error) throw new Error(`${path} ${category}: ${body.error ?? res.status}`)
    return body as { pushed?: number; assigned?: number }
  }

  const parts: string[] = []
  for (const category of targets) {
    const pushed = await call(pushEvaluations, '/api/cron/push-evaluations', category)
    const assigned = await call(assignEvaluators, '/api/cron/assign-evaluators', category)
    parts.push(`${category}: ${pushed.pushed ?? 0} pushed, ${assigned.assigned ?? 0} assigned`)
  }
  return parts.join(' · ')
}

async function run(flow: FlowId): Promise<string> {
  if (flow === 'push-assign') return runPushAssign()
  if (flow === 'ytb-mirror') {
    const r = await mirrorYtbUploads()
    return `Copied ${r.rows} rows.`
  }
  const url = WEBHOOKS[flow]
  if (!url) throw new Error('No webhook is set for this flow')
  return callWebhook(url)
}

async function unlock(flow: FlowId): Promise<string> {
  const def = FLOW_BY_ID[flow]
  if (!def.lock) throw new Error('This flow has no lock')
  const parts: string[] = []
  if (await setRealtimeStatus(def.lock, 'idle')) parts.push('Lock freed.')
  if (flow === 'upload-youtube') {
    const n = await requeueInFlightYtb()
    if (n > 0) parts.push(`${n} video${n > 1 ? 's' : ''} back in the queue.`)
  }
  return parts.join(' ') || 'Nothing to free.'
}

export async function POST(req: NextRequest) {
  const guard = await requireAdmin()
  if (guard) return guard

  const body = await req.json().catch(() => ({}))
  const flow = body.flow as FlowId
  const action = body.action as FlowAction
  const def = FLOW_BY_ID[flow]
  if (!def || !def.actions.includes(action)) {
    return NextResponse.json({ error: 'This action is not available for this flow' }, { status: 400 })
  }

  // Re-check state on the server: never unlock a live run, never start a second one.
  const snap = await loadConsoleSnapshot()
  const current = snap.flows.find(f => f.id === flow)
  if (action === 'unlock' && !current?.canUnlock) {
    return NextResponse.json({ error: 'It is not stuck any more. Refresh to see its state.' }, { status: 409 })
  }
  if (action === 'run' && current?.state === 'running') {
    return NextResponse.json({ error: 'It is running already.' }, { status: 409 })
  }

  const session = process.env.SKIP_AUTH === 'true' ? null : await getSession()
  const who = session?.user?.name || session?.user?.email || 'dev'
  const verb = action === 'run' ? 'Run now' : 'Unlock'

  try {
    const result = action === 'run' ? await run(flow) : await unlock(flow)
    await appendFlowLog({ date: vnNow(), name: CONSOLE_LOG_NAME, status: verb, note: `${def.title} by ${who}. ${result}` })
      .catch(err => console.error('[console/action] log', err))
    return NextResponse.json({ ok: true, message: result })
  } catch (err) {
    const msg = (err as Error).message
    console.error('[console/action]', flow, action, err)
    await appendFlowLog({ date: vnNow(), name: CONSOLE_LOG_NAME, status: `${verb} failed`, note: `${def.title} by ${who}. ${msg}` })
      .catch(e => console.error('[console/action] log', e))
    return NextResponse.json({ error: msg }, { status: 502 })
  }
}
