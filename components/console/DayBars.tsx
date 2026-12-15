'use client'
// Output per day for one flow. Each flow has its own scale: the bars show rhythm and
// gaps, the number beside them and the hover label show size.
import type { DayCount } from '@/lib/console-flows'
import { dayLabel } from './format'

export function DayBars({ days, unit, now }: { days: DayCount[]; unit: string; now: Date }) {
  const max = Math.max(1, ...days.map(d => d.count))
  const total = days.reduce((n, d) => n + d.count, 0)
  return (
    <div className="con-bars" role="img" aria-label={`Last ${days.length} days: ${total.toLocaleString('en-US')} ${unit}`}>
      {days.map(d => (
        <span key={d.day} className="con-bar"
          data-tip={`${dayLabel(d.day, now)}: ${d.count.toLocaleString('en-US')} ${unit}${d.failed ? ', a run failed' : ''}`}>
          {d.failed && <i className="con-bar-fail" />}
          <i className={d.count ? 'con-bar-fill' : 'con-bar-zero'}
            style={d.count ? { height: `${Math.max(10, (d.count / max) * 100)}%` } : undefined} />
        </span>
      ))}
    </div>
  )
}
