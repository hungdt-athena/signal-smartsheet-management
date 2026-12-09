import { sql } from '@/lib/db'

/* Which importers are allowed to put a game in front of an evaluator.
 
   `game_info.type` is written by whatever found the game - a scraper, the store
   sync, or a person adding one by hand - and this list is the gate on the push
   queue. It is matched with ILIKE because the column has carried suffixed
   variants of the same importer.
 
   It used to live in four hand-kept copies: the dry-run and the insert in
   /api/cron/push-evaluations, /api/admin/push-split, and /api/assign-setup/preview.
   `appranking-scraper` started producing on 2026-09-02 and by 22/09 had 1,935 live
   games with links and categories, 808 of them inside the 30-day release window -
   and not one had ever reached `game_evaluations`, because adding an importer meant
   remembering four places and nobody did. The Report's "New games by source" chart
   was right to leave it out: those games were never pushed. One list, one edit. */
export const PUSH_SOURCE_TYPES = [
  'sync',
  'top-pub-scraper',
  'apkcombo-scraper',
  'appagg-scraper',
  'appranking-scraper',
  // NGD's Discord bot-spy importer (ngd-cloud discord-daily.js): games the bots flag that the
  // other scrapers missed. Added 2026-12-09; the importer stamps created_date = import day, but
  // the release-date window above still decides which of them are new enough to push.
  'discord-spy',
] as const

const PATTERNS = PUSH_SOURCE_TYPES.map((t) => `%${t}%`)

/** The eligibility predicate, for a query that has `game_info` aliased as `gi`.
 *  A NULL type is admitted: it predates the column, and excluding it would drop
 *  the whole pre-scraper back catalogue the sync brought in. */
export function pushSourceFilter() {
  return sql`(gi.type IS NULL OR gi.type::text ILIKE ANY(${PATTERNS}::text[]))`
}

/** Genres that, when they are ALL a game has, make it not worth an evaluator's time.
 *  Measured on 2026-12-08: 424 games in 90 days carried only these, 2 became List_Idea
 *  (0.6% against 5.8% overall) and none was ever Priority IV or Insight. A game that
 *  also carries any other genre (Puzzle + Music, Casual + Family) is not touched.
 *  Compared lower-cased; the store writes both Education and Educational. */
export const JUNK_ONLY_GENRES = ['family', 'casino', 'education', 'educational', 'music'] as const

/** Keeps out games whose genres are only JUNK_ONLY_GENRES, unless the game belongs to a
 *  top publisher (an active top_publisher row, flag Top Publisher or Potential Top
 *  Publisher). Two ways to know that: the game has a publisher tag that was not
 *  rejected (game_publisher_tag), or its developer account is linked to that
 *  publisher by name (dev_account_publisher). The tag alone is too late: only about
 *  half of new games have one by the next day, and the push runs daily.
 *  For a query that has `game_info` aliased as `gi`. A game with no categories is not
 *  junk here: the genre match in the push queries already decides about it. */
export function pushJunkGenreFilter() {
  return sql`NOT (
    CASE WHEN jsonb_typeof(gi.metadata -> 'categories') = 'array'
              AND jsonb_array_length(gi.metadata -> 'categories') > 0
         THEN NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements_text(gi.metadata -> 'categories') AS jc(name)
           WHERE lower(btrim(jc.name)) <> ALL(${JUNK_ONLY_GENRES as unknown as string[]}::text[])
         )
         ELSE FALSE
    END
    AND NOT EXISTS (
      SELECT 1 FROM game_publisher_tag gpt
      JOIN top_publisher tp ON tp.unified_publisher_id = gpt.publisher_id AND tp.is_active
      WHERE gpt.game_id = gi.game_id AND gpt.status <> 'REJECTED'
    )
    AND NOT EXISTS (
      SELECT 1 FROM dev_account_publisher dap
      JOIN top_publisher tp ON lower(tp.name) = lower(dap.publisher_name) AND tp.is_active
      WHERE dap.developer_id = gi.publisher_id
    )
  )`
}
