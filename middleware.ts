import { withAuth } from 'next-auth/middleware'
import { NextResponse } from 'next/server'

export default withAuth(
  function middleware(req) {
    // Skip auth checks in local dev
    if (process.env.SKIP_AUTH === 'true') return NextResponse.next()

    const { pathname, searchParams } = req.nextUrl
    const role = req.nextauth.token?.role as string | undefined
    const isManager = role === 'admin' || role === 'moderator'

    // Default landing for non-managers: the first page visible in their sidebar
    // (Evaluate). Keep in sync with app/page.tsx. Anything they can't see in the
    // sidebar redirects here instead of leaking through by URL.
    const NON_MANAGER_HOME = '/evaluations'

    // Old /handover and /handover-puzzle views were removed — handover now lives in
    // the Team Operations tab. Route to a page the user can actually see.
    if (pathname === '/handover' || pathname.startsWith('/handover/') ||
        pathname === '/handover-puzzle' || pathname.startsWith('/handover-puzzle/')) {
      const canHandover = isManager || role === 'evaluator'
      return NextResponse.redirect(new URL(canHandover ? '/team-ops?tab=handover' : NON_MANAGER_HOME, req.url))
    }

    // Team Operations: managers get every tab. Evaluators get scoped versions of
    // Assign (their own roster rows), Reassign and Rescue (history of the runs they
    // were in, as source or receiver; /api/operations/runs does the scoping and the
    // action APIs stay manager-only), Handover (their own requests) and Performance
    // (only their own Individual view, because /api/report strips every other
    // person's row for that role). Mirrors the sidebar child gating in
    // app/(manager)/layout.tsx and the `allowed` list in team-ops/page.tsx.
    // Non-evaluators → home.
    const isEvaluator = role === 'evaluator'
    const evaluatorTabs = ['assign', 'reassign', 'rescue', 'handover', 'performance']
    if (pathname === '/team-ops' || pathname.startsWith('/team-ops/')) {
      if (!isManager) {
        if (!isEvaluator) return NextResponse.redirect(new URL(NON_MANAGER_HOME, req.url))
        const tab = searchParams.get('tab') || 'assign'
        if (!evaluatorTabs.includes(tab)) return NextResponse.redirect(new URL('/team-ops?tab=assign', req.url))
      }
    }

    // Users Management & Config stay manager-only.
    const managerPaths = ['/admin', '/config']
    if (managerPaths.some(p => pathname === p || pathname.startsWith(p + '/')) && !isManager) {
      return NextResponse.redirect(new URL(NON_MANAGER_HOME, req.url))
    }

    // Console starts and unlocks the automatic flows: admin only.
    if ((pathname === '/console' || pathname.startsWith('/console/')) && role !== 'admin') {
      return NextResponse.redirect(new URL(NON_MANAGER_HOME, req.url))
    }

    // In-development views hidden from evaluators (mirror the nav children
    // gated to the manager tier). Same data endpoints stay open because they
    // are shared with always-visible views (e.g. Short List's category filter);
    // enforcement here is at the view/query level, redirecting to the default
    // sibling tab rather than blocking.
    if (!isManager) {
      const cat = searchParams.get('cat') ?? ''
      const tab = searchParams.get('tab') ?? ''
      // Tagging is not in this list: evaluators read it (their own pending
      // proposals, and the history of what review made of them). Acting on a
      // tag stays admin-only, enforced in the playtest-tags routes.
      if (pathname.startsWith('/evaluations') && (cat === 'arcade' || cat === 'simulation')) {
        return NextResponse.redirect(new URL('/evaluations?cat=puzzle', req.url))
      }
      // Record (tab=record_video) is open to evaluators: the page shows them only
      // the rows where they are the recorder.
      if (pathname.startsWith('/youtube') && tab === 'short_list') {
        return NextResponse.redirect(new URL('/youtube?tab=youtube', req.url))
      }
    }
  },
  {
    callbacks: {
      authorized: ({ token }) => process.env.SKIP_AUTH === 'true' || !!token,
    },
  }
)

export const config = {
  matcher: [
    '/team-ops/:path*',
    '/evaluations/:path*',
    '/youtube/:path*',
    '/handover-puzzle/:path*',
    '/handover/:path*',
    '/drive-videos/:path*',
    '/admin/:path*',
    '/config/:path*',
    '/console/:path*',
  ],
}
