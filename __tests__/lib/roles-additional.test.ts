import { canExportShortList, isAdditionalRole } from '@/lib/roles'

describe('canExportShortList', () => {
  it('allows the manager tier', () => {
    expect(canExportShortList('admin', null)).toBe(true)
    expect(canExportShortList('moderator', null)).toBe(true)
  })
  it('allows an evaluator who is a report owner', () => {
    expect(canExportShortList('evaluator', 'report_owner')).toBe(true)
  })
  it('refuses a plain evaluator and a recorder', () => {
    expect(canExportShortList('evaluator', null)).toBe(false)
    expect(canExportShortList('evaluator', 'recorder')).toBe(false)
    expect(canExportShortList(undefined, undefined)).toBe(false)
  })
})

describe('isAdditionalRole', () => {
  it('knows the sub roles', () => {
    expect(isAdditionalRole('recorder')).toBe(true)
    expect(isAdditionalRole('report_owner')).toBe(true)
    expect(isAdditionalRole('boss')).toBe(false)
    expect(isAdditionalRole(null)).toBe(false)
  })
})
