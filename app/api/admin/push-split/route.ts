import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-guard'
import { sql } from '@/lib/db'
import { pushSourceFilter, pushJunkGenreFilter } from '@/lib/push-sources'
import { BUCKETS } from '@/lib/buckets'
import { withPushLock } from '@/lib/push-lock'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Manual game split (DB-side) — parity test against the Smartsheet push/split flow.
//
// Ports the exact eligibility/split logic from [unified]-database-to-smartsheet:
//   - release (COALESCE initial_release, temp_release) OR created_date within the last N days (default 30)
//   - release (when known) no older than maxReleaseAgeDays (default 180) — guards the
//     created_date branch against scrapers crawling old back catalogs
//   - type IS NULL OR type ILIKE one of PUSH_SOURCE_TYPES (lib/push-sources.ts)
//   - app_link IS NOT NULL AND is_active = true
//   - metadata->'categories' overlaps the bucket's genre list
//   - a game lands in ONE bucket: a game with a row in any bucket is already_in_db,
//     and a game matching several buckets is inserted into the first in BUCKETS
//     order. The Smartsheet flow put it in every matching bucket; that gave one
//     game two rows assigned to two people (see /api/cron/push-evaluations).
//
// Bucket membership comes from category_mappings (genre -> category_group), or from
// an inline `mappings` override in the request body (useful before the table is seeded).
//
// GET  -> dry run: report eligible games per bucket, nothing written.
// POST -> insert eligible rows into game_evaluations (ON CONFLICT DO NOTHING),
//         unless { dryRun: true }.

const DEFAULT_WINDOW_DAYS = 30
// Release-age cap for the created_date branch of the date window. Without it a scraper
// that starts crawling a publisher's back catalog (apkcombo did on 2026-08-19) floods
// the queue with years-old games, since created_date alone ignores release date.
const DEFAULT_MAX_RELEASE_AGE_DAYS = 180

function hasWebhookSecret(req: NextRequest): boolean {
  const secret = process.env.WEBHOOK_SECRET
  return !!secret && req.headers.get('x-webhook-secret') === secret
}

type Pair = { genre: string; category_group: string }

// Inline mappings: { puzzle: ['Puzzle','Word'], arcade: [...], ... }
function pairsFromBody(mappings: unknown): Pair[] | null {
  if (!mappings || typeof mappings !== 'object') return null
  const out: Pair[] = []
  for (const [group, genres] of Object.entries(mappings as Record<string, unknown>)) {
    if (!Array.isArray(genres)) continue
    for (const g of genres) {
      const genre = String(g).trim()
      if (genre) out.push({ genre, category_group: String(group).trim().toLowerCase() })
    }
  }
  return out.length ? out : null
}

async function pairsFromTable(): Promise<Pair[]> {
  const rows = await sql<Pair[]>`
    SELECT genre, category_group FROM category_mappings WHERE active = true
  `
  return rows.map((r) => ({ genre: r.genre, category_group: r.category_group }))
}

interface EligibleRow {
  game_id: string
  category_group: string
  genre_1: string | null
  genre_2: string | null
  already_in_db: boolean
}

async function computeEligible(
  pairs: Pair[],
  windowDays: number,
  maxReleaseAgeDays: number,
): Promise<EligibleRow[]> {
  const mapping = pairs.map((p) => ({ genre: p.genre.toLowerCase(), category_group: p.category_group }))
  return sql<EligibleRow[]>`
    WITH mapping AS (
      SELECT genre, category_group
      FROM jsonb_to_recordset(${sql.json(mapping)}) AS m(genre text, category_group text)
    ),
    eligible AS (
      -- genre_1/genre_2 mirror the first two entries of metadata->'categories', the
      -- shape the Smartsheet-era import used. Without them the Evaluate panel shows an
      -- empty Genre field, since it reads the columns and not game_info.
      SELECT DISTINCT gi.game_id, m.category_group,
             left(gi.metadata -> 'categories' ->> 0, 50) AS genre_1,
             left(gi.metadata -> 'categories' ->> 1, 50) AS genre_2
      FROM game_info gi
      CROSS JOIN LATERAL jsonb_array_elements_text(gi.metadata -> 'categories') AS cat(name)
      JOIN mapping m ON m.genre = lower(cat.name)
      WHERE jsonb_typeof(gi.metadata -> 'categories') = 'array'
        AND (
          COALESCE(gi.initial_release, gi.temp_release)
                BETWEEN (CURRENT_DATE - (${windowDays} || ' days')::interval) AND CURRENT_DATE
          OR gi.created_date
                BETWEEN (CURRENT_DATE - (${windowDays} || ' days')::interval) AND CURRENT_DATE
        )
        AND (
          COALESCE(gi.initial_release, gi.temp_release) IS NULL
          OR COALESCE(gi.initial_release, gi.temp_release)
               >= (CURRENT_DATE - (${maxReleaseAgeDays} || ' days')::interval)
        )
        AND ${pushSourceFilter()}
        AND ${pushJunkGenreFilter()}
        AND gi.app_link IS NOT NULL
        AND gi.is_active = true
    )
    SELECT e.game_id, e.category_group, e.genre_1, e.genre_2,
           EXISTS (SELECT 1 FROM game_evaluations ge WHERE ge.game_id = e.game_id) AS already_in_db
    FROM eligible e
    ORDER BY e.category_group, e.game_id
  `
}

