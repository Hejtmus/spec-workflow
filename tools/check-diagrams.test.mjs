import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { checkDiagrams } from './check-diagrams.mjs'
import { COMPONENT, RFC, project, removeProjects } from './fixtures.mjs'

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

  test('the diagrams of a document that does not conform yet are not checked', async () => {
    const root = project({ 'docs/architecture/old.md': `---\ntype: architecture\ntitle: Old\nconforms: false\n---\n\n# Old\n\n${fence}mermaid\nflowchart LR\n  a[(] --> b\n${fence}\n` })
    assert.deepEqual(await errors(root), [])
  })

  test('a diagram is parsed as it is written, so an error quotes the document', async () => {
    const sources = []
    const root = project({ 'docs/architecture/store/secrets.md': COMPONENT.replace('Stores secrets.', `Stores secrets.\n\n${fence}mermaid\nflowchart LR\n  a[D-1] --> b\n${fence}\n`) })
    await errors(root, async source => { sources.push(source) })
    assert.ok(sources.some(source => source.includes('a[D-1]')))
  })

  test('every diagram is checked, also after one that fails', async () => {
    const root = withDiagram(`flowchart LR\n  a[(] --> b\n${fence}\n\n${fence}mermaid\nsequenceDiagram\n  A->>B: one; two three`)
    assert.equal((await errors(root)).length, 2)
  })
})
