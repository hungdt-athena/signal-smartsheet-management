import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-guard'
import { loadConsoleSnapshot } from '@/lib/console-data'

export const dynamic = 'force-dynamic'

// GET /api/console — status of every automatic flow, for the Console page (admin only).
export async function GET() {
  const guard = await requireAdmin()
  if (guard) return guard

  try {
    const snap = await loadConsoleSnapshot()
    return NextResponse.json(snap, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[console]', err)
    return NextResponse.json({ error: 'Could not read the flow logs' }, { status: 500 })
  }
}
