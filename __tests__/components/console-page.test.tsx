import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TextEncoder } from 'util'
import ConsolePage from '@/app/(manager)/console/page'
import { FLOWS, computeFlowStatus, dailyCounts, type FlowInputs } from '@/lib/console-flows'
import type { ConsoleLogEntry } from '@/lib/console-data'

const now = new Date('2026-12-15T13:00:00Z') // 20:00 VN
const minAgo = (m: number) => new Date(now.getTime() - m * 60000)
const queue = { pending: 0, inBatch: 0, processing: 0, failed: 0 }
// Sample output per day, oldest first.
const DAILY: Record<string, number[]> = {
  'push-assign': [1900, 2100, 1750, 1400, 1500, 2200, 2050, 1980, 2210, 2328, 2169, 1533, 2423, 1373],
  'append-sheet': [12, 18, 9, 0, 4, 22, 15, 11, 19, 26, 7, 2, 14, 31],
  'upload-youtube': [12, 18, 9, 0, 4, 22, 15, 11, 19, 26, 7, 2, 0, 45],
  'drive-video-link-sync': [30, 41, 28, 6, 9, 52, 38, 33, 47, 40, 12, 8, 36, 29],
}
const entry = (m: number, flow: ConsoleLogEntry['flow'], text: string, level: ConsoleLogEntry['level'] = 'ok', quiet = false): ConsoleLogEntry =>
  ({ at: minAgo(m).toISOString(), flow, text, level, quiet })
const LOG = [
  entry(9, 'drive-video-link-sync', 'No change', 'ok', true),
  entry(60, 'drive-video-link-sync', '2 videos linked'),
  entry(319, 'upload-youtube', '3 videos uploaded'),
  entry(320, 'append-sheet', '3 videos found'),
  entry(479, 'push-assign', '1,373 games assigned to 22 people'),
  entry(495, 'upload-youtube', '28 videos uploaded'),
  entry(1300, 'append-sheet', 'K7QX2M.mp4: no game has this code', 'warn'),
  entry(1900, 'push-assign', '2,423 games assigned to 22 people'),
]

function snapshot(over: Record<string, Partial<FlowInputs>> = {}, log = LOG) {
  const base: Record<string, Partial<FlowInputs>> = {
    'push-assign': { otherActivity: minAgo(479) },
    'append-sheet': { logs: [{ at: minAgo(319), status: 'Success', note: '3' }] },
    'upload-youtube': { logs: [{ at: minAgo(319), status: 'Success', note: '3' }], lock: 'idle', queue },
    'drive-video-link-sync': { logs: [{ at: minAgo(9), status: 'success', note: '{"total_files":353}' }] },
    'ytb-mirror': { otherActivity: minAgo(68) },
    ...over,
  }
  return {
    generated_at: now.toISOString(), warnings: [], log,
    flows: FLOWS.map(d => ({
      ...d, ...computeFlowStatus(d, { now, logs: [], ...base[d.id] }),
      days: DAILY[d.id] && dailyCounts(now, DAILY[d.id].map((amount, i) => ({ at: minAgo((13 - i) * 1440), amount }))),
      total: d.id === 'ytb-mirror' ? 1182 : undefined,
    })),
  }
}

const serve = (body: unknown) => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => body }) as unknown as typeof fetch
}

// CONSOLE_HTML=<dir> writes the real markup, to look at in a browser.
function dump(name: string, html: string) {
  if (process.env.CONSOLE_HTML) require('fs').writeFileSync(`${process.env.CONSOLE_HTML}/${name}.html`, html)
}

describe('Console page', () => {
  it('renders valid markup on the server, so hydration matches', () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {})
    // jsdom has no TextEncoder, and react-dom/server needs it while loading.
    Object.assign(globalThis, { TextEncoder })
    const { renderToString } = require('react-dom/server') as typeof import('react-dom/server')
    const html = renderToString(<ConsolePage />)
    dump('loading', html)
    expect(html).toContain('skeleton')
    // Invalid nesting does not survive the parser, so the browser would see other HTML.
    const box = document.createElement('div')
    box.innerHTML = html
    expect(box.querySelectorAll('.skeleton')).toHaveLength(25)
    expect(err.mock.calls.filter(c => /validateDOMNesting/.test(String(c[0])))).toEqual([])
    err.mockRestore()
  })

  it('draws 14 bars per flow and logs only runs that did something', async () => {
    serve(snapshot())
    const { container } = render(<ConsolePage />)
    await waitFor(() => expect(container.querySelectorAll('.con-bars')).toHaveLength(4))
    expect(container.querySelectorAll('.con-bars')[0].children).toHaveLength(14)
    expect(screen.queryByText('Unlock')).toBeNull()
    dump('healthy', container.innerHTML)

    expect(screen.queryByText('No change')).toBeNull()
    fireEvent.click(screen.getByLabelText('Empty runs'))
    expect(screen.getByText('No change')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Problems/ }))
    expect(container.querySelectorAll('.con-log-scroll tbody tr')).toHaveLength(1)
  })

  it('reveals more log rows each time the end scrolls into view, then stops', async () => {
    let reach: () => void = () => {}
    const live = new Set<object>()
    class IO {
      constructor(cb: (e: { isIntersecting: boolean }[]) => void) { reach = () => cb([{ isIntersecting: true }]) }
      observe() { live.add(this) }
      disconnect() { live.delete(this) }
    }
    Object.assign(globalThis, { IntersectionObserver: IO })
    const many = Array.from({ length: 70 }, (_, i) => entry(60 + i * 37, i % 3 ? 'drive-video-link-sync' : 'upload-youtube', `${i + 1} videos`))
    serve(snapshot({}, many))
    const { container } = render(<ConsolePage />)
    const rows = () => container.querySelectorAll('.con-log-scroll tbody tr').length
    await waitFor(() => expect(rows()).toBe(31)) // 30 + the "Loading more" row
    dump('long', container.innerHTML)
    act(() => reach())
    expect(rows()).toBe(61)
    act(() => reach())
    expect(rows()).toBe(71) // all 70 + the closing line
    expect(screen.getByText('Last 30 days shown')).toBeTruthy()
    expect(live.size).toBe(0)
  })

  it('puts a stuck flow first, with Unlock', async () => {
    serve(snapshot({
      'push-assign': { otherActivity: minAgo(30 * 60) },
      'upload-youtube': { logs: [{ at: minAgo(1400), status: 'Success', note: '28' }], lock: 'running', queue: { ...queue, inBatch: 5 } },
    }, [entry(20, 'console', 'Run now: Find videos by HungDT. Started.'), ...LOG]))
    const { container } = render(<ConsolePage />)
    await waitFor(() => expect(screen.getByText('Unlock')).toBeTruthy())
    expect(container.querySelectorAll('.con-row')[1].textContent).toMatch(/^Upload to YouTube/)
    dump('stuck', container.innerHTML)
  })
})
