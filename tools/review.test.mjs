import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { approve, highlight, reviewPage, wordDiff } from './review.mjs'
import { COMPONENT, edit, project, removeProjects, withUseCases } from './fixtures.mjs'

afterEach(removeProjects)

const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const SECRETS = 'docs/architecture/store/secrets.md'

/** A project with a use case, committed; returns it with the short hash of the commit. */
function committedProject () {
  const root = project(withUseCases())
  git(root, 'init', '-q')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'one')
  return { root, hash: git(root, 'rev-parse', '--short', 'HEAD') }
}

/** secrets.md reviewed at `hash`, with STORE.SECRET-1 and STORE.SECRET-2 changed since. */
function changeSecrets (root, hash) {
  const component = readFileSync(join(root, SECRETS), 'utf-8')
  const changed = edit(edit(component, 'only on NOT_FOUND.', 'only on NOT_FOUND, never on a timeout.'), 'Old versions are destroyed.', 'Old versions are destroyed after a day.')
  writeFileSync(join(root, SECRETS), edit(changed, 'verified: abc1234', `verified: abc1234\nreviewed: ${hash}`))
}

describe('review', () => {
  test('a node of a map is marked when a document it leads to through a chain changed', () => {
    const middle = '---\ntype: architecture\ntitle: Group\nnamespace: GROUP\ncodes: [RULE]\nverified: abc1234\n---\n\n# Group\n\n## Overview\n\nA group.\n\n```mermaid\nflowchart LR\n  secrets[Secrets]\n  click secrets "store/secrets.md"\n```\n'
    const root = project({ ...withUseCases(), 'docs/architecture/group.md': middle })
    git(root, 'init', '-q')
    const index = readFileSync(join(root, 'docs/README.md'), 'utf-8')
    writeFileSync(join(root, 'docs/README.md'), edit(index, 'click store "architecture/store/README.md"', 'click store "architecture/group.md"'))
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'one')
    const hash = git(root, 'rev-parse', '--short', 'HEAD')
    changeSecrets(root, hash)
    writeFileSync(join(root, 'docs/architecture/group.md'), edit(middle, 'verified: abc1234', `verified: abc1234\nreviewed: ${hash}`))
    assert.match(reviewPage(join(root, 'docs')), /class store changed/)
  })

  test('a word diff marks the removed words with del and the added ones with ins, line by line', () => {
    assert.equal(wordDiff(['a b c'], ['a x c']), 'a <del>b</del> <ins>x</ins> c')
    assert.equal(wordDiff(['a', 'b'], ['a', 'b c', 'd']), 'a\nb <ins>c</ins>\n<ins>d</ins>')
    assert.equal(wordDiff(['a b', 'c'], ['a', 'c']), 'a <del>b</del>\nc')
  })

  test('a sequence diagram step naming a changed statement stands in a rect of its kind, and a flowchart node takes the class of its kind', () => {
    const sequence = ['sequenceDiagram', '  A->>S: get', '  alt missing', '    S-->>A: undefined (STORE.SECRET-1)', '  end', '  Note over A: kept (STORE.SECRET-2)']
    assert.deepEqual(highlight(sequence, { statements: new Map([['STORE.SECRET-1', 'changed'], ['STORE.SECRET-2', 'added']]), nodes: new Map() }), [
      'sequenceDiagram', '  A->>S: get', '  alt missing',
      '    rect rgba(154,103,0,0.15)', '      S-->>A: undefined (STORE.SECRET-1)', '    end',
      '  end',
      '  rect rgba(26,127,55,0.15)', '    Note over A: kept (STORE.SECRET-2)', '  end'
    ])
    assert.deepEqual(highlight(['flowchart LR', '  app --- STORE.J-1 & STORE.J-2'], { statements: new Map(), nodes: new Map([['STORE.J-1', 'changed'], ['STORE.J-2', 'added'], ['STORE.J-9', 'changed']]) }), [
      'flowchart LR', '  app --- STORE.J-1 & STORE.J-2',
      '  classDef changed stroke:#9a6700,stroke-width:3px', '  class STORE.J-1 changed',
      '  classDef new stroke:#1a7f37,stroke-width:3px', '  class STORE.J-2 new'
    ])
  })

  test('the review page shows each changed document since its review, with word diffs, its highlighted diagrams, the system diagram and the RFCs', () => {
    const { root, hash } = committedProject()
    changeSecrets(root, hash)
    const page = reviewPage(join(root, 'docs'), { since: hash, out: join(root, 'review.md') })
    assert.ok(page.includes(`<summary><b>architecture/store/secrets.md</b>: 2 statements changed since ${hash}</summary>`), page)
    assert.ok(!page.includes('<b>architecture/store/README.md</b>'))
    assert.ok(page.includes('> `getSecret` returns `undefined` only on <del>NOT_FOUND.</del> <ins>NOT_FOUND, never on a timeout.</ins>'))
    assert.ok(page.includes('    rect rgba(154,103,0,0.15)\n      S-->>A: undefined (STORE.SECRET-1)\n    end'))
    assert.ok(page.includes('  app --- STORE.J-1\n  classDef changed stroke:#9a6700,stroke-width:3px\n  class STORE.J-1 changed'))
    assert.ok(page.includes('  click store "architecture/store/README.md"\n  classDef changed stroke:#9a6700,stroke-width:3px\n  class store changed'))
    assert.ok(page.includes('- [RFC-0001: Cleanup](docs/rfcs/0001-cleanup.md), draft: STORE.SECRET-2'))
  })

  test('the page shows what changed in the sections of the index on placement and on testing, whose comments do not count', () => {
    const { root, hash } = committedProject()
    const index = readFileSync(join(root, 'docs/README.md'), 'utf-8')
    const page = (text) => { writeFileSync(join(root, 'docs/README.md'), text); return reviewPage(join(root, 'docs'), { since: hash }) }
    const prose = page(edit(index, 'The unit and e2e tests run in the test process', 'The unit and e2e tests run against an emulator'))
    assert.ok(prose.includes(`## docs/README.md, since ${hash}`), prose)
    assert.ok(prose.includes('**Testing and release**, changed:'))
    assert.ok(prose.includes('<del>in the test process</del> <ins>against an emulator</ins>'), prose)
    assert.ok(!prose.includes('**Placement**'))
    const diagram = page(edit(index, "Linked into the caller's process; owns nothing.", "Linked into the caller's process.\n\n```mermaid\nflowchart TB\n  app[The app]\n```"))
    assert.ok(diagram.includes('**Placement**, changed:'))
    assert.ok(diagram.includes('*Now*\n\n```mermaid\nflowchart TB\n  app[The app]\n```'), diagram)
    assert.ok(!diagram.includes('*Before*'))
    assert.ok(!page(edit(index, 'The unit and e2e tests run', '<!-- noted -->\nThe unit and e2e tests run')).includes('## docs/README.md'))
  })

  test('with no commit to compare with, the sections of the index are not shown', () => {
    const { root } = committedProject()
    writeFileSync(join(root, 'docs/README.md'), edit(readFileSync(join(root, 'docs/README.md'), 'utf-8'), 'The unit and e2e tests run in the test process', 'The unit and e2e tests run against an emulator'))
    assert.ok(!reviewPage(join(root, 'docs')).includes('**Testing and release**'))
  })

  test('--since refuses what is not a commit', () => {
    const { root, hash } = committedProject()
    const run = (since) => spawnSync('node', [fileURLToPath(new URL('./review.mjs', import.meta.url)), join(root, 'docs'), '--since', since], { encoding: 'utf-8' })
    assert.deepEqual([run('deadbeef').status, run('deadbeef').stderr], [2, 'deadbeef is not a commit\n'])
    assert.equal(run(hash).status, 0)
  })

  test('a document without changes since its review is left out', () => {
    const { root, hash } = committedProject()
    writeFileSync(join(root, SECRETS), edit(readFileSync(join(root, SECRETS), 'utf-8'), 'verified: abc1234', `verified: abc1234\nreviewed: ${hash}`))
    assert.ok(reviewPage(join(root, 'docs'), { since: hash }).includes('No document changed since its review.'))
  })

  test('approving sets reviewed to HEAD, and refuses a document with changes that are not committed', () => {
    const { root, hash } = committedProject()
    assert.deepEqual(approve(join(root, 'docs'), [join(root, SECRETS)]), { approved: [`${SECRETS.slice(5)} reviewed at ${hash}`], errors: [] })
    assert.ok(readFileSync(join(root, SECRETS), 'utf-8').includes(`verified: abc1234\nreviewed: ${hash}\n---`))
    git(root, 'commit', '-q', '-am', 'reviewed')
    const head = git(root, 'rev-parse', '--short', 'HEAD')
    approve(join(root, 'docs'), [join(root, SECRETS)])
    assert.ok(readFileSync(join(root, SECRETS), 'utf-8').includes(`verified: abc1234\nreviewed: ${head}\n---`))
    git(root, 'commit', '-q', '-am', 'reviewed again')
    changeSecrets(root, head)
    assert.deepEqual(approve(join(root, 'docs'), [join(root, SECRETS)]).errors, [`${SECRETS.slice(5)} has changes that are not committed: commit them, then approve`])
    git(root, 'commit', '-q', '-am', 'changed')
    const background = join(root, 'docs/architecture/store/secrets.background.md')
    writeFileSync(background, `${readFileSync(background, 'utf-8')}\n## History\n\nIt was otherwise.\n`)
    assert.deepEqual(approve(join(root, 'docs'), [join(root, SECRETS)]).errors, [`${SECRETS.slice(5)} has changes that are not committed: commit them, then approve`], 'its background is reviewed with it')
    assert.deepEqual(approve(join(root, 'docs'), [join(root, 'docs/rfcs/0001-cleanup.md')]).errors, ['rfcs/0001-cleanup.md is not an architecture document'])
  })
})