function summarize(rows: EligibleRow[]) {
  const buckets: Record<string, { eligible: number; new: number; game_ids: string[] }> = {}
  for (const r of rows) {
    const b = (buckets[r.category_group] ??= { eligible: 0, new: 0, game_ids: [] })
    b.eligible += 1
    if (!r.already_in_db) b.new += 1
    b.game_ids.push(r.game_id)
  }
  return buckets
}

async function run(req: NextRequest, write: boolean) {
  if (!hasWebhookSecret(req)) {
    const guard = await requireAdmin()
    if (guard) return guard
  }

  let body: Record<string, unknown> = {}
  if (write) {
    try {
      body = await req.json()
    } catch {
      body = {}
    }
  }

  const windowDays = Number(body.windowDays) > 0 ? Number(body.windowDays) : DEFAULT_WINDOW_DAYS
  const dryRun = body.dryRun === true || !write

  const pairs = pairsFromBody(body.mappings) ?? (await pairsFromTable())
  if (pairs.length === 0) {
    return NextResponse.json(
      {
        error:
          'No category mappings. Seed the category_mappings table or pass { mappings: { puzzle: [...], arcade: [...], simulation: [...] } }.',
      },
      { status: 400 },
    )
  }

  const maxReleaseAgeDays =
    Number(body.maxReleaseAgeDays) > 0 ? Number(body.maxReleaseAgeDays) : DEFAULT_MAX_RELEASE_AGE_DAYS

  // Compute and insert under one lock: `already_in_db` is read in computeEligible, so a
  // push that overlapped this one would otherwise be invisible to it (lib/push-lock.ts).
  // A dry run writes nothing and does not wait.
  const work = async () => {
    const rows = await computeEligible(pairs, windowDays, maxReleaseAgeDays)
    // One row per game, in the first bucket (BUCKETS order) that matched it.
    const rank = (b: string) => { const i = (BUCKETS as readonly string[]).indexOf(b); return i < 0 ? BUCKETS.length : i }
    const firstBucket = new Map<string, EligibleRow>()
    for (const r of rows) {
      if (r.already_in_db) continue
      const seen = firstBucket.get(r.game_id)
      if (!seen || rank(r.category_group) < rank(seen.category_group)) firstBucket.set(r.game_id, r)
    }
    const toInsert = Array.from(firstBucket.values())

    let inserted = 0
    if (!dryRun && toInsert.length > 0) {
      const res = await sql`
        INSERT INTO game_evaluations ${sql(
          toInsert.map((r) => ({
            game_id: r.game_id,
            category_group: r.category_group,
            genre_1: r.genre_1,
            genre_2: r.genre_2,
          })),
          'game_id',
          'category_group',
          'genre_1',
          'genre_2',
        )}
        ON CONFLICT (game_id, category_group) DO NOTHING
      `
      inserted = res.count
    }
    return { rows, toInsert, inserted }
  }
  const { rows, toInsert, inserted } = await (dryRun ? work() : withPushLock(work))

  return NextResponse.json({
    dryRun,
    windowDays,
    maxReleaseAgeDays,
    mapping_source: pairsFromBody(body.mappings) ? 'inline' : 'category_mappings',
    total_eligible: rows.length,
    total_new: toInsert.length,
    inserted,
    buckets: summarize(rows),
  })
}

export async function GET(req: NextRequest) {
  return run(req, false)
}

export async function POST(req: NextRequest) {
  return run(req, true)
}
