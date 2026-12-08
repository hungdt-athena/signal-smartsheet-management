/** @jest-environment node */
import fs from 'fs'
import path from 'path'
import postgres from 'postgres'

// Runs the real predicate on made-up rows. Needs a Postgres with the `developer` and
// `top_publisher` tables; skipped when TEST_DATABASE_URL is not set. SELECT only.
const url = process.env.TEST_DATABASE_URL
let client: ReturnType<typeof postgres>
jest.mock('@/lib/db', () => ({
  get sql() { return client },
}))

const d = url ? describe : describe.skip

d('pushJunkGenreFilter', () => {
  beforeAll(() => { client = postgres(url!, { ssl: 'require', max: 1 }) })
  afterAll(async () => { await client.end() })

  async function kept(categories: unknown, game: { game_id?: string | null; publisher_id?: string | null } = {}) {
    const { pushJunkGenreFilter } = await import('@/lib/push-sources')
    const rows = await client`
      SELECT 1 AS ok
      FROM (SELECT ${client.json(categories as never)}::jsonb AS cats,
                   ${game.game_id ?? null}::text AS game_id,
                   ${game.publisher_id ?? null}::text AS publisher_id) g
      CROSS JOIN LATERAL (SELECT jsonb_build_object('categories', g.cats) AS metadata, g.game_id, g.publisher_id) gi
      WHERE ${pushJunkGenreFilter()}
    `
    return rows.length === 1
  }

  it('drops a game whose genres are all junk', async () => {
    expect(await kept(['Music'])).toBe(false)
    expect(await kept(['Casino', 'Family'])).toBe(false)
    expect(await kept(['Educational', 'music'])).toBe(false)
  })
  it('keeps a game that has any other genre', async () => {
    expect(await kept(['Puzzle', 'Music'])).toBe(true)
    expect(await kept(['Casual', 'Family'])).toBe(true)
  })
  it('keeps a game with no categories or a non-array value', async () => {
    expect(await kept([])).toBe(true)
    expect(await kept({ a: 1 })).toBe(true)
  })
  it('keeps a junk-only game tagged to a top publisher', async () => {
    const [g] = await client`
      SELECT gpt.game_id FROM game_publisher_tag gpt
      JOIN top_publisher t ON t.unified_publisher_id = gpt.publisher_id AND t.is_active
      WHERE gpt.status <> 'REJECTED' LIMIT 1`
    expect(g).toBeTruthy()
    expect(await kept(['Music'], { game_id: g.game_id })).toBe(true)
  })
  it('drops it when the only tag was rejected', async () => {
    const [g] = await client`
      SELECT gpt.game_id FROM game_publisher_tag gpt
      JOIN top_publisher t ON t.unified_publisher_id = gpt.publisher_id AND t.is_active
      WHERE gpt.status = 'REJECTED'
        AND NOT EXISTS (SELECT 1 FROM game_publisher_tag o JOIN top_publisher t2 ON t2.unified_publisher_id = o.publisher_id
                        WHERE o.game_id = gpt.game_id AND o.status <> 'REJECTED') LIMIT 1`
    expect(g).toBeTruthy()
    expect(await kept(['Music'], { game_id: g.game_id })).toBe(false)
  })
  it('keeps a junk-only game whose developer account is a top publisher', async () => {
    const [d] = await client`
      SELECT dap.developer_id FROM dev_account_publisher dap
      JOIN top_publisher t ON lower(t.name) = lower(dap.publisher_name) AND t.is_active LIMIT 1`
    expect(d).toBeTruthy()
    expect(await kept(['Music'], { publisher_id: d.developer_id })).toBe(true)
  })
})

describe('JUNK_ONLY_GENRES', () => {
  it('is lower-case so the comparison can lower() the store value', async () => {
    const { JUNK_ONLY_GENRES } = await import('@/lib/push-sources')
    for (const g of JUNK_ONLY_GENRES) expect(g).toBe(g.toLowerCase())
  })
  it('is read from the one helper file, not inlined in a route', () => {
    for (const f of ['app/api/cron/push-evaluations/route.ts', 'app/api/admin/push-split/route.ts', 'app/api/assign-setup/preview/route.ts']) {
      expect(fs.readFileSync(path.join(process.cwd(), f), 'utf8')).not.toContain("'casino'")
    }
  })
})
