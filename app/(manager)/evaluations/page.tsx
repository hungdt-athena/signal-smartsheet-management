'use client'
import { useState, useEffect, useCallback, useRef, useMemo, memo, Suspense } from 'react'
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useSession } from 'next-auth/react'
import { useSearchParams } from 'next/navigation'
import { StyledSelect } from '@/components/StyledSelect'
import { MultiSelect } from '@/components/MultiSelect'
import { DateFilter, dateFilterParams, monthToValue, valueToYearMonth } from '@/components/DateFilter'
import type { YearMonth } from '@/components/DateFilter'
import { useDateFilter } from '@/hooks/useDateFilter'
import { useConfig } from '@/hooks/useConfig'
import EvalDetailPanel, { weekBatches } from '@/components/EvalDetailPanel'
import { weekLabelOrder } from '@/lib/weekly-feedback'
import {
  SEARCH_MIN_CHARS, SEARCH_DEBOUNCE_MS, SEARCH_TOTAL_CAP, SEARCH_PAGE_SIZE,
} from '@/lib/eval-search'
import { Highlight } from '@/components/Highlight'
import { QuickStatsModal } from '@/components/QuickStatsModal'
import { WeeklyFeedbackTab } from '@/components/weekly-feedback/WeeklyFeedbackTab'
import { TaggingTab } from '@/components/TaggingTab'
import { BUCKETS, isBucket, prettyConclusion, type Bucket } from '@/lib/buckets'
import type { EvalDetail, EvalListItem } from '@/components/EvalDetailPanel'
import { GameAlikeChips, GameAlikeField } from '@/components/GameAlikeField'
import { TrendTagCell, type GameTrendTag } from '@/components/TrendTagCell'
import type { GameAlikeGame } from '@/components/weekly-feedback/types'
import { isManagerRole, seesWholeShortList } from '@/lib/roles'
import { saveDriveLink } from '@/lib/drive-link-client'
import { DemoLinkWarning } from '@/components/DemoLinkWarning'
import { requestLeaveUnsaved } from '@/lib/unsaved-guard'
import { saveCurrentBatch, loadCurrentBatchStart } from '@/lib/current-batch-client'
import { BatchMoveBar } from '@/components/BatchMoveBar'
import { BatchPicker, parseBatchPick, monthPick } from '@/components/ui/BatchPicker'
import { CurrentBatchMenu } from '@/components/CurrentBatchMenu'
import { ShortListExportButton } from '@/components/ShortListExportDialog'
import { batchLabelsOfMonth, monthKeyOfBatch, monthKeyLabel } from '@/lib/batch-month'
import { conclusionBadgeClass, finalConclusionStyle } from '@/lib/conclusion-badge'
import { fmtDateVN, fmtDateTimeVN } from '@/lib/format-date'
import { toast } from '@/lib/toast'
import { useUrlState, useSetUrlParams } from '@/lib/use-url-state'
import { Seg } from '@/components/ui/Seg'
import { FilterBar, FilterSpacer, ClearFilters, FilterCount } from '@/components/ui/FilterBar'
import { SearchInput } from '@/components/ui/SearchInput'
import PublisherBadges, { hasPublisherBadges } from '@/components/PublisherBadges'
import { GameCell } from '@/components/ui/GameCell'
import { GameIcon } from '@/components/ui/GameIcon'
import { StoresCell } from '@/components/ui/StoreIcons'
import type { PairStore } from '@/lib/eval-pairs'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/States'

interface Evaluation {
  id: number
  game_id: string
  category_group: string
  genre_1: string | null
  genre_2: string | null
  initial_evaluator: string | null
  final_evaluator: string | null
  assigned_date: string | null
  evaluate_date: string | null
  initial_note: string | null
  initial_conclusion: string | null
  drive_link: string | null
  imported_at: string
  title: string
  os: string
  app_link: string
  icon_url: string | null
  release_date: string | null
  publisher_name: string | null
  publisher_flag?: 'Top Publisher' | 'Potential Top Publisher' | null
  dev_tier?: number | null
  tags: GameTrendTag[] | null
  /** The row's stores, iOS first: 2 for a linked pair, 1 otherwise. */
  stores?: PairStore[]
}


// Sentinel for the Short List "Final conclusion" filter meaning "not yet
// decided" (final_conclusion IS NULL). Kept in sync with the server check.
const FINAL_CONCLUSION_NONE = '(none)'

// Final Conclusion is the moderator's triage verdict (distinct from the
// evaluator's initial_conclusion). Options are managed from the Config tab
// (see useConfig); the colours come from lib/conclusion-badge.

// Category group labels, the same words as everywhere else: Puzzle / Arcade / Simulation.
const bucketLabel = (b: string) => b.charAt(0).toUpperCase() + b.slice(1)
const BUCKET_OPTIONS = BUCKETS.map(b => ({ value: b as string, label: bucketLabel(b) }))

// The row's stores. Rows without `stores` (an older cached response) fall back to the row's own store.
function storesOf(r: { stores?: PairStore[]; os: string; game_id: string; app_link: string | null }): PairStore[] {
  if (r.stores && r.stores.length) return r.stores
  const os = (r.os || '').toLowerCase() === 'android' ? 'android' : 'ios'
  return [{ os, game_id: r.game_id, eval_id: 0, app_link: r.app_link || null, is_active: true, dead: false }]
}

// Tiny per-cell copy button. Reveals on row hover; copies the given text
// (a URL for hyperlink cells, the displayed value otherwise).
function CopyBtn({ text }: { text: string | null | undefined }) {
  const [done, setDone] = useState(false)
  if (!text) return null
  return (
    <button
      type="button"
      className={`cell-copy${done ? ' done' : ''}`}
      title="Copy to clipboard"
      aria-label="Copy to clipboard"
      onClick={e => {
        e.stopPropagation()
        navigator.clipboard.writeText(text).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 1200)
        }).catch(() => {})
      }}
    >
      {done ? (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      ) : (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      )}
    </button>
  )
}

function FinalConclusionBadge({ value }: { value: string }) {
  const s = finalConclusionStyle(value)
  return <span className="badge" style={{ background: s.bg, color: s.color }}>{value}</span>
}

interface ShortListItem {
  id: number
  game_id: string
  title: string
  icon_url: string | null
  os: string
  release_date?: string | null
  app_link: string | null
  genre_1: string | null
  genre_2: string | null
  initial_evaluator: string | null
  initial_note: string | null
  final_note: string | null
  game_alike: GameAlikeGame[] | null
  initial_conclusion: string | null
  final_conclusion: string | null
  batch: string | null
  drive_link: string | null
  publisher_name: string | null
  publisher_flag?: 'Top Publisher' | 'Potential Top Publisher' | null
  dev_tier?: number | null
  assigned_date: string | null
  evaluate_date: string | null
  category_group: string
  tags: GameTrendTag[] | null
  stores?: PairStore[]
}

// Dashed accent pill for empty editable cells ("+ Set" / "+ Add note").
const ADD_PILL: CSSProperties = {
  fontSize: 11, fontWeight: 600, color: 'var(--accent)', border: '1px dashed var(--accent-border)',
  borderRadius: 999, padding: '2px 9px', background: 'var(--accent-weak)', whiteSpace: 'nowrap', cursor: 'pointer',
}

