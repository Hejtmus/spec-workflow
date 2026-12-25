import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkResults, readTestCases, parseReport } from './check-results.mjs'
import { COMPONENT, USE_CASES, docsIndex, edit, project, removeProjects, withStatement, withUseCases } from './fixtures.mjs'

afterEach(removeProjects)

const junit = (...cases) => `<?xml version="1.0" encoding="utf-8"?>\n<testsuites>\n<testsuite name="secrets">\n${cases.join('\n')}\n</testsuite>\n</testsuites>\n`
const passed = (name) => `<testcase name="${name}" classname="secrets" time="0.001"/>`
const failed = (name) => `<testcase name="${name}" classname="secrets"><failure message="boom">stack</failure></testcase>`
const skipped = (name) => `<testcase name="${name}" classname="secrets"><skipped type="skipped"/></testcase>`

/** The checker's entries for `root`, given reports by level (`{ unit: xml }`), and the deferred levels. */
function resultsByLevel (root, xmlByLevel, deferred = []) {
  const reports = Object.entries(xmlByLevel).map(([level, xml]) => {
    const path = join(root, `${level}.xml`)
    writeFileSync(path, xml)
    return { level, path }
  })
  return checkResults(join(root, 'docs'), reports, deferred).report.entries.map(e => `${e.level}: ${e.message}`)
}

const results = (root, xml) => resultsByLevel(root, { unit: xml })
const BOTH_LEVELS = edit(COMPONENT, '- Test: \`src/secrets.test.ts\`\n- Level: unit', '- Test: \`src/secrets.test.ts\`\n- Level: unit, e2e')

const REMOVED = '#### ~~STORE.SECRET-3 · Old~~\n\nGone.\n\n- Test: unverified\n- State: removed (RFC-0001)\n\n#### STORE.SECRET-2 · Planned cleanup'

