import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { execFileSync } from 'node:child_process'
import { checkRelease, parseVersion, compareVersions, allows } from './check-release.mjs'
import { COMPONENT, INDEX, RFC, USE_CASES, WORKFLOW, edit, project, removeProjects, withStatement, withUseCases } from './fixtures.mjs'

afterEach(removeProjects)

const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const write = (root, path, content) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content) }
const manifest = (version) => `${JSON.stringify({ name: '@x/secrets', version })}\n`
const index = (workflow) => `---\ntype: docs-index\nworkflow: ${workflow}\nlevels: [unit, e2e]\n---\n\n# Docs\n\n[store](architecture/store/README.md), [rfcs](rfcs/README.md)\n`
const CHANGED = edit(COMPONENT, '`getSecret` returns `undefined` only on NOT_FOUND.', '`getSecret` returns `undefined` on NOT_FOUND and PERMISSION_DENIED.')
const ADDED = withStatement('#### STORE.SECRET-3 · Reads are cached\n\nA read is cached for a minute.\n\n- Test: unverified\n- Level: unit')

function commitAll (root, message) {
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', message)
  return git(root, 'rev-parse', '--short', 'HEAD')
}

/** A monorepo whose `@x/secrets` package is released at 1.2.0, under workflow `workflow`. */
function releasedProject (workflow = '3.0.0') {
  const root = project({
    'docs/WORKFLOW.md': WORKFLOW.replace('1.0.0', workflow),
    'docs/README.md': index(workflow),
    'packages/secrets/package.json': manifest('1.2.0'),
    'packages/secrets/src/index.ts': 'export {}\n',
    'packages/demo/package.json': `${JSON.stringify({ name: '@x/demo', version: '0.0.1', private: true })}\n`
  })
  git(root, 'init', '-q')
  commitAll(root, 'one')
  git(root, 'tag', '@x/secrets@1.2.0')
  return root
}

function rfcFor (commit, changes, summary, status) {
  const implemented = edit(edit(RFC, 'number: 1', 'number: 2'), 'status: draft\ncommits: []', `status: ${status}\ncommits: [${commit}]\nchanges: [${changes}]`)
  return edit(edit(implemented, 'Implements STORE.SECRET-2 (STORE.D-1).', summary), '## Files\n\nNone.', '## Files\n\n| File | Change |\n| :-- | :-- |\n| `packages/secrets/src/index.ts` | change |')
}

/** Changes the Specification to `component` in the secrets package, through an RFC unless `rfc` is false. */
function change (root, { component, changes = '', summary = 'Changes the secrets.', rfc = true, status = 'implemented' }) {
  write(root, 'docs/architecture/store/secrets.md', component)
  write(root, 'packages/secrets/src/index.ts', 'export const changed = 1\n')
  const commit = commitAll(root, 'feat: change the secrets')
  if (!rfc) return
  write(root, 'docs/rfcs/0002-change.md', rfcFor(commit, changes, summary, status))
  commitAll(root, 'docs: implemented')
}

function release (root, version) {
  write(root, 'packages/secrets/package.json', manifest(version))
  const { report, plan, packages } = checkRelease(join(root, 'docs'))
  return { entries: report.entries.map(e => `${e.level}: ${e.message}`), plan, packages }
}

const v = parseVersion