// Truncated note text with a large floating preview on hover. The preview is
// portaled to <body> so the scrolling table container never clips it.
function NoteHover({ text, maxWidth = 240 }: { text: string; maxWidth?: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const show = () => {
    const r = ref.current?.getBoundingClientRect()
    if (r) setPos({ top: r.bottom + 6, left: Math.min(r.left, window.innerWidth - 380) })
  }
  return (
    <span
      ref={ref}
      onMouseEnter={show}
      onMouseLeave={() => setPos(null)}
      style={{ fontSize: 13, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block', maxWidth, cursor: 'inherit' }}
    >
      {text}
      {pos && createPortal(
        <div style={{
          position: 'fixed', top: pos.top, left: pos.left, zIndex: 1000, maxWidth: 360,
          background: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border)',
          borderRadius: 10, boxShadow: '0 10px 30px rgba(0,0,0,0.20)', padding: '10px 13px',
          fontSize: 14, lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        }}>{text}</div>,
        document.body
      )}
    </span>
  )
}

// Floating editor anchored under a table cell. Portaled to <body> so it is
// never clipped by the scrolling table; closes on outside click, scroll
// (outside itself), or resize. Flips above the cell when space is tight.
function CellPopover({ anchor, onClose, width = 200, children }: {
  anchor: DOMRect
  onClose: () => void
  width?: number
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const inside = (t: EventTarget | null) => !!ref.current?.contains(t as Node)
    const onDoc = (e: MouseEvent) => { if (!inside(e.target)) onClose() }
    const onScroll = (e: Event) => { if (!inside(e.target)) onClose() }
    document.addEventListener('mousedown', onDoc)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  const spaceBelow = window.innerHeight - anchor.bottom
  const flipUp = spaceBelow < 240 && anchor.top > spaceBelow
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 12))
  return createPortal(
    <div
      ref={ref}
      onClick={e => e.stopPropagation()}
      style={{
        position: 'fixed', left, width, zIndex: 3000,
        top: flipUp ? undefined : anchor.bottom + 5,
        bottom: flipUp ? window.innerHeight - anchor.top + 5 : undefined,
        background: 'var(--surface)', border: '1px solid var(--border-strong)',
        borderRadius: 9, boxShadow: 'var(--shadow-md)',
      }}
    >
      {children}
    </div>,
    document.body
  )
}

const CHECK_PATH = 'M20 6L9 17l-5-5'

function FinalConclusionCell({ item, isManager, options, onSaved }: {
  item: ShortListItem
  isManager: boolean
  options: string[]
  onSaved: (id: number, value: string) => void
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const val = item.final_conclusion

  const pick = async (v: string) => {
    setAnchor(null)
    if (!v || v === val) return
    let ok = false
    try {
      const res = await fetch('/api/evaluations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, final_conclusion: v }),
      })
      ok = res.ok
    } catch { /* reported below */ }
    if (ok) {
      onSaved(item.id, v)
      toast.success(`Final conclusion set to ${v}`)
    } else {
      toast.error("Couldn't save the final conclusion.", { label: 'Try again', run: () => pick(v) })
    }
  }

  return (
    <>
      <span
        onClick={e => { if (isManager) { e.stopPropagation(); setAnchor(e.currentTarget.getBoundingClientRect()) } }}
        title={isManager ? 'Click to set final conclusion' : undefined}
        style={{ cursor: isManager ? 'pointer' : 'default', display: 'inline-flex' }}
      >
        {val
          ? <FinalConclusionBadge value={val} />
          : isManager
            ? <span style={ADD_PILL}>+ Set</span>
            : <span style={{ fontSize: 12, color: 'var(--faint)' }}>—</span>}
      </span>
      {anchor && (
        <CellPopover anchor={anchor} onClose={() => setAnchor(null)} width={220}>
          <div style={{ padding: 4, maxHeight: 280, overflowY: 'auto' }}>
            {options.map(c => (
              <div key={c} className={'ssel-opt' + (c === val ? ' sel' : '')} onClick={() => pick(c)}>
                <span>{c}</span>
                {c === val && (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d={CHECK_PATH} />
                  </svg>
                )}
              </div>
            ))}
          </div>
        </CellPopover>
      )}
    </>
  )
}

// Demo Video cell with inline import. Games without a demo video show "+ Import";
// clicking reveals an input to paste a Drive/video link, saved via PATCH drive_link.
// Anyone who can see the row may attach a video (view is access-controlled upstream).
function DemoVideoCell({ item, onSaved }: {
  item: ShortListItem
  onSaved: (id: number, value: string | null) => void
}) {
  const [editing, setEditing] = useState(false)
  const [val, setVal] = useState(item.drive_link || '')
  const [saving, setSaving] = useState(false)

  const cancel = () => { setVal(item.drive_link || ''); setEditing(false) }

  const save = async () => {
    const v = val.trim()
    if (v === (item.drive_link || '')) { setEditing(false); return }
    setSaving(true)
    if (await saveDriveLink(item.id, v || null)) {
      onSaved(item.id, v || null)
      toast.success(v ? 'Video link saved' : 'Video link removed')
    } else {
      toast.error("Couldn't save the video link.")
    }
    setSaving(false)
    setEditing(false)
  }

  // The warning sits outside the branches so it stays mounted (and visible) after Save closes the input.
  const wrap = (content: ReactNode) => (
    <span className="demo-cell">
      {content}
      <DemoLinkWarning gameId={item.game_id} value={val} savedValue={item.drive_link} />
    </span>
  )

  if (editing) {
    return wrap(
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} onClick={e => e.stopPropagation()}>
        <input
          autoFocus
          className="input"
          style={{ fontSize: 11, padding: '3px 6px', width: 150 }}
          placeholder="Paste video link…"
          value={val}
          onChange={e => setVal(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') cancel() }}
          disabled={saving}
        />
        <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={saving} title="Save link" aria-label="Save link">✓</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={cancel} disabled={saving} title="Cancel" aria-label="Cancel">✕</button>
      </span>,
    )
  }

  if (item.drive_link) {
    return wrap(
      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
        <a href={item.drive_link} target="_blank" rel="noopener" onClick={e => e.stopPropagation()} className="drive-btn">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="23 7 16 12 23 17 23 7" /><rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
          </svg>
          Video
        </a>
        <button type="button" className="cell-copy" title="Replace video link" aria-label="Replace video link"
          onClick={e => { e.stopPropagation(); setVal(item.drive_link || ''); setEditing(true) }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
          </svg>
        </button>
        <CopyBtn text={item.drive_link} />
      </span>,
    )
  }

  return (
    <button type="button" className="btn btn-sm btn-link" onClick={e => { e.stopPropagation(); setEditing(true) }}
      title="Import a demo video link">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
      </svg>
      Import
    </button>
  )
}

// Manager-only inline Final Note. Click to reveal a textarea; save via PATCH
// final_note. Non-managers see the text read-only (no edit affordance).
function FinalNoteCell({ item, isManager, onSaved }: {
  item: ShortListItem
  isManager: boolean
  onSaved: (id: number, value: string | null) => void
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const [val, setVal] = useState(item.final_note || '')
  const [saving, setSaving] = useState(false)

  const openEdit = (e: ReactMouseEvent) => {
    e.stopPropagation()
    setVal(item.final_note || '')
    setAnchor(e.currentTarget.getBoundingClientRect())
  }
  const close = () => setAnchor(null)

  const save = async () => {
    const v = val.trim()
    if (v === (item.final_note || '')) { close(); return }
    setSaving(true)
    let ok = false
    try {
      const res = await fetch('/api/evaluations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, final_note: v || null }),
      })
      ok = res.ok
    } catch { /* reported below */ }
    setSaving(false)
    if (ok) {
      onSaved(item.id, v || null)
      toast.success('Final note saved')
      close()
    } else {
      // Keep the popover open with the text still in it, so nothing typed is lost.
      toast.error("Couldn't save the final note.")
    }
  }

  return (
    <>
      <span
        onClick={isManager ? openEdit : undefined}
        style={{ display: 'inline-flex', alignItems: 'center', maxWidth: 240, cursor: isManager ? 'pointer' : 'default' }}
      >
        {item.final_note
          ? <NoteHover text={item.final_note} maxWidth={220} />
          : isManager
            ? <span style={ADD_PILL}>+ Add note</span>
            : <span style={{ fontSize: 12, color: 'var(--faint)' }}>—</span>}
      </span>
      {anchor && (
        <CellPopover anchor={anchor} onClose={close} width={300}>
          <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <textarea
              autoFocus
              className="input"
              rows={4}
              style={{ fontSize: 13, resize: 'vertical', width: '100%', minHeight: 86, lineHeight: 1.5 }}
              placeholder="Final note…"
              value={val}
              onChange={e => setVal(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); if (e.key === 'Escape') close() }}
              disabled={saving}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 11, color: 'var(--faint)' }}>⌘/Ctrl+Enter to save</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn btn-ghost btn-sm" onClick={close} disabled={saving}>Cancel</button>
                <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}>Save</button>
              </div>
            </div>
          </div>
        </CellPopover>
      )}
    </>
  )
}

// Inline "Game Alike" editor for the Short List. Display is read-only chips;
// editable for the row owner or a manager. Clicking opens a popover with the
// full GameAlikeField (search + chips); the current chips persist when it
// closes (outside click / Done) so nothing is lost without an explicit save.
function GameAlikeCell({ item, canEdit, onSaved }: {
  item: ShortListItem
  canEdit: boolean
  onSaved: (id: number, value: GameAlikeGame[]) => void
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const [draft, setDraft] = useState<GameAlikeGame[]>(item.game_alike || [])
  const draftRef = useRef(draft)
  draftRef.current = draft
  const games = item.game_alike || []

  const open = (e: ReactMouseEvent) => {
    e.stopPropagation()
    setDraft(item.game_alike || [])
    setAnchor(e.currentTarget.getBoundingClientRect())
  }

  const commit = useCallback(() => {
    setAnchor(null)
    const next = draftRef.current
    if (JSON.stringify(next) === JSON.stringify(item.game_alike || [])) return
    fetch('/api/evaluations', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: item.id, game_alike: next }),
    }).then(res => res.ok, () => false).then(ok => {
      if (ok) { onSaved(item.id, next); toast.success('Game alike saved') }
      else toast.error("Couldn't save game alike.")
    })
  }, [item.id, item.game_alike, onSaved])

  return (
    <>
      <span
        onClick={canEdit ? open : undefined}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: canEdit ? 'pointer' : 'default', maxWidth: '100%' }}
      >
        {games.length
          ? <GameAlikeChips value={games} />
          : canEdit
            ? <span style={ADD_PILL}>+ Add</span>
            : <span style={{ fontSize: 12, color: 'var(--faint)' }}>—</span>}
        {canEdit && games.length > 0 && (
          <button type="button" className="cell-copy" title="Edit game alike" aria-label="Edit game alike" onClick={open} style={{ flexShrink: 0 }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </button>
        )}
      </span>
      {anchor && (
        <CellPopover anchor={anchor} onClose={commit} width={340}>
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>Game Alike</span>
            <GameAlikeField value={draft} onChange={setDraft} />
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={commit}>Done</button>
            </div>
          </div>
        </CellPopover>
      )}
    </>
  )
}

// Games per batch x final conclusion x category, as the rows endpoint counts them
// (breakdown=1). The stat cards are sums over these, so a card keeps its number while it
// is the one selected.
interface BreakdownRow { batch: string | null; final_conclusion: string; category_group: string; n: number }

// What the Monthly view lists: the two calls that put a game into Record.
const MONTHLY_FINALS = ['Insight', 'Priority IV']

const sumN = (rows: BreakdownRow[]) => rows.reduce((a, r) => a + r.n, 0)
const fmtN = (n: number) => n.toLocaleString('en-US')
// This month's key in the team's timezone (UTC+7), for a Monthly view with no batch to start from.
function vnMonthKey() {
  const now = new Date(Date.now() + 7 * 3600 * 1000)
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
}

// The same colours as the Final Conclusion chip in the table, so a card and the rows it lists
// read as one thing.
const toneOf = (c: string) => MONTHLY_FINALS.includes(c) ? finalConclusionStyle(c).bg : 'var(--muted)'

