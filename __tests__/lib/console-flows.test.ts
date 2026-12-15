import { FLOW_BY_ID, computeFlowStatus, dailyCounts, describeResult, parseVnDate, type LogLine } from '@/lib/console-flows'

const now = new Date('2026-12-15T05:00:00Z') // 12:00 VN
const minAgo = (m: number) => new Date(now.getTime() - m * 60000)
const log = (m: number, status = 'Success', note = ''): LogLine => ({ at: minAgo(m), status, note })
const emptyQueue = { pending: 0, inBatch: 0, processing: 0, failed: 0 }

describe('parseVnDate', () => {
  it('reads flow_log dates as Vietnam time', () => {
    expect(parseVnDate('2026-12-15 12:00:00')?.toISOString()).toBe('2026-12-15T05:00:00.000Z')
    expect(parseVnDate('garbage')).toBeNull()
  })
})

describe('computeFlowStatus', () => {
  const upload = FLOW_BY_ID['upload-youtube']
  const append = FLOW_BY_ID['append-sheet']
  const push = FLOW_BY_ID['push-assign']

  it('calls a lock held with no log for too long stuck (15/12 incident)', () => {
    const s = computeFlowStatus(upload, {
      now, logs: [log(24 * 60)], lock: 'running', lockSince: minAgo(23 * 60),
      queue: { ...emptyQueue, inBatch: 5 },
    })
    expect(s.state).toBe('stuck')
    expect(s.canUnlock).toBe(true)
  })

  it('keeps a lock with recent log lines as running', () => {
    const s = computeFlowStatus(upload, { now, logs: [log(5)], lock: 'running', lockSince: minAgo(300), queue: emptyQueue })
    expect(s.state).toBe('running')
    expect(s.canUnlock).toBe(false)
  })

  it('does not call a lock stuck when the Console only just saw it switch on', () => {
    const s = computeFlowStatus(upload, { now, logs: [log(600)], lock: 'running', lockSince: minAgo(2), queue: emptyQueue })
    expect(s.state).toBe('running')
  })

  it('flags upload rows left in progress with no lock', () => {
    const s = computeFlowStatus(upload, { now, logs: [log(90)], lock: 'idle', lockSince: null, queue: { ...emptyQueue, processing: 2 } })
    expect(s.state).toBe('stuck')
  })

  it('flags videos waiting with nothing uploaded for an hour (workflow switched off)', () => {
    const s = computeFlowStatus(upload, { now, logs: [log(8 * 24 * 60)], lock: 'idle', lockSince: null, queue: { ...emptyQueue, pending: 11 } })
    expect(s.state).toBe('late')
    expect(s.headline).toMatch(/11 videos waiting/)
  })

  it('shows the last failure with its reason', () => {
    const s = computeFlowStatus(push, { now, logs: [log(60, 'error', 'Neon down')] })
    expect(s.state).toBe('error')
    expect(s.headline).toMatch(/Neon down/)
  })

  it('says the daily push is late after 26h without a run', () => {
    expect(computeFlowStatus(push, { now, logs: [log(27 * 60)] }).state).toBe('late')
    expect(computeFlowStatus(push, { now, logs: [log(27 * 60)], otherActivity: minAgo(60) }).state).toBe('idle')
  })

  it('ignores an old flow_log line when newer activity exists (push stopped logging 21/09)', () => {
    const s = computeFlowStatus(push, { now, logs: [log(85 * 24 * 60, 'error', 'old')], otherActivity: minAgo(60), otherNote: 'Assigned 1373 games' })
    expect(s.state).toBe('idle')
    expect(s.lastLog?.note).toBe('Assigned 1373 games')
  })

  it('append-sheet has no lock and no Unlock', () => {
    expect(append.lock).toBeUndefined()
    expect(append.actions).toEqual(['run'])
  })

  it('is idle otherwise', () => {
    expect(computeFlowStatus(append, { now, logs: [log(5)], lock: 'idle', lockSince: null }).state).toBe('idle')
  })
})

describe('describeResult', () => {
  const d = (...a: Parameters<typeof describeResult>) => describeResult(...a)
  it('turns counts and JSON notes into words', () => {
    expect(d('append-sheet', 'Success', '1')).toEqual({ text: '1 video found', amount: 1, level: 'ok', quiet: false })
    expect(d('upload-youtube', 'Success', '28').text).toBe('28 videos uploaded')
    expect(d('upload-youtube', 'Fail', '28')).toEqual({ text: '28 videos in this run', amount: 0, level: 'bad', quiet: false })
    expect(d('drive-video-link-sync', 'success', '{"total_files":353,"matched_updated":2,"suggested":3}').text).toBe('2 videos linked, 3 to confirm')
    expect(d('drive-video-link-sync', 'code_linked', '{"renamed":2,"failed":0,"files":["a","b"]}').amount).toBe(2)
  })
  it('marks runs that changed nothing as quiet, and notices as something to check', () => {
    expect(d('drive-video-link-sync', 'success', '{"total_files":353,"matched_updated":0,"suggested":0}').quiet).toBe(true)
    expect(d('append-sheet', 'code_not_found', '{"file":"AB12CD.mp4","reason":"unknown code"}')).toMatchObject({ text: 'AB12CD.mp4: unknown code', level: 'warn', quiet: false })
  })
})

describe('dailyCounts', () => {
  it('gives 14 Vietnam days, oldest first, zeros kept', () => {
    const days = dailyCounts(now, [
      { at: new Date('2026-12-14T16:59:00Z'), amount: 2 }, // 23:59 VN, 14/12
      { at: new Date('2026-12-14T17:01:00Z'), amount: 3 }, // 00:01 VN, 15/12
      { at: new Date('2026-11-01T00:00:00Z'), amount: 99 },
    ])
    expect(days).toHaveLength(14)
    expect(days.slice(-2).map(x => [x.day, x.count])).toEqual([['2026-12-14', 2], ['2026-12-15', 3]])
    expect(days[0]).toEqual({ day: '2026-12-02', count: 0, failed: false })
  })
})
