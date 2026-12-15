'use client'
import { Suspense } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { signOut, useSession } from 'next-auth/react'
import { MissingDemoPrompt } from '@/components/MissingDemoPrompt'
import { RecordQueueBadge } from '@/components/RecordQueueBadge'
import { isBucket } from '@/lib/buckets'

function SIcon({ d, size = 17 }: { d: string | string[]; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {Array.isArray(d)
        ? d.map((p, i) => <path key={i} d={p} />)
        : <path d={d} />}
    </svg>
  )
}

const ICONS: Record<string, string | string[]> = {
  grid:   'M4 4h7v7H4zM13 4h7v7h-7zM13 13h7v7h-7zM4 13h7v7H4z',
  pulse:  'M3 12h4l2 6 4-14 2 8h6',
  users:  ['M16 18v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6', 'M22 18v-2a4 4 0 0 0-3-3.9', 'M16 2.1A4 4 0 0 1 16 10'],
  swap:   'M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3',
  video:  'M23 7l-7 5 7 5V7zM1 5h15v14H1z',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  clipboard: ['M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2', 'M15 2H9a1 1 0 0 0-1 1v2a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V3a1 1 0 0 0-1-1z'],
  table:  ['M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18'],
  sliders: ['M4 21V14', 'M4 10V3', 'M12 21V12', 'M12 8V3', 'M20 21V16', 'M20 12V3', 'M1 14H7', 'M9 8H15', 'M17 16H23'],
  book:   ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z'],
  chart:  ['M3 3v18h18', 'M7 15l3-4 3 3 4-6'],
  terminal: ['M4 17l6-5-6-5', 'M12 19h8'],
}

interface NavChild { href: string; label: string; roles?: string[]; external?: boolean; badge?: 'record' }
interface NavItem { href: string; label: string; icon: keyof typeof ICONS; roles?: string[]; external?: boolean; children?: NavChild[] }

const NAV_ITEMS: NavItem[] = [
  { href: '/team-ops',        label: 'Team Operations', icon: 'users', roles: ['admin', 'moderator', 'evaluator'], children: [
    { href: '/team-ops?tab=assign',   label: 'Assign' },
    // Evaluators see Reassign and Rescue as history only: the runs they were in,
    // as source or receiver (/api/operations/runs scopes it; the action APIs stay
    // manager-only). Keep in step with evaluatorTabs in middleware.ts, or the link
    // shows and then bounces.
    { href: '/team-ops?tab=reassign', label: 'Reassign' },
    { href: '/team-ops?tab=rescue', label: 'Rescue' },
    { href: '/team-ops?tab=handover', label: 'Handover' },
    // Evaluators see Performance too, scoped to their own Individual view.
    { href: '/team-ops?tab=performance', label: 'Performance', roles: ['admin', 'moderator', 'evaluator'] },
  ]},
  // Arcade/Simulation hidden from evaluators while still in development.
  { href: '/evaluations',     label: 'Evaluations', icon: 'clipboard', children: [
    { href: '/evaluations?cat=evaluate', label: 'Evaluate' },
    { href: '/evaluations?cat=short_list', label: 'Short List' },
    { href: '/evaluations?cat=weekly_feedback', label: 'Weekly Feedback' },
    // Reviewing tags proposed during playtest is a manager decision, but
    // evaluators read the tab: their own queue, and the full history of what was
    // confirmed against what was proposed.
    { href: '/evaluations?cat=tagging', label: 'Tagging', roles: ['admin', 'moderator', 'evaluator'] },
  ]},
  { href: '/youtube',         label: 'Videos',     icon: 'video',  roles: ['admin', 'moderator', 'evaluator'], children: [
    { href: '/youtube?tab=youtube', label: 'YouTube' },
    // Evaluators see Record too, scoped to the rows where they are the recorder
    // (the Record tab asks the API with ?recorder=). middleware.ts lets them through.
    { href: '/youtube?tab=record_video', label: 'Record', badge: 'record' },
  ]},
  { href: '/admin',           label: 'Users Management', icon: 'shield', roles: ['admin', 'moderator'] },
  { href: '/config',          label: 'Config',     icon: 'sliders', roles: ['admin', 'moderator'] },
  { href: '/console',         label: 'Console',    icon: 'terminal', roles: ['admin'] },
  { href: '/guide',           label: 'Guide',      icon: 'book', external: true, children: [
    { href: '/evaluator-guide.html#vi', label: 'VI', external: true },
    { href: '/evaluator-guide.html#en', label: 'EN', external: true },
  ]},
]

// System-group items (rendered in the lower "System" nav section).
const SYSTEM_HREFS = ['/admin', '/config', '/console']

// useSearchParams requires a Suspense boundary for static prerendering.
export default function ManagerLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense>
      <ManagerLayoutInner>{children}</ManagerLayoutInner>
    </Suspense>
  )
}

function ManagerLayoutInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { data: session } = useSession()
  const role     = session?.user?.role
  const userName = session?.user?.name || session?.user?.email?.split('@')[0] || ''
  const initials = userName.split(' ').map((s: string) => s[0] ?? '').join('').slice(0, 2).toUpperCase() || 'U'

  const visibleItems = NAV_ITEMS.filter(item => {
    if (item.roles) return item.roles.includes(role ?? '')
    return true
  })

  return (
    <div className="app">
      <aside className="sb">
        {/* Brand */}
        <div className="sb-brand">
          <div className="sb-mark"><span /></div>
          <div>
            <p className="sb-name">Signal</p>
            <p className="sb-tag">Playtest Management</p>
          </div>
        </div>

        {/* Nav */}
        <nav className="sb-nav">
          {[
            { section: 'Workspace', items: visibleItems.filter(i => !SYSTEM_HREFS.includes(i.href)) },
            { section: 'System', items: visibleItems.filter(i => SYSTEM_HREFS.includes(i.href)) },
          ].filter(g => g.items.length > 0).map(group => (
            <div key={group.section}>
              <div className="sb-section">{group.section}</div>
              {group.items.map(item => {
                // Child-level gating (e.g. in-dev tabs hidden from non-admins).
                const childItems = item.children?.filter(c => !c.roles || c.roles.includes(role ?? '')) ?? []
                const childPaths = childItems.map(c => new URL(c.href, 'http://x').pathname)
                const childActive = childPaths.some(cp => pathname === cp || pathname.startsWith(cp + '/'))
                const selfActive = pathname === item.href || pathname.startsWith(item.href + '/')
                // No ?cat (an evaluator's landing page, a game opened at /evaluations/[id])
                // or a bucket name is the Evaluate tab.
                const rawCat = searchParams.get('cat')
                const currentCat = !rawCat || isBucket(rawCat) ? 'evaluate' : rawCat
                // No ?tab means the page's first tab (Assign, YouTube).
                const defaultTab = childItems.length > 0 ? new URL(childItems[0].href, 'http://x').searchParams.get('tab') || '' : ''
                // Parent of an active child gets accent text only — the child's
                // pill carries the highlight, keeping one level visually "selected".
                const itemClass = childItems.length > 0
                  ? 'sb-item' + ((selfActive || childActive) ? ' parent-active' : '')
                  : 'sb-item' + (selfActive ? ' active' : '')
                const parentHref = childItems.length > 0 ? childItems[0].href : item.href
                const parentInner = (
                  <>
                    <span className="sb-ico">
                      <SIcon d={ICONS[item.icon]} size={17} />
                    </span>
                    <span>{item.label}</span>
                  </>
                )
                return (
                  <div key={item.href} className="sb-group">
                    {item.external ? (
                      <a href={parentHref} target="_blank" rel="noopener noreferrer" className={itemClass}>
                        {parentInner}
                      </a>
                    ) : (
                      <Link href={parentHref} className={itemClass}>
                        {parentInner}
                      </Link>
                    )}
                    {childItems.length > 0 && (
                      <div className="sb-children">
                        {childItems.map(sub => {
                          const subUrl = new URL(sub.href, 'http://x')
                          const subPath = subUrl.pathname
                          const subCat = subUrl.searchParams.get('cat') || ''
                          const subTab = subUrl.searchParams.get('tab') || ''
                          const currentTab = searchParams.get('tab') || defaultTab
                          const subActive = subCat
                            ? currentCat === subCat && pathname.startsWith(item.href)
                            : subTab
                              ? currentTab === subTab && pathname.startsWith(item.href)
                              : pathname === subPath || pathname.startsWith(subPath + '/')
                          const subClass = 'sb-sub' + (subActive ? ' active' : '')
                          return sub.external ? (
                            <a key={sub.href} href={sub.href} target="_blank" rel="noopener noreferrer"
                              className={subClass}>
                              {sub.label}
                            </a>
                          ) : sub.badge === 'record' ? (
                            <div key={sub.href} className="sb-sub-wrap">
                              <Link href={sub.href} className={subClass}>{sub.label}</Link>
                              <RecordQueueBadge />
                            </div>
                          ) : (
                            <Link key={sub.href} href={sub.href} className={subClass}>
                              {sub.label}
                            </Link>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </nav>

        {/* Footer */}
        <div className="sb-foot">
          <div className="sb-user">
            <div className="sb-avatar">{initials}</div>
            <div>
              <p className="sb-user-name">{userName}</p>
              <p className="sb-user-role">{role ?? 'user'} · signal</p>
            </div>
          </div>
          <button className="btn btn-sm btn-ghost"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={() => signOut({ callbackUrl: '/login' })}>
            Sign out
          </button>
        </div>
      </aside>

      <div className="content">
        {children}
      </div>
      <MissingDemoPrompt />
    </div>
  )
}