function StatCard({ label, current, value, pair, tone, bar, on, onClick }: {
  label: string; current?: boolean; value: string
  pair?: { n: string; label: string; color: string }[]
  tone?: string
  // Segments of the bar, as a share of the card; the bar's length itself is `bar.fill` of the track.
  bar?: { fill: number; parts: { color: string; pct: number }[] }
  on: boolean; onClick: () => void
}) {
  return (
    <button type="button" className={'sl-stat' + (on ? ' on' : '')} aria-pressed={on} onClick={onClick}>
      <span className="top">
        <span className="k">{tone && <i className="dot" style={{ background: tone }} />}{label}{current && <span className="cur">current</span>}</span>
        <span className="v">{value}</span>
      </span>
      {pair && (
        <span className="pair">
          {pair.map(p => <span key={p.label} className="chip" style={{ background: p.color }}><b>{p.n}</b>{p.label}</span>)}
        </span>
      )}
      {bar && (
        <span className="bar" aria-hidden="true">
          <span className="fill" style={{ width: `${bar.fill}%` }}>
            {bar.parts.map((s, i) => <i key={i} style={{ background: s.color, width: `${s.pct}%` }} />)}
          </span>
        </span>
      )}
    </button>
  )
}

function ShortListEvalTab() {
  const { data: session, status } = useSession()
  const role = session?.user?.role
  const userName = session?.user?.name || ''
  const isManager = isManagerRole(role)
  // Managers and Report owners see every evaluator's Short List games (the server checks it too).
  const seesAll = seesWholeShortList(role, session?.user?.additionalRole)
  const { final_conclusion: finalConclusionOptions } = useConfig()

  const [data, setData] = useState<ShortListItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [availableEvaluators, setAvailableEvaluators] = useState<string[]>([])

  // The view and the filters live in the URL, so reload, Back and a shared link open the
  // same list. The date range is the exception: useDateFilter resolves month=auto with the
  // server and suppresses its own refetches, which is not safe to drive from the URL.
  //
  // Short List (view=batch, the default) reviews one batch; Monthly lists the Insight /
  // Priority IV games of every batch of one month. Same table, same row handlers -- only
  // the scope changes.
  const setUrl = useSetUrlParams()
  const [viewParam] = useUrlState('view', 'batch')
  const view: 'shortlist' | 'monthly' = viewParam === 'monthly' ? 'monthly' : 'shortlist'
  // bucket: the category group. Absent = All, in both views; a shared link names one group.
  const [categoryParam, setFilterCategory] = useUrlState('bucket', 'all')
  const filterCategory = isBucket(categoryParam) ? categoryParam : 'all'
  // batch: absent = the default batch (Short List) or the whole month (Monthly); 'all' = All
  // batches, written out so a shared "All batches" link is not turned into the current batch.
  const [batchParam, setBatchParam] = useUrlState('batch', '')
  const [monthParam] = useUrlState('month', '')
  const [evParam, setFilterEvaluator] = useUrlState('ev', '')
  // Only managers and Report owners have the evaluator filter; the server locks everyone
  // else to their own rows.
  const filterEvaluator = seesAll ? evParam : ''
  // final: the Final conclusions pick, comma-joined ('' = all). Each item is a conclusion,
  // '(none)' (not set) or 'other' (every conclusion but Insight and Priority IV).
  const [finalParam, setFinalParam] = useUrlState('final', '')
  const finalPicks = finalParam ? finalParam.split(',').filter(Boolean) : []
  const setFinalPicks = (v: string[]) => setFinalParam(v.join(','))

  const [breakdown, setBreakdown] = useState<BreakdownRow[] | null>(null)
  const shortListScope = useRef<{ category: string; batch: string; final: string } | null>(null)
  // The batch the server says to open on: set once, from the first facets response.
  const [defaultBatch, setDefaultBatch] = useState('')
  // A picker value: '' (all), a batch label, or `month:YYYY-MM` (every batch of a month,
  // Short List only -- Monthly is already one month, so a month pick there means all).
  const pickedBatch = batchParam === 'all' ? '' : batchParam || (view === 'shortlist' ? defaultBatch : '')
  const filterBatch = view === 'monthly' && parseBatchPick(pickedBatch).month ? '' : pickedBatch
  const batchPick = parseBatchPick(filterBatch)
  // Search over title + store id across EVERY category group and batch (a game's id does
  // not say which group it sits in). While live it overrides the narrowing filters, as on
  // the Evaluate tab; clearing the box brings the untouched filters back.
  const [slSearch, setSlSearch] = useState('')
  const [slDebounced, setSlDebounced] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setSlDebounced(slSearch), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [slSearch])
  const [topPub, setTopPub] = useState(false)
  const slSearching = slDebounced.trim().length >= SEARCH_MIN_CHARS
  const slQuery = slSearching ? slDebounced.trim() : ''
  // The batch labels the pick covers, or null for all batches.
  const pickedLabels = batchPick.month ? batchLabelsOfMonth(batchPick.month) : batchPick.batch ? [batchPick.batch] : null
  const setFilterBatch = (v: string) => {
    if (view === 'monthly') setBatchParam(v)
    else setBatchParam(v === defaultBatch ? '' : v || 'all')
  }
  const [currentBatch, setCurrentBatch] = useState<string | null>(null)
  // The moment the current batch starts (batches.starts_at, Vietnam time). The Report
  // places games that carry no label by it, so a manager can see and change it where the
  // batch is set.
  const [currentBatchStart, setCurrentBatchStart] = useState<string | null>(null)
  // Last value the server confirmed (loaded, or a save that succeeded), and a counter of
  // current-batch saves. Two quick changes can settle out of order: a failure restores the
  // confirmed value (not the one before THIS change) and only the newest request may complain.
  const confirmedBatchRef = useRef<string | null>(null)
  const batchSaveSeqRef = useRef(0)
  const [availableBatches, setAvailableBatches] = useState<string[]>([])
  const monthKey = monthParam || (view === 'monthly' ? (monthKeyOfBatch(currentBatch) ?? vnMonthKey()) : '')

  // Initial conclusion is fixed: List_Idea is what Short List is; Monthly takes any.
  const conclusionsParam = view === 'monthly' ? '' : 'List_Idea'
  const otherFinals = finalConclusionOptions.filter(c => !MONTHLY_FINALS.includes(c))
  // As a joined string, so the fetch callbacks keep their identity between renders.
  const monthlyPicks = finalPicks.filter(c => MONTHLY_FINALS.includes(c))
  const finalsParam = view === 'monthly'
    ? (monthlyPicks.length ? monthlyPicks : MONTHLY_FINALS).join(',')
    : Array.from(new Set(finalPicks.flatMap(c => c === 'other' ? otherFinals : [c]))).join(',')

  // Short List is organised by batch, so the date filter defaults to all-time
  // (evaluated basis) rather than the current month — the month would fight the
  // batch slicing and hide games evaluated in other months of the same batch.
  const df = useDateFilter('evaluated', false)
  // Default to newest-first so the most recently evaluated games surface on top.
  const [sortAsc, setSortAsc] = useState(false)
  const fetchSeqRef = useRef(0)
  // Once the server reports the team's current batch, default the batch filter to
  // it — but only the first time, so a later manual "All batches" choice sticks.
  const batchDefaultedRef = useRef(false)
  const [detailGameId, setDetailGameId] = useState<string | null>(null)
  // Bulk batch move (managers). The checkbox column stays hidden until Select is pressed.
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())
  const exitSelectMode = () => { setSelectMode(false); setSelectedIds(new Set()) }
  // Select mode is a manager tool. If the role drops mid-session the checkboxes, toolbar
  // and bar go with it, and the mode is reset so it does not come back by itself.
  // A role is only known to have dropped when the session is authenticated and says so:
  // next-auth refetches the session on window focus and `data` is null for a moment when
  // that fails. While the role is unknown the controls hide, but the selection is kept.
  const selecting = isManager && selectMode
  const roleDropped = status === 'authenticated' && !!session?.user && !isManager
  useEffect(() => {
    if (roleDropped) { setSelectMode(false); setSelectedIds(new Set()) }
  }, [roleDropped])
  const toggleSelected = (id: number) => setSelectedIds(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })

  // The filter params both fetches share. Kept in one place so the rows request and
  // the facets request can never disagree about what is being looked at.
  const scopeParams = useCallback(() => {
    const params = new URLSearchParams({ category: filterCategory })
    if (conclusionsParam) params.set('conclusions', conclusionsParam)
    if (finalsParam) params.set('final_conclusions', finalsParam)
    // Evaluators are locked to their own rows -- by the server, from the session, which
    // ignores this param for them. Sending it added nothing but a dependency on
    // useSession() having resolved, which duplicated both first-load requests the moment
    // it did. Managers still send whatever they picked.
    if (filterEvaluator) params.set('evaluator', filterEvaluator)
    // Monthly is sliced by batch label. The date picker still narrows it (all time by
    // default), but it never decides which month you are looking at.
    if (view === 'monthly' && monthKey) params.set('batch_month', monthKey)
    for (const [k, v] of Object.entries(dateFilterParams(df.value, df.autoMonth))) params.set(k, v)
    return params
  }, [filterCategory, conclusionsParam, finalsParam, filterEvaluator, df.value, df.autoMonth, view, monthKey])

  // Dropdown contents. Deliberately NOT dependent on batch or sort: `available_batches`
  // and `default_batch` ignore the batch filter by design, and nothing here depends on
  // sort order -- so switching batch (the most common action on this tab) no longer
  // re-runs any of these table-wide scans.
  const fetchFacets = useCallback(async () => {
    try {
      const res = await fetch(`/api/evaluations/facets?${scopeParams()}`)
      const json = await res.json()
      if (json.available_months) df.setAvailableMonths(json.available_months)
      if (json.available_evaluators) setAvailableEvaluators(json.available_evaluators)
      if (json.available_batches) setAvailableBatches(json.available_batches)
      if (json.current_batch !== undefined) {
        setCurrentBatch(json.current_batch)
        confirmedBatchRef.current = json.current_batch
        if (json.current_batch) loadCurrentBatchStart().then(setCurrentBatchStart)
        if (!batchDefaultedRef.current) {
          batchDefaultedRef.current = true
          // Pre-select the team's current batch, but fall back to the most recent
          // batch with games (server-resolved default_batch) when current is empty.
          // A batch already in the URL wins: it is what the link was shared for.
          const def = json.default_batch !== undefined ? json.default_batch : json.current_batch
          if (def) setDefaultBatch(def)
        }
      }
    } catch { /* the dropdowns keep what they had */ }
  }, [scopeParams])

  const fetchData = useCallback(async () => {
    const seq = ++fetchSeqRef.current
    setLoading(true)
    try {
      const params = slQuery ? new URLSearchParams({ category: 'all', q: slQuery, scope: 'keep' }) : scopeParams()
      // Search spans every category group and batch but keeps the tab's own scope
      // (List_Idea on Short List, the final conclusions on Monthly). Dropping it leaked
      // Bypass/Skip rows into the list.
      if (slQuery) {
        if (conclusionsParam) params.set('conclusions', conclusionsParam)
        if (finalsParam) params.set('final_conclusions', finalsParam)
      }
      if (topPub && !slQuery) params.set('top_pub', '1')
      params.set('limit', slQuery ? String(SEARCH_PAGE_SIZE) : '500')
      params.set('sort', sortAsc ? 'asc' : 'desc')
      // Dropdowns come from /facets now; this request only pays for its own rows.
      params.set('meta', '0')
      // Counts for the stat cards ride along with the rows: one request, one round trip.
      if (!slQuery) params.set('breakdown', '1')
      // Filter batch server-side: doing it client-side over the 500-row page meant
      // batch rows outside the loaded window vanished (and the count flipped with
      // sort direction). Let the DB filter before LIMIT instead.
      // A month pick sends batch_month: the API keeps W1..W4 of that month.
      if (slQuery) { /* a search looks at every batch */ }
      else if (batchPick.batch) params.set('batch', batchPick.batch)
      else if (batchPick.month) params.set('batch_month', batchPick.month)
      const res = await fetch(`/api/evaluations?${params}`)
      if (!res.ok) throw new Error(String(res.status))
      const json = await res.json()
      if (seq !== fetchSeqRef.current) return
      setLoadFailed(false)
      setData(json.data || [])
      setTotal(json.total || 0)
      if (json.breakdown) setBreakdown(json.breakdown)
      if (df.autoMonth && json.applied_month !== undefined) {
        const ap = json.applied_month as YearMonth | null
        // Suppress the redundant refetch after resolving month=auto. The batch default
        // no longer lands in this response (it comes from /facets, on its own effect),
        // so unlike before there is no batch-narrowed refetch for a blanket suppress to
        // swallow.
        df.suppressFetchRef.current = true
        df.suppressFacetsRef.current = true
        df.setAutoMonth(false)
        df.setValue(v => ap ? monthToValue(ap, v.basis) : { ...v, from: null, to: null })
      }
    } catch {
      // A failed load is shown as a failure with a retry, never as an empty list.
      if (seq === fetchSeqRef.current) setLoadFailed(true)
    }
    if (seq === fetchSeqRef.current) setLoading(false)
  }, [scopeParams, batchPick.batch, batchPick.month, sortAsc, df.autoMonth, slQuery, topPub, conclusionsParam, finalsParam])

  useEffect(() => {
    if (df.suppressFacetsRef.current) { df.suppressFacetsRef.current = false; return }
    fetchFacets()
  }, [fetchFacets, df.suppressFacetsRef])

  useEffect(() => {
    if (df.suppressFetchRef.current) { df.suppressFetchRef.current = false; return }
    fetchData()
  }, [fetchData])

  // A move must only ever cover rows the manager can see. Any change to what is listed
  // (category, any filter, the date range) drops the selection.
  useEffect(() => {
    setSelectedIds(new Set())
  }, [filterCategory, conclusionsParam, finalsParam, filterEvaluator, filterBatch, df.value, view, monthKey])

  // The card counts do not depend on batch or final conclusion, but they do on everything
  // else. Until the matching response lands show a dash, not the previous scope's numbers.
  useEffect(() => {
    setBreakdown(null)
  }, [filterCategory, conclusionsParam, filterEvaluator, df.value, view, monthKey])

  const handleFinalConclusionSaved = (id: number, value: string) => {
    setData(prev => prev.map(d => d.id === id ? { ...d, final_conclusion: value } : d))
  }

  const handleDriveLinkSaved = (id: number, value: string | null) => {
    setData(prev => prev.map(d => d.id === id ? { ...d, drive_link: value } : d))
  }

  const handleFinalNoteSaved = (id: number, value: string | null) => {
    setData(prev => prev.map(d => d.id === id ? { ...d, final_note: value } : d))
  }

  const handleGameAlikeSaved = (id: number, value: GameAlikeGame[]) => {
    setData(prev => prev.map(d => d.id === id ? { ...d, game_alike: value } : d))
  }

  // Batch options come from the batches actually present (server-provided,
  // date-range-independent) so all-time batches are selectable regardless of the
  // month picker. Newest-first via the batch label order.
  const batchOptions = [...availableBatches].sort((a, b) => weekLabelOrder(b) - weekLabelOrder(a))
  // A fallback-defaulted batch may not be in the present-batch list yet (e.g. a
  // fresh week with no games) — surface it so the dropdown reflects the selection.
  if (batchPick.batch && !batchOptions.includes(batchPick.batch)) batchOptions.unshift(batchPick.batch)

  // Manager control: set the team's current batch. Offer this + next calendar
  // month's weeks so W4→W1-next-month rollover (after the 28th) is one click.
  // The batch is global: a failed save must not leave this manager believing the whole
  // system changed, so the picker goes back to what it was and says so.
  const handleCurrentBatchChange = async (v: string) => {
    const seq = ++batchSaveSeqRef.current
    setCurrentBatch(v || null)
    const ok = await saveCurrentBatch(v || null)
    const latest = seq === batchSaveSeqRef.current
    if (ok) {
      confirmedBatchRef.current = v || null
      if (latest) {
        toast.success(v ? `Current batch set to ${v}` : 'Current batch cleared')
        setCurrentBatchStart(v ? await loadCurrentBatchStart() : null)
      }
      return
    }
    // An older request failing after a newer one was sent says nothing about the picker.
    if (!latest) return
    setCurrentBatch(confirmedBatchRef.current)
    toast.error("Couldn't save the batch. Try again.")
  }
  const handleCurrentBatchStartChange = async (at: string) => {
    if (!currentBatch || !at) return
    const before = currentBatchStart
    setCurrentBatchStart(at)
    const ok = await saveCurrentBatch(currentBatch, at)
    if (ok) { toast.success('Batch start saved'); return }
    // e.g. another batch already starts at that time: show what the server still has.
    setCurrentBatchStart(before)
    toast.error("Couldn't save the batch. Try again.")
  }
  const currentBatchOptions = (() => {
    const now = new Date()
    const y = now.getFullYear(), m = now.getMonth() + 1
    const nextY = m === 12 ? y + 1 : y
    const nextM = m === 12 ? 1 : m + 1
    const opts = [...weekBatches(y, m), ...weekBatches(nextY, nextM)]
    if (currentBatch && !opts.includes(currentBatch)) opts.unshift(currentBatch)
    return opts
  })()
  // What a move covers: only rows still on screen. After a reload the selection can hold ids
  // that are no longer listed; the bar is driven by this list, never by the raw id set.
  const selectedGames = data.filter(d => selectedIds.has(d.id)).map(d => ({
    id: d.id, final_conclusion: d.final_conclusion, batch: d.batch, evaluate_date: d.evaluate_date,
    title: d.title, icon_url: d.icon_url,
  }))
  // Move targets: the batches near today PLUS every batch that already has games, newest
  // first. Without the second part a wrong move across a month boundary (e.g. out of
  // "W4 Sep" on Oct 1) could not be moved back.
  const moveTargetOptions = Array.from(new Set([...currentBatchOptions, ...batchOptions]))
    .sort((a, b) => weekLabelOrder(b) - weekLabelOrder(a))

  // Months that have games to list: from the batch labels the facets report, plus the
  // one being viewed so the select never shows a blank.
  const monthOptions = (() => {
    const keys = new Set<string>()
    for (const b of availableBatches) { const k = monthKeyOfBatch(b); if (k) keys.add(k) }
    if (monthKey) keys.add(monthKey)
    return Array.from(keys).sort().reverse()
  })()

  // Switching view swaps the whole scope, in one URL change. Short List's own filters are
  // parked and put back, so a round trip to Monthly does not cost the manager their batch
  // and category.
  const switchView = (next: 'shortlist' | 'monthly') => {
    if (next === view) return
    exitSelectMode()
    if (next === 'monthly') {
      shortListScope.current = { category: filterCategory, batch: batchParam, final: finalParam }
      setUrl({ view: 'monthly', bucket: null, batch: null, final: null, month: monthKeyOfBatch(currentBatch) ?? vnMonthKey() })
    } else {
      const s = shortListScope.current
      setUrl({
        view: null, month: null,
        bucket: s && s.category !== 'all' ? s.category : null,
        batch: s?.batch || null, final: s?.final || null,
      })
    }
  }

  const categoryChoices = [{ value: 'all', label: 'All' }, ...BUCKET_OPTIONS]

  // Clear filters resets the narrowing filters. The category group is the scope and the
  // date range is component state (see above), so neither is touched.
  const filtersOn = (view === 'monthly' ? !!batchParam : batchParam !== '' && filterBatch !== defaultBatch)
    || !!filterEvaluator || !!finalParam || topPub
  const clearFilters = () => { setTopPub(false); setUrl({ batch: null, ev: null, final: null }) }

  // ---- Stat cards: the filter on final conclusion (Short List) or on batch (Monthly) ----
  const statCards = (() => {
    const loaded = breakdown !== null
    const rows = breakdown || []
    if (view === 'monthly') {
      // Cards follow the Final conclusion filter: pick only Insight and only Insight is counted.
      const shown = finalsParam.split(',')
      const inMonth = rows.filter(r => shown.includes(r.final_conclusion))
      const monthLabels = batchLabelsOfMonth(monthKey)
      const biggest = Math.max(0, ...monthLabels.map(b => sumN(inMonth.filter(r => r.batch === b))))
      const mk = (key: string, label: string, scope: BreakdownRow[], isCurrent: boolean) => {
        const ins = shown.includes('Insight') ? sumN(scope.filter(r => r.final_conclusion === 'Insight')) : 0
        const p4 = shown.includes('Priority IV') ? sumN(scope.filter(r => r.final_conclusion === 'Priority IV')) : 0
        const n = ins + p4
        const isMonth = key === ''
        const pair = [
          ...(shown.includes('Insight') ? [{ n: fmtN(ins), label: 'Insight', color: toneOf('Insight') }] : []),
          ...(shown.includes('Priority IV') ? [{ n: fmtN(p4), label: 'Priority IV', color: toneOf('Priority IV') }] : []),
        ]
        // Batch bars share one scale (the biggest batch), so W1..W4 can be compared by eye;
        // the month card is the whole track.
        const fill = isMonth ? 100 : (biggest ? (n / biggest) * 100 : 0)
        return (
          <StatCard key={key || 'month'} label={label} current={isCurrent}
            value={loaded ? fmtN(n) : '–'} pair={loaded ? pair : undefined}
            bar={loaded ? { fill, parts: [{ color: toneOf('Insight'), pct: n ? (ins / n) * 100 : 0 }, { color: toneOf('Priority IV'), pct: n ? (p4 / n) * 100 : 0 }] } : undefined}
            on={filterBatch === key}
            onClick={() => setFilterBatch(isMonth || filterBatch === key ? '' : key)} />
        )
      }
      return [
        mk('', monthKey ? monthKeyLabel(monthKey) : 'Month', inMonth, false),
        ...monthLabels.map(b => mk(b, b.split(' ')[0], inMonth.filter(r => r.batch === b), b === currentBatch)),
      ]
    }
    const scope = pickedLabels ? rows.filter(r => r.batch !== null && pickedLabels.includes(r.batch)) : rows
    const all = sumN(scope)
    const none = sumN(scope.filter(r => r.final_conclusion === FINAL_CONCLUSION_NONE))
    const ins = sumN(scope.filter(r => r.final_conclusion === 'Insight'))
    const p4 = sumN(scope.filter(r => r.final_conclusion === 'Priority IV'))
    const other = all - none - ins - p4
    // The card that matches the Final conclusions menu, if any (only a single pick has one).
    const active = finalPicks.length === 0 ? 'all'
      : finalPicks.length > 1 ? ''
      : finalPicks[0] === FINAL_CONCLUSION_NONE ? 'none' : finalPicks[0]
    const mk = (key: string, label: string, n: number, tone: string, param: string) => (
      <StatCard key={key} label={label} value={loaded ? fmtN(n) : '–'} tone={tone}
        bar={loaded ? { fill: 100, parts: [{ color: tone, pct: all ? (n / all) * 100 : 0 }] } : undefined}
        on={active === key} onClick={() => setFinalParam(key === 'all' || active === key ? '' : param)} />
    )
    return [
      mk('all', 'All', all, 'var(--accent)', ''),
      mk('none', 'Not set', none, 'var(--faint)', FINAL_CONCLUSION_NONE),
      mk('Insight', 'Insight', ins, toneOf('Insight'), 'Insight'),
      mk('Priority IV', 'Priority IV', p4, toneOf('Priority IV'), 'Priority IV'),
      mk('other', 'Other', other, 'var(--muted)', 'other'),
    ]
  })()

  const detailCategory = data.find(d => d.game_id === detailGameId)?.category_group
    ?? (filterCategory === 'all' ? undefined : filterCategory)
  // One placeholder per real column: Select mode adds a checkbox column first.
  const skeletonWidths = selecting ? [16, 30, 240, 70, 60, 200, 110, 200, 150, 140] : [30, 240, 70, 60, 200, 110, 200, 150, 140]
  const colCount = skeletonWidths.length

  return (
    <div className="page ev-page">
      <PageHeader
        title="Short List"
        sub={view === 'monthly' ? 'Insight and Priority IV games of one month.' : 'Give List Idea games a final conclusion.'}
        actions={<>
          <Seg ariaLabel="View" value={view} onChange={switchView}
            options={[{ value: 'shortlist', label: 'Batch' }, { value: 'monthly', label: 'Monthly' }]} />
          {isManager && (
            <CurrentBatchMenu value={currentBatch} options={currentBatchOptions} startsAt={currentBatchStart}
              onChange={handleCurrentBatchChange} onStartChange={handleCurrentBatchStartChange} />
          )}
          <ShortListExportButton role={role} additionalRole={session?.user?.additionalRole} defaultPick={view === 'monthly' ? (monthKey ? monthPick(monthKey) : '') : pickedBatch} />
        </>}
      />

      <div className="sl-stats">{statCards}</div>

      <div className="filter-stack">
      <FilterBar className="ev-filters">
        <Seg ariaLabel="Category group" value={filterCategory} onChange={setFilterCategory} options={categoryChoices} />

        {view === 'monthly' ? (
          <StyledSelect
            value={monthKey}
            onChange={k => setUrl({ month: k, batch: null })}
            placeholder="Month"
            ariaLabel="Month"
            style={{ width: 130 }}
            options={monthOptions.map(k => ({ value: k, label: monthKeyLabel(k) }))}
          />
        ) : (
          <BatchPicker
            value={filterBatch}
            onChange={setFilterBatch}
            batches={batchOptions}
            current={currentBatch}
            allowAll
            allowMonth
            // Tinted only away from the batch the page opened on, as before.
            filter={filterBatch !== defaultBatch}
            ariaLabel="Batch"
            width={160}
          />
        )}
        <DateFilter value={df.value}
          onChange={v => { df.setAutoMonth(false); df.setValue(v) }} />

        <SearchInput value={slSearch} onChange={setSlSearch} placeholder="Search title or game id (all groups)" />
      </FilterBar>

      <FilterBar className="ev-filters">
        {seesAll && (
          <StyledSelect
            value={filterEvaluator}
            onChange={setFilterEvaluator}
            placeholder="All evaluators"
            ariaLabel="Evaluator"
            filter
            style={{ width: 150 }}
            options={[{ value: '', label: 'All evaluators' }, ...availableEvaluators.map(e => ({ value: e, label: e }))]}
          />
        )}

        {view === 'monthly' ? (
          // All = both calls that put a game into Record; Monthly never lists any other.
          <MultiSelect
            value={monthlyPicks}
            onChange={setFinalPicks}
            clearLabel="All final conclusions"
            ariaLabel="Final conclusion"
            filter
            style={{ width: 190 }}
            options={MONTHLY_FINALS.map(c => ({ value: c, label: c }))}
          />
        ) : (
          // The initial conclusion is fixed to List_Idea here (that is what Short List is);
          // the stat cards above are shortcuts into this same filter.
          <MultiSelect
            value={finalPicks}
            onChange={setFinalPicks}
            clearLabel="All final conclusions"
            ariaLabel="Final conclusion"
            filter
            style={{ width: 190 }}
            options={[
              { value: FINAL_CONCLUSION_NONE, label: 'Not set' },
              ...finalConclusionOptions.map(c => ({ value: c, label: c })),
              { value: 'other', label: 'Other (all except Insight, Priority IV)' },
            ]}
          />
        )}

        <TopPubCheck checked={topPub} onChange={setTopPub} disabled={slSearching} />

        <FilterSpacer />
        <ClearFilters visible={filtersOn} onClear={clearFilters} />
        <FilterCount loading={loading} shown={data.length} total={total} />
        <button
          type="button"
          className="btn btn-sm"
          title={sortAsc ? 'Sorted oldest first — click to sort newest first' : 'Sorted newest first — click to sort oldest first'}
          onClick={() => setSortAsc(v => !v)}>
          <SortIcon asc={sortAsc} />
          {sortAsc ? 'Oldest first' : 'Newest first'}
        </button>
        {isManager && (selecting
          ? <button type="button" className="btn btn-sm" onClick={exitSelectMode}>Cancel</button>
          : <button type="button" className="btn btn-sm" onClick={() => setSelectMode(true)}>Select</button>)}
      </FilterBar>
      </div>

      <div className="card ev-table-card">
        <div className="tbl-wrap ev-table-scroll">
          <table className="tbl tbl-sticky">
            <thead>
              <tr>
                {selecting && (
                  <th style={{ width: 34 }}>
                    <input type="checkbox" aria-label="Select all shown"
                      checked={data.length > 0 && data.every(d => selectedIds.has(d.id))}
                      onChange={e => setSelectedIds(e.target.checked ? new Set(data.map(d => d.id)) : new Set())} />
                  </th>
                )}
                <th style={{ width: 36 }}>#</th>
                <th style={{ width: 280 }}>Game</th>
                <th style={{ width: 80 }}>Stores</th>
                <th style={{ width: 90 }}>Demo Video</th>
                <th style={{ width: 220 }}>Initial Note</th>
                <th style={{ width: 150 }}>Final Conclusion</th>
                <th style={{ width: 220 }}>Final Note</th>
                <th style={{ width: 170 }}>Tagging</th>
                <th>Game Alike</th>
              </tr>
            </thead>
            <tbody>
              {loadFailed && !loading && (
                <tr><td colSpan={colCount}><ErrorState onRetry={fetchData}>Could not load the games.</ErrorState></td></tr>
              )}
              {!loadFailed && data.length === 0 && !loading && (
                <tr><td colSpan={colCount}>
                  <EmptyState action={filtersOn ? { label: 'Clear filters', onClick: clearFilters } : undefined}>
                    {filtersOn ? 'No games match these filters.' : 'No games found.'}
                  </EmptyState>
                </td></tr>
              )}
              {loading && data.length === 0 && <SkeletonRows widths={skeletonWidths} />}
              {!loadFailed && data.map((item, idx) => (
                <tr key={item.id} className={`tbl-row-premium${item.game_id === detailGameId ? ' tbl-row-active' : ''}`} style={{ cursor: 'pointer' }}
                  onClick={() => setDetailGameId(item.game_id)}>
                  {selecting && (
                    <td onClick={e => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Select ${item.title}`}
                        checked={selectedIds.has(item.id)}
                        onChange={() => toggleSelected(item.id)} />
                    </td>
                  )}
                  <td className="num" style={{ color: 'var(--faint)', fontSize: 12 }}>{idx + 1}</td>
                  <td>
                    <div className="slg">
                      <GameIcon src={item.icon_url} hideMark size={40} />
                      {(view === 'monthly' || slSearching) && (
                      <span className="badge neutral slg-corner">{bucketLabel(item.category_group)}</span>
                    )}
                    <div className="slg-text">
                        <div className="slg-title">
                          <span className="cell-name" title={item.title}>{item.title}</span>
                          <CopyBtn text={item.title} />
                        </div>
                        {(item.batch || item.initial_evaluator || hasPublisherBadges(item)) && (
                          <div className="slg-chips">
                            {item.batch && <span className="badge info">{item.batch}</span>}
                            {item.initial_evaluator && <span className="badge neutral">{item.initial_evaluator}</span>}
                                                        <PublisherBadges data={item} />
                          </div>
                        )}
                        {(item.publisher_name || item.release_date) && (
                          <div className="slg-meta" title={[item.publisher_name, item.release_date ? fmtDateVN(item.release_date) : null].filter(Boolean).join(' · ')}>
                            {/* Date first: a long publisher is cut with "..." at the line's end, never leaving a gap before the date. */}
                            {item.release_date && <span className="slg-date" style={item.publisher_name ? undefined : { marginRight: 0 }}>{fmtDateVN(item.release_date)}{item.publisher_name ? ' ·' : ''}</span>}
                            {item.publisher_name && <span className="slg-pub">{item.publisher_name}</span>}
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td>
                    <StoresCell stores={storesOf(item)} asLinks />
                  </td>
                  <td onClick={e => e.stopPropagation()}>
                    <DemoVideoCell item={item} onSaved={handleDriveLinkSaved} />
                  </td>
                  <td>
                    {item.initial_note ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', maxWidth: 260 }}>
                        <NoteHover text={item.initial_note} maxWidth={240} />
                        <CopyBtn text={item.initial_note} />
                      </span>
                    ) : <span style={{ fontSize: 12, color: 'var(--faint)' }}>—</span>}
                  </td>
                  <td onClick={e => e.stopPropagation()}>
                    <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                      <FinalConclusionCell item={item} isManager={isManager} options={finalConclusionOptions} onSaved={handleFinalConclusionSaved} />
                      <CopyBtn text={item.final_conclusion} />
                    </span>
                  </td>
                  <td onClick={e => e.stopPropagation()}>
                    <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                      <FinalNoteCell item={item} isManager={isManager} onSaved={handleFinalNoteSaved} />
                      <CopyBtn text={item.final_note} />
                    </span>
                  </td>
                  <td>
                    <TrendTagCell tags={item.tags} maxWidth={160} />
                  </td>
                  <td onClick={e => e.stopPropagation()}>
                    <GameAlikeCell
                      item={item}
                      canEdit={isManager || (!!item.initial_evaluator && item.initial_evaluator.toLowerCase() === userName.toLowerCase())}
                      onSaved={handleGameAlikeSaved}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {selecting && selectedGames.length > 0 && (
        <BatchMoveBar
          selected={selectedGames}
          batchOptions={moveTargetOptions}
          current={currentBatch}
          onCancel={exitSelectMode}
          onMoved={() => { exitSelectMode(); fetchData(); fetchFacets() }}
        />
      )}

      {detailGameId && (
        <div className="eval-modal-backdrop" onClick={() => requestLeaveUnsaved(() => setDetailGameId(null))}>
          <div className="eval-modal-container" onClick={e => e.stopPropagation()}
            style={{ padding: '20px 24px 24px' }}>
            <EvalDetailPanel
              logContext="shortlist"
              initialGameId={detailGameId}
              gameList={data.map(d => ({ game_id: d.game_id, title: d.title }))}
              category={detailCategory}
              role={role}
              userName={userName}
              hideRecordSections
              showFinalConclusion
              onClose={() => setDetailGameId(null)}
              onNavigate={setDetailGameId}
              onSaved={fetchData}
            />
          </div>
        </div>
      )}
    </div>
  )
}

// The arrow on a sort button: up = oldest first, down = newest first.
function SortIcon({ asc }: { asc: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={asc ? 'M12 19V5M5 12l7-7 7 7' : 'M12 5v14M5 12l7 7 7-7'} />
    </svg>
  )
}

function conclusionBadge(c: string | null) {
  if (!c) return <span className="badge idle">Pending</span>
  return <span className={`badge ${conclusionBadgeClass(c)}`}>{prettyConclusion(c)}</span>
}

// One table row, memoised.
//
// It is rendered up to PAGE_SIZE at a time and the infinite scroll keeps appending,
// so a list of 400-600 rows is normal. Every one of them used to re-render whenever
// `activeGameId` changed -- which is every Prev/Next inside the detail panel, since
// the panel drives the highlighted row through the parent. Each row carries an
// <img>, several pills and a TrendTagCell, so that was hundreds of nodes reconciled
// per keypress: the jank people felt while paging through games.
//
// Now only the two rows whose `isActive` actually flipped re-render. `onOpen` is
// kept stable by the parent (see openDetail) so this holds.
/** "Top publishers" tick box: only games of a top/potential publisher or a T1-T3 developer. */
function TopPubCheck({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={'filter-check' + (checked ? ' on' : '') + (disabled ? ' dis' : '')}
      title="Only games of a top / potential publisher, or a T1-T3 developer">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      Top publishers
    </label>
  )
}

const EvalRow = memo(function EvalRow({ ev, idx, isActive, activeRowRef, onOpen, term, showGroup }: {
  ev: Evaluation
  idx: number
  isActive: boolean
  activeRowRef: RefObject<HTMLTableRowElement>
  onOpen: (gameId: string) => void
  /** The live search term, '' when there is no search. A string keeps this row inside
   *  the memo: it only changes when the search does, and then the whole table redraws. */
  term: string
  /** A search spans every category group, so each result says which one it is in. */
  showGroup: boolean
}) {
  // The store id is not a column. When a search matched on it rather than on the title,
  // show it -- otherwise the row appears with no visible reason for being in the results.
  const idMatched = term !== '' && ev.game_id.toLowerCase().includes(term.toLowerCase())
  return (
      <tr
        ref={isActive ? activeRowRef : null}
        className={`tbl-row-premium${isActive ? ' tbl-row-active' : ''}`}
        style={{ cursor: 'pointer' }}
        onClick={() => onOpen(ev.game_id)}>
        <td className="num" style={{ color: 'var(--faint)', fontSize: 12 }}>
          {idx + 1}
        </td>
        <td>
          <GameCell icon={ev.icon_url} os={ev.os} hideMark title={<Highlight text={ev.title} term={term} />}
            publisher={ev.publisher_name} releaseDate={ev.release_date}
            corner={showGroup && ev.category_group ? <span className="badge neutral">{bucketLabel(ev.category_group)}</span> : undefined}
            extra={idMatched || hasPublisherBadges(ev) ? (
              <>
                <PublisherBadges data={ev} />
                {idMatched && (
                  <span style={{ fontSize: 'var(--fs-11)', color: 'var(--faint)', fontFamily: 'var(--num)' }}>
                    <Highlight text={ev.game_id} term={term} />
                  </span>
                )}
              </>
            ) : undefined} />
        </td>
        <td><StoresCell stores={storesOf(ev)} asLinks /></td>
        <td style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', color: ev.initial_evaluator ? 'var(--text)' : 'var(--faint)' }}>
          {ev.initial_evaluator || '—'}
        </td>
        <td className="num" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
          {fmtDateVN(ev.assigned_date)}
        </td>
        <td>
          <div style={{ fontSize: 12, color: ev.initial_note ? 'var(--text)' : 'var(--faint)', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {ev.initial_note || '—'}
          </div>
        </td>
        <td>{conclusionBadge(ev.initial_conclusion)}</td>
        <td>
          <TrendTagCell tags={ev.tags} maxWidth={170} />
        </td>
        <td className="num" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
          {fmtDateTimeVN(ev.evaluate_date)}
        </td>
        <td>
          {ev.drive_link ? (
            <a href={ev.drive_link} target="_blank" rel="noopener"
              onClick={e => e.stopPropagation()}
              className="drive-btn">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="23 7 16 12 23 17 23 7" />
                <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
              </svg>
              Video
            </a>
          ) : (
            <span style={{ fontSize: 12, color: 'var(--faint)' }}>—</span>
          )}
        </td>
      </tr>
  )
})

const PAGE_SIZE = 200

// useSearchParams requires a Suspense boundary for static prerendering.
export default function EvaluationsPage() {
  return (
    <Suspense>
      <EvaluationsRouter />
    </Suspense>
  )
}

// Dispatch on category at the top level so Short List and the standard tab are
// separate component subtrees — switching between them mounts/unmounts cleanly
// (no rules-of-hooks violation from a conditional early return mid-component).
function EvaluationsRouter() {
  const searchParams = useSearchParams()
  const category = searchParams.get('cat') || 'puzzle'
  if (category === 'weekly_feedback') return <WeeklyFeedbackTab />
  if (category === 'tagging') return <TaggingTab />
  return category === 'short_list' ? <ShortListEvalTab /> : <EvaluationsPageInner />
}

function EvaluationsPageInner() {
  const { data: session } = useSession()
  const role = session?.user?.role
  const userName = session?.user?.name || ''
  const isManager = isManagerRole(role)

  // The category group, the filters, the search and the sort live in the URL, so reload,
  // Back and a shared link open the same list. The date range is the exception: useDateFilter
  // resolves month=auto with the server and suppresses its own refetches, which is not safe
  // to drive from the URL, so it stays component state.
  const setUrl = useSetUrlParams()
  const [bucketParam, setBucket] = useUrlState('bucket', 'puzzle')
  const category: Bucket = isBucket(bucketParam) ? bucketParam : 'puzzle'

  const [data, setData] = useState<Evaluation[]>([])
  const [total, setTotal] = useState(0)
  const [conclusionOptions, setConclusionOptions] = useState<string[]>([])
  const [evaluatorOptions, setEvaluatorOptions] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(true)

  const [evParam, setFilterEvaluator] = useUrlState('ev', '')
  // Only managers have the evaluator filter; the server locks an evaluator to their own rows.
  const filterEvaluator = isManager ? evParam : ''
  // concl: the Conclusion pick, comma-joined ('' = all).
  const [filterConclusion, setFilterConclusion] = useUrlState('concl', '')
  const conclusionPicks = filterConclusion ? filterConclusion.split(',').filter(Boolean) : []
  const [statusParam, setFilterStatus] = useUrlState('status', '')
  const filterStatus = statusParam === 'pending' || statusParam === 'done' ? statusParam : ''
  const [sortParam, setSortParam] = useUrlState('sort', 'asc')
  const sortAsc = sortParam !== 'desc'
  // Standard evaluators tab tracks when work was assigned → default basis =
  // assigned. First load sends month=auto; the server resolves the default month
  // (current month, falling back to latest with data) and echoes it back.
  const df = useDateFilter('assigned')
  const fetchSeqRef = useRef(0)

  // The box keeps its own state while typing; the URL (`q`) gets the term once typing
  // stops, and the request is built from the URL. So the debounce that spares the server
  // is the same one that keeps the URL from changing on every keystroke.
  const [urlQ, setUrlQ] = useUrlState('q', '')
  const [search, setSearch] = useState(urlQ)
  // The last term this page wrote to the URL. A URL change that is not ours (Back, Clear
  // filters) is copied into the box; ours is not, or a slow navigation would overwrite
  // what was typed after it.
  const wroteQRef = useRef(urlQ)
  useEffect(() => {
    if (urlQ !== wroteQRef.current) { wroteQRef.current = urlQ; setSearch(urlQ) }
  }, [urlQ])
  useEffect(() => {
    const t = setTimeout(() => {
      if (search !== wroteQRef.current) { wroteQRef.current = search; setUrlQ(search) }
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [search, setUrlQ])
  // Only a term long enough for a trigram index to serve goes to the server at all --
  // see lib/eval-search.
  const searchTerm = urlQ.trim()
  const searching = searchTerm.length >= SEARCH_MIN_CHARS
  // The term the REQUEST is built from -- '' until it is long enough to be worth
  // asking the server. Typing below the floor must not change this, or every one of
  // those keystrokes would re-issue the month query it is not even searching.
  const activeQuery = searching ? searchTerm : ''
  const [totalCapped, setTotalCapped] = useState(false)
  const [topPub, setTopPub] = useState(false)
  const [tableExpanded, setTableExpanded] = useState(false)
  const [showQuickStats, setShowQuickStats] = useState(false)
  const [detailGameId, setDetailGameId] = useState<string | null>(null)
  const [detailList, setDetailList] = useState<EvalListItem[]>([])
  const [activeGameId, setActiveGameId] = useState<string | null>(null)
  const activeRowRef = useRef<HTMLTableRowElement | null>(null)

  const [apiStats, setApiStats] = useState({ total: 0, evaluated: 0, pending: 0 })
  const stats = useMemo(() => ({
    totalCount: apiStats.total,
    evaluatedCount: apiStats.evaluated,
    pendingCount: apiStats.pending,
    percent: apiStats.total > 0 ? Math.round((apiStats.evaluated / apiStats.total) * 100) : 0,
  }), [apiStats])

  const pageRef = useRef(1)
  const sentinelRef = useRef<HTMLDivElement>(null)

  // Pending is always shown all-time on the assigned basis: a game awaiting evaluation
  // may have been assigned in any earlier month, so the date picker must not narrow it.
  // (Picker is hidden in this mode.) Shared by the rows and facets requests so the
  // dropdowns describe the same window the table is showing.
  const evalDateParams = useCallback(() => (
    filterStatus === 'pending'
      ? { date_basis: 'assigned' as const }
      : dateFilterParams(df.value, df.autoMonth)
  ), [filterStatus, df.value, df.autoMonth])

  // Dropdown contents: independent of sort and of which page the infinite scroll is on.
  const fetchFacets = useCallback(async () => {
    try {
      const params = new URLSearchParams({ category })
      // Deliberately NOT scoped by the signed-in evaluator here. An evaluator only ever
      // sees their own rows, but that is decided server-side from the session and the
      // `evaluator` param is ignored for them -- sending it changed nothing except this
      // request's identity, which made it wait for useSession() to resolve and then fire
      // a second time when it did. Managers still send their picked filter.
      if (filterEvaluator) params.set('evaluator', filterEvaluator)
      if (filterConclusion) params.set('conclusions', filterConclusion)
      if (filterStatus) params.set('status', filterStatus)
      for (const [k, v] of Object.entries(evalDateParams())) params.set(k, v)
      const res = await fetch(`/api/evaluations/facets?${params}`)
      const json = await res.json()
      if (json.available_months) df.setAvailableMonths(json.available_months)
      if (json.available_conclusions) setConclusionOptions(json.available_conclusions)
      if (json.available_evaluators) setEvaluatorOptions(json.available_evaluators)
    } catch { /* the dropdowns keep what they had */ }
  }, [category, filterEvaluator, filterConclusion, filterStatus, evalDateParams])

  useEffect(() => {
    if (df.suppressFacetsRef.current) { df.suppressFacetsRef.current = false; return }
    fetchFacets()
  }, [fetchFacets, df.suppressFacetsRef])

  const fetchPage = useCallback(async (page: number, append: boolean) => {
    const seq = ++fetchSeqRef.current
    if (append) setLoadingMore(true); else setLoading(true)
    try {
      // A search asks a different question, so it comes with a different page size:
      // fewer rows, because relevance puts what you wanted at the top.
      const pageLimit = activeQuery ? SEARCH_PAGE_SIZE : PAGE_SIZE
      const params = new URLSearchParams({ category, page: String(page), limit: String(pageLimit) })
      // See fetchFacets: the evaluator scope is the server's to enforce, so this request
      // does not depend on the session having loaded. It used to, and the cost was a
      // duplicate of every first-load request once useSession() came back.
      if (filterEvaluator) params.set('evaluator', filterEvaluator)
      params.set('sort', sortAsc ? 'asc' : 'desc')
      // While a search is live it OVERRIDES the narrowing filters -- date window,
      // conclusion, status -- rather than mutating them. A search that comes back empty
      // because the picker was on September is a search that looks broken; and because
      // nothing is mutated, clearing the box needs no restore step: the untouched state
      // simply builds the old request again.
      if (activeQuery) {
        params.set('q', activeQuery)
      } else {
        if (filterConclusion) params.set('conclusions', filterConclusion)
        if (filterStatus) params.set('status', filterStatus)
        if (topPub) params.set('top_pub', '1')
        // Pending is always shown all-time on the assigned basis: a game awaiting
        // evaluation may have been assigned in any earlier month, so the date picker
        // must not narrow it. (Picker is hidden in this mode — see below.)
        for (const [k, v] of Object.entries(evalDateParams())) params.set(k, v)
      }
      // Dropdowns come from /api/evaluations/facets on their own effect below.
      params.set('meta', '0')
      const res = await fetch(`/api/evaluations?${params}`)
      if (!res.ok) throw new Error(String(res.status))
      const json = await res.json()
      if (seq !== fetchSeqRef.current) return // stale response; a newer fetch owns the state
      setLoadFailed(false)
      const rows = json.data || []
      if (append) {
        setData(prev => [...prev, ...rows])
      } else {
        setData(rows)
      }
      if (json.total !== undefined) setTotal(json.total)
      // The counts on the status switch are the month's workload, not the search's: a
      // lookup must not rewrite them, least of all with a total the server deliberately capped.
      if (json.stats && !activeQuery) setApiStats(json.stats)
      setTotalCapped(!!json.total_capped)
      // A search sends no month at all, so its response resolves none: letting it
      // through here would clear the month the picker is on and lose it for good.
      if (!activeQuery && df.autoMonth && json.applied_month !== undefined) {
        // Lock in the server-resolved month: the picker shows it and all
        // later fetches use explicit params instead of re-resolving auto.
        const ap = json.applied_month as YearMonth | null
        df.suppressFetchRef.current = true
        // The facets response in flight alongside this one already resolved the same
        // month, so its contents are the ones for `ap`. Locking `ap` in must not send
        // an identical request again.
        df.suppressFacetsRef.current = true
        df.setAutoMonth(false)
        df.setValue(v => ap ? monthToValue(ap, v.basis) : { ...v, from: null, to: null })
      }
      setHasMore(rows.length === pageLimit)
    } catch {
      // A failed first page is shown as a failure with a retry, never as an empty list.
      // A failed later page only stops the infinite scroll.
      if (seq === fetchSeqRef.current) {
        if (append) setHasMore(false); else setLoadFailed(true)
      }
    }
    setLoading(false)
    setLoadingMore(false)
  }, [category, filterEvaluator, filterConclusion, filterStatus, evalDateParams, df.autoMonth, sortAsc,
    activeQuery, topPub])

  useEffect(() => {
    if (df.suppressFetchRef.current) {
      df.suppressFetchRef.current = false
      return
    }
    pageRef.current = 1
    fetchPage(1, false)
  }, [fetchPage])

  useEffect(() => {
    const el = sentinelRef.current
    if (!el) return
    const observer = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting && hasMore && !loading && !loadingMore) {
        pageRef.current += 1
        fetchPage(pageRef.current, true)
      }
    }, { rootMargin: '200px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasMore, loading, loadingMore, fetchPage])

  // Below the index floor the rows in hand are filtered instead, as the user types.
  const localTerm = searching ? '' : search.trim().toLowerCase()
  const filtered = useMemo(() => {
    // A live search is already the server's answer, over every month. Below the index
    // floor we keep filtering the rows in hand instead, which is instant and costs
    // nothing -- and is a subset of what the server would return, so crossing the
    // threshold only ever widens the list.
    if (!localTerm) return data
    return data.filter(d => d.title.toLowerCase().includes(localTerm) || d.game_id.toLowerCase().includes(localTerm))
  }, [data, localTerm])

  // Server-provided full list for the category (ignores month + pagination);
  // fall back to deriving from loaded rows until the first page-1 response lands.
  const evaluators = evaluatorOptions.length > 0
    ? evaluatorOptions
    : Array.from(new Set(data.map(d => d.initial_evaluator).filter(Boolean) as string[]))

  // Read through a ref so this callback keeps one identity for the life of the page.
  // It is the click handler on every row, and EvalRow is memoised on its props: a new
  // function each render would defeat the memo and put all 400-600 rows back in the
  // re-render path the memo exists to keep them out of.
  const filteredRef = useRef(filtered)
  filteredRef.current = filtered

  const openDetail = useCallback((gameId: string) => {
    setDetailList(filteredRef.current.map(d => ({ game_id: d.game_id, title: d.title })))
    setDetailGameId(gameId)
    setActiveGameId(gameId)
  }, [])

  // A search spans every group, so the open game's own group picks its row, not the tab's
  // (the per-game read filters by category: an Arcade game asked for as Puzzle is a 404).
  const detailCategory = data.find(d => d.game_id === detailGameId)?.category_group ?? category
  const handleNavigate = (gameId: string) => {
    setActiveGameId(gameId)
  }

  const handleClose = () => {
    setDetailGameId(null)
    // activeGameId remains set so the row stays highlighted after close
    // Scroll the highlighted row into view
    setTimeout(() => {
      activeRowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }, 50)
  }

  // Clear filters resets the narrowing filters and the search, in one URL change. The
  // category group is the scope and the date range is component state, so neither is touched.
  const filtersOn = !!filterStatus || !!filterEvaluator || !!filterConclusion || !!search || topPub
  const clearFilters = () => {
    setTopPub(false)
    wroteQRef.current = ''
    setSearch('')
    setUrl({ status: null, ev: null, concl: null, q: null })
  }

  // The count: the server's total for the filters; the rows in hand when the box is
  // narrowing them below the index floor; "500+" when the server capped a search on purpose
  // (an exact all-time count costs more than the rows it counts).
  const count = loading
    ? <FilterCount loading shown={0} />
    : searching && totalCapped
      ? <FilterCount shown={SEARCH_TOTAL_CAP} capped />
      : localTerm
        ? <FilterCount shown={filtered.length} total={total} />
        : <FilterCount shown={total} />

  return (
    <div className="page ev-page">
      <PageHeader
        title="Evaluate"
        sub="Test assigned games and save an initial conclusion."
        actions={
          <button type="button" className="btn btn-sm" onClick={() => setShowQuickStats(true)}
            title="Per-evaluator breakdown">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="20" x2="18" y2="10" />
              <line x1="12" y1="20" x2="12" y2="4" />
              <line x1="6" y1="20" x2="6" y2="14" />
            </svg>
            Quick stats
          </button>
        }
      />

      {!tableExpanded && (
        <div className="filter-stack">
        <FilterBar className="ev-filters">
          <Seg ariaLabel="Category group" value={category} onChange={setBucket} options={BUCKET_OPTIONS} />

          {/* Pending is locked to all-time assigned (see fetchPage), and a search looks at
              every month, so the date picker would be inert -- show the fixed scope instead. */}
          {filterStatus === 'pending' || searching ? (
            <span className="btn btn-sm ev-date-fixed"
              title={searching ? 'A search looks at every month. Clear it to go back to the date filter.' : undefined}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                <line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
              </svg>
              <span style={{ color: 'var(--muted)' }}>Assigned</span>{' · All time'}
            </span>
          ) : (
            <DateFilter
              value={df.value}
              onChange={v => { df.setAutoMonth(false); df.setValue(v) }}
            />
          )}

          <SearchInput value={search} onChange={setSearch} placeholder="Search games (all groups)" />
        </FilterBar>

        <FilterBar className="ev-filters">

          {/* A search overrides these, so they stop taking clicks while one is live --
              greyed out rather than hidden, so it is obvious they are coming back. */}
          <Seg ariaLabel="Status" value={filterStatus} onChange={setFilterStatus}
            className={searching ? 'ev-inert' : ''}
            options={[
              { value: '', label: 'All', count: stats.totalCount, disabled: searching },
              { value: 'pending', label: 'Pending', count: stats.pendingCount, countTone: stats.pendingCount > 0 ? 'warn' : undefined, disabled: searching },
              { value: 'done', label: 'Done', count: stats.evaluatedCount, disabled: searching, title: `${stats.percent}% of the month's games are evaluated` },
            ]} />

          {isManager && (
            <StyledSelect
              value={filterEvaluator}
              onChange={setFilterEvaluator}
              placeholder="All evaluators"
              ariaLabel="Evaluator"
              filter
              style={{ width: 180 }}
              options={[{ value: '', label: 'All evaluators' }, ...evaluators.map(e => ({ value: e, label: e }))]}
            />
          )}

          <MultiSelect
            value={conclusionPicks}
            onChange={v => setFilterConclusion(v.join(','))}
            disabled={searching}
            clearLabel="All conclusions"
            ariaLabel="Conclusion"
            filter
            style={{ width: 220 }}
            options={conclusionOptions.map(c => ({ value: c, label: prettyConclusion(c) }))}
          />

          <TopPubCheck checked={topPub} onChange={setTopPub} disabled={searching} />

          <FilterSpacer />
          <ClearFilters visible={filtersOn} onClear={clearFilters} />
          {count}
          <button
            type="button"
            className="btn btn-sm"
            // Relevance decides a search's order, so there is nothing here to reverse.
            disabled={searching}
            title={searching
              ? 'Search results are ordered by how well they match'
              : sortAsc ? 'Sorted oldest first — click to sort newest first' : 'Sorted newest first — click to sort oldest first'}
            onClick={() => { setSortParam(sortAsc ? 'desc' : 'asc'); pageRef.current = 1 }}>
            <SortIcon asc={sortAsc} />
            {sortAsc ? 'Oldest first' : 'Newest first'}
          </button>
        </FilterBar>
        </div>
      )}

      {/* Table */}
      <div className="card ev-table-card">
        {/* Expand/collapse toggle */}
        <div className="ev-expand-row">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            title={tableExpanded ? 'Show filters' : 'Expand table'}
            onClick={() => setTableExpanded(v => !v)}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={tableExpanded ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
            </svg>
            {tableExpanded ? 'Show filters' : 'Expand table'}
          </button>
        </div>
        <div className="tbl-wrap ev-table-scroll">
          <table className="tbl tbl-sticky">
            <thead>
              <tr>
                <th style={{ width: 36 }}>#</th>
                <th>Game</th>
                <th style={{ width: 80 }}>Stores</th>
                <th>Initial</th>
                    <th>Assigned</th>
                <th>Note</th>
                <th>Conclusion</th>
                <th>Tagging</th>
                <th>Evaluated</th>
                <th>Drive</th>
              </tr>
            </thead>
            <tbody>
              {loadFailed && !loading && (
                <tr><td colSpan={10}><ErrorState onRetry={() => fetchPage(1, false)}>Could not load the games.</ErrorState></td></tr>
              )}
              {!loadFailed && filtered.length === 0 && !loading && (
                <tr><td colSpan={10}>
                  <EmptyState action={filtersOn ? { label: 'Clear filters', onClick: clearFilters } : undefined}>
                    {search ? 'No games match your search.' : filtersOn ? 'No games match these filters.' : 'No games assigned in this period.'}
                  </EmptyState>
                </td></tr>
              )}
              {loading && data.length === 0 && <SkeletonRows widths={[20, 220, 50, 70, 70, 60, 150, 80, 120, 90, 50]} />}
              {!loadFailed && filtered.map((ev, idx) => (
                <EvalRow key={ev.id} ev={ev} idx={idx} term={searchTerm} showGroup={searching}
                  isActive={ev.game_id === activeGameId}
                  activeRowRef={activeRowRef}
                  onOpen={openDetail} />
              ))}
            </tbody>
          </table>
          <div ref={sentinelRef} style={{ height: 1 }} />
          {loadingMore && (
            <div style={{ textAlign: 'center', padding: '12px 0', fontSize: 12, color: 'var(--faint)' }}>
              Loading more…
            </div>
          )}
        </div>
      </div>

      {/* Quick Stats Modal */}
      {showQuickStats && (
        <QuickStatsModal
          category={category}
          month={valueToYearMonth(df.value)}
          onClose={() => setShowQuickStats(false)}
        />
      )}

      {/* Detail Modal */}
      {detailGameId && (
        <div className="eval-modal-backdrop" onClick={() => requestLeaveUnsaved(handleClose)}>
          <div className="eval-modal-container" onClick={e => e.stopPropagation()}
            style={{ padding: '20px 24px 24px' }}>
            <EvalDetailPanel
              logContext="evaluate"
              initialGameId={detailGameId}
              gameList={detailList}
              category={detailCategory}
              role={role}
              userName={userName}
              hideRecordSections={false}
              onClose={handleClose}
              onNavigate={handleNavigate}
              onSaved={(fresh: EvalDetail, stores: PairStore[] | null) => {
                // A pair: the list row is the pair's front row as it was loaded, which a link dead
                // switch can turn into the back row, so match it by either store's id too. Its
                // `stores` take the saved state, so a store marked dead shows without a reload.
                const pairIds = new Set((stores ?? []).map(st => st.eval_id))
                setData(prev => prev.map(d => d.game_id === fresh.game_id || pairIds.has(d.id)
                  ? {
                      ...d, initial_conclusion: fresh.initial_conclusion, initial_note: fresh.initial_note, evaluate_date: fresh.evaluate_date, drive_link: fresh.drive_link,
                      ...(stores ? { stores } : {}),
                    }
                  : d
                ))
              }}
            />
          </div>
        </div>
      )}

    </div>
  )
}
