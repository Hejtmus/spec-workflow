import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkResults, readTestCases, parseReport } from './check-results.mjs'
import { COMPONENT, USE_CASES, docsIndex, edit, project, removeProjects, withUseCases } from './fixtures.mjs'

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

const REMOVED = '#### ~~SEC-3 · Old~~\n\nGone.\n\n- Test: unverified\n- State: removed (RFC-0001)\n\n#### SEC-2 · Planned cleanup'

describe('check-results', () => {
  test('a current statement passes with a passing test carrying its ID', () => {
    assert.deepEqual(results(project(), junit(passed('SEC-1: reads a missing secret'))), [])
  })

  test('a failing test, or no passing test, is an error', () => {
    assert.deepEqual(results(project(), junit(passed('SEC-1: reads'), failed('SEC-1: propagates'))), ["error: SEC-1: unit test 'SEC-1: propagates' failed"])
    assert.deepEqual(results(project(), junit(passed('unrelated'))), ['error: SEC-1 has no passing unit test carrying its ID'])
  })

  test('a skipped test does not count as passing', () => {
    assert.deepEqual(results(project(), junit(skipped('SEC-1: reads'))), ['error: SEC-1 has no passing unit test carrying its ID'])
  })

  test('a test carrying an undefined or removed ID is an error', () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '#### SEC-2 · Planned cleanup', REMOVED) })
    const entries = results(root, junit(passed('SEC-1: reads'), passed('SEC-9: ghost'), passed('SEC-3: old')))
    assert.deepEqual(entries, ["error: test 'SEC-9: ghost' carries SEC-9, which is not defined", "error: test 'SEC-3: old' carries SEC-3, which is removed"])
  })

  test('a new statement need not pass, and an unverified one warns when a test carries it', () => {
    const unverified = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '- Test: `src/secrets.test.ts`', '- Test: unverified') })
    assert.deepEqual(results(unverified, junit(failed('SEC-2: destroys old versions'), passed('SEC-1: reads'))), ["warning: SEC-1 says unverified, but test 'SEC-1: reads' carries its ID"])
  })

  test('only declared codes of conforming documents count as IDs', () => {
    const legacy = '---\ntype: architecture\ntitle: Old\ncodes: [OLD]\nconforms: false\n---\n\n# Old\n'
    const root = project({ 'docs/architecture/old.md': legacy })
    assert.deepEqual(results(root, junit(passed('SEC-1: reads'), passed('OLD-4: legacy'), passed('parses ISO-8601 dates'))), [])
  })

  test('each level a statement lists needs a passing test of that level', () => {
    const root = project({ 'docs/architecture/store/secrets.md': BOTH_LEVELS })
    assert.deepEqual(resultsByLevel(root, { unit: junit(passed('SEC-1: reads')) }), ['error: SEC-1 has no passing e2e test carrying its ID'])
    assert.deepEqual(resultsByLevel(root, { unit: junit(passed('SEC-1: reads')), e2e: junit(passed('SEC-1: reads for real')) }), [])
  })

  test('a deferred level is a warning, and a report of an undeclared level an error', () => {
    const root = project({ 'docs/architecture/store/secrets.md': BOTH_LEVELS })
    assert.deepEqual(resultsByLevel(root, { unit: junit(passed('SEC-1: reads')) }, ['e2e']), ['warning: SEC-1: its e2e tests are deferred'])
    assert.deepEqual(resultsByLevel(project(), { unit: junit(passed('SEC-1: reads')), smoke: junit() }), ['error: level smoke is not declared in docs/README.md levels'])
    assert.deepEqual(resultsByLevel(project(), { unit: junit(passed('SEC-1: reads')) }, ['nightly']), ['error: deferred level nightly is not declared in docs/README.md levels'])
  })

  test('use cases and scenarios are verified when every current statement they name is', () => {
    const root = project(withUseCases())
    const path = join(root, 'unit.xml')
    writeFileSync(path, junit(passed('SEC-1: reads a missing secret')))
    const { report, useCases, scenarios } = checkResults(join(root, 'docs'), [{ level: 'unit', path }])
    assert.deepEqual(report.entries, [])
    assert.deepEqual(useCases, { total: 1, verified: 1, unverified: [], new: [] })
    assert.deepEqual(scenarios, { total: 1, verified: 1, unverified: [], new: [], uncovered: { e2e: [] } })
  })

  test('a use case naming an unverified statement is listed as unverified, without a warning', () => {
    const unverified = `${COMPONENT}\n#### SEC-3 · Reads are cached\n\nA read is cached for a minute.\n\n- Test: unverified\n- Level: unit\n`
    const root = project(withUseCases(edit(USE_CASES, '| Application | |', '| Application | SEC-3 |'), unverified))
    const path = join(root, 'unit.xml')
    writeFileSync(path, junit(passed('SEC-1: reads')))
    const { report, useCases } = checkResults(join(root, 'docs'), [{ level: 'unit', path }])
    assert.deepEqual([report.entries, useCases.unverified], [[], ['XJ1']])
  })

  test('a use case or scenario that names only new statements is new, and is not counted', () => {
    const root = project(withUseCases(edit(USE_CASES, 'undefined (SEC-1)', 'undefined (SEC-2)')))
    const path = join(root, 'unit.xml')
    writeFileSync(path, junit(passed('SEC-1: reads')))
    const { useCases, scenarios } = checkResults(join(root, 'docs'), [{ level: 'unit', path }])
    assert.deepEqual([useCases, scenarios], [{ total: 0, verified: 0, unverified: [], new: ['XJ1'] }, { total: 0, verified: 0, unverified: [], new: ['XJ1a'], uncovered: { e2e: [] } }])
  })

  describe('scenario coverage', () => {
    const atE2e = () => project(withUseCases(USE_CASES, BOTH_LEVELS))
    const unit = junit(passed('SEC-1: reads'))
    const scenariosOf = (root, e2e) => {
      const paths = { unit: join(root, 'unit.xml'), e2e: join(root, 'e2e.xml') }
      writeFileSync(paths.unit, unit)
      writeFileSync(paths.e2e, e2e)
      return checkResults(join(root, 'docs'), [{ level: 'unit', path: paths.unit }, { level: 'e2e', path: paths.e2e }]).scenarios
    }

    test('a test of the statements alone does not cover a scenario, however many pass', () => {
      const e2e = junit(passed('SEC-1: reads for real'))
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e }), ['error: XJ1a has no passing e2e test carrying its ID and a statement it names at that level'])
      assert.deepEqual(scenariosOf(atE2e(), e2e).uncovered, { e2e: ['XJ1a'] })
    })

    test('a passing test of the level carrying the scenario covers it', () => {
      const e2e = junit(passed('XJ1a, SEC-1: reads a missing secret'))
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e }), [])
      assert.deepEqual(scenariosOf(atE2e(), e2e).uncovered, { e2e: [] })
    })

    test('a test of another level does not cover it', () => {
      assert.deepEqual(resultsByLevel(atE2e(), { unit: junit(passed('XJ1a, SEC-1: reads')), e2e: junit(passed('SEC-1: reads for real')) }), ['error: XJ1a has no passing e2e test carrying its ID and a statement it names at that level'])
    })

    test('a failing test carrying the scenario is an error, and leaves it uncovered', () => {
      const e2e = junit(passed('XJ1a, SEC-1: reads'), failed('XJ1a: reads again'))
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e }), ["error: XJ1a: e2e test 'XJ1a: reads again' failed"])
      assert.deepEqual(scenariosOf(atE2e(), e2e).uncovered, { e2e: ['XJ1a'] })
    })

    test('a deferred level is a warning', () => {
      assert.deepEqual(resultsByLevel(atE2e(), { unit }, ['e2e']), ['warning: SEC-1: its e2e tests are deferred', 'warning: XJ1a: its e2e tests are deferred'])
    })

    test('a title naming a defined use case, or a scenario not defined, is an error', () => {
      const e2e = (name) => junit(passed('XJ1a, SEC-1: reads'), passed(name))
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e: e2e('XJ1: reads') }), ["error: test 'XJ1: reads' carries the use case XJ1: a test carries the ID of a scenario"])
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e: e2e('XJ9z: reads') }), ["error: test 'XJ9z: reads' carries XJ9z, which is not defined"])
    })

    test('a word that looks like a use case but is not one is only a warning', () => {
      const e2e = junit(passed('XJ1a, SEC-1: reads'), passed('parses an XJ45 pinout'))
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e }), ["warning: test 'parses an XJ45 pinout' carries XJ45, which looks like a use case and is not defined"])
    })

    test('a test carrying the scenario and none of its statements at the level does not cover it', () => {
      const missing = 'error: XJ1a has no passing e2e test carrying its ID and a statement it names at that level'
      assert.deepEqual(resultsByLevel(atE2e(), { unit, e2e: junit(passed('SEC-1: reads'), passed('XJ1a: smoke')) }), [missing])
    })

    test('a scenario that names a new statement beside a current one is new, and requires no level', () => {
      const pending = edit(USE_CASES, 'SEC-1', 'SEC-1, SEC-2')
      const root = project(withUseCases(pending, BOTH_LEVELS))
      const e2e = junit(passed('SEC-1: reads for real'))
      assert.deepEqual(resultsByLevel(root, { unit, e2e }), [])
      const reports = [{ level: 'unit', path: join(root, 'unit.xml') }, { level: 'e2e', path: join(root, 'e2e.xml') }]
      const { scenarios, useCases } = checkResults(join(root, 'docs'), reports)
      assert.deepEqual(scenarios, { total: 0, verified: 0, unverified: [], new: ['XJ1a'], uncovered: { e2e: [] } })
      assert.deepEqual(useCases, { total: 1, verified: 1, unverified: [], new: [] })
    })

    test('a failing test carrying a new scenario is still an error', () => {
      const pending = edit(USE_CASES, 'SEC-1', 'SEC-1, SEC-2')
      const e2e = junit(passed('SEC-1: reads for real'), failed('XJ1a, SEC-1: reads'))
      assert.deepEqual(resultsByLevel(project(withUseCases(pending, BOTH_LEVELS)), { unit, e2e }), ["error: SEC-1: e2e test 'XJ1a, SEC-1: reads' failed", "error: XJ1a: e2e test 'XJ1a, SEC-1: reads' failed"])
    })

    test('the prefix of a document that does not conform is not read from titles', () => {
      const old = '---\ntype: architecture\ntitle: Old\nprefix: OLD\ncodes: [LEG]\nconforms: false\nverified: abc1234\n---\n\n# Old\n'
      const root = project({ ...withUseCases(USE_CASES, BOTH_LEVELS), 'docs/architecture/old.md': old })
      assert.deepEqual(resultsByLevel(root, { unit, e2e: junit(passed('XJ1a, SEC-1: reads'), passed('OLDJ1a: reads')) }), [])
    })

    test('a scenario requires only the levels of scenario-levels at which it names a statement with tests', () => {
      assert.deepEqual(results(project(withUseCases()), junit(passed('SEC-1: reads'))), [])
      const unverified = edit(BOTH_LEVELS, '- Test: `src/secrets.test.ts`\n', '- Test: unverified\n')
      assert.deepEqual(resultsByLevel(project(withUseCases(USE_CASES, unverified)), { unit: junit(), e2e: junit() }), [])
    })

    test('with an empty scenario-levels nothing is required', () => {
      const root = project({ ...withUseCases(USE_CASES, BOTH_LEVELS), 'docs/README.md': docsIndex('levels: [unit, e2e]\naudit-from: 1\nscenario-levels: []') })
      assert.deepEqual(resultsByLevel(root, { unit, e2e: junit(passed('SEC-1: reads for real')) }), [])
    })
  })

  test('captured output is not an outcome, and a test not run is skipped', () => {
    const noisy = '<testcase name="SEC-1: reads"><system-out><![CDATA[<error code="1"/>]]></system-out></testcase>'
    assert.deepEqual(results(project(), junit(noisy)), [])
    const closesEarly = '<testcase name="SEC-1: reads"><system-out>&lt;x&gt; </testcase></system-out><failure message="boom"/></testcase>'
    assert.deepEqual(results(project(), junit(closesEarly)), ["error: SEC-1: unit test 'SEC-1: reads' failed", 'error: SEC-1 has no passing unit test carrying its ID'])
    const phantom = '<system-out><testcase name="SEC-1: phantom"/></system-out>'
    assert.deepEqual(results(project(), junit(phantom)), ['error: SEC-1 has no passing unit test carrying its ID'])
    const selfClosed = '<testcase name="SEC-1: reads"><system-out/></testcase><testcase name="other"><system-out>x</system-out></testcase>'
    assert.deepEqual(results(project(), junit(selfClosed)), [])
    assert.deepEqual(results(project(), junit('<testcase name="SEC-1: reads"><failure><![CDATA[boom]]></failure></testcase>')), ["error: SEC-1: unit test 'SEC-1: reads' failed", 'error: SEC-1 has no passing unit test carrying its ID'])
    assert.deepEqual(results(project(), junit('<testcase name="SEC-1: reads" status="notrun"/>')), ['error: SEC-1 has no passing unit test carrying its ID'])
    assert.deepEqual(results(project(), junit('<testcase name="SEC-1: reads"><system-out>x</system-out><failure message="boom"/></testcase>')), ["error: SEC-1: unit test 'SEC-1: reads' failed", 'error: SEC-1 has no passing unit test carrying its ID'])
  })

  test('a statement whose test is still marked as expected to fail has no evidence', () => {
    const message = 'error: SEC-1: src/secrets.test.ts marks a test carrying it as expected to fail, citing no finding that names it (WORKFLOW §8.2)'
    const report = junit(passed('SEC-1: reads'))
    assert.deepEqual(results(project({ 'src/secrets.test.ts': "it.fails('SEC-1: reads', () => {})\n" }), report), [message])
    assert.deepEqual(results(project({ 'src/secrets.test.ts': "it.fails(\n  'SEC-1: reads',\n  () => {}\n)\n" }), report), [message])
    assert.deepEqual(results(project({ 'src/secrets.test.ts': "it.fails('other', () => {})\nit('SEC-1: reads', () => {})\n" }), report), [])
    for (const marked of ["test.fail('SEC-1: reads', () => {})", "it.concurrent.fails('SEC-1: reads', () => {})", "it('SEC-1: reads', { fails: true }, () => {})", '@pytest.mark.xfail\ndef test_SEC_1_reads(): pass']) {
      assert.deepEqual(results(project({ 'src/secrets.test.ts': `${marked}\n` }), report), [message], marked)
    }
  })

  test('a commented-out marker is not a marked test', () => {
    assert.deepEqual(results(project({ 'src/secrets.test.ts': "// it.fails('SEC-1: old', () => {})\nit('SEC-1: reads', () => {})\n" }), junit(passed('SEC-1: reads'))), [])
  })

  test('a marked test may stay while it cites a finding it reproduces', () => {
    const report = junit(passed('SEC-1: reads'))
    const rows = '| XF7 | Reads too much (SEC-1). | open |\n| XF8 | A typo in a log. | open |\n| XF9 | Read too much (SEC-1). | *History.* Fixed in 2024. |'
    const withFindings = edit(COMPONENT, '| XF1 | A finding about SEC-1. | open |', `| XF1 | A finding about SEC-1. | open |\n${rows}`)
    const marked = (comment) => ({ 'docs/architecture/store/secrets.md': withFindings, 'src/secrets.test.ts': `${comment}\nit.fails('SEC-1: reads', () => {})\n` })
    const refused = ['error: SEC-1: src/secrets.test.ts marks a test carrying it as expected to fail, citing no finding that names it (WORKFLOW §8.2)']
    assert.deepEqual(results(project(marked('// XF7')), report), [])
    assert.deepEqual(results(project(marked('// XF8')), report), refused, 'a finding about something else')
    assert.deepEqual(results(project(marked('// XF9')), report), refused, 'a fixed finding')
    assert.deepEqual(results(project(marked('// XF99')), report), refused, 'a finding not defined')
  })

  test('a test written as an identifier carries a statement with an underscore', () => {
    assert.deepEqual(results(project(), junit(passed('test_SEC_1_reads'))), [])
    assert.deepEqual(results(project(), junit(passed('SEC-1: reads'), passed('logs ERR_SEC_9 on a timeout'))), [], 'a constant in a title with spaces is not an ID')
    assert.deepEqual(results(project(), junit(passed('logs ERR_SEC_1 on a timeout'))), ['error: SEC-1 has no passing unit test carrying its ID'])
  })

  test('a directory named as a test file does not stop the checker', () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '- Test: `src/secrets.test.ts`', '- Test: `src`') })
    assert.deepEqual(results(root, junit(passed('SEC-1: reads'))), [])
  })

  test('a passing test at a wanted level says the level can move into the list', () => {
    const wanted = edit(COMPONENT, '- Level: unit', '- Level: unit (wanted e2e: no run reaches the target yet)')
    assert.deepEqual(resultsByLevel(project({ 'docs/architecture/store/secrets.md': wanted }), { unit: junit(passed('SEC-1: reads')), e2e: junit(passed('SEC-1: reads')) }), ['warning: SEC-1: a e2e test passes, so e2e can move from wanted into its levels'])
  })

  test('a report argument names its level', () => {
    assert.deepEqual(parseReport('e2e=reports/e2e.xml'), { level: 'e2e', path: 'reports/e2e.xml' })
    assert.equal(parseReport('reports/e2e.xml'), null)
  })

  test('JUnit names are decoded, and quoted > does not end a test case', () => {
    const root = project()
    const path = join(root, 'report.xml')
    writeFileSync(path, junit('<testcase name="SEC-1: a &amp; b &gt; c" file=\'x > y\'></testcase>', '<testcase name="SEC-1: &#x41;&#66;"/>'))
    assert.deepEqual(readTestCases(path).map(c => `${c.outcome}: ${c.name}`), ['passed: SEC-1: a & b > c', 'passed: SEC-1: AB'])
  })
})
