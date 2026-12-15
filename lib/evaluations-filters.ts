// The WHERE fragments and window resolution shared by /api/evaluations (rows) and
// /api/evaluations/facets (dropdown contents).
//
// Both routes have to interpret the same query string identically: if the facets
// endpoint scoped "which batches exist" by a slightly different evaluator or date
// predicate than the list it decorates, the dropdown would offer batches the list
// cannot show (or hide ones it can). Keeping one builder is what stops that drift --
// the same reason the list and stats queries in the rows route share `listFilters`.

import { sql } from '@/lib/db'
import {
  SEARCH_MIN_CHARS, POSITIVE_FINAL_CONCLUSIONS, wordStartPattern,
} from '@/lib/eval-search'
import { isManagerRole, seesWholeShortList } from '@/lib/roles'
import type { Session } from 'next-auth'

export type DateBasis = 'assigned' | 'evaluated'
export interface YearMonth { year: number; month: number }

/** Resolve who the caller is allowed to see.
 *
 *  Privacy: evaluators may only ever see their OWN rows. Managers query freely.
 *  Enforced server-side so a crafted ?evaluator= can't reveal another evaluator's
 *  games (the client also locks the picker, but this is the gate). A name-less
 *  non-manager gets a sentinel that matches nothing rather than leaking all. */
export function resolveEvaluatorScope(
  searchParams: URLSearchParams,
  session: Session | null,
): string {
  return seesWholeTeam(searchParams, session)
    ? (searchParams.get('evaluator') || '')
    : (session?.user?.name || ' __no_evaluator__')
}

/** True when the request only asks for Short List rows: List_Idea games (batch view,
 *  and its search with scope=keep), or games carrying a positive final conclusion
 *  (Monthly). The Evaluate tab and the Record view never match. */
export function isShortListRequest(searchParams: URLSearchParams): boolean {
  if (searchParams.get('record_view') === '1') return false
  if (readSearch(searchParams) !== '' && searchParams.get('scope') !== 'keep') return false
  const split = (k: string) => (searchParams.get(k) || '').split(',').map(c => c.trim()).filter(Boolean)
  const conclusions = split('conclusions')
  if (conclusions.length === 1 && conclusions[0] === 'List_Idea') return true
  if (conclusions.length > 0 || searchParams.get('conclusion') || searchParams.get('exclude_conclusions')) return false
  const finals = split('final_conclusions')
  return finals.length > 0 && finals.every(f => (POSITIVE_FINAL_CONCLUSIONS as readonly string[]).includes(f))
}

/** Managers see the whole team everywhere. A Report owner sees the whole team on the
 *  Short List only; everywhere else they are an evaluator like any other. */
export function seesWholeTeam(searchParams: URLSearchParams, session: Session | null): boolean {
  if (process.env.SKIP_AUTH === 'true') return true
  if (isManagerRole(session?.user?.role)) return true
  return seesWholeShortList(session?.user?.role, session?.user?.additionalRole) && isShortListRequest(searchParams)
}

const pad = (n: number) => String(n).padStart(2, '0')
const isoDate = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate()

/** The month picker filters on different dates per view: the standard evaluators tab
 *  tracks when work was assigned (assigned_date); Short List tracks when games were
 *  evaluated/decided (evaluate_date), falling back to updated_at for rows synced
 *  without an eval date. Short List sends date_basis=evaluated. */
export function pickerDateExpr(basis: DateBasis) {
  return basis === 'evaluated'
    ? sql`COALESCE(ge.evaluate_date, ge.updated_at)`
    : sql`ge.assigned_date`
}

export function readDateBasis(searchParams: URLSearchParams): DateBasis {
  return searchParams.get('date_basis') === 'evaluated' ? 'evaluated' : 'assigned'
}

/** Resolve the active inclusive date range [from, to] (YYYY-MM-DD).
 *  Priority: explicit from/to -> year/month(/day) -> month=auto. `appliedMonth` is
 *  echoed to the client so it can lock in the auto-resolved month. */
