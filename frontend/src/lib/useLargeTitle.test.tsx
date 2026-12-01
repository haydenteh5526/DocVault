// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import { useLargeTitle } from './useLargeTitle'

let callback: IntersectionObserverCallback = () => {}
const observed: Element[] = []

beforeEach(() => {
  observed.length = 0
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: IntersectionObserverCallback) { callback = cb }
    observe(el: Element) { observed.push(el) }
    disconnect() {}
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function Probe() {
  const { title, collapsed } = useLargeTitle('/app/documents')
  return <output data-testid="probe">{title}|{collapsed ? 'collapsed' : 'open'}</output>
}

function cross(isIntersecting: boolean) {
  act(() => callback([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver))
}

describe('useLargeTitle', () => {
  it('reports collapsed once the large title has left the viewport, and not before', () => {
    render(<><Probe/><div id="content"><h1 data-large-title>Documents</h1></div></>)
    expect(screen.getByTestId('probe')).toHaveTextContent('Documents|open')
    expect(observed[0]).toHaveTextContent('Documents')
    cross(true)
    expect(screen.getByTestId('probe')).toHaveTextContent('Documents|open')
    cross(false)
    expect(screen.getByTestId('probe')).toHaveTextContent('Documents|collapsed')
    cross(true)
    expect(screen.getByTestId('probe')).toHaveTextContent('Documents|open')
  })

  it('always shows the inline title of a pushed screen, which has no large title', () => {
    render(<><Probe/><div id="content"><h2 data-nav-title>October broadband bill</h2></div></>)
    expect(screen.getByTestId('probe')).toHaveTextContent('October broadband bill|collapsed')
    expect(observed).toHaveLength(0)
  })

  it('finds a title that a lazily loaded page renders later', async () => {
    const content = document.createElement('div')
    content.id = 'content'
    document.body.appendChild(content)
    render(<Probe/>)
    expect(screen.getByTestId('probe')).toHaveTextContent('|open')
    await act(async () => { content.innerHTML = '<h1 data-large-title>Upload</h1>' })
    expect(screen.getByTestId('probe')).toHaveTextContent('Upload|open')
    content.remove()
  })
})
