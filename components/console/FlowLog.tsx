'use client'
// Every run of the last LOG_DAYS days, newest first. Same table and scroll as the
// Team Operations history: the whole window is loaded, scrolling reveals PAGE more.
import { useEffect, useRef, useState } from 'react'
import { StyledSelect } from '@/components/StyledSelect'
import { EmptyState } from '@/components/ui/States'
import { Seg } from '@/components/ui/Seg'
import type { ConsoleFlow, ConsoleLogEntry } from '@/lib/console-data'
import { LOG_DAYS, vnDay } from '@/lib/console-flows'
import { clock, dayLabel } from './format'

const PAGE = 30

const BADGE = {
  ok:   { cls: 'neutral', label: 'Done' },
  warn: { cls: 'running', label: 'Check' },
  bad:  { cls: 'error',   label: 'Failed' },
}

export function FlowLog({ log, flows, now }: { log: ConsoleLogEntry[]; flows: ConsoleFlow[]; now: Date }) {
  const [view, setView] = useState<'all' | 'problems'>('all')
  const [flow, setFlow] = useState('')
  const [showQuiet, setShowQuiet] = useState(false)
  const [visible, setVisible] = useState(PAGE)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const sentinelRef = useRef<HTMLTableRowElement | null>(null)

  const names: Record<string, string> = { console: 'By hand', ...Object.fromEntries(flows.map(f => [f.id, f.title])) }
  const present = new Set(log.map(e => e.flow))
  const ofFlow = log.filter(e => !flow || e.flow === flow)
  const problems = ofFlow.filter(e => e.level !== 'ok')
  const rows = view === 'problems' ? problems : ofFlow.filter(e => showQuiet || !e.quiet)
  const shown = rows.slice(0, visible)
  const hasMore = visible < rows.length

  // A new filter starts from the newest row again.
  useEffect(() => {
    setVisible(PAGE)
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [view, flow, showQuiet])

  // `visible` is a dependency on purpose: an observer only reports changes, so if the
  // sentinel is still in view after a step it has to be observed again.
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || !hasMore) return
    const io = new IntersectionObserver(
      entries => { if (entries.some(e => e.isIntersecting)) setVisible(v => v + PAGE) },
      { root: scrollRef.current, rootMargin: '120px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [hasMore, visible, rows.length])

  return (
    <div className="card">
      <div className="card-head con-log-head">
        <span className="card-label">Log</span>
        <div className="con-log-filters">
          <label className={`filter-check${showQuiet ? ' on' : ''}${view === 'problems' ? ' dis' : ''}`}>
            <input type="checkbox" checked={showQuiet} disabled={view === 'problems'} onChange={e => setShowQuiet(e.target.checked)} />
            Empty runs
          </label>
          <StyledSelect
            ariaLabel="Flow"
            value={flow}
            onChange={setFlow}
            filter
            style={{ width: 170 }}
            options={[
              { value: '', label: 'All flows' },
              ...Object.entries(names).filter(([id]) => present.has(id as ConsoleLogEntry['flow'])).map(([value, label]) => ({ value, label })),
            ]}
          />
          <Seg ariaLabel="Log view" value={view} onChange={setView}
            options={[
              { value: 'all', label: 'All' },
              { value: 'problems', label: 'Problems', count: problems.length, countTone: problems.length ? 'warn' : undefined },
            ]} />
        </div>
      </div>

      <div className="tbl-wrap con-log-scroll" ref={scrollRef}>
        <table className="tbl tbl-sticky">
          <thead>
            <tr>
              <th style={{ width: 90 }}>Date</th>
              <th style={{ width: 70 }}>Time</th>
              <th style={{ width: 170 }}>Flow</th>
              <th>Result</th>
              <th style={{ width: 90 }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={5}><EmptyState>{view === 'problems' ? 'No problems' : 'No runs'} in the last {LOG_DAYS} days.</EmptyState></td></tr>
            )}
            {shown.map((e, i) => (
              <tr key={`${e.at}-${e.flow}-${i}`}>
                <td className="con-nowrap">{dayLabel(vnDay(new Date(e.at)), now)}</td>
                <td className="con-time">{clock(e.at)}</td>
                <td className="cell-name con-nowrap">{names[e.flow]}</td>
                <td className="con-log-text" title={e.text}>{e.text}</td>
                <td><span className={`badge ${BADGE[e.level].cls}`}>{e.quiet ? 'Empty' : BADGE[e.level].label}</span></td>
              </tr>
            ))}
            {hasMore && (
              <tr ref={sentinelRef}><td colSpan={5} className="ophist-more">Loading more…</td></tr>
            )}
            {!hasMore && rows.length > PAGE && (
              <tr><td colSpan={5} className="ophist-more">Last {LOG_DAYS} days shown</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
