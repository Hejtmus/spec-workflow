import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { analyze, check, slug, parseFrontMatter } from './check-docs.mjs'
import { BACKEND, COMPONENT, DEFAULT_KEYS, INDEX, OVERVIEW_DIAGRAM, RFC, RFC_V5, USE_CASES, WORKFLOW, docsIndex, edit, project, removeProjects, withScenarioBody, withUseCases } from './fixtures.mjs'

afterEach(removeProjects)

const run = (root) => check(join(root, 'docs')).entries
const errors = (root) => run(root).filter(e => e.level === 'error')
const rules = (root) => errors(root).map(e => `${e.rule}: ${e.message}`)
const withTest = (line) => ({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '- Test: `src/secrets.test.ts`', line) })

const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const indexWithSources = (sources) => docsIndex(`${DEFAULT_KEYS}\nsources: [${sources}]`)
const REMOVED = '#### ~~SEC-3 · Old~~\n\nGone.\n\n- Test: unverified\n- State: removed (RFC-0001)\n\n#### SEC-2 · Planned cleanup'

/** A project whose docs index sets `sources`, in a git repository that tracks every file. */
function trackedProject (sources, overrides = {}) {
  const root = project({ 'docs/README.md': indexWithSources(sources), ...overrides })
  git(root, 'init', '-q')
  git(root, 'add', '-A')
  return root
}

/** Makes `root` a git repository; returns a commit in the history of HEAD and one outside it. */
function gitRepository (root) {
  git(root, 'init', '-q')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'one')
  return { ancestor: git(root, 'rev-parse', '--short', 'HEAD'), outside: git(root, 'commit-tree', 'HEAD^{tree}', '-m', 'squashed').slice(0, 7) }
}

const SECRETS = 'docs/architecture/store/secrets.md'
const mapWarnings = (root) => run(root).filter(e => e.rule === 'map').map(e => e.message)
const INDEX_PATH = 'docs/architecture/store/README.md'

/** The store's index with `diagram` as its Overview, and a scenario naming SEC-1 and BAK-1 of two documents. */
function storeOf (diagram) {
  return {
    ...withUseCases(withScenarioBody('  participant A as Application\n  participant S as Secret store\n  A->>S: getSecret(name)\n  S-->>A: undefined (SEC-1), read remotely (BAK-1)')),
    [INDEX_PATH]: edit(withUseCases()[INDEX_PATH], OVERVIEW_DIAGRAM, `\n\`\`\`mermaid\nflowchart LR\n${diagram}\n  click secrets "secrets.md"\n  click backend "backend.md"\n\`\`\`\n`),
    'docs/architecture/store/backend.md': BACKEND
  }
}

const reviewWarnings = (root) => run(root).filter(e => e.rule === 'reviewed').map(e => e.message)

/** A project committed to a new git repository, and the short hash of that commit. */
function reviewedProject () {
  const root = project()
  git(root, 'init', '-q')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'reviewed')
  return { root, hash: git(root, 'rev-parse', '--short', 'HEAD') }
}