export function resolveRange(
  searchParams: URLSearchParams,
  availableMonths: YearMonth[],
): { from: string | null; to: string | null; appliedMonth: YearMonth | null } {
  const monthParam = searchParams.get('month') || ''
  const autoMonth = monthParam === 'auto'
  const year = parseInt(searchParams.get('year') || '0')
  const month = autoMonth ? 0 : parseInt(monthParam || '0')
  const day = parseInt(searchParams.get('day') || '0')
  const from = searchParams.get('from') || ''
  const to = searchParams.get('to') || ''

  if (from && to) return { from, to, appliedMonth: null }
  if (year > 0 && month > 0 && day > 0) {
    const d = isoDate(year, month, day)
    return { from: d, to: d, appliedMonth: null }
  }
  if (year > 0 && month > 0) {
    return {
      from: isoDate(year, month, 1),
      to: isoDate(year, month, lastDay(year, month)),
      appliedMonth: { year, month },
    }
  }
  if (autoMonth) {
    const nowVN = new Date(Date.now() + 7 * 3600 * 1000)
    const curY = nowVN.getUTCFullYear()
    const curM = nowVN.getUTCMonth() + 1
    let applied: YearMonth | null = null
    if (availableMonths.some(m => m.year === curY && m.month === curM)) {
      applied = { year: curY, month: curM }
    } else if (availableMonths.length > 0) {
      applied = { year: availableMonths[0].year, month: availableMonths[0].month }
    }
    if (applied) {
      return {
        from: isoDate(applied.year, applied.month, 1),
        to: isoDate(applied.year, applied.month, lastDay(applied.year, applied.month)),
        appliedMonth: applied,
      }
    }
  }
  return { from: null, to: null, appliedMonth: null }
}

export const FINAL_NONE = '(none)'

/** Every content filter the two routes share, built from one query string. */
export function buildFilters(searchParams: URLSearchParams, evaluator: string, basis: DateBasis) {
  const pickerDate = pickerDateExpr(basis)

  const status = searchParams.get('status') || ''
  const statusFilter = status === 'pending'
    ? sql`AND ge.initial_conclusion IS NULL`
    : status === 'done'
      ? sql`AND ge.initial_conclusion IS NOT NULL`
      : sql``

  // Case-insensitive: sheet data has casing drift (Huydd vs HuyDD) — match all variants.
  const evaluatorFilter = evaluator
    ? sql`AND lower(ge.initial_evaluator) = lower(${evaluator})`
    : sql``

  const conclusion = searchParams.get('conclusion') || ''
  const conclusionList = (searchParams.get('conclusions') || '')
    .split(',').map(c => c.trim()).filter(Boolean)
  const conclusionFilter = conclusionList.length > 0
    ? sql`AND ge.initial_conclusion IN ${sql(conclusionList)}`
    : conclusion
      ? sql`AND ge.initial_conclusion = ${conclusion}`
      : sql``

  // Short List "Final conclusion" filter. Multi-select over final_conclusion, with a
  // '(none)' sentinel meaning "not yet decided" (final_conclusion IS NULL).
  const finalConclusionList = (searchParams.get('final_conclusions') || '')
    .split(',').map(c => c.trim()).filter(Boolean)
  const finalConclusionValues = finalConclusionList.filter(c => c !== FINAL_NONE)
  const finalIncludesNone = finalConclusionList.includes(FINAL_NONE)
  const finalConclusionFilter = finalConclusionList.length === 0
    ? sql``
    : finalConclusionValues.length === 0
      ? sql`AND ge.final_conclusion IS NULL`
      : finalIncludesNone
        ? sql`AND (ge.final_conclusion IN ${sql(finalConclusionValues)} OR ge.final_conclusion IS NULL)`
        : sql`AND ge.final_conclusion IN ${sql(finalConclusionValues)}`

  const assignmentStatus = searchParams.get('assignment_status') || ''
  const assignmentFilter = assignmentStatus === 'unassigned'
    ? sql`AND ge.record_5min_assignee IS NULL AND ge.record_20min_assignee IS NULL`
    : assignmentStatus === 'assigned'
      ? sql`AND (ge.record_5min_assignee IS NOT NULL OR ge.record_20min_assignee IS NOT NULL)`
      : sql``

  const recordingFilter = searchParams.get('has_recording') === 'true'
    ? sql`AND (ge.record_5min_assignee IS NOT NULL OR ge.record_20min_assignee IS NOT NULL)`
    : sql``

  const recorder = searchParams.get('recorder') || ''
  const recorderFilter = recorder
    ? sql`AND (ge.record_5min_assignee = ${recorder} OR ge.record_20min_assignee = ${recorder})`
    : sql``

  // Record tab membership: manual bucket override OR auto by final_conclusion.
  const recordViewFilter = searchParams.get('record_view') === '1'
    ? sql`AND (ge.record_bucket IN ('5min','20min')
              OR (ge.record_bucket IS NULL AND ge.final_conclusion IN ('Insight','Priority IV')))`
    : sql``

  const batch = searchParams.get('batch') || ''
  const batchFilter = batch ? sql`AND ge.batch = ${batch}` : sql``

  return {
    pickerDate,
    evaluatorFilter,
    conclusionFilter,
    finalConclusionFilter,
    statusFilter,
    assignmentFilter,
    recordingFilter,
    recorderFilter,
    recordViewFilter,
    batchFilter,
  }
}

