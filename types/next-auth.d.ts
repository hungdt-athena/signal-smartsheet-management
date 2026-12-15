import 'next-auth'

declare module 'next-auth' {
  interface Session {
    user: {
      id: number
      email: string
      name: string
      role: 'admin' | 'moderator' | 'evaluator'
      additionalRole: string | null
    }
  }
}
