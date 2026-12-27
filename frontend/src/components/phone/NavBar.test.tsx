// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { NavBar } from './NavBar'

afterEach(cleanup)

function at(entries: string[]) {
  return render(<MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
    <Routes>
      <Route path="/app/documents" element={<p>Documents list</p>}/>
      <Route path="/app/documents/:id" element={<NavBar title="Document" back={{ label: 'Documents', parent: '/app/documents' }}><button>Bell</button></NavBar>}/>
      <Route path="/app/upload" element={<p>Upload page</p>}/>
    </Routes>
  </MemoryRouter>)
}

describe('NavBar', () => {
  it('goes back through history when there is an in-app entry', async () => {
    at(['/app/upload', '/app/documents/d1'])
    await userEvent.click(screen.getByRole('button', { name: 'Back to Documents' }))
    expect(await screen.findByText('Upload page')).toBeInTheDocument()
  })

  it('goes to the parent when the pushed screen was opened directly', async () => {
    at(['/app/documents/d1'])
    await userEvent.click(screen.getByRole('button', { name: 'Back to Documents' }))
    expect(await screen.findByText('Documents list')).toBeInTheDocument()
  })

  it('is a compact bar on the page background with a bottom border, showing the title and trailing buttons', () => {
    at(['/app/documents/d1'])
    const bar = screen.getByText('Document').closest('header')!
    expect(bar).toHaveClass('phone-navbar', 'bg-background', 'border-b')
    // The page's own heading names the screen for assistive technology.
    expect(screen.getByText('Document').closest('.phone-navbar-title')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('button', { name: 'Back to Documents' })).toHaveClass('press', '-ml-[8px]')
    expect(screen.getByRole('button', { name: 'Bell' })).toBeInTheDocument()
  })

  it('shows a small truncating second line when given one', () => {
    render(<MemoryRouter><NavBar title="DocBot" subtitle="1 needs your yes"/></MemoryRouter>)
    expect(screen.getByText('1 needs your yes')).toHaveClass('truncate', 'text-xs', 'text-muted-foreground')
  })

  it('shows no back button on a root screen', () => {
    render(<MemoryRouter><NavBar title="Documents"/></MemoryRouter>)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('Documents')).toBeInTheDocument()
  })
})
