/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { resolve, relative } from 'node:path'
import { expect, it } from 'vitest'

// Titles, excerpts and replies come from uploaded files and models, so nothing may be put into the page as HTML.
// React shows a string as text; use components/Excerpt for the server's <b> marks.
const HTML_SINK = /dangerouslySetInnerHTML|\b(?:inner|outer)HTML\s*\+?=(?!=)|insertAdjacentHTML|document\.write|createContextualFragment|srcDoc/g

const sinks = (code: string) => code.match(HTML_SINK) ?? []

function findings(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = resolve(directory, entry.name)
    if (entry.isDirectory()) return findings(file)
    if (entry.name.includes('.test.') || !/\.[jt]sx?$/.test(entry.name)) return []
    return sinks(readFileSync(file, 'utf8')).map(sink => `${relative(resolve('src'), file)}: ${sink}`)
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
])('fails on a planted %s', planted => {
  expect(sinks(planted)).toHaveLength(1)
})
