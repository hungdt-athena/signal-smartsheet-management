import { sql } from '@/lib/db'

/** "Top publishers" filter: the game has a top/potential publisher or a T1-T3 developer.
 *  Same two lookups as publisherBadgeColumns, as a WHERE fragment. */
export function topPublisherFilter() {
  return sql`AND (
    EXISTS (SELECT 1 FROM top_publisher tp
      WHERE tp.is_active AND (
        EXISTS (SELECT 1 FROM game_publisher_tag gpt
                WHERE gpt.game_id = gi.game_id AND gpt.status <> 'REJECTED'
                  AND gpt.publisher_id = tp.unified_publisher_id)
        OR EXISTS (SELECT 1 FROM dev_account_publisher dap
                   WHERE dap.developer_id = gi.publisher_id
                     AND lower(dap.publisher_name) = lower(tp.name))))
    OR COALESCE((SELECT t.tier FROM dev_account_tier_history t
                 WHERE t.developer_id = gi.publisher_id
                 ORDER BY t.computed_on DESC LIMIT 1), 5) <= 3)`
}

/** Two SELECT columns for a query that has `game_info` as `gi`:
 *  - publisher_flag: 'Top Publisher' / 'Potential Top Publisher' / NULL. The game has a
 *    non-rejected publisher tag, or its dev account is linked to the publisher by name
 *    (same rule as the push junk-genre filter). 'Top Publisher' wins when both match.
 *  - dev_tier: the dev account's latest computed tier (1 best .. 5 none). */
export function publisherBadgeColumns() {
  return sql`
    (SELECT tp.flag FROM top_publisher tp
      WHERE tp.is_active AND (
        EXISTS (SELECT 1 FROM game_publisher_tag gpt
                WHERE gpt.game_id = gi.game_id AND gpt.status <> 'REJECTED'
                  AND gpt.publisher_id = tp.unified_publisher_id)
        OR EXISTS (SELECT 1 FROM dev_account_publisher dap
                   WHERE dap.developer_id = gi.publisher_id
                     AND lower(dap.publisher_name) = lower(tp.name)))
      ORDER BY (tp.flag = 'Top Publisher') DESC LIMIT 1) AS publisher_flag,
    (SELECT t.tier FROM dev_account_tier_history t
      WHERE t.developer_id = gi.publisher_id
      ORDER BY t.computed_on DESC LIMIT 1) AS dev_tier`
}
