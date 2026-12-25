import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { checkDiagrams } from './check-diagrams.mjs'
import { RFC, project, removeProjects } from './fixtures.mjs'

afterEach(removeProjects)

const fence = '```'
const withDiagram = (diagram) => project({ 'docs/rfcs/0001-cleanup.md': `${RFC}\n${fence}mermaid\n${diagram}\n${fence}\n` })
const errors = async (root, parse) => (await checkDiagrams(join(root, 'docs'), parse)).entries

describe('check-diagrams', () => {
  test('the diagrams of a conforming project parse', async () => {
    assert.deepEqual(await errors(project()), [])
  })

  test('a diagram Mermaid cannot parse is an error at the line of its block', async () => {
    const root = withDiagram('flowchart LR\n  a[Open (twice)] --> b')
    const found = await errors(root)
    assert.equal(found.length, 1)
    assert.equal(found[0].level, 'error')
    assert.equal(found[0].rule, 'diagram')
    assert.equal(found[0].line, RFC.split('\n').length + 1)
    assert.match(found[0].message, /^Mermaid cannot parse this diagram: /)
    assert.doesNotMatch(found[0].message, /\n/)
  })

  test('every diagram is checked, also after one that fails', async () => {
    const root = withDiagram(`flowchart LR\n  a[(] --> b\n${fence}\n\n${fence}mermaid\nsequenceDiagram\n  A->>B: one; two three`)
    assert.equal((await errors(root)).length, 2)
  })
})
