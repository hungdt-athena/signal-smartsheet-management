'use client'
import { useCallback, useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { PageHeader, RefreshButton } from '@/components/ui/PageHeader'
import { ErrorState } from '@/components/ui/States'
import { DayBars } from '@/components/console/DayBars'
import { FlowLog } from '@/components/console/FlowLog'
import { clock, dayLabel } from '@/components/console/format'
import { toast } from '@/lib/toast'
import type { ConsoleFlow, ConsoleSnapshot } from '@/lib/console-data'
import { ago, vnDay, type FlowAction, type FlowState } from '@/lib/console-flows'

const REFRESH_MS = 60_000

// Colour only where it carries news: a healthy flow is plain grey text.
const STATE_UI: Record<FlowState, { label: string; tone: string }> = {
  running: { label: 'Running', tone: 'run' },
  idle:    { label: 'Idle',    tone: '' },
  late:    { label: 'Late',    tone: 'warn' },
  stuck:   { label: 'Stuck',   tone: 'bad' },
  error:   { label: 'Failed',  tone: 'bad' },
}

// Worst first: this is also the order they are listed in.
const NEEDS_ATTENTION: FlowState[] = ['stuck', 'error', 'late']

// What the confirm dialog says each button will do, per flow.
function confirmText(flow: ConsoleFlow, action: FlowAction): string {
  if (action === 'unlock') {
    return flow.id === 'upload-youtube'
      ? 'Frees the upload lock and puts videos marked "in progress" back in the queue. The next run uploads them.'
      : 'Frees the lock so the next run (within 10 minutes) can start.'
  }
  switch (flow.id) {
    case 'push-assign': return 'Pushes new games for every genre that is on today, then assigns them. Games already pushed are not pushed twice.'
    case 'ytb-mirror': return 'Copies the ytb_uploaded sheet into the app now.'
    default: return `Starts "${flow.title}" in n8n now.`
  }
}

function queueText(q: NonNullable<ConsoleFlow['queue']>): string {
  const active = q.inBatch + q.processing
  return [
    q.pending ? `${q.pending} waiting` : '',
    active ? `${active} in progress` : '',
    q.failed ? `${q.failed} failed` : '',
  ].filter(Boolean).join(', ')
}

export default function ConsolePage() {
  const [snap, setSnap] = useState<ConsoleSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState<{ flow: ConsoleFlow; action: FlowAction } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/console', { cache: 'no-store' })
      if (!res.ok) throw new Error()
      setSnap(await res.json())
      setFailed(false)
    } catch { setFailed(true) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => {
    load()
    const t = setInterval(load, REFRESH_MS)
    return () => clearInterval(t)
  }, [load])

  async function doAction() {
    if (!pending) return
    setBusy(true)
    try {
      const res = await fetch('/api/console/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flow: pending.flow.id, action: pending.action }),
      })
      const body = await res.json().catch(() => ({}))
      if (res.ok) toast.success(`${pending.flow.title}: ${body.message ?? 'Done.'}`)
      else toast.error(`${pending.flow.title}: ${body.error ?? 'Failed.'}`)
    } catch {
      toast.error('Network error.')
    } finally {
      setBusy(false)
      setPending(null)
      load()
    }
  }

  const now = snap ? new Date(snap.generated_at) : null
  const broken = NEEDS_ATTENTION.flatMap(state => snap?.flows.filter(f => f.state === state) ?? [])
  // Trouble goes to the top; otherwise the order of the pipeline.
  const flows = snap ? [...broken, ...snap.flows.filter(f => !broken.includes(f))] : []

  return (
    <div className="page">
      <PageHeader
        title="Console"
        sub={!snap ? (failed ? undefined : 'Reading logs…') : `${failed ? 'Refresh failed. Last checked' : 'Checked'} ${clock(snap.generated_at)}`}
        actions={<RefreshButton onClick={load} loading={loading} />}
      />

      {snap && snap.warnings.length > 0 && <p className="con-warn">Could not read: {snap.warnings.join(', ')}</p>}

      <div className="card">
        {failed && !snap ? <ErrorState onRetry={load}>Could not read the logs.</ErrorState> : (
          <div className="con-flows">
            <div className="con-row con-head" aria-hidden="true">
              <span>Flow</span><span>Last 14 days</span><span>Today</span><span>Last activity</span><span />
            </div>
            {!snap && Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="con-row" aria-hidden="true">
                {[130, 180, 50, 60, 70].map((w, c) => <span key={c}><span className="skeleton" style={{ display: 'block', width: w, height: 16 }} /></span>)}
              </div>
            ))}
            {now && flows.map(f => {
              const ui = STATE_UI[f.state]
              const today = f.days?.[f.days.length - 1]?.count
              const queue = f.queue && !NEEDS_ATTENTION.includes(f.state) ? queueText(f.queue) : ''
              return (
                <div key={f.id} className={`con-row ${ui.tone}`}>
                  <div className="con-name" title={f.what}>
                    <i className="con-dot" />
                    <div>
                      <b>{f.title}</b>
                      <small>{f.schedule}</small>
                    </div>
                  </div>
                  <div>{f.days && f.unit && <DayBars days={f.days} unit={f.unit} now={now} />}</div>
                  <div className="con-today">
                    <b>{(today ?? f.total ?? 0).toLocaleString('en-US')}</b>
                    <small>{f.unit ?? 'videos in total'}</small>
                  </div>
                  <div className="con-last" title={f.lastActivity ? `${dayLabel(vnDay(new Date(f.lastActivity)), now)} ${clock(f.lastActivity)}` : undefined}>
                    {f.lastActivity ? ago(new Date(f.lastActivity), now) : 'None found'}
                    {queue && <small>{queue}</small>}
                  </div>
                  <div className="con-act">
                    {f.canUnlock && f.actions.includes('unlock') ? (
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => setPending({ flow: f, action: 'unlock' })}>Unlock</button>
                    ) : f.actions.includes('run') && (
                      <button type="button" className="btn btn-sm" disabled={f.state === 'running'}
                        onClick={() => setPending({ flow: f, action: 'run' })}>{f.state === 'running' ? 'Running' : 'Run now'}</button>
                    )}
                  </div>
                  {NEEDS_ATTENTION.includes(f.state) && <p className="con-problem"><b>{ui.label}</b>{f.headline}</p>}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {snap && now && <FlowLog log={snap.log} flows={snap.flows} now={now} />}

      {pending && (
        <Modal
          title={`${pending.action === 'run' ? 'Run now' : 'Unlock'}: ${pending.flow.title}?`}
          onClose={() => !busy && setPending(null)}
          busy={busy}
          width={460}
          footer={
            <>
              <button className="btn" onClick={() => setPending(null)} disabled={busy}>Cancel</button>
              <button className={`btn ${pending.action === 'unlock' ? 'btn-danger' : 'btn-primary'}`} onClick={doAction} disabled={busy}>
                {busy ? 'Working…' : pending.action === 'run' ? 'Run now' : 'Unlock'}
              </button>
            </>
          }
        >
          <p className="ops-confirm">{confirmText(pending.flow, pending.action)}</p>
        </Modal>
      )}
    </div>
  )
}
