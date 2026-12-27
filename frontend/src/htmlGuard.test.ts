/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { resolve, relative } from 'node:path'
import { expect, it } from 'vitest'

// Titles, excerpts and replies come from uploaded files and models, so nothing may be put into the page as HTML.
// React shows a string as text; use components/Excerpt for the server's <b> marks.
// Case is ignored because the browser's own names differ from React's (srcdoc, srcDoc).
const HTML_SINK = /dangerouslySetInnerHTML|\b(?:inner|outer)HTML\b|insertAdjacentHTML|document\.write|createContextualFragment|srcdoc|DOMParser|parseFromString|(?:set|parse)HTMLUnsafe|rehype-?raw/gi
// Replies become HTML elements in one place, which leaves out scripts, script links and pictures.
const MARKDOWN = /['"]react-markdown['"]/g
const REPLY = 'components/ReplyMarkdown.tsx'

const sinks = (code: string, file = '') => [...code.match(HTML_SINK) ?? [], ...(file === REPLY ? [] : code.match(MARKDOWN) ?? [])]

function findings(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = resolve(directory, entry.name)
    if (entry.isDirectory()) return findings(file)
    if (entry.name.includes('.test.') || !/\.[jt]sx?$/.test(entry.name)) return []
    const name = relative(resolve('src'), file).replace(/\\/g, '/')
    return sinks(readFileSync(file, 'utf8'), name).map(sink => `${name}: ${sink}`)
  })
}

it('puts no text into the page as HTML anywhere in the app', () => {
  expect(findings(resolve('src'))).toEqual([])
})

it.each([
  '<p dangerouslySetInnerHTML={{ __html: text }} />',
  'node.innerHTML = text',
  'node.innerHTML += text',
  'node.outerHTML=text',
  "node.insertAdjacentHTML('beforeend', text)",
  'Object.assign(node, { innerHTML: text })',
  "node['innerHTML'] = text",
  "frame.setAttribute('srcdoc', text)",
  '<iframe srcDoc={text} />',
  'new DOMParser()',
  "parser.parseFromString(text, 'text/html')",
  'node.setHTMLUnsafe(text)',
  'Document.parseHTMLUnsafe(text)',
  "import raw from 'rehype-raw'",
  '<Markdown rehypePlugins={[rehypeRaw]} />',
  "import Markdown from 'react-markdown'",
  'const Markdown = lazy(() => import("react-markdown"))',
])('fails on a planted %s', planted => {
  expect(sinks(planted)).toHaveLength(1)
})

it('allows react-markdown in ReplyMarkdown.tsx only', () => {
  const code = "import Markdown from 'react-markdown'"
  expect(sinks(code, REPLY)).toEqual([])
  expect(sinks(code, 'pages/AskAI.tsx')).toHaveLength(1)
})
