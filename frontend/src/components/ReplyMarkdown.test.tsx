// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { ReplyMarkdown } from './ReplyMarkdown'

afterEach(cleanup)

it.each(['javascript:planted()', 'JaVaScRiPt:planted()', 'java\nscript:planted()', 'data:text/html,planted', 'vbscript:planted()'])(
  'never makes a link that runs code: %s', address => {
    const { container } = render(<ReplyMarkdown>{`[open](<${address}>)`}</ReplyMarkdown>)
    expect(container.querySelector('a')?.getAttribute('href') ?? '').toBe('')
  })

it('shows HTML in a reply as text', () => {
  const { container } = render(<ReplyMarkdown>{'Your bill <img src=x onerror="planted()"> says <script>planted()</script>'}</ReplyMarkdown>)
  expect(container.querySelector('img, script')).toBeNull()
  expect(container).toHaveTextContent('<img src=x onerror="planted()">')
})

it('loads no picture a reply names, because the address could carry what the document says', () => {
  const { container } = render(<ReplyMarkdown>{'Total ![the amount](https://example.com/p.png?total=45) due'}</ReplyMarkdown>)
  expect(container.querySelector('img')).toBeNull()
  expect(container).toHaveTextContent('Total the amount due')
})

it('keeps ordinary links and formatting', () => {
  render(<ReplyMarkdown>{'**Due** on [the site](https://example.com/)'}</ReplyMarkdown>)
  expect(screen.getByText('Due').tagName).toBe('STRONG')
  expect(screen.getByRole('link', { name: 'the site' })).toHaveAttribute('href', 'https://example.com/')
})
