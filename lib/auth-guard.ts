import { NextResponse } from 'next/server'
import { getSession } from '@/lib/session'
import { canExportShortList } from '@/lib/roles'

type Role = 'admin' | 'moderator' | 'evaluator'

/** Returns null if allowed, or a 401/403 NextResponse if blocked.
 *  Accepts a single role or a list of allowed roles.
 *  Skips all checks when SKIP_AUTH=true (local dev). */
export async function requireRole(role: Role | Role[]): Promise<NextResponse | null> {
  if (process.env.SKIP_AUTH === 'true') return null
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const allowed = Array.isArray(role) ? role : [role]
  if (!allowed.includes(session.user.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  return null
}

/** The "manager" tier: admin and moderator. Moderator is admin's equal on every
 *  review surface -- tagging, triage, Team Ops, Report. */
export function requireManager(): Promise<NextResponse | null> {
  return requireRole(['admin', 'moderator'])
}

/** Admin only: changing a role, deleting a user, Final Conclusion + Final Note,
 *  and every system job (cron, backfill, import). Everything else a moderator
 *  can do too, so reach for requireManager unless the action is one of these. */
export function requireAdmin(): Promise<NextResponse | null> {
  return requireRole(['admin'])
}

/** Short List export: the manager tier, plus anyone whose additional role is Report owner. */
export async function requireExporter(): Promise<NextResponse | null> {
  if (process.env.SKIP_AUTH === 'true') return null
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!canExportShortList(session.user.role, session.user.additionalRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  return null
}

/** Returns null if the user is logged in (any role), or 401 if not.
 *  Skips all checks when SKIP_AUTH=true (local dev). */
export async function requireAuth(): Promise<NextResponse | null> {
  if (process.env.SKIP_AUTH === 'true') return null
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return null
}
