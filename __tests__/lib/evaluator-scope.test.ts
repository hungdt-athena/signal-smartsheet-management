import { resolveEvaluatorScope } from '@/lib/evaluations-filters'
import type { Session } from 'next-auth'

// The "evaluators only ever see their own rows" rule lives HERE and nowhere else.
//
// The Evaluate and Short List clients used to also pin `evaluator=<their name>` on
// every request. That was decorative -- this function overrides it for them either way
// -- and it cost a real dependency on useSession() having resolved, which duplicated
// both first-load requests the moment it did. Removing it makes the server the only
// enforcer, so these tests are what keep the rule honest.

const session = (role: string, name: string, additionalRole: string | null = null): Session => ({
  user: { id: 1, email: `${name}@athena.studio`, name, role, additionalRole },
  expires: '',
} as unknown as Session)

const params = (qs: string) => new URLSearchParams(qs)

describe('resolveEvaluatorScope', () => {
  const OLD_ENV = process.env.SKIP_AUTH
  afterEach(() => { process.env.SKIP_AUTH = OLD_ENV })

  it('lets a manager filter by whoever they picked', () => {
    expect(resolveEvaluatorScope(params('evaluator=KhangNA'), session('admin', 'HungDT')))
      .toBe('KhangNA')
    expect(resolveEvaluatorScope(params('evaluator=KhangNA'), session('moderator', 'HungDT')))
      .toBe('KhangNA')
  })

  it('gives a manager the whole team when they picked nobody', () => {
    expect(resolveEvaluatorScope(params(''), session('admin', 'HungDT'))).toBe('')
  })

  it('pins an evaluator to their own name, whatever the client sent', () => {
    // The client no longer sends this at all; a crafted request still gets scoped.
    expect(resolveEvaluatorScope(params('evaluator=HungDT'), session('evaluator', 'KhangNA')))
      .toBe('KhangNA')
    expect(resolveEvaluatorScope(params(''), session('evaluator', 'KhangNA')))
      .toBe('KhangNA')
  })

  it('matches nothing rather than everything for a name-less non-manager', () => {
    // The sentinel is the safe direction: no name must never mean "all rows".
    const scope = resolveEvaluatorScope(params('evaluator=HungDT'), null)
    expect(scope.trim()).toBe('__no_evaluator__')
    expect(scope).not.toBe('')
  })

  it('opens up only under SKIP_AUTH, which is local dev', () => {
    process.env.SKIP_AUTH = 'true'
    expect(resolveEvaluatorScope(params('evaluator=KhangNA'), null)).toBe('KhangNA')
    expect(resolveEvaluatorScope(params(''), null)).toBe('')
  })
})

describe('Report owner on the Short List', () => {
  const owner = session('evaluator', 'TienNH', 'report_owner')

  it('sees the whole team on the Short List batch view, and can pick an evaluator', () => {
    expect(resolveEvaluatorScope(params('category=puzzle&conclusions=List_Idea'), owner)).toBe('')
    expect(resolveEvaluatorScope(params('category=puzzle&conclusions=List_Idea&evaluator=KhangNA'), owner)).toBe('KhangNA')
  })

  it('sees the whole team on Monthly (positive final conclusions only)', () => {
    expect(resolveEvaluatorScope(params('category=all&final_conclusions=Insight,Priority IV'), owner)).toBe('')
  })

  it('keeps the whole team on a Short List search that keeps its scope', () => {
    expect(resolveEvaluatorScope(params('category=all&q=sand&scope=keep&conclusions=List_Idea'), owner)).toBe('')
  })

  it('stays own-only everywhere else', () => {
    // Evaluate tab: no conclusion scope, or a search that drops it.
    expect(resolveEvaluatorScope(params('category=puzzle&evaluator=KhangNA'), owner)).toBe('TienNH')
    expect(resolveEvaluatorScope(params('category=all&q=sand&conclusions=List_Idea'), owner)).toBe('TienNH')
    // Other conclusions, or List_Idea mixed with others.
    expect(resolveEvaluatorScope(params('conclusions=Bypass'), owner)).toBe('TienNH')
    expect(resolveEvaluatorScope(params('conclusions=List_Idea,Bypass'), owner)).toBe('TienNH')
    // "Not decided yet" is not a short-listed game.
    expect(resolveEvaluatorScope(params('final_conclusions=Insight,(none)'), owner)).toBe('TienNH')
    // Record view keeps its own recorder scope.
    expect(resolveEvaluatorScope(params('conclusions=List_Idea&record_view=1'), owner)).toBe('TienNH')
  })

  it('a recorder or a plain evaluator gets nothing extra on the Short List', () => {
    expect(resolveEvaluatorScope(params('conclusions=List_Idea'), session('evaluator', 'TienNH', 'recorder'))).toBe('TienNH')
    expect(resolveEvaluatorScope(params('conclusions=List_Idea'), session('evaluator', 'TienNH'))).toBe('TienNH')
  })
})