/** One range filter on pickerDate covers day / month / custom-range alike. */
export function rangeFilterFor(pickerDate: ReturnType<typeof pickerDateExpr>, from: string | null, to: string | null) {
  return from && to
    ? sql`AND ${pickerDate} >= ${from}::date
          AND ${pickerDate} < ${to}::date + interval '1 day'`
    : sql``
}

/** Months that have data, for the picker and for resolving month=auto. */
// Which months have data, cached briefly per (category, basis, evaluator).
//
// This read is the one thing month=auto cannot start without: the range it resolves to
// depends on the answer, so it runs BEFORE the batch that needs the range, and with the
// database ~225ms away that serialized round-trip is the single most expensive thing
// about opening a tab. Measured in a production build against the real database, it is
// worth ~550ms on the rows request and ~450ms on facets -- and they pay it in parallel,
// so it is ~500ms straight off time-to-table.
//
// A cache is the cheap way out. The answer is a list of months: it only moves when an
// import brings in a month nobody has seen, which is not something a dropdown needs to
// learn about within the minute. So the first caller per minute pays the round-trip and
// everyone else gets it free -- including, importantly, the rows request and the facets
// request of the same page load, which ask for exactly the same list.
//
// The key carries the evaluator because the list is scoped by it: an evaluator's month
// list is not the team's. It is the resolved scope string (see resolveEvaluatorScope),
// not the raw query param, so one user can never read another's entry.
//
// Nothing in the app invalidates this: four different routes insert evaluations, so a
// hook on one of them would look like a guarantee it is not. The TTL is the contract --
// a month that appears mid-minute shows up in the picker within the minute. Tests, which
// change the month list between cases with no minute in between, clear it explicitly.
const MONTHS_TTL_MS = 60_000
const monthsCache = new Map<string, { at: number; months: YearMonth[] }>()

/** Forget every cached month list. For tests, which move the clock and the data faster
 *  than the TTL was ever meant to cope with. */
export function clearAvailableMonthsCache() {
  monthsCache.clear()
}

export async function loadAvailableMonths(
  category: string,
  pickerDate: ReturnType<typeof pickerDateExpr>,
  evaluatorFilter: ReturnType<typeof buildFilters>['evaluatorFilter'],
  cacheKey?: string,
): Promise<YearMonth[]> {
  if (cacheKey) {
    const hit = monthsCache.get(cacheKey)
    if (hit && Date.now() - hit.at < MONTHS_TTL_MS) return hit.months
  }
  const rows = await sql`
    SELECT DISTINCT
      EXTRACT(YEAR FROM ${pickerDate})::int AS year,
      EXTRACT(MONTH FROM ${pickerDate})::int AS month
    FROM game_evaluations ge
    -- One statement, one sql call: 'all' is the Monthly view's every-bucket scope.
    WHERE (${category} = 'all' OR ge.category_group = ${category})
      AND ${pickerDate} IS NOT NULL
      ${evaluatorFilter}
    ORDER BY year DESC, month DESC
  `
  const months = rows as unknown as YearMonth[]
  if (cacheKey) monthsCache.set(cacheKey, { at: Date.now(), months })
  return months
}

/** The cache key for a month list: everything the query is scoped by. */
export function monthsCacheKey(category: string, basis: DateBasis, evaluator: string) {
  return `${category}|${basis}|${evaluator}`
}

// ---- Free-text search (?q=) ----
//
// The thresholds live in lib/eval-search, which the client shares.
//
// The predicate belongs on `game_info`, both halves of it. That table carries the
// trigram indexes this database already has -- idx_game_info_title_trgm and
// idx_game_info_game_id_trgm -- and Postgres can only reach them if every branch of
// the OR is a column they cover. Measured against the production database
// (2026-09-08, 71k evaluations over 625k games):
//
//   (gi.title ILIKE q OR ge.game_id ILIKE q)  -> 1275ms  parallel seq scan, 625k rows
//   (gi.title ILIKE q OR gi.game_id ILIKE q)  ->  209ms  BitmapOr of both trgm indexes
//
// `ge.game_id = gi.game_id` is the join condition, so the two forms are equivalent in
// meaning and 6x apart in cost. Searching game_id through `gi` is not a detail.
//
// The floor of three characters is the trigram size: a one- or two-character pattern
// produces no trigram, so no index can serve it and the planner falls back to scanning
// (673ms for '%me%' versus 209ms for '%mer%'). Below the floor the client keeps
// filtering the rows it already has, which costs nothing.
/** Escape LIKE metacharacters, so someone typing "100%" searches for a percent sign
 *  rather than matching every row. Bind parameters carry the backslashes literally. */