describe('check-docs', () => {
  test('a conforming project has no errors', () => {
    assert.deepEqual(rules(project()), [])
  })

  test('slugs follow GitHub', () => {
    assert.equal(slug('SEC-1 · Absence is only NOT_FOUND'), 'sec-1--absence-is-only-not_found')
  })

  test('a statement needs a Test line', () => {
    assert.deepEqual(rules(project(withTest(''))), ["statement: SEC-1 has no '- Test:' line"])
  })

  test('the Test line has one of the forms', () => {
    assert.deepEqual(rules(project(withTest('- Test: `src/secrets.test.ts` › reads a missing secret'))), ["statement: SEC-1: '- Test: `src/secrets.test.ts` › reads a missing secret' is none of the forms in WORKFLOW §6.1"])
    assert.deepEqual(rules(project(withTest('- Test: unverified (needs a real server)'))), [])
    assert.deepEqual(rules(project(withTest('- Test: `src/secrets.test.ts` (unverified: the retry delay)'))), [])
  })

  test('named test files exist and carry the statement ID', () => {
    assert.deepEqual(rules(project(withTest('- Test: `src/secrets.test.ts`, `src/gone.test.ts`'))), ['test: src/gone.test.ts does not exist'])
    const other = project({ 'src/secrets.test.ts': "test('SEC-12: something else', () => {})\n" })
    assert.deepEqual(rules(other), ['test: src/secrets.test.ts has no test carrying SEC-1'])
  })

  test('a statement names its levels, each declared in docs/README.md', () => {
    const levelLine = (line) => ({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '- Test: `src/secrets.test.ts`\n- Level: unit', `- Test: \`src/secrets.test.ts\`${line}`) })
    assert.deepEqual(rules(project(levelLine(''))), ["statement: SEC-1 has no '- Level:' line"])
    assert.deepEqual(rules(project(levelLine('\n- Level: unit, smoke'))), ['statement: SEC-1: level smoke is not declared in docs/README.md levels'])
    assert.deepEqual(rules(project(levelLine('\n- Level: Unit'))), ["statement: SEC-1: 'Unit' is not a level name"])
    const noLevels = project({ 'docs/README.md': docsIndex('audit-from: 1') })
    assert.deepEqual(rules(noLevels), ["front-matter: missing key 'levels'", "front-matter: missing key 'scenario-levels'"])
  })

  test('a level may be wanted, with a reason, and is then not required', () => {
    const levelLine = (line) => ({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '- Test: `src/secrets.test.ts`\n- Level: unit', `- Test: \`src/secrets.test.ts\`\n- Level: ${line}`) })
    assert.deepEqual(rules(project(levelLine('unit (wanted e2e: no run reaches the target yet)'))), [])
    assert.deepEqual(rules(project(levelLine('unit (wanted e2e)'))), ["statement: SEC-1: 'unit (wanted e2e)' is not a level name"])
    assert.deepEqual(rules(project(levelLine('unit (wanted smoke: later)'))), ['statement: SEC-1: level smoke is not declared in docs/README.md levels'])
    assert.deepEqual(rules(project(levelLine('unit (wanted unit: later)'))), ['statement: SEC-1: level unit is both required and wanted'])
  })

  test("'none yet' is only for new statements", () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '- State: new (RFC-0001)\n', '') })
    assert.deepEqual(rules(root), ["statement: 'none yet' is only for a statement with State new", 'use-case: SEC-2 is verified at e2e, and no scenario names it'])
  })

  test('statement codes must be declared, and statements unique', () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '#### SEC-2 · Planned cleanup', '#### SEC-1 · Planned cleanup') })
    assert.ok(rules(root).some(r => r.startsWith('statement: SEC-1 is already defined')))
  })

  test('every mentioned ID and statement is defined', () => {
    const root = project({ 'docs/rfcs/0001-cleanup.md': edit(RFC, 'Implements SEC-2 (XD1).', 'Implements SEC-9 (XD7).') })
    assert.deepEqual(rules(root).sort(), ['id: XD7 is not defined', 'statement: SEC-9 is not defined'])
  })

  test('the register lists every ID and nothing else', () => {
    const root = project({ 'docs/architecture/store/README.md': edit(INDEX, '| XS1 | a spike | not run | secrets |\n', '| XQ9 | stale | open | secrets |\n') })
    assert.deepEqual(rules(root).sort(), ['register: XQ9 is in the register but not defined', 'register: XS1 is defined but not in the register'])
  })

  test('an ID is defined once', () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '**XS1, a spike.**', '**XD1, again.**') })
    assert.ok(rules(root).some(r => r.startsWith('id: XD1 is already defined')))
  })

  test('design sections are required, in order', () => {
    const swapped = edit(edit(COMPONENT, '### History\n', '### TMP\n'), '### Findings\n', '### History\n').replace('### TMP\n', '### Findings\n')
    const root = project({ 'docs/architecture/store/secrets.md': swapped })
    assert.ok(rules(root).some(r => r.includes("Design: 'History' is out of order") || r.includes("Design: 'Findings' is out of order")))
  })

  test('an architecture document holds no Critique', () => {
    const root = project({ 'docs/architecture/store/secrets.md': `${COMPONENT}\n## Critique\n\n### XD1\n\n**Pros**\n- one\n` })
    assert.deepEqual(rules(root), ['structure: an architecture document holds no ## Critique: critiques live in RFCs (WORKFLOW §5.1)'])
  })

  test('RFC critique paragraphs are required unless legacy', () => {
    const lacking = edit(RFC, '**Cons & trade-offs**\n- b\n', '')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': lacking })), ['critique: the Critique lacks **Cons & trade-offs**'])
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': edit(lacking, 'commit-subject: feat: clean up', 'commit-subject: feat: clean up\nsections: legacy') })), [])
  })

  test('links resolve to files and anchors', () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, 'README.md#overview', 'README.md#nowhere') })
    assert.deepEqual(rules(root), ['link: README.md#nowhere: no heading with anchor #nowhere'])
  })

  test('angle-bracket link destinations may hold parentheses and spaces', () => {
    const linking = (target) => ({
      'src/routes/(protected)/a page.ts': '',
      'docs/architecture/store/secrets.md': edit(COMPONENT, '(README.md#overview)', `(<${target}>)`)
    })
    assert.deepEqual(rules(project(linking('../../../src/routes/(protected)/a page.ts'))), [])
    assert.deepEqual(rules(project(linking('../../../src/routes/(public)/a page.ts'))), ['link: ../../../src/routes/(public)/a page.ts does not exist'])
  })

  test('the workflow version matches the vendored WORKFLOW.md', () => {
    const root = project({ 'docs/WORKFLOW.md': WORKFLOW.replace('1.0.0', '2.0.0') })
    assert.deepEqual(rules(root), ['front-matter: workflow 1.0.0 does not match WORKFLOW.md 2.0.0'])
  })

  test('an implemented RFC names commits in the history of HEAD', () => {
    const root = project()
    const { ancestor, outside } = gitRepository(root)
    const implement = (commits) => writeFileSync(join(root, 'docs/rfcs/0001-cleanup.md'), edit(RFC, 'status: draft\ncommits: []', `status: implemented\ncommits: [${commits}]\naudit: [XS1]`))
    implement(ancestor)
    assert.deepEqual(rules(root), [])
    implement(`deadbee, ${outside}`)
    assert.deepEqual(rules(root), ['rfc: commit deadbee is not known to git', `rfc: commit ${outside} is not in the history of HEAD: squashed or rebased? (WORKFLOW §8.3)`])
  })

  test('an auditing RFC names its commits', () => {
    const root = project()
    const { ancestor } = gitRepository(root)
    const audit = (commits) => writeFileSync(join(root, 'docs/rfcs/0001-cleanup.md'), edit(RFC, 'status: draft\ncommits: []', `status: auditing\ncommits: [${commits}]`))
    audit('')
    assert.deepEqual(rules(root), ['rfc: an auditing or implemented RFC lists its commits'])
    audit(ancestor)
    assert.deepEqual(rules(root), [])
  })

  test('an implemented RFC from audit-from on names the Verification entries of its audit', () => {
    const root = project()
    const { ancestor } = gitRepository(root)
    const implement = (audit) => writeFileSync(join(root, 'docs/rfcs/0001-cleanup.md'), edit(RFC, 'status: draft\ncommits: []', `status: implemented\ncommits: [${ancestor}]${audit}`))
    implement('')
    assert.deepEqual(rules(root), ['rfc: an implemented RFC names its falsification audit in audit (WORKFLOW §8.2)'])
    implement('\naudit: []')
    assert.deepEqual(rules(root), ['rfc: an implemented RFC names its falsification audit in audit (WORKFLOW §8.2)'])
    implement('\naudit: [XS1, XD1, XS9]')
    assert.deepEqual(rules(root), ['rfc: audit XD1 is not a Verification entry', 'rfc: audit XS9 is not defined'])
    writeFileSync(join(root, 'docs/README.md'), readFileSync(join(root, 'docs/README.md'), 'utf-8').replace('audit-from: 1', 'audit-from: 2'))
    implement('')
    assert.deepEqual(rules(root), [])
  })

  test('without audit-from, audits are not checked, and a warning says so', () => {
    const index = docsIndex('levels: [unit, e2e]\ntwo-plane-from: 1\nscenario-levels: [e2e]')
    const root = project({ 'docs/README.md': index })
    const { ancestor } = gitRepository(root)
    writeFileSync(join(root, 'docs/rfcs/0001-cleanup.md'), edit(RFC, 'status: draft\ncommits: []', `status: implemented\ncommits: [${ancestor}]`))
    assert.deepEqual(run(root).map(e => `${e.level}: ${e.rule}: ${e.message}`), ['warning: front-matter: audit-from is not set: the audits of implemented RFCs are not checked (WORKFLOW §8.2)'])
    const invalid = project({ 'docs/README.md': edit(index, 'levels: [unit, e2e]', 'levels: [unit, e2e]\naudit-from: soon') })
    assert.deepEqual(rules(invalid), ['front-matter: audit-from must be an RFC number'])
  })

  test('RFC sections are required unless legacy, and every RFC is listed', () => {
    const noSteps = edit(RFC, '## Steps\n\n1. Do it.\n\n', '')
    assert.ok(rules(project({ 'docs/rfcs/0001-cleanup.md': noSteps })).some(r => r.startsWith('structure: ## sections must be exactly')))
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': edit(noSteps, 'commit-subject: feat: clean up', 'commit-subject: feat: clean up\nsections: legacy') })), [])
    const unlisted = project({ 'docs/rfcs/README.md': '---\ntype: rfc-index\n---\n\n# RFCs\n' })
    assert.deepEqual(rules(unlisted), ['rfc: 0001-cleanup.md is not listed'])
  })

  test('each RFC directory of a project with several has its own index', () => {
    const rfcsIndex = (row) => `---\ntype: rfc-index\n---\n\n# RFCs\n\n| RFC | Title |\n| :-- | :-- |\n${row}`
    const split = {
      'docs/README.md': docsIndex(DEFAULT_KEYS, '[store](architecture/store/README.md), [api](api/rfcs/README.md), [web](web/rfcs/README.md)'),
      'docs/rfcs/README.md': null,
      'docs/rfcs/0001-cleanup.md': null,
      'docs/api/rfcs/README.md': rfcsIndex('| [0001](0001-cleanup.md) | Cleanup |\n'),
      'docs/api/rfcs/0001-cleanup.md': RFC,
      'docs/web/rfcs/README.md': rfcsIndex('| [0002](0002-cleanup.md) | Cleanup |\n'),
      'docs/web/rfcs/0002-cleanup.md': edit(RFC, 'number: 1', 'number: 2')
    }
    assert.deepEqual(rules(project(split)), [])
    assert.deepEqual(rules(project({ ...split, 'docs/web/rfcs/README.md': rfcsIndex('') })), ['rfc: 0002-cleanup.md is not listed'])
    assert.ok(rules(project({ ...split, 'docs/web/rfcs/README.md': null })).includes('rfc: README.md with type rfc-index is missing in this directory'))
  })

  test('an RFC number used twice is a warning', () => {
    const twice = {
      'docs/rfcs/README.md': '---\ntype: rfc-index\n---\n\n# RFCs\n\n| RFC | Title |\n| :-- | :-- |\n| [0001](0001-cleanup.md) | Cleanup |\n| [0001](0001-other.md) | Other |\n',
      'docs/rfcs/0001-other.md': RFC
    }
    const warnings = run(project(twice)).filter(e => e.level === 'warning' && e.rule === 'rfc').map(e => e.message)
    assert.deepEqual(warnings, ['number 1 is also used by 0001-cleanup.md'])
  })

  test('a document that does not conform yet is only a warning', () => {
    const legacy = '---\ntype: architecture\ntitle: Old\nconforms: false\n---\n\n# Old\n\nFree-form text with D1 and F2.\n'
    const entries = run(project({ 'docs/architecture/old.md': legacy }))
    assert.deepEqual(entries.map(e => `${e.level}: ${e.rule}`), ['warning: conforms'])
  })

  test('front matter is required and its keys are checked', () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, 'verified: abc1234', 'verified: abc1234\nowner: me') })
    assert.deepEqual(rules(root), ["front-matter: unknown key 'owner' for type architecture"])
    const bare = project({ 'docs/architecture/store/secrets.md': '# Bare\n' })
    assert.ok(rules(bare).includes('front-matter: missing front matter'))
  })

  test('a fence closes only with the same marker, at least as long', () => {
    const nested = '\n````\n#### SEC-9 · Inside an example\n\n```pseudo\nreturn XD7\n```\n````\n'
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, 'Old versions are destroyed.\n', `Old versions are destroyed.\n${nested}`) })
    assert.deepEqual(rules(root), [])
  })

  test('references from tracked source files resolve, and name no removed statement', () => {
    const root = trackedProject('src', {
      'docs/architecture/store/secrets.md': edit(COMPONENT, '#### SEC-2 · Planned cleanup', REMOVED),
      'src/store.ts': '// XD1, XS1a, SEC-1\nexport const store = 1 // XD9\n// SEC-7, SEC-3\n'
    })
    writeFileSync(join(root, 'src/untracked.ts'), '// XD8\n')
    assert.deepEqual(rules(root), ['reference: XD9 is not defined', 'reference: SEC-7 is not defined', 'reference: SEC-3 is removed'])
  })

  test('docs and binary files are not scanned as sources', () => {
    const root = trackedProject('.', { 'src/blob.bin': Buffer.from([0x58, 0x44, 0x39, 0x00]) })
    assert.deepEqual(rules(root), [])
  })

  test('source directories exist, and are read with git', () => {
    const root = project({ 'docs/README.md': indexWithSources('src, nowhere') })
    assert.deepEqual(rules(root), ['front-matter: source directory nowhere does not exist', `reference: sources are read with git, and ${root} is not a git repository`])
  })

  test('diagrams and use cases are optional', () => {
    assert.deepEqual(rules(project()), [])
    assert.deepEqual(run(project()).filter(e => e.rule === 'diagram' || e.rule === 'use-case'), [])
  })

  test('a system diagram, a use case and its scenario with a sequence diagram conform', () => {
    assert.deepEqual(rules(project(withUseCases())), [])
  })

  test('a diagram declares a Mermaid diagram type, and a flowchart a direction', () => {
    const declaring = (declaration) => withUseCases(edit(USE_CASES, 'flowchart LR\n  app[Application]', `${declaration}\n  app[Application]`))
    assert.deepEqual(rules(project(declaring('flowChart LR'))), ["diagram: 'flowChart' is not a Mermaid diagram type"])
    assert.deepEqual(rules(project(declaring('graph XY'))), ["diagram: 'XY' is not a flowchart direction"])
    assert.deepEqual(rules(project(declaring('---\ntitle: Secrets\n---\n%% the use cases\nflowchart TD;'))), [])
    const empty = withUseCases(edit(USE_CASES, /```mermaid\nflowchart LR[\s\S]*?```/.exec(USE_CASES)[0], '```mermaid\n%% nothing yet\n```'))
    assert.deepEqual(rules(project(empty)), ['diagram: the mermaid block is empty'])
  })

  test('the blocks of a sequence diagram open and close', () => {
    assert.deepEqual(rules(project(withUseCases(withScenarioBody('  A->>S: read (SEC-1)\n  alt found\n    S-->>A: the value\n  opt cached\n    S-->>A: from the cache\n  end')))), ["diagram: 'alt' is not closed with 'end'"])
    assert.deepEqual(rules(project(withUseCases(withScenarioBody('  A->>S: read (SEC-1)\n  end')))), ["diagram: 'end' closes no block"])
    assert.deepEqual(rules(project(withUseCases(withScenarioBody('  loop every second\n    A->>S: read (SEC-1)\n  else never\n  end')))), ["diagram: 'else' is outside an 'alt' block"])
    assert.deepEqual(rules(project(withUseCases(withScenarioBody('  par\n    A->>S: read (SEC-1)\n  and\n    A->>S: read again: the end\n  end')))), [])
  })

  test('a semicolon in the text of a sequence diagram ends the statement, so it is an error', () => {
    const SEMICOLON = "diagram: ';' ends a statement in a sequence diagram, so Mermaid cannot read the text after it: write ',' or '#59;'"
    const body = (text) => rules(project(withUseCases(withScenarioBody(text))))
    assert.deepEqual(body('  A->>S: read (SEC-1); nothing written'), [SEMICOLON])
    assert.deepEqual(body('  A->>S: read (SEC-1)\n  Note over A,S: typing sends nothing; the secret stays'), [SEMICOLON])
    assert.deepEqual(body('  A->>S: read (SEC-1);\n  %% first; second\n  S-->>A: say #quot;hi#quot;#59; done'), [])
  })

  test('the subgraphs of a flowchart and the braces of a class or entity diagram close', () => {
    assert.deepEqual(rules(project(withUseCases(edit(USE_CASES, '  end\n  app --- XJ1', '  app --- XJ1')))), ["diagram: 'subgraph' is not closed with 'end'"])
    assert.deepEqual(rules(project(withUseCases(edit(USE_CASES, '  app --- XJ1', '  app --- XJ1\n  constructor --> app')))), [])
    const entities = (body) => withUseCases(`${USE_CASES}\n\`\`\`mermaid\nerDiagram\n${body}\n\`\`\`\n\n`)
    assert.deepEqual(rules(project(entities('  SECRET ||--o{ VERSION : "has {versions}"\n  SECRET {\n    string name\n  }'))), [])
    assert.deepEqual(rules(project(entities('  SECRET {\n    string name'))), ["diagram: '{' is not closed with '}'"])
    assert.deepEqual(rules(project(entities('  }'))), ["diagram: '}' closes no block"])
  })

  test('an unclosed mermaid block is an error', () => {
    const root = project({ 'docs/rfcs/0001-cleanup.md': `${RFC}\n\`\`\`mermaid\nflowchart LR\n  a --> b\n` })
    assert.deepEqual(rules(root), ['diagram: the mermaid block is not closed'])
  })

  test('a mermaid block inside another fence is an example, not a diagram', () => {
    const root = project({ 'docs/rfcs/0001-cleanup.md': edit(RFC, 'Run the tests.', 'Run the tests.\n\n````markdown\n```mermaid\nnotADiagram XJ9\n```\n````') })
    assert.deepEqual(rules(root), [])
  })

  test('a diagram is not normative, so the Specification holds none', () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, 'Old versions are destroyed.\n', 'Old versions are destroyed.\n\n```mermaid\nstateDiagram-v2\n  [*] --> current\n```\n') })
    assert.deepEqual(rules(root), ['diagram: a diagram is not normative: it belongs in the Design, not in the Specification (WORKFLOW §5.4)'])
  })

  test('the IDs and statements a diagram names are defined', () => {
    const root = project(withUseCases(edit(edit(USE_CASES, '    XJ1([Read a secret])', '    XJ1([Read a secret])\n    XJ7([Rotate a secret])'), 'undefined (SEC-1)', 'undefined (SEC-9)')))
    assert.deepEqual(rules(root).sort(), ['id: XJ7 is not defined', 'statement: SEC-9 is not defined'])
  })

  test('a use case names its statements, in its row or through its scenarios', () => {
    const named = (row, scenario) => withUseCases(edit(edit(USE_CASES, '| Application | |', `| Application | ${row} |`), 'undefined (SEC-1)', scenario))
    assert.deepEqual(rules(project(named('SEC-1, SEC-2', 'undefined (SEC-1)'))), [])
    assert.deepEqual(rules(project(named('', 'undefined (SEC-1)'))), [])
    assert.deepEqual(rules(project(named('', 'undefined'))), ['use-case: XJ1 names no statement', 'use-case: XJ1a names no statement'])
  })

  test('a use case names no removed statement', () => {
    const root = project(withUseCases(edit(USE_CASES, '| Application | |', '| Application | SEC-3 |'), edit(COMPONENT, '#### SEC-2 · Planned cleanup', REMOVED)))
    assert.deepEqual(rules(root), ['use-case: XJ1 names SEC-3, which is removed'])
  })

  test("a scenario's use case is defined, and the register lists use cases", () => {
    const orphan = withUseCases(edit(edit(USE_CASES, '**XJ1a. The secret is missing.**', '**XJ2a. The secret is missing.**'), '| Application | |', '| Application | SEC-1 |'))
    assert.deepEqual(rules(project(orphan)).sort(), ['register: XJ2 is defined but not in the register', 'use-case: XJ2a is a scenario of XJ2, which is not defined'])
    const unregistered = { ...withUseCases(), 'docs/architecture/store/README.md': edit(withUseCases()['docs/architecture/store/README.md'], '| XJ1 | read a secret | current | secrets |\n', '') }
    assert.deepEqual(rules(project(unregistered)), ['register: XJ1 is defined but not in the register'])
  })

  test('a scenario names statements in its paragraph and its diagram, not in prose after them', () => {
    const prose = edit(edit(USE_CASES, '**XJ1a. The secret is missing.**\n', '**XJ1a. The secret is missing.**\n\nUnlike SEC-2, nothing is destroyed.\n'), 'undefined (SEC-1)', 'undefined')
    assert.deepEqual(rules(project(withUseCases(prose))), ['use-case: XJ1 names no statement', 'use-case: XJ1a names no statement'])
    assert.deepEqual(rules(project(withUseCases(edit(USE_CASES, '**XJ1a. The secret is missing.**', '**XJ1a. The secret is missing.** SEC-1.')))), [])
  })

  test('every current statement at the scenario levels is named by a scenario', () => {
    const e2e = edit(COMPONENT, '- Test: `src/secrets.test.ts`\n- Level: unit', '- Test: `src/secrets.test.ts`\n- Level: unit, e2e')
    assert.deepEqual(rules(project({ 'docs/architecture/store/secrets.md': e2e })), ['use-case: SEC-1 is verified at e2e, and no scenario names it'])
    assert.deepEqual(rules(project(withUseCases(USE_CASES, e2e))), [])
    const rowOnly = withUseCases(edit(edit(USE_CASES, '| Application | |', '| Application | SEC-1 |'), 'undefined (SEC-1)', 'undefined (SEC-2)'), e2e)
    assert.deepEqual(rules(project(rowOnly)), ['use-case: SEC-1 is verified at e2e, and no scenario names it'])
  })

  test('scenario-levels is required, and an empty list says none', () => {
    const e2e = edit(COMPONENT, '- Test: `src/secrets.test.ts`\n- Level: unit', '- Test: `src/secrets.test.ts`\n- Level: unit, e2e')
    assert.deepEqual(rules(project({ 'docs/README.md': docsIndex('levels: [unit, e2e]\naudit-from: 1'), 'docs/architecture/store/secrets.md': e2e })), ["front-matter: missing key 'scenario-levels'"])
    assert.deepEqual(rules(project({ 'docs/README.md': docsIndex('levels: [unit, e2e]\naudit-from: 1\nscenario-levels: []'), 'docs/architecture/store/secrets.md': e2e })), [])
    assert.deepEqual(rules(project({ 'docs/README.md': docsIndex('levels: [unit, e2e]\naudit-from: 1\nscenario-levels: [smoke]') })), ['front-matter: scenario-levels must be a list of levels from levels'])
  })

  test('docs/README.md and each architecture index show the system in a diagram', () => {
    const bare = '---\ntype: docs-index\nworkflow: 1.0.0\nlevels: [unit, e2e]\naudit-from: 1\nscenario-levels: [e2e]\n---\n\n# Docs\n\n## Placement\n\nNowhere.\n\n## Verification\n\nThe unit and e2e tests.\n\n## Links\n\n[store](architecture/store/README.md), [rfcs](rfcs/README.md)\n'
    assert.deepEqual(rules(project({ 'docs/README.md': bare })), ['diagram: docs/README.md has no ## System section with the system diagram (WORKFLOW §5.4)'])
    assert.deepEqual(rules(project({ 'docs/README.md': edit(bare, '# Docs\n', '# Docs\n\n## System\n\nA store.\n') })), ['diagram: System has no diagram of the system (WORKFLOW §5.4)'])
    const index = INDEX.replace(/\n```mermaid\nflowchart LR\n[\s\S]*?```\n/, '')
    assert.deepEqual(rules(project({ 'docs/architecture/store/README.md': index })), ['diagram: Overview has no diagram of the system (WORKFLOW §5.4)'])
  })

  test('each glossary term is defined once', () => {
    const glossary = (rows) => ({ 'docs/README.md': `${docsIndex()}\n## Glossary\n\n| Term | Meaning |\n| :-- | :-- |\n${rows}` })
    assert.deepEqual(rules(project(glossary('| **Secret** | a named value |\n| **Version** | one value of a secret |\n'))), [])
    const [duplicate, ...others] = rules(project(glossary('| **Secret** | a named value |\n| **secret** | a value nobody sees |\n')))
    assert.deepEqual(others, [])
    assert.match(duplicate, /^glossary: 'secret' is already defined at line \d+$/)
  })

  test('the worked example of diagrams, use cases and scenarios conforms', () => {
    const example = readFileSync(fileURLToPath(new URL('../templates/example-architecture.md', import.meta.url)), 'utf-8')
    const root = project({
      'docs/architecture/sign-in.md': example,
      'tests/auth.unit.test.mjs': "test('AUTH-1: issues a token', () => {})\ntest('AUTH-4: locks after five failures', () => {})\n",
      'tests/auth.e2e.test.mjs': "test('AUTH-1, AUTH-3: signs in and keeps the session', () => {})\ntest('AUTH-2: answers the same', () => {})\n"
    })
    assert.deepEqual(rules(root), [])
  })

  test('the worked example of the index of a library conforms', () => {
    const example = readFileSync(fileURLToPath(new URL('../templates/example-docs-README.md', import.meta.url)), 'utf-8')
    const atFixtures = example.replace('workflow: <version>', 'workflow: 1.0.0').replaceAll('architecture/ring.md', 'architecture/store/README.md')
    assert.deepEqual(rules(project({ 'docs/README.md': atFixtures })), [])
  })

  test('the diagrams of the templates hold no <placeholder>, which Mermaid cannot parse', () => {
    const templates = fileURLToPath(new URL('../templates/', import.meta.url))
    const placeholders = readdirSync(templates).flatMap(name => [...readFileSync(join(templates, name), 'utf-8').replaceAll('<Project>', 'Project').matchAll(/```mermaid\n([\s\S]*?)```/g)]
      .flatMap(([, diagram]) => diagram.split('\n').filter(line => !line.trim().startsWith('%%') && /<[A-Za-z][^>]*>/.test(line)).map(line => `${name}: ${line.trim()}`)))
    assert.deepEqual(placeholders, [])
  })

  test('quoted list items may contain commas', () => {
    assert.deepEqual(parseFrontMatter(['---', 'architecture: ["a, b", c]', '---']).data.architecture, ['a, b', 'c'])
  })

  test('a click target of a diagram exists', () => {
    const root = project({ 'docs/README.md': edit(docsIndex(), 'click store "architecture/store/README.md"', 'click store "architecture/nowhere.md" "The store"') })
    assert.deepEqual(rules(root), ['link: architecture/nowhere.md does not exist'])
    assert.deepEqual(rules(project({ 'docs/README.md': edit(docsIndex(), 'click store "architecture/store/README.md"', 'click store href "https://example.com" _blank') })), [])
  })

  test('docs/README.md says where each artifact runs and what each test level runs against, or a warning says so', () => {
    const placement = "## Placement\n\nLinked into the caller's process; owns nothing.\n\n"
    const verification = '## Testing and release\n\nThe unit and e2e tests run in the test process on every push.\n\n'
    const warnings = (text) => run(project({ 'docs/README.md': text })).filter(e => e.rule === 'views').map(e => `${e.level}: ${e.message}`)
    const place = 'warning: docs/README.md does not say where each artifact runs: add ## Placement, a diagram or a sentence (WORKFLOW §5.4)'
    const noLevels = ['unit', 'e2e'].map(level => `warning: ## Testing and release does not name the ${level} level and what it runs against (WORKFLOW §5.4)`)
    assert.deepEqual(warnings(docsIndex()), [])
    assert.deepEqual(warnings(edit(docsIndex(), placement, '')), [place])
    assert.deepEqual(warnings(edit(docsIndex(), verification, '')), ['warning: docs/README.md does not say what each test level runs against: add ## Testing and release, a diagram or a sentence (WORKFLOW §5.4)'])
    assert.deepEqual(warnings(edit(docsIndex(), verification, '## Testing and release\n\n<!-- to do -->\n\n')), ['warning: docs/README.md does not say what each test level runs against: add ## Testing and release, a diagram or a sentence (WORKFLOW §5.4)'])
    assert.deepEqual(warnings(edit(docsIndex(), verification, '## Testing and release\n\nAll tests are skipped.\n\n')), noLevels)
    assert.deepEqual(warnings(edit(docsIndex(), verification, '## Testing and release\n\n<!-- unit e2e -->\nAll tests are skipped.\n\n')), noLevels)
    assert.deepEqual(warnings(edit(docsIndex(), verification, '## Testing and release\n\n```mermaid\nflowchart LR\n  a[unit] --> b[e2e]\n```\n\n')), [])
    assert.deepEqual(warnings(edit(docsIndex(), placement, '## Placement\n\n```mermaid\nflowchart TB\n  subgraph host [A server]\n    app[The app]\n  end\n```\n\n')), [])
  })

  test('only a drawn node on a diagram of the map links a document', () => {
    const notReached = ['architecture/store/README.md is not on the map: no chain of click links from docs/README.md reaches it (WORKFLOW §5.4)']
    const STORE_CLICK = 'click store "architecture/store/README.md"'
    assert.deepEqual(mapWarnings(project({ 'docs/README.md': edit(docsIndex(), STORE_CLICK, 'click ghost "architecture/store/README.md"') })), notReached)
    const generated = '---\ntype: map\n---\n\n# Map\n\n```mermaid\nflowchart LR\n  store[Store]\n  click store "architecture/store/README.md"\n```\n'
    assert.deepEqual(mapWarnings(project({ 'docs/README.md': edit(docsIndex(), STORE_CLICK, 'click store "MAP.md"'), 'docs/MAP.md': generated })).filter(w => w.includes('not on the map')), notReached)
    const elsewhere = edit(edit(docsIndex(), `  ${STORE_CLICK}\n`, ''), '## Documents', `## Other\n\n\`\`\`mermaid\nflowchart LR\n  store[Store]\n  ${STORE_CLICK}\n\`\`\`\n\n## Documents`)
    assert.deepEqual(mapWarnings(project({ 'docs/README.md': elsewhere })), notReached)
  })

  test('a click on a node an Overview does not draw leaves the document off it', () => {
    const ghost = project({ [INDEX_PATH]: edit(INDEX, 'click store "secrets.md"', 'click ghost "secrets.md"') })
    assert.ok(mapWarnings(ghost).includes('secrets.md is not on the Overview diagram: no node links to it (WORKFLOW §5.4)'))
  })

  test('a test marked as expected to fail may carry a current statement while its RFC is in progress', () => {
    assert.deepEqual(rules(project({ 'src/secrets.test.ts': "it.fails('SEC-1: reads', () => {})\n" })), [])
  })

  test('a test written as an identifier carries a statement with an underscore', () => {
    assert.deepEqual(rules(project({ 'src/secrets.test.ts': 'void test_SEC_1_reads(void) {}\n' })), [])
  })

  test('a document reached through the diagrams of a linked document is on the map, and one no chain reaches is not', () => {
    const roleOf = (text) => edit(COMPONENT.replace('title: Secrets', 'title: Group').replace(/prefix: \w+/, 'prefix: G').replace(/codes: \[[^\]]*\]/, 'codes: [GRP]'), '### Role\n', `### Role\n${text}`)
    const lower = COMPONENT.replace(/prefix: \w+/, 'prefix: L').replace(/codes: \[[^\]]*\]/, 'codes: [LOW]').replaceAll('SEC-', 'LOW-').replaceAll('SD', 'LD')
    const links = '[store](architecture/store/README.md), [rfcs](rfcs/README.md), [group](architecture/group.md), [lower](architecture/lower.md)'
    const index = edit(docsIndex(DEFAULT_KEYS, links), '  click store "architecture/store/README.md"', '  click store "architecture/store/README.md"\n  click app "architecture/group.md"')
    const chained = project({ 'docs/README.md': index, 'docs/architecture/group.md': roleOf('\n```mermaid\nflowchart LR\n  low[Lower]\n  click low "lower.md"\n```\n'), 'docs/architecture/lower.md': lower })
    assert.deepEqual(mapWarnings(chained), [])
    const broken = project({ 'docs/README.md': index, 'docs/architecture/group.md': roleOf(''), 'docs/architecture/lower.md': lower })
    assert.deepEqual(mapWarnings(broken), ['architecture/lower.md is not on the map: no chain of click links from docs/README.md reaches it (WORKFLOW §5.4)'])
  })

  test('two documents a scenario joins are joined on a diagram through the nodes that lead to them', () => {
    const group = edit(COMPONENT.replace(/prefix: \w+/, 'prefix: G').replace(/codes: \[[^\]]*\]/, 'codes: [GRP]').replaceAll('SEC-', 'GRP-').replaceAll('SD', 'GD').replace('title: Secrets', 'title: Group'), '### Role\n', '### Role\n\n```mermaid\nflowchart LR\n  down[Down]\n  click down "backend.md"\n```\n')
    const backend = BACKEND.replace('title: Backend', 'title: Backend\nprefix: K')
    const system = (edge) => edit(docsIndex(DEFAULT_KEYS, '[store](architecture/store/README.md), [rfcs](rfcs/README.md), [g](architecture/group.md), [b](architecture/backend.md)'), '  click store "architecture/store/README.md"', `  click store "architecture/store/README.md"\n  group[Group]${edge}\n  click group "architecture/group.md"`)
    const files = (edge) => {
      const { 'docs/architecture/store/backend.md': moved, ...store } = storeOf('  secrets[Secrets]')
      return { ...store, [INDEX_PATH]: withUseCases()[INDEX_PATH], 'docs/README.md': system(edge), 'docs/architecture/group.md': group, 'docs/architecture/backend.md': backend }
    }
    assert.deepEqual(mapWarnings(project(files('\n  store --> group'))), [])
    assert.deepEqual(mapWarnings(project(files(''))), ['scenario XJ1a joins architecture/backend.md and architecture/store/secrets.md, and the system diagram has no edge between group and store'])
  })

  test('the system diagram links every top-level document and index, and an Overview every document of its directory, or a warning says so', () => {
    assert.deepEqual(mapWarnings(project()), [])
    const unlinked = project({
      'docs/README.md': edit(docsIndex(), '  click store "architecture/store/README.md"\n', ''),
      [INDEX_PATH]: edit(INDEX, '  click store "secrets.md"\n', '')
    })
    assert.deepEqual(mapWarnings(unlinked), [
      'architecture/store/README.md is not on the map: no chain of click links from docs/README.md reaches it (WORKFLOW §5.4)',
      'secrets.md is not on the Overview diagram: no node links to it (WORKFLOW §5.4)'
    ])
  })

  test('a relative docs directory maps the documents as an absolute one does', () => {
    const root = project()
    const cwd = process.cwd()
    process.chdir(root)
    try { assert.deepEqual(check('docs').entries.filter(e => e.rule === 'map'), []) } finally { process.chdir(cwd) }
  })

  test('two documents joined by a scenario are joined by an edge of the diagram that maps them, or a warning says so', () => {
    const nodes = '  secrets[Secrets]\n  backend[(Backend)]'
    assert.deepEqual(mapWarnings(project(storeOf(nodes))), ['scenario XJ1a joins backend.md and secrets.md, and the Overview diagram has no edge between backend and secrets'])
    assert.deepEqual(mapWarnings(project(storeOf(`${nodes}\n  app[App] & secrets -->|reads| backend`))), [])
    assert.deepEqual(mapWarnings(project(storeOf(`${nodes}\n  backend -- serves --- secrets`))), [])
    assert.deepEqual(mapWarnings(project(storeOf('  subgraph s [Store]\n    secrets[Secrets]\n  end\n  backend[(Backend)] -.-> s'))), [])
  })

  test('docs/README.md keeps the flows across documents under ## Flows, with its own prefix', () => {
    const withFlows = (flows) => edit(docsIndex(`${DEFAULT_KEYS}\nprefix: Y`), '## Documents', `## Flows\n\n${flows}\n\n## Documents`)
    const flows = '| # | Use case | Actors | Statements |\n| :-- | :-- | :-- | :-- |\n| YJ1 | Read through the store | Application | |\n\n**YJ1a. The secret is read remotely.** SEC-1, BAK-1.'
    assert.deepEqual(rules(project({ 'docs/README.md': withFlows(flows), 'docs/architecture/store/backend.md': BACKEND })), [])
    assert.deepEqual(rules(project({ 'docs/README.md': withFlows('**YJ2a. Alone.** SEC-1.') })), ['use-case: YJ2a is a scenario of YJ2, which is not defined'])
    assert.deepEqual(rules(project({ 'docs/README.md': withFlows('| ID | Where |\n| :-- | :-- |\n| XU1 | the store |') })), [])
    assert.deepEqual(rules(project({ 'docs/README.md': withFlows('**XJ1a. Alone.** SEC-1.').replace('prefix: Y', 'prefix: X') })), ['front-matter: prefix X is also declared by README.md', 'use-case: XJ1a is a scenario of XJ1, which is not defined'])
  })

  test('reviewed names a commit in the history of HEAD', () => {
    const root = project()
    const { ancestor, outside } = gitRepository(root)
    const review = (hash) => writeFileSync(join(root, SECRETS), edit(COMPONENT, 'verified: abc1234', `verified: abc1234\nreviewed: ${hash}`))
    review('deadbee')
    assert.deepEqual(rules(root), ['front-matter: reviewed deadbee is not known to git'])
    review(outside)
    assert.deepEqual(rules(root), [`front-matter: reviewed ${outside} is not in the history of HEAD`])
  })

  test('a statement, a Design entry and the prose of a section changed since the review are reported, and the Test and State lines are not', () => {
    const { root, hash } = reviewedProject()
    const reviewing = (component) => edit(component, 'verified: abc1234', `verified: abc1234\nreviewed: ${hash}`)
    writeFileSync(join(root, SECRETS), reviewing(edit(COMPONENT, '- Test: none yet\n- Level: unit, e2e\n- State: new (RFC-0001)', '- Test: `src/secrets.test.ts`\n- Level: unit, e2e')))
    assert.deepEqual(reviewWarnings(root), [])
    const changed = edit(edit(edit(COMPONENT, 'only on NOT_FOUND.', 'only on NOT_FOUND, never on a timeout.'), '*Cost:* a cost.', '*Cost:* a larger cost.'), 'Stores secrets.', 'Stores and rotates secrets.')
    writeFileSync(join(root, SECRETS), reviewing(edit(changed, '### Findings', '**XD2. Rotation is daily.** SEC-1.\n\n### Findings')))
    assert.deepEqual(reviewWarnings(root), [`4 item(s) changed since the review at ${hash}: Role, XD1, XD2, SEC-1`])
  })

  test('the analysis lists each document with its review', () => {
    const { root, hash } = reviewedProject()
    writeFileSync(join(root, SECRETS), edit(COMPONENT, 'verified: abc1234', `verified: abc1234\nreviewed: ${hash}`))
    const reviews = () => analyze(join(root, 'docs')).reviews.map(r => ({ path: r.path.slice(root.length + 1), reviewed: r.reviewed, changed: r.changed }))
    assert.deepEqual(reviews(), [
      { path: 'docs/architecture/store/README.md', reviewed: null, changed: [] },
      { path: SECRETS, reviewed: hash, changed: [] }
    ])
  })

  test('commits keep their text, even when they are all digits', () => {
    const { data } = parseFrontMatter(['---', 'number: 0012', 'depends: [3]', 'commits: [0123456, 1168253]', 'verified: 12345678901234567', 'reviewed: 0123456', '---'])
    assert.deepEqual(data, { number: 12, depends: [3], commits: ['0123456', '1168253'], verified: '12345678901234567', reviewed: '0123456' })
  })

  test('two-plane-from grandfathers v5.x RFCs and enforces Two-Plane from the cutoff on', () => {
    const noCutoff = project({ 'docs/README.md': docsIndex('levels: [unit, e2e]\naudit-from: 1\nscenario-levels: [e2e]'), 'docs/rfcs/0001-cleanup.md': RFC_V5 })
    assert.deepEqual(run(noCutoff).map(e => `${e.level}: ${e.rule}: ${e.message}`), ['warning: front-matter: two-plane-from is not set: Two-Plane RFC structure and readability are not checked (WORKFLOW §8.1)'])
    for (const bad of ['soon', '0', '-1']) {
      const invalid = project({ 'docs/README.md': docsIndex(`levels: [unit, e2e]\naudit-from: 1\ntwo-plane-from: ${bad}\nscenario-levels: [e2e]`) })
      assert.deepEqual(rules(invalid), ['front-matter: two-plane-from must be an RFC number'])
    }
    const beforeCutoff = project({ 'docs/README.md': docsIndex('levels: [unit, e2e]\naudit-from: 1\ntwo-plane-from: 2\nscenario-levels: [e2e]'), 'docs/rfcs/0001-cleanup.md': RFC_V5 })
    assert.deepEqual(rules(beforeCutoff), [])
    const atCutoff = project({ 'docs/rfcs/0001-cleanup.md': RFC_V5 })
    assert.ok(rules(atCutoff).some(r => r.startsWith('structure: ## sections must be exactly Summary, Specification, Non-goals, Critique, Implementation, Files, Tests, Steps, Verification')))
    const earlyTwoPlane = project({ 'docs/README.md': docsIndex('levels: [unit, e2e]\naudit-from: 1\ntwo-plane-from: 5\nscenario-levels: [e2e]'), 'docs/rfcs/0001-cleanup.md': edit(RFC, 'Implements SEC-2 (XD1).', 'Updates `src/secrets.ts` for SEC-2.') })
    assert.ok(rules(earlyTwoPlane).some(r => r.includes('Plane 1 (Summary) must not contain repository path')))
    const legacyWithImpl = edit(edit(RFC, 'commit-subject: feat: clean up', 'commit-subject: feat: clean up\nsections: legacy'), 'Implements SEC-2 (XD1).', 'Updates `src/secrets.ts` for SEC-2.')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': legacyWithImpl })), [])
  })

  test('the worked example of a Two-Plane RFC conforms with the worked architecture example', () => {
    const exampleArch = readFileSync(fileURLToPath(new URL('../templates/example-architecture.md', import.meta.url)), 'utf-8')
    const exampleRfc = readFileSync(fileURLToPath(new URL('../templates/example-rfc.md', import.meta.url)), 'utf-8')
    const root = project({
      'docs/architecture/sign-in.md': exampleArch,
      'docs/rfcs/0001-cleanup.md': null,
      'docs/rfcs/0001-unlock.md': exampleRfc,
      'docs/rfcs/README.md': '---\ntype: rfc-index\n---\n\n# RFCs\n\n| RFC | Title |\n| :-- | :-- |\n| [0001](0001-unlock.md) | Unlock a locked account |\n',
      'tests/auth.unit.test.mjs': "test('AUTH-1: issues a token', () => {})\ntest('AUTH-4: locks after five failures', () => {})\n",
      'tests/auth.e2e.test.mjs': "test('AUTH-1, AUTH-3: signs in and keeps the session', () => {})\ntest('AUTH-2: answers the same', () => {})\n"
    })
    assert.deepEqual(rules(root), [])
    assert.deepEqual(run(root).filter(e => e.rule === 'readability'), [])
  })

  test('Plane 1 rejects repo paths, unlisted dirs, sentence-final/uppercase filenames, positional refs, and ID ranges', () => {
    const badPath = edit(RFC, 'Implements SEC-2 (XD1).', 'Implements SEC-2 in `packages/core/src/secrets.ts`, `server/a.ts`, Secrets.TS., and `helper.svelte`.')
    const pathEntries = errors(project({ 'docs/rfcs/0001-cleanup.md': badPath }))
    assert.deepEqual(pathEntries.map(e => `${e.line}: ${e.rule}: ${e.message}`), [
      "16: readability: Plane 1 (Summary) must not contain repository path 'packages/core/src/secrets.ts'; move to Plane 2 (WORKFLOW §8.1)",
      "16: readability: Plane 1 (Summary) must not contain repository path 'server/a.ts'; move to Plane 2 (WORKFLOW §8.1)",
      "16: readability: Plane 1 (Summary) must not name source file 'Secrets.TS'; move to Plane 2 (WORKFLOW §8.1)",
      "16: readability: Plane 1 (Summary) must not name source file 'helper.svelte'; move to Plane 2 (WORKFLOW §8.1)"
    ])
    const declaredSource = trackedProject('custom', {
      'custom/a.txt': 'ok\n',
      'docs/rfcs/0001-cleanup.md': edit(RFC, 'Implements SEC-2 (XD1).', 'Touches `custom/module` for SEC-2.')
    })
    assert.deepEqual(rules(declaredSource), ["readability: Plane 1 (Summary) must not contain repository path 'custom/module'; move to Plane 2 (WORKFLOW §8.1)"])
    const allowed = edit(RFC, 'Implements SEC-2 (XD1).', 'Runs on Node.js and Ember.js across e2e/integration and test/prod environments per [Secrets](../architecture/store/secrets.md) and https://example.com/app.js. Renames SEC-1 to SEC-2.\n\n```ts\nexport type Secret = string | null\n```')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': allowed })), [])
    const positionalAndRanges = edit(RFC, 'SEC-2 becomes current.', "Matches SEC-1’s second row, 2nd row of SEC-1, rows 2-3 of SEC-1, second row in SEC-1, and the table's first two rows, covering SEC-1–SEC-2, SEC-1..SEC-2, SEC-1–2, XD1-XS1, and XD1 through XS1.")
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': positionalAndRanges })).sort(), [
      "readability: bare ID range 'SEC-1..SEC-2' in Plane 1; name each rule with a short label (WORKFLOW §8.1)",
      "readability: bare ID range 'SEC-1–2' in Plane 1; name each rule with a short label (WORKFLOW §8.1)",
      "readability: bare ID range 'SEC-1–SEC-2' in Plane 1; name each rule with a short label (WORKFLOW §8.1)",
      "readability: bare ID range 'XD1 through XS1' in Plane 1; name each rule with a short label (WORKFLOW §8.1)",
      "readability: bare ID range 'XD1-XS1' in Plane 1; name each rule with a short label (WORKFLOW §8.1)",
      "readability: positional spec reference '2nd row of SEC-1'; cite the rule by ID and short label instead (WORKFLOW §8.1)",
      "readability: positional spec reference 'SEC-1’s second row'; cite the rule by ID and short label instead (WORKFLOW §8.1)",
      "readability: positional spec reference 'rows 2-3 of SEC-1'; cite the rule by ID and short label instead (WORKFLOW §8.1)",
      "readability: positional spec reference 'second row in SEC-1'; cite the rule by ID and short label instead (WORKFLOW §8.1)",
      "readability: positional spec reference 'the table's first two rows'; cite the rule by ID and short label instead (WORKFLOW §8.1)"
    ])
    const uiTableProse = edit(RFC, 'SEC-2 becomes current.', 'The listing keeps its first column sticky and picks the first matching row.')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': uiTableProse })), [])
    const planeTwoPaths = edit(RFC, '## Files\n\nNone.', '## Files\n\n| File | Change |\n| :-- | :-- |\n| `packages/core/src/secrets.ts` | Destroy expired versions in `helper.ts`. |')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': planeTwoPaths })), [])
  })

  test('HTML comments are stripped without letting inline code `<!--` hide the rest of the document', () => {
    const inlineComment = edit(RFC, 'Implements SEC-2 (XD1).', 'Strips `<!--` tokens.\n\nTouches `src/secrets.ts`.')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': inlineComment })), ["readability: Plane 1 (Summary) must not contain repository path 'src/secrets.ts'; move to Plane 2 (WORKFLOW §8.1)"])
    const multilineComment = edit(RFC, 'Implements SEC-2 (XD1).', '<!-- comment\nsrc/ignored.ts\n-->\nImplements SEC-2 (XD1).')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': multilineComment })), [])
  })

  test('table cells are capped at 35 words on Two-Plane RFCs and handle escaped pipes, code unions, and unmatched backticks', () => {
    const longCell = new Array(36).fill('word').join(' ')
    const badTable = edit(RFC, '## Files\n\nNone.', `## Files\n\n| File | Change |\n| :-- | :-- |\n| \`src/a.ts\` | ${longCell} |`)
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': badTable })), ['readability: table cell has 36 words (max 35); move schemas to fenced blocks or shorten prose (WORKFLOW §8.1)'])
    const unionCell = edit(RFC, '## Files\n\nNone.', '## Files\n\n| File | Change |\n| :-- | :-- |\n| `src/a.ts` | Returns `string | null`, escapes \\| pipe, and keeps stray ` backtick. |')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': unionCell })), [])
  })

  test('prose density caps sentences, semicolons, and bullets and splits on lowercase starts, etc., and closing quotes/parens', () => {
    const longSentence = `${new Array(36).fill('word').join(' ')}.`
    const semiSentence = 'First clause; second clause; third clause.'
    const longBullet = `- Word ${new Array(30).fill('word').join(' ')}. Word ${new Array(30).fill('word').join(' ')}.`
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': edit(RFC, 'SEC-2 becomes current.', longSentence) })), ['readability: sentence has 36 words (max 35); split or use a decision table (WORKFLOW §8.1)'])
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': edit(RFC, 'SEC-2 becomes current.', semiSentence) })), ['readability: sentence has 2 semicolons (max 1); break into separate sentences, steps, or a table (WORKFLOW §8.1)'])
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': edit(RFC, '- a', longBullet) })), ['readability: bullet has 62 words (max 60); split into shorter bullets or a table (WORKFLOW §8.1)'])
    const splitEdgeCases = edit(
      RFC,
      'SEC-2 becomes current.',
      `${new Array(20).fill('word').join(' ')} (e.g. retries, i.e. backoff, etc.). ${new Array(20).fill('word').join(' ')} "quoted." npm runs cleanly after etc. ${new Array(20).fill('word').join(' ')}.`
    )
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': splitEdgeCases })), [])
    const safeProse = edit(RFC, 'SEC-2 becomes current.', 'Returns `a; b; c` (i.e. retries vs. timeouts &amp; limits); no other format changes.')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': safeProse })), [])
  })

  test('Two-Plane Tests requires file-grouped Given/When/Then tables with defined statement IDs and <= 1 semicolon per cell', () => {
    const goodTests = edit(RFC, '## Tests\n\nNone.', '## Tests\n\n### `src/secrets.test.ts` (unit)\n\n| Title | Given | When | Then |\n| :-- | :-- | :-- | :-- |\n| `SEC-2: destroys old versions` | — | Cleanup runs | Expired versions are deleted |')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': goodTests })), [])
    const minimalGfm = edit(RFC, '## Tests\n\nNone.', '## Tests\n\n### `src/secrets.test.ts` (unit)\n\nTitle | Given | When | Then\n- | - | - | -\n`SEC-2: destroys old versions` | — | Cleanup runs | Expired versions are deleted')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': minimalGfm })), [])
    const bulletTests = edit(RFC, '## Tests\n\nNone.', '## Tests\n\n- `src/secrets.test.ts` (unit) › `SEC-2: cleans up`: given x, when y, then z.')
    assert.ok(rules(project({ 'docs/rfcs/0001-cleanup.md': bulletTests })).some(r => r.includes('Tests must group cases')))
    const noneWithoutPeriod = edit(RFC, '## Tests\n\nNone.', '## Tests\n\nNone')
    assert.ok(rules(project({ 'docs/rfcs/0001-cleanup.md': noneWithoutPeriod })).some(r => r.includes('Tests must group cases')))
    const noTable = edit(RFC, '## Tests\n\nNone.', '## Tests\n\n### `src/secrets.test.ts` (unit)\n\nNo table here.')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': noTable })), ["readability: test group '`src/secrets.test.ts` (unit)' has no '| Title | Given | When | Then |' table (WORKFLOW §8.1)"])
    const badLevel = edit(goodTests, '(unit)', '(smoke)')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': badLevel })), ["readability: test group level 'smoke' is not declared in docs/README.md levels"])
    const badCols = edit(goodTests, '| Title | Given | When | Then |', '| Title | Assertion |')
    assert.ok(rules(project({ 'docs/rfcs/0001-cleanup.md': badCols })).some(r => r.includes("must have columns '| Title | Given | When | Then |'")))
    const emptyCell = edit(goodTests, '| — |', '| |')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': emptyCell })), ['readability: each Tests row must fill Title, Given, When, and Then (use — when Given is empty) (WORKFLOW §8.1)'])
    const missingId = edit(goodTests, '`SEC-2: destroys old versions`', '`destroys old versions`')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': missingId })), ["readability: test title '`destroys old versions`' carries no defined statement ID (WORKFLOW §8.1)"])
    const undeclaredId = edit(goodTests, '`SEC-2: destroys old versions`', '`SEC_999: destroys old versions`')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': undeclaredId })), ["readability: test title '`SEC_999: destroys old versions`' carries no defined statement ID (WORKFLOW §8.1)"])
    const titleSemi = edit(goodTests, '`SEC-2: destroys old versions`', 'SEC-2: a; b; c')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': titleSemi })), ["readability: Tests 'Title' cell has 2 semicolons (max 1); keep one scenario per row (WORKFLOW §8.1)"])
    const thenSemi = edit(goodTests, 'Expired versions are deleted', 'First case passes; second case passes; third case passes')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': thenSemi })), ["readability: Tests 'Then' cell has 2 semicolons (max 1); keep one scenario per row (WORKFLOW §8.1)"])
  })

  test('architecture documents report readability issues only as non-blocking warnings, without flagging Design narrative tables or non-conforming docs', () => {
    const longCell = new Array(36).fill('word').join(' ')
    const designTable = edit(COMPONENT, '| XF1 | A finding about SEC-1. | open |', `| XF1 | ${longCell} | open |`)
    const specTableAndProse = edit(designTable, 'Old versions are destroyed.', `Old versions are destroyed; first clause; second clause; matches SEC-1's second row.\n\n| Case | Outcome |\n| :-- | :-- |\n| All | ${longCell} |`)
    const legacyArch = `---\ntype: architecture\ntitle: Legacy\nconforms: false\n---\n\n# Legacy\n\n## Specification\n\nFirst; second; third.\n`
    const root = project({ 'docs/architecture/store/secrets.md': specTableAndProse, 'docs/architecture/legacy.md': legacyArch })
    assert.deepEqual(rules(root), [])
    const warns = run(root).filter(e => e.level === 'warning' && e.rule === 'readability').map(e => e.message)
    assert.equal(warns.length, 3)
    assert.ok(warns.some(w => w.includes('table cell has 36 words')))
    assert.ok(warns.some(w => w.includes('sentence has 3 semicolons')))
    assert.ok(warns.some(w => w.includes("positional spec reference 'SEC-1's second row'")))
  })
})
