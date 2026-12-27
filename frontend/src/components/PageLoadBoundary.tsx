import { Component, type ReactNode } from 'react'
import { Button } from './ui/button'

// How Chromium, Firefox, Safari and Vite each say that a file of a page could not be fetched.
const NOT_FETCHED = /dynamically imported module|Importing a module script failed|Unable to preload CSS/i

interface Props {
  children: ReactNode
  /** The address. Opening another one clears the message. */
  path?: string
  /** For a public page, which has no menu or frame around it. */
  plain?: boolean
}

/**
 * Says that a page didn't load when one of its files could not be fetched, and leaves everything around it working. The
 * browser remembers the failure, so only a reload can fetch the file again, and only the owner starts one: it could stop
 * an upload. The service worker has made the second try by now (public/sw.js). Any other error goes on to ErrorBoundary.
 */
export class PageLoadBoundary extends Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidUpdate(previous: Props) {
    if (this.state.error && previous.path !== this.props.path) this.setState({ error: null })
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    if (!NOT_FETCHED.test(error.message)) throw error
    const message = (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-2 px-6 py-16 text-center">
        <h1 className="text-xl font-semibold tracking-tight">This page didn't load</h1>
        <p className="text-sm text-muted-foreground">Check your connection, then try again.</p>
        <Button type="button" className="mt-4" onClick={() => window.location.reload()}>Reload</Button>
      </div>
    )
    return this.props.plain ? <main className="flex min-h-dvh flex-col justify-center bg-background text-foreground">{message}</main> : message
  }
}
