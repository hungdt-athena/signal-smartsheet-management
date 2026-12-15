import { vnDay } from '@/lib/console-flows'

/** "12:01" in Vietnam time. */
export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' })
}

/** 'yyyy-MM-dd' -> "Today", "Yesterday" or "14/12". */
export function dayLabel(day: string, now: Date): string {
  if (day === vnDay(now)) return 'Today'
  if (day === vnDay(new Date(now.getTime() - 86400_000))) return 'Yesterday'
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`
}