describe('check-release', () => {
  test('versions compare by semantic versioning precedence', () => {
    const order = ['1.0.0-alpha.2', '1.0.0-alpha.10', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0', '1.0.1', '1.1.0', '2.0.0']
    assert.deepEqual([...order].reverse().map(v).sort(compareVersions).map(x => x.text), order)
    assert.equal(v('1.2'), null)
  })

  test('a stable version needs a major for breaking and a minor for added changes', () => {
    assert.equal(allows(v('1.2.0'), v('2.0.0'), 'breaking'), true)
    assert.equal(allows(v('1.2.0'), v('1.3.0'), 'breaking'), false)
    assert.equal(allows(v('1.2.0'), v('1.3.0'), 'added'), true)
    assert.equal(allows(v('1.2.0'), v('1.2.1'), 'added'), false)
    assert.equal(allows(v('1.2.0'), v('1.2.1'), 'compatible'), true)
  })

  test('0.y.z needs a minor for breaking changes; 0.0.z and prereleases are exempt', () => {
    assert.equal(allows(v('0.6.2'), v('0.7.0'), 'breaking'), true)
    assert.equal(allows(v('0.6.2'), v('0.6.3'), 'breaking'), false)
    assert.equal(allows(v('0.6.2'), v('0.6.3'), 'added'), true)
    assert.equal(allows(v('0.0.26'), v('0.0.27'), 'breaking'), true)
    assert.equal(allows(v('1.0.0'), v('1.0.1-alpha.21'), 'breaking'), true)
  })

  test('a classified breaking change needs a new major, and names its RFC in the plan', () => {
    const root = releasedProject()
    change(root, { component: CHANGED, changes: 'STORE.SECRET-1 breaking' })
    assert.deepEqual(release(root, '1.3.0').entries, ['error: @x/secrets 1.3.0 is too low for the statement changes since @x/secrets@1.2.0, the largest of them breaking'])
    const { entries, plan } = release(root, '2.0.0')
    assert.deepEqual(entries, [])
    assert.deepEqual(plan, [{ name: '@x/secrets', manifest: 'packages/secrets/package.json', version: '2.0.0', baseline: '@x/secrets@1.2.0', required: 'breaking', rfcs: [{ number: 2, title: 'Cleanup', summary: 'Changes the secrets.' }] }])
  })

  test('a prerelease may carry a breaking change', () => {
    const root = releasedProject()
    change(root, { component: CHANGED, changes: 'STORE.SECRET-1 breaking' })
    assert.deepEqual(release(root, '1.3.0-alpha.0').entries, [])
  })

  test('a changed statement that no RFC classifies is an error', () => {
    const root = releasedProject()
    change(root, { component: CHANGED, rfc: false })
    assert.deepEqual(release(root, '2.0.0').entries, ['error: STORE.SECRET-1 is changed since @x/secrets@1.2.0, and no RFC implemented since classifies it in changes'])
  })

  test('an added statement needs a minor when an RFC names it, and none when it documents existing behavior', () => {
    const named = releasedProject()
    change(named, { component: ADDED, summary: 'Adds STORE.SECRET-3.' })
    assert.deepEqual(release(named, '1.2.1').entries, ['error: @x/secrets 1.2.1 is too low for the statement changes since @x/secrets@1.2.0, the largest of them added'])
    assert.deepEqual(release(named, '1.3.0').entries, [])
    const documented = releasedProject()
    change(documented, { component: ADDED, rfc: false })
    assert.deepEqual(release(documented, '1.2.1').entries, [])
  })

  test('an RFC still being audited counts for the release impact', () => {
    const root = releasedProject()
    change(root, { component: ADDED, summary: 'Adds STORE.SECRET-3.', status: 'auditing' })
    assert.deepEqual(release(root, '1.2.1').entries, ['error: @x/secrets 1.2.1 is too low for the statement changes since @x/secrets@1.2.0, the largest of them added'])
    assert.deepEqual(release(root, '1.3.0').entries, [])
  })

  test('a released version plans nothing, a lower one is an error, and private packages are left out', () => {
    const root = releasedProject()
    const unchanged = release(root, '1.2.0')
    assert.deepEqual(unchanged.plan, [])
    assert.deepEqual(unchanged.packages, [{ name: '@x/secrets', version: '1.2.0', released: true }])
    assert.deepEqual(release(root, '1.1.0').entries, ['error: @x/secrets 1.1.0 is lower than the released 1.2.0'])
  })

  test('the edits since the baseline that shrink what a release proves are listed, and stop nothing', () => {
    const SECRETS = 'docs/architecture/store/secrets.md'
    const root = releasedProject()
    write(root, SECRETS, edit(COMPONENT, '- Level: unit', '- Level: unit, e2e'))
    write(root, 'packages/secrets/package.json', manifest('1.3.0'))
    commitAll(root, 'two')
    git(root, 'tag', '@x/secrets@1.3.0')
    write(root, 'packages/secrets/package.json', manifest('1.3.1'))
    const weakenedBy = (component) => { write(root, SECRETS, component); return checkRelease(join(root, 'docs')) }
    assert.deepEqual(weakenedBy(edit(COMPONENT, '- Level: unit', '- Level: unit, e2e')).weakened, [])
    const lowered = weakenedBy(edit(COMPONENT, '- Level: unit', '- Level: unit (wanted e2e: no run reaches the target yet)'))
    assert.deepEqual(lowered.weakened, [{ id: 'STORE.SECRET-1', change: 'level e2e lowered' }])
    assert.deepEqual(lowered.weakenedSince, ['@x/secrets@1.3.0'])
    assert.equal(lowered.report.entries.filter(e => e.level === 'error').length, 0)
    assert.deepEqual(weakenedBy(edit(edit(COMPONENT, '- Level: unit', '- Level: unit, e2e'), '- Test: `src/secrets.test.ts`', '- Test: unverified')).weakened, [{ id: 'STORE.SECRET-1', change: 'test files dropped' }])
    assert.deepEqual(weakenedBy(edit(edit(COMPONENT, '- Level: unit', '- Level: unit, e2e'), '- Test: `src/secrets.test.ts`', '- Test: none yet\n- State: new (no RFC yet)')).weakened, [{ id: 'STORE.SECRET-1', change: 'current again new' }])
  })

  test('a baseline from before the namespaces is compared by its former IDs', () => {
    const former = (text) => text.replaceAll('STORE.SECRET-', 'SEC-').replaceAll('STORE.', 'X').replace(/X([UDFSQJ])-/g, 'X$1').replace('codes: [SECRET]', 'codes: [SEC]').replace('namespace: STORE', 'prefix: X')
    const root = releasedProject()
    write(root, 'docs/architecture/store/secrets.md', former(COMPONENT))
    write(root, 'docs/architecture/store/README.md', former(INDEX))
    commitAll(root, 'as it was')
    git(root, 'tag', '-f', '@x/secrets@1.2.0')
    write(root, 'docs/architecture/store/secrets.md', COMPONENT)
    write(root, 'docs/architecture/store/README.md', INDEX)
    write(root, 'docs/former-ids.md', '---\ntype: former-ids\n---\n\n# Former IDs\n\n| Former | Now |\n| :-- | :-- |\n| `X` | `STORE` |\n| `SEC` | `STORE.SECRET` |\n')
    commitAll(root, 'docs: namespaces')
    assert.deepEqual(release(root, '1.2.1').entries, [])
    change(root, { component: CHANGED, rfc: false })
    assert.deepEqual(release(root, '1.2.1').entries, ['error: STORE.SECRET-1 is changed since @x/secrets@1.2.0, and no RFC implemented since classifies it in changes'])
  })

  test('a scenario gone since the baseline is listed', () => {
    const root = releasedProject()
    const files = (useCases) => Object.entries(withUseCases(useCases))
    for (const [path, content] of files(USE_CASES)) write(root, path, content)
    write(root, 'packages/secrets/package.json', manifest('1.3.0'))
    commitAll(root, 'two')
    git(root, 'tag', '@x/secrets@1.3.0')
    write(root, 'packages/secrets/package.json', manifest('1.3.1'))
    for (const [path, content] of files(USE_CASES.replaceAll('STORE.J-1a', 'STORE.J-1b'))) write(root, path, content)
    assert.deepEqual(checkRelease(join(root, 'docs')).weakened, [{ id: 'STORE.J-1a', change: 'scenario removed' }])
  })

  test('a scenario that names a new statement since the baseline is listed', () => {
    const root = releasedProject()
    const files = (useCases) => Object.entries(withUseCases(useCases))
    for (const [path, content] of files(USE_CASES)) write(root, path, content)
    write(root, 'packages/secrets/package.json', manifest('1.3.0'))
    commitAll(root, 'two')
    git(root, 'tag', '@x/secrets@1.3.0')
    write(root, 'packages/secrets/package.json', manifest('1.3.1'))
    for (const [path, content] of files(edit(USE_CASES, 'STORE.SECRET-1', 'STORE.SECRET-1, STORE.SECRET-2'))) write(root, path, content)
    assert.deepEqual(checkRelease(join(root, 'docs')).weakened, [{ id: 'STORE.J-1a', change: 'scenario new again' }])
  })

  test('a scenario that already named a new statement at the baseline is not listed', () => {
    const root = releasedProject()
    const files = (useCases) => Object.entries(withUseCases(useCases))
    for (const [path, content] of files(edit(USE_CASES, 'STORE.SECRET-1', 'STORE.SECRET-1, STORE.SECRET-2'))) write(root, path, content)
    write(root, 'packages/secrets/package.json', manifest('1.3.0'))
    commitAll(root, 'two')
    git(root, 'tag', '@x/secrets@1.3.0')
    write(root, 'packages/secrets/package.json', manifest('1.3.1'))
    assert.deepEqual(checkRelease(join(root, 'docs')).weakened, [])
  })

  test('with no package to release, nothing is compared, and the record can say so', () => {
    const root = releasedProject()
    write(root, 'docs/architecture/store/secrets.md', edit(COMPONENT, '- Level: unit', '- Level: e2e'))
    const { weakened, weakenedSince } = checkRelease(join(root, 'docs'))
    assert.deepEqual([weakened, weakenedSince], [[], []])
  })

  test('narrowing scenario-levels is listed', () => {
    const root = releasedProject()
    write(root, 'docs/README.md', index('3.0.0').replace('levels: [unit, e2e]', 'levels: [unit, e2e]\nscenario-levels: [e2e]'))
    write(root, 'packages/secrets/package.json', manifest('1.3.0'))
    commitAll(root, 'two')
    git(root, 'tag', '@x/secrets@1.3.0')
    write(root, 'packages/secrets/package.json', manifest('1.3.1'))
    write(root, 'docs/README.md', index('3.0.0').replace('levels: [unit, e2e]', 'levels: [unit, e2e]\nscenario-levels: []'))
    assert.deepEqual(checkRelease(join(root, 'docs')).weakened, [{ id: 'scenario-levels', change: 'e2e dropped' }])
  })

  test('a baseline from before workflow 3.0.0 is not checked', () => {
    const root = releasedProject('2.2.0')
    change(root, { component: CHANGED, rfc: false })
    assert.deepEqual(release(root, '1.2.1').entries, ['warning: @x/secrets@1.2.0 predates workflow 3.0.0: release impact not checked'])
  })
})
