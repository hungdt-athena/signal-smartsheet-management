// One definition of the manager tier, shared by routes and components.
//
// Before moderator came back there was nothing to define: manager meant admin,
// so `role === 'admin'` was written inline in two dozen places. Adding a tier
// turned every one of those into a decision, and a missed one is a silent
// permission bug. Import from here instead.
//
// Client-safe: no server-only imports, so components can use it too. The route
// guards in `auth-guard.ts` are what actually enforce anything -- this is for
// the many places that ask "does this person see the whole team, or just
// themselves?".

export const MANAGER_ROLES = ['admin', 'moderator'] as const

/** Admin or moderator: the tier that reviews, triages and sees the whole team. */
export function isManagerRole(role: string | null | undefined): boolean {
  return role === 'admin' || role === 'moderator'
}

/** Sub roles on top of the access role. Stored in dashboard_users.additional_role. */
export const ADDITIONAL_ROLES = ['recorder', 'report_owner'] as const
export type AdditionalRole = (typeof ADDITIONAL_ROLES)[number]

export function isAdditionalRole(v: unknown): v is AdditionalRole {
  return typeof v === 'string' && (ADDITIONAL_ROLES as readonly string[]).includes(v)
}

/** Who may use the Short List export: the manager tier, plus anyone who is a Report owner. */
export function canExportShortList(role: string | null | undefined, additionalRole: string | null | undefined): boolean {
  return isManagerRole(role) || additionalRole === 'report_owner'
}

/** Who sees every evaluator's games on the Short List (batch + Monthly views):
 *  the manager tier and Report owners. The Evaluate tab stays own-only for a Report owner. */
export function seesWholeShortList(role: string | null | undefined, additionalRole: string | null | undefined): boolean {
  return isManagerRole(role) || additionalRole === 'report_owner'
}