function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, c => `\\${c}`)
}

/** The active search term, or '' when there is none to act on. */
export function readSearch(searchParams: URLSearchParams): string {
  const q = (searchParams.get('q') || '').trim()
  return q.length >= SEARCH_MIN_CHARS ? q : ''
}

/** Match the term against a game's title or its store id. The row's twin counts too
 *  (migration 054): the back row of a linked pair is hidden from lists, so a term that
 *  is the back store's id must still land on the front row.
 *
 *  Written as `ge.id IN (... UNION ALL ...)` rather than one OR, for the trigram indexes
 *  above: a twin branch on game_evaluations inside the same OR as the two game_info
 *  ILIKEs stops the BitmapOr, and the planner scans all of game_info (sample DB with the
 *  prod indexes added, 2026-11-21: 2-13ms became 42-64ms; on prod's 625k games that is
 *  the 1275ms scan above). Here every ILIKE is on a game_info column, so each branch
 *  starts from an index: the row's own game by title or id, then the front row of a
 *  twin whose title or store id matches (pair_eval_id points both ways; the two stores
 *  can carry different titles). The twin branch is a BitmapOr of both trigram indexes too
 *  (sample DB with the prod indexes added inside a rolled-back transaction, 2026-11-21:
 *  '%block%' 30ms, '%Carnival Sort%' 2.4ms, same as the id-only branch within noise, no
 *  game_info scan). */
export function searchFilter(term: string) {
  if (!term) return sql``
  const contains = `%${escapeLike(term)}%`
  return sql`AND ge.id IN (
    SELECT e.id FROM game_info g JOIN game_evaluations e ON e.game_id = g.game_id
    WHERE g.title ILIKE ${contains} OR g.game_id ILIKE ${contains}
    UNION ALL
    SELECT pe.pair_eval_id FROM game_info g JOIN game_evaluations pe ON pe.game_id = g.game_id
    WHERE (g.title ILIKE ${contains} OR g.game_id ILIKE ${contains}) AND pe.pair_eval_id IS NOT NULL)`
}

/** The whole ordering for a search, in three tiers.
 *
 *  1. How well the term matches. The id you pasted, then a title that IS the term,
 *     then a title that starts with it, then the term starting any word in the title
 *     or any segment of the id, then everything that merely contains it somewhere.
 *  2. How far the game got. A decided game (see POSITIVE_FINAL_CONCLUSIONS) first,
 *     then one the evaluator shortlisted and the moderator has not ruled on, then
 *     the rest of the evaluated, then what nobody has looked at yet.
 *  3. Recency: newest evaluation, then newest assignment so that a pending game still
 *     sorts by how recent it is rather than falling in among the undated.
 *
 *  It ends on ge.id because the infinite scroll pages with OFFSET: a sort key that is
 *  not unique lets rows repeat or vanish between pages, and every key above this one
 *  has ties. Measured cost of the whole thing over the plain date ordering: +3-6%
 *  (10-80ms), on candidate sets from 1.7k to 13.6k rows. */
export function searchOrder(term: string) {
  const prefix = `${escapeLike(term)}%`
  const word = wordStartPattern(term)
  // Dropped entirely for a term that cannot start a word, rather than passed a pattern
  // that would match nothing -- see wordStartPattern.
  const wordTier = word
    ? sql`WHEN gi.title ~* ${word} OR gi.game_id ~* ${word} THEN 3`
    : sql``

  return sql`
    CASE WHEN gi.game_id = ${term}
           OR EXISTS (SELECT 1 FROM game_evaluations pe
                      WHERE pe.id = ge.pair_eval_id AND pe.game_id = ${term}) THEN 0
         WHEN lower(gi.title) = lower(${term}) THEN 1
         WHEN gi.title ILIKE ${prefix} THEN 2
         ${wordTier}
         ELSE 4 END,
    CASE WHEN ge.final_conclusion IN ${sql(POSITIVE_FINAL_CONCLUSIONS as unknown as string[])} THEN 0
         WHEN ge.initial_conclusion = 'List_Idea' THEN 1
         WHEN ge.initial_conclusion IS NOT NULL THEN 2
         ELSE 3 END,
    ge.evaluate_date DESC NULLS LAST,
    ge.assigned_date DESC NULLS LAST,
    ge.id DESC`
}
