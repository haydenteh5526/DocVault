// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { NavBar } from './NavBar'

afterEach(cleanup)

function at(entries: string[], props: Partial<Parameters<typeof NavBar>[0]> = {}) {
  return render(<MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
    <Routes>
      <Route path="/app/documents" element={<p>Documents list</p>}/>
      <Route path="/app/documents/:id" element={<NavBar title="October bill" collapsed back={{ label: 'Documents', parent: '/app/documents' }} {...props}><button>Bell</button></NavBar>}/>
      <Route path="/app/upload" element={<p>Upload page</p>}/>
    </Routes>
  </MemoryRouter>)
}

describe('NavBar', () => {
  it('goes back through history when there is an in-app entry', async () => {
    at(['/app/upload', '/app/documents/d1'])
    await userEvent.click(screen.getByRole('button', { name: 'Documents' }))
    expect(await screen.findByText('Upload page')).toBeInTheDocument()
  })

  it('goes to the parent when the pushed screen was opened directly', async () => {
    at(['/app/documents/d1'])
    await userEvent.click(screen.getByRole('button', { name: 'Documents' }))
    expect(await screen.findByText('Documents list')).toBeInTheDocument()
  })

  it('hides the inline title from assistive technology, since the page heading names the screen', () => {
    at(['/app/documents/d1'])
    const title = screen.getByText('October bill')
    expect(title).toHaveAttribute('aria-hidden', 'true')
    expect(title.closest('header')).toHaveAttribute('data-collapsed', 'true')
    expect(screen.getByRole('button', { name: 'Bell' })).toBeInTheDocument()
  })

  it('shows no back button on a root screen and keeps the bar clear until the title collapses', () => {
    render(<MemoryRouter><NavBar title="Documents" collapsed={false}/></MemoryRouter>)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('Documents').closest('header')).toHaveAttribute('data-collapsed', 'false')
  })
})
