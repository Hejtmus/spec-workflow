import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { record, passed, NotReusable } from './record.mjs'
import { docsIndex, COMPONENT, edit, project, removeProjects, withStatement, withUseCases } from './fixtures.mjs'

afterEach(removeProjects)

const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const junit = (...cases) => `<testsuites><testsuite name="s">${cases.join('')}</testsuite></testsuites>\n`
const UNVERIFIED = withStatement('#### STORE.SECRET-3 · Reads are cached\n\nA read is cached for a minute.\n\n- Test: unverified\n- Level: unit')

/** A committed project with one package, and a JUnit report holding `cases`. */
function recordedProject (cases, overrides = {}) {
  const root = project({ 'package.json': '{ "name": "secrets", "version": "1.0.0" }\n', ...overrides })
  writeFileSync(join(root, 'report.xml'), junit(...cases))
  git(root, 'init', '-q')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'one')
  return root
}

const recordOf = (root, build = 'passed', deferred = []) => record({ docsDir: join(root, 'docs'), junit: [{ level: 'unit', path: join(root, 'report.xml') }], deferred, build }).record

describe('record', () => {
  test('a document is reviewed when its reviewed commit is set and nothing changed since, and an unreviewed one does not block a release', () => {
    const root = recordedProject(['<testcase name="STORE.SECRET-1: reads"/>'])
    const hash = git(root, 'rev-parse', '--short', 'HEAD')
    writeFileSync(join(root, 'docs/architecture/store/secrets.md'), edit(COMPONENT, 'verified: abc1234', `verified: abc1234\nreviewed: ${hash}`))
    const verification = recordOf(root)
    assert.deepEqual(verification.documents, { total: 2, reviewed: 1, unreviewed: ['architecture/store/README.md'] })
    assert.equal(verification.releasable, true)
  })

  test('the record states the commit, the checks, the statements, the tests and the packages', () => {
    const root = recordedProject(['<testcase name="STORE.SECRET-1: reads"/>', '<testcase name="unrelated"/>', '<testcase name="later"><skipped/></testcase>'], { 'docs/architecture/store/secrets.md': UNVERIFIED })
    const verification = recordOf(root)
    assert.equal(verification.commit, git(root, 'rev-parse', 'HEAD'))
    assert.deepEqual({ ...verification, commit: undefined, created: undefined }, {
      schema: 2,
      workflow: '1.0.0',
      commit: undefined,
      created: undefined,
      checks: { spec_check: 'passed', build: 'passed', tests: 'passed', test_traceability: 'passed', release_impact: 'passed' },
      statements: { total: 2, verified: 1, unverified: ['STORE.SECRET-3'], new: ['STORE.SECRET-2'], without_scenario: [], level_gaps: [{ id: 'STORE.SECRET-3', applied: [], missing: ['unit'] }], known_failures: [] },
      documents: { total: 2, reviewed: 0, unreviewed: ['architecture/store/README.md', 'architecture/store/secrets.md'] },
      use_cases: { total: 0, verified: 0, unverified: [], new: [] },
      scenarios: { total: 0, verified: 0, unverified: [], new: [], uncovered: { e2e: [] } },
      scenario_levels: ['e2e'],
      weakened: [],
      weakened_since: [],
      tests: { total: 3, passed: 2, failed: 0, skipped: 1, carrying_ids: 1, levels: { unit: { total: 3, passed: 2, failed: 0, skipped: 1 } } },
      packages: [{ name: 'secrets', version: '1.0.0', released: false }],
      deferred: [],
      reused: [],
      releasable: true
    })
    assert.equal(passed(verification), true)
  })

  test('a scenario uncovered at a level it requires stops the release', () => {
    const owing = { ...withUseCases(), 'docs/README.md': docsIndex('levels: [unit, e2e]\naudit-from: 1\nscenario-levels: [unit]') }
    const uncovered = recordOf(recordedProject(['<testcase name="STORE.SECRET-1: reads"/>'], owing))
    assert.deepEqual([uncovered.checks.test_traceability, uncovered.scenarios.uncovered, uncovered.releasable, passed(uncovered)], ['failed', { unit: ['STORE.J-1a'] }, false, false])
    const covered = recordOf(recordedProject(['<testcase name="STORE.J-1a, STORE.SECRET-1: reads"/>'], owing))
    assert.deepEqual([covered.checks.test_traceability, covered.scenarios.uncovered, covered.releasable, passed(covered)], ['passed', { unit: [] }, true, true])
  })

  test('a wanted level does not stop a release, and the record lists the statement as below it', () => {
    const lowered = { 'docs/architecture/store/secrets.md': edit(COMPONENT, '- Level: unit', '- Level: unit (wanted e2e: no run reaches the target yet)') }
    const verification = recordOf(recordedProject(['<testcase name="STORE.SECRET-1: reads"/>'], lowered))
    assert.deepEqual(verification.statements.level_gaps, [{ id: 'STORE.SECRET-1', applied: ['unit'], missing: ['e2e'] }])
    assert.equal(verification.releasable, true)
  })

  test('a statement with a marked test that cites its finding is a known failure, is not verified, and stops nothing', () => {
    const files = { 'src/secrets.test.ts': "// STORE.F-1\nit.fails('STORE.SECRET-1: reads', () => {})\n" }
    const verification = recordOf(recordedProject(['<testcase name="STORE.SECRET-1: reads"/>'], files))
    assert.deepEqual(verification.statements.known_failures, [{ id: 'STORE.SECRET-1', finding: 'STORE.F-1' }])
    assert.ok(verification.statements.unverified.includes('STORE.SECRET-1'))
    assert.equal(verification.releasable, true)
  })

  test('a failed build, a failing test or a traceability error fails the record', () => {
    assert.equal(recordOf(recordedProject(['<testcase name="STORE.SECRET-1: reads"/>']), 'failed').checks.build, 'failed')
    const failing = recordOf(recordedProject(['<testcase name="STORE.SECRET-1: reads"><failure/></testcase>']))
    assert.deepEqual([failing.checks.tests, failing.checks.test_traceability, passed(failing)], ['failed', 'failed', false])
    assert.equal(recordOf(recordedProject([])).checks.tests, 'failed', 'a run without tests verifies nothing')
  })

  test('a run that deferred a level is not releasable, even when every check passed', () => {
    const verification = recordOf(recordedProject(['<testcase name="STORE.SECRET-1: reads"/>']), 'passed', ['e2e'])
    assert.deepEqual([passed(verification), verification.deferred, verification.releasable], [true, ['e2e'], false])
  })

  test('a reused report states the run, commit and tree that wrote it, and the basis on which it holds', () => {
    const root = recordedProject(['<testcase name="STORE.SECRET-1: reads"/>'])
    const tree = git(root, 'rev-parse', 'HEAD^{tree}')
    const testMerge = '1'.repeat(40)
    const report = join(root, 'report.xml')
    const verification = record({ docsDir: join(root, 'docs'), junit: [{ level: 'unit', path: report }], reused: [{ path: report, run: '42', commit: testMerge, tree }], build: 'passed' }).record
    assert.deepEqual(verification.reused, [{ report: 'report.xml', level: 'unit', run: '42', commit: testMerge, tree, basis: 'same-tree' }])
    assert.equal(verification.releasable, true)
  })

  test('a reused report that does not hold for HEAD, or is not among the reports, writes no record', () => {
    const root = recordedProject(['<testcase name="STORE.SECRET-1: reads"/>'])
    const report = join(root, 'report.xml')
    const reuse = (reused) => () => record({ docsDir: join(root, 'docs'), junit: [{ level: 'unit', path: report }], reused: [reused], build: 'passed' })
    assert.throws(reuse({ path: report, run: '42', commit: '1'.repeat(40), tree: '2'.repeat(40) }), (error) => error instanceof NotReusable && /report\.xml does not hold for HEAD/.test(error.message))
    assert.throws(reuse({ path: join(root, 'other.xml'), run: '42', commit: '1'.repeat(40), tree: git(root, 'rev-parse', 'HEAD^{tree}') }), (error) => error instanceof NotReusable && /not given with --junit/.test(error.message))
  })

  test('a documentation error fails the spec check', () => {
    const broken = edit(COMPONENT, 'README.md#overview', 'README.md#nowhere')
    assert.equal(recordOf(recordedProject(['<testcase name="STORE.SECRET-1: reads"/>'], { 'docs/architecture/store/secrets.md': broken })).checks.spec_check, 'failed')
  })
})