describe('check-results', () => {
  test('a current statement passes with a passing test carrying its ID', () => {
    assert.deepEqual(results(project(), junit(passed('STORE.SECRET-1: reads a missing secret'))), [])
  })

  test('a failing test, or no passing test, is an error', () => {
    assert.deepEqual(results(project(), junit(passed('STORE.SECRET-1: reads'), failed('STORE.SECRET-1: propagates'))), ["error: STORE.SECRET-1: unit test 'STORE.SECRET-1: propagates' failed"])
    assert.deepEqual(results(project(), junit(passed('unrelated'))), ['error: STORE.SECRET-1 has no passing unit test carrying its ID'])
  })

  test('a title with a mistyped code is an error', () => {
    assert.deepEqual(results(project(), junit(passed('STORE.SECRET-1: reads'), passed('STORE.SECRETT-1: reads'))), ["error: test 'STORE.SECRETT-1: reads' carries STORE.SECRETT-1, which is not defined"])
    assert.deepEqual(results(project(), junit(passed('STORE.SECRET-1: reads'), passed('STORE.X-1: reads'))), ["error: test 'STORE.X-1: reads' carries STORE.X-1, which is not defined"])
    assert.deepEqual(results(project(), junit(passed('STORE.SECRET-1: reads'), passed('test_STORE_CASE_1'))), [], 'an identifier that is no ID')
    assert.deepEqual(results(project(), junit(passed('STORE.SECRET-1: reads'), passed('test_STORE_SECRET_9'))), ["error: test 'test_STORE_SECRET_9' carries STORE.SECRET-9, which is not defined"])
  })

  test('a skipped test does not count as passing', () => {
    assert.deepEqual(results(project(), junit(skipped('STORE.SECRET-1: reads'))), ['error: STORE.SECRET-1 has no passing unit test carrying its ID'])
  })

  test('a test carrying an undefined or removed ID is an error', () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '#### STORE.SECRET-2 · Planned cleanup', REMOVED) })
    const entries = results(root, junit(passed('STORE.SECRET-1: reads'), passed('STORE.SECRET-9: ghost'), passed('STORE.SECRET-3: old')))
    assert.deepEqual(entries, ["error: test 'STORE.SECRET-9: ghost' carries STORE.SECRET-9, which is not defined", "error: test 'STORE.SECRET-3: old' carries STORE.SECRET-3, which is removed"])
  })

  test('a new statement need not pass, and an unverified one warns when a test carries it', () => {
    const unverified = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '- Test: `src/secrets.test.ts`', '- Test: unverified') })
    assert.deepEqual(results(unverified, junit(failed('STORE.SECRET-2: destroys old versions'), passed('STORE.SECRET-1: reads'))), ["warning: STORE.SECRET-1 says unverified, but test 'STORE.SECRET-1: reads' carries its ID"])
  })

  test('only declared codes of conforming documents count as IDs', () => {
    const legacy = '---\ntype: architecture\ntitle: Old\nnamespace: OLDEST\ncodes: [OLD]\nconforms: false\n---\n\n# Old\n'
    const root = project({ 'docs/architecture/old.md': legacy })
    assert.deepEqual(results(root, junit(passed('STORE.SECRET-1: reads'), passed('OLDEST.OLD-4: legacy'), passed('parses ISO-8601 dates'))), [])
  })

  test('the statements of a document that does not conform, in a directory that does, are not checked', () => {
    const legacy = '---\ntype: architecture\ntitle: Old\ncodes: [OLD]\nconforms: false\n---\n\n# Old\n'
    const root = project({ 'docs/architecture/store/old.md': legacy })
    assert.deepEqual(results(root, junit(passed('STORE.SECRET-1: reads'), passed('STORE.OLD-4: legacy'))), [])
  })

  test('each level a statement lists needs a passing test of that level', () => {
    const root = project({ 'docs/architecture/store/secrets.md': BOTH_LEVELS })
    assert.deepEqual(resultsByLevel(root, { unit: junit(passed('STORE.SECRET-1: reads')) }), ['error: STORE.SECRET-1 has no passing e2e test carrying its ID'])
    assert.deepEqual(resultsByLevel(root, { unit: junit(passed('STORE.SECRET-1: reads')), e2e: junit(passed('STORE.SECRET-1: reads for real')) }), [])
  })

  test('a deferred level is a warning, and a report of an undeclared level an error', () => {
    const root = project({ 'docs/architecture/store/secrets.md': BOTH_LEVELS })
    assert.deepEqual(resultsByLevel(root, { unit: junit(passed('STORE.SECRET-1: reads')) }, ['e2e']), ['warning: STORE.SECRET-1: its e2e tests are deferred'])
    assert.deepEqual(resultsByLevel(project(), { unit: junit(passed('STORE.SECRET-1: reads')), smoke: junit() }), ['error: level smoke is not declared in docs/README.md levels'])
    assert.deepEqual(resultsByLevel(project(), { unit: junit(passed('STORE.SECRET-1: reads')) }, ['nightly']), ['error: deferred level nightly is not declared in docs/README.md levels'])
  })

  test('use cases and scenarios are verified when every current statement they name is', () => {
    const root = project(withUseCases())
    const path = join(root, 'unit.xml')
    writeFileSync(path, junit(passed('STORE.SECRET-1: reads a missing secret')))
    const { report, useCases, scenarios } = checkResults(join(root, 'docs'), [{ level: 'unit', path }])
    assert.deepEqual(report.entries, [])
    assert.deepEqual(useCases, { total: 1, verified: 1, unverified: [], new: [] })
    assert.deepEqual(scenarios, { total: 1, verified: 1, unverified: [], new: [], uncovered: { e2e: [] } })
  })

  test('a use case naming an unverified statement is listed as unverified, without a warning', () => {
    const unverified = withStatement('#### STORE.SECRET-3 · Reads are cached\n\nA read is cached for a minute.\n\n- Test: unverified\n- Level: unit')
    const root = project(withUseCases(edit(USE_CASES, '| Application | |', '| Application | STORE.SECRET-3 |'), unverified))
    const path = join(root, 'unit.xml')
    writeFileSync(path, junit(passed('STORE.SECRET-1: reads')))
    const { report, useCases } = checkResults(join(root, 'docs'), [{ level: 'unit', path }])
    assert.deepEqual([report.entries, useCases.unverified], [[], ['STORE.J-1']])
  })

  test('a use case or scenario that names only new statements is new, and is not counted', () => {
    const root = project(withUseCases(edit(USE_CASES, 'undefined (STORE.SECRET-1)', 'undefined (STORE.SECRET-2)')))
    const path = join(root, 'unit.xml')
    writeFileSync(path, junit(passed('STORE.SECRET-1: reads')))
    const { useCases, scenarios } = checkResults(join(root, 'docs'), [{ level: 'unit', path }])
    assert.deepEqual([useCases, scenarios], [{ total: 0, verified: 0, unverified: [], new: ['STORE.J-1'] }, { total: 0, verified: 0, unverified: [], new: ['STORE.J-1a'], uncovered: { e2e: [] } }])
  })

  describe('scenario coverage', () => {
    const atE2e = () => project(withUseCases(USE_CASES, BOTH_LEVELS))
    const unit = junit(passed('STORE.SECRET-1: reads'))
    const scenariosOf = (root, e2e) => {
      const paths = { unit: join(root, 'unit.xml'), e2e: join(root, 'e2e.xml') }
      writeFileSync(paths.unit, unit)
      writeFileSync(paths.e2e, e2e)
      return checkResults(join(root, 'docs'), [{ level: 'unit', path: paths.unit }, { level: 'e2e', path: paths.e2e }]).scenarios
    }

    test('a test of the statements alone does not cover a scenario, however many pass', () => {
      const e2e = junit(passed('STORE.SECRET-1: reads for real'))
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e }), ['error: STORE.J-1a has no passing e2e test carrying its ID and a statement it names at that level'])
      assert.deepEqual(scenariosOf(atE2e(), e2e).uncovered, { e2e: ['STORE.J-1a'] })
    })

    test('a passing test of the level carrying the scenario covers it', () => {
      const e2e = junit(passed('STORE.J-1a, STORE.SECRET-1: reads a missing secret'))
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e }), [])
      assert.deepEqual(scenariosOf(atE2e(), e2e).uncovered, { e2e: [] })
    })

    test('a test of another level does not cover it', () => {
      assert.deepEqual(resultsByLevel(atE2e(), { unit: junit(passed('STORE.J-1a, STORE.SECRET-1: reads')), e2e: junit(passed('STORE.SECRET-1: reads for real')) }), ['error: STORE.J-1a has no passing e2e test carrying its ID and a statement it names at that level'])
    })

    test('a failing test carrying the scenario is an error, and leaves it uncovered', () => {
      const e2e = junit(passed('STORE.J-1a, STORE.SECRET-1: reads'), failed('STORE.J-1a: reads again'))
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e }), ["error: STORE.J-1a: e2e test 'STORE.J-1a: reads again' failed"])
      assert.deepEqual(scenariosOf(atE2e(), e2e).uncovered, { e2e: ['STORE.J-1a'] })
    })

    test('a deferred level is a warning', () => {
      assert.deepEqual(resultsByLevel(atE2e(), { unit }, ['e2e']), ['warning: STORE.SECRET-1: its e2e tests are deferred', 'warning: STORE.J-1a: its e2e tests are deferred'])
    })

    test('a title naming a defined use case, or a scenario not defined, is an error', () => {
      const e2e = (name) => junit(passed('STORE.J-1a, STORE.SECRET-1: reads'), passed(name))
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e: e2e('STORE.J-1: reads') }), ["error: test 'STORE.J-1: reads' carries the use case STORE.J-1: a test carries the ID of a scenario"])
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e: e2e('STORE.J-9z: reads') }), ["error: test 'STORE.J-9z: reads' carries STORE.J-9z, which is not defined"])
    })

    test('a word that looks like a use case but is not one is only a warning', () => {
      const e2e = junit(passed('STORE.J-1a, STORE.SECRET-1: reads'), passed('parses an STORE.J-45 pinout'))
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e }), ["warning: test 'parses an STORE.J-45 pinout' carries STORE.J-45, which looks like a use case and is not defined"])
    })

    test('a test carrying the scenario and none of its statements at the level does not cover it', () => {
      const missing = 'error: STORE.J-1a has no passing e2e test carrying its ID and a statement it names at that level'
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e: junit(passed('STORE.SECRET-1: reads'), passed('STORE.J-1a: smoke')) }), [missing])
    })

    test('a scenario that names a new statement beside a current one is new, and requires no level', () => {
      const pending = edit(USE_CASES, 'STORE.SECRET-1', 'STORE.SECRET-1, STORE.SECRET-2')
      const root = project(withUseCases(pending, BOTH_LEVELS))
      const e2e = junit(passed('STORE.SECRET-1: reads for real'))
      assert.deepEqual(resultsByLevel(root, { unit, e2e }), [])
      const reports = [{ level: 'unit', path: join(root, 'unit.xml') }, { level: 'e2e', path: join(root, 'e2e.xml') }]
      const { scenarios, useCases } = checkResults(join(root, 'docs'), reports)
      assert.deepEqual(scenarios, { total: 0, verified: 0, unverified: [], new: ['STORE.J-1a'], uncovered: { e2e: [] } })
      assert.deepEqual(useCases, { total: 1, verified: 1, unverified: [], new: [] })
    })

    test('a failing test carrying a new scenario is still an error', () => {
      const pending = edit(USE_CASES, 'STORE.SECRET-1', 'STORE.SECRET-1, STORE.SECRET-2')
      const e2e = junit(passed('STORE.SECRET-1: reads for real'), failed('STORE.J-1a, STORE.SECRET-1: reads'))
      assert.deepEqual(resultsByLevel(project(withUseCases(pending, BOTH_LEVELS)), { unit, e2e }), ["error: STORE.SECRET-1: e2e test 'STORE.J-1a, STORE.SECRET-1: reads' failed", "error: STORE.J-1a: e2e test 'STORE.J-1a, STORE.SECRET-1: reads' failed"])
    })

    test('the namespace of a document that does not conform is not read from titles', () => {
      const old = '---\ntype: architecture\ntitle: Old\nnamespace: OLD\ncodes: [RULE]\nconforms: false\nverified: abc1234\n---\n\n# Old\n'
      const root = project({ ...withUseCases(USE_CASES, BOTH_LEVELS), 'docs/architecture/old.md': old })
      assert.deepEqual(resultsByLevel(root, { unit, e2e: junit(passed('STORE.J-1a, STORE.SECRET-1: reads'), passed('OLD.J-1a: reads')) }), [])
    })

    test('the scenarios of a document count also when its index does not conform yet, and by a name with underscores', () => {
      const root = project({ ...withUseCases(USE_CASES, BOTH_LEVELS), 'docs/architecture/store/README.md': '---\ntype: architecture-index\ntitle: Store\nnamespace: STORE\ncodes: []\nconforms: false\nverified: abc1234\n---\n\n# Store\n' })
      assert.deepEqual(resultsByLevel(root, { unit, e2e: junit(passed('STORE.J-1a, STORE.SECRET-1: reads'), passed('STORE.J-9z: reads')) }), ["error: test 'STORE.J-9z: reads' carries STORE.J-9z, which is not defined"])
      assert.deepEqual(resultsByLevel(root, { unit, e2e: junit(passed('test_STORE_J_1a_STORE_SECRET_1_reads')) }), [])
    })

    test('a scenario requires only the levels of scenario-levels at which it names a statement with tests', () => {
      assert.deepEqual(results(project(withUseCases()), junit(passed('STORE.SECRET-1: reads'))), [])
      const unverified = edit(BOTH_LEVELS, '- Test: `src/secrets.test.ts`\n', '- Test: unverified\n')
      assert.deepEqual(resultsByLevel(project(withUseCases(USE_CASES, unverified)), { unit: junit(), e2e: junit() }), [])
    })

    test('with an empty scenario-levels nothing is required', () => {
      const root = project({ ...withUseCases(USE_CASES, BOTH_LEVELS), 'docs/README.md': docsIndex('levels: [unit, e2e]\naudit-from: 1\nscenario-levels: []') })
      assert.deepEqual(resultsByLevel(root, { unit, e2e: junit(passed('STORE.SECRET-1: reads for real')) }), [])
    })
  })

  test('captured output is not an outcome, and a test not run is skipped', () => {
    const noisy = '<testcase name="STORE.SECRET-1: reads"><system-out><![CDATA[<error code="1"/>]]></system-out></testcase>'
    assert.deepEqual(results(project(), junit(noisy)), [])
    const closesEarly = '<testcase name="STORE.SECRET-1: reads"><system-out>&lt;x&gt; </testcase></system-out><failure message="boom"/></testcase>'
    assert.deepEqual(results(project(), junit(closesEarly)), ["error: STORE.SECRET-1: unit test 'STORE.SECRET-1: reads' failed", 'error: STORE.SECRET-1 has no passing unit test carrying its ID'])
    const phantom = '<system-out><testcase name="STORE.SECRET-1: phantom"/></system-out>'
    assert.deepEqual(results(project(), junit(phantom)), ['error: STORE.SECRET-1 has no passing unit test carrying its ID'])
    const selfClosed = '<testcase name="STORE.SECRET-1: reads"><system-out/></testcase><testcase name="other"><system-out>x</system-out></testcase>'
    assert.deepEqual(results(project(), junit(selfClosed)), [])
    assert.deepEqual(results(project(), junit('<testcase name="STORE.SECRET-1: reads"><failure><![CDATA[boom]]></failure></testcase>')), ["error: STORE.SECRET-1: unit test 'STORE.SECRET-1: reads' failed", 'error: STORE.SECRET-1 has no passing unit test carrying its ID'])
    assert.deepEqual(results(project(), junit('<testcase name="STORE.SECRET-1: reads" status="notrun"/>')), ['error: STORE.SECRET-1 has no passing unit test carrying its ID'])
    assert.deepEqual(results(project(), junit('<testcase name="STORE.SECRET-1: reads"><system-out>x</system-out><failure message="boom"/></testcase>')), ["error: STORE.SECRET-1: unit test 'STORE.SECRET-1: reads' failed", 'error: STORE.SECRET-1 has no passing unit test carrying its ID'])
  })

  test('a statement whose test is still marked as expected to fail has no evidence', () => {
    const message = 'error: STORE.SECRET-1: src/secrets.test.ts marks a test carrying it as expected to fail, citing no finding that names it (WORKFLOW §8.2)'
    const report = junit(passed('STORE.SECRET-1: reads'))
    assert.deepEqual(results(project({ 'src/secrets.test.ts': "it.fails('STORE.SECRET-1: reads', () => {})\n" }), report), [message])
    assert.deepEqual(results(project({ 'src/secrets.test.ts': "it.fails(\n  'STORE.SECRET-1: reads',\n  () => {}\n)\n" }), report), [message])
    assert.deepEqual(results(project({ 'src/secrets.test.ts': "it.fails('other', () => {})\nit('STORE.SECRET-1: reads', () => {})\n" }), report), [])
    for (const marked of ["test.fail('STORE.SECRET-1: reads', () => {})", "it.concurrent.fails('STORE.SECRET-1: reads', () => {})", "it('STORE.SECRET-1: reads', { fails: true }, () => {})", '@pytest.mark.xfail\ndef test_STORE_SECRET_1_reads(): pass']) {
      assert.deepEqual(results(project({ 'src/secrets.test.ts': `${marked}\n` }), report), [message], marked)
    }
  })

  test('a commented-out marker is not a marked test', () => {
    assert.deepEqual(results(project({ 'src/secrets.test.ts': "// it.fails('STORE.SECRET-1: old', () => {})\nit('STORE.SECRET-1: reads', () => {})\n" }), junit(passed('STORE.SECRET-1: reads'))), [])
  })

  test('a marked test may stay while it cites a finding it reproduces', () => {
    const report = junit(passed('STORE.SECRET-1: reads'))
    const rows = '| STORE.F-7 | Reads too much (STORE.SECRET-1). | open |\n| STORE.F-8 | A typo in a log. | open |\n| STORE.F-9 | Read too much (STORE.SECRET-1). | *History.* Fixed in 2024. |'
    const withFindings = edit(COMPONENT, '| STORE.F-1 | A finding about STORE.SECRET-1. | open |', `| STORE.F-1 | A finding about STORE.SECRET-1. | open |\n${rows}`)
    const marked = (comment) => ({ 'docs/architecture/store/secrets.md': withFindings, 'src/secrets.test.ts': `${comment}\nit.fails('STORE.SECRET-1: reads', () => {})\n` })
    const refused = ['error: STORE.SECRET-1: src/secrets.test.ts marks a test carrying it as expected to fail, citing no finding that names it (WORKFLOW §8.2)']
    assert.deepEqual(results(project(marked('// STORE.F-7')), report), [])
    assert.deepEqual(results(project(marked('// STORE.F-8')), report), refused, 'a finding about something else')
    assert.deepEqual(results(project(marked('// STORE.F-9')), report), refused, 'a fixed finding')
    assert.deepEqual(results(project(marked('// STORE.F-99')), report), refused, 'a finding not defined')
  })

  test('a test written as an identifier carries a statement with an underscore', () => {
    assert.deepEqual(results(project(), junit(passed('test_STORE_SECRET_1_reads'))), [])
    assert.deepEqual(results(project(), junit(passed('STORE.SECRET-1: reads'), passed('logs ERR_STORE_SECRET_9 on a timeout'))), [], 'a constant in a title with spaces is not an ID')
    assert.deepEqual(results(project(), junit(passed('logs ERR_STORE_SECRET_1 on a timeout'))), ['error: STORE.SECRET-1 has no passing unit test carrying its ID'])
  })

  test('a directory named as a test file does not stop the checker', () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '- Test: `src/secrets.test.ts`', '- Test: `src`') })
    assert.deepEqual(results(root, junit(passed('STORE.SECRET-1: reads'))), [])
  })

  test('a passing test at a wanted level says the level can move into the list', () => {
    const wanted = edit(COMPONENT, '- Level: unit', '- Level: unit (wanted e2e: no run reaches the target yet)')
    assert.deepEqual(resultsByLevel(project({ 'docs/architecture/store/secrets.md': wanted }), { unit: junit(passed('STORE.SECRET-1: reads')), e2e: junit(passed('STORE.SECRET-1: reads')) }), ['warning: STORE.SECRET-1: a e2e test passes, so e2e can move from wanted into its levels'])
  })

  test('a report argument names its level', () => {
    assert.deepEqual(parseReport('e2e=reports/e2e.xml'), { level: 'e2e', path: 'reports/e2e.xml' })
    assert.equal(parseReport('reports/e2e.xml'), null)
  })

  test('JUnit names are decoded, and quoted > does not end a test case', () => {
    const root = project()
    const path = join(root, 'report.xml')
    writeFileSync(path, junit('<testcase name="STORE.SECRET-1: a &amp; b &gt; c" file=\'x > y\'></testcase>', '<testcase name="STORE.SECRET-1: &#x41;&#66;"/>'))
    assert.deepEqual(readTestCases(path).map(c => `${c.outcome}: ${c.name}`), ['passed: STORE.SECRET-1: a & b > c', 'passed: STORE.SECRET-1: AB'])
  })
})
