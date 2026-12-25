import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { analyze, check, slug, parseFrontMatter } from './check-docs.mjs'
import { BACKEND, BACKGROUND, COMPONENT, DEFAULT_KEYS, INDEX, INDEX_BACKGROUND, OVERVIEW_DIAGRAM, RFC, RFC_V5, USE_CASES, WORKFLOW, docsIndex, edit, project, removeProjects, withScenarioBody, withUseCases } from './fixtures.mjs'

afterEach(removeProjects)

const run = (root) => check(join(root, 'docs')).entries
const errors = (root) => run(root).filter(e => e.level === 'error')
const rules = (root) => errors(root).map(e => `${e.rule}: ${e.message}`)
const withTest = (line) => ({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '- Test: `src/secrets.test.ts`', line) })

const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const indexWithSources = (sources) => docsIndex(`${DEFAULT_KEYS}\nsources: [${sources}]`)
const REMOVED = '#### ~~STORE.SECRET-3 · Old~~\n\nGone.\n\n- Test: unverified\n- State: removed (RFC-0001)\n\n#### STORE.SECRET-2 · Planned cleanup'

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

const template = (name) => readFileSync(fileURLToPath(new URL(`../templates/${name}`, import.meta.url)), 'utf-8')
const exampleBackground = template('example-architecture.background.md').replaceAll('example-architecture.md', 'sign-in.md')
const exampleArchitecture = template('example-architecture.md').replaceAll('example-architecture.background.md', 'sign-in.background.md')

const NO_LANDING = 'warning: front-matter: landing-from is not set: nothing checks that the changes of an RFC reached the documents (WORKFLOW §8.2)'
const SECRETS = 'docs/architecture/store/secrets.md'
const mapWarnings = (root) => run(root).filter(e => e.rule === 'map').map(e => e.message)
const INDEX_PATH = 'docs/architecture/store/README.md'
const INDEX_BACKGROUND_PATH = 'docs/architecture/store/README.background.md'
const SECRETS_BACKGROUND = 'docs/architecture/store/secrets.background.md'

/** The store's index with `diagram` as its Overview, and a scenario naming STORE.SECRET-1 and STORE.BACKEND-1 of two documents. */
function storeOf (diagram) {
  return {
    ...withUseCases(withScenarioBody('  participant A as Application\n  participant S as Secret store\n  A->>S: getSecret(name)\n  S-->>A: undefined (STORE.SECRET-1), read remotely (STORE.BACKEND-1)')),
    [INDEX_PATH]: edit(INDEX, OVERVIEW_DIAGRAM, `\n\`\`\`mermaid\nflowchart LR\n${diagram}\n  click secrets "secrets.md"\n  click backend "backend.md"\n\`\`\`\n`),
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
    assert.equal(slug('STORE.SECRET-1 · Absence is only NOT_FOUND'), 'storesecret-1--absence-is-only-not_found')
  })

  test('a statement needs a Test line', () => {
    assert.deepEqual(rules(project(withTest(''))), ["statement: STORE.SECRET-1 has no '- Test:' line"])
  })

  test('the Test line has one of the forms', () => {
    assert.deepEqual(rules(project(withTest('- Test: `src/secrets.test.ts` › reads a missing secret'))), ["statement: STORE.SECRET-1: '- Test: `src/secrets.test.ts` › reads a missing secret' is none of the forms in WORKFLOW §6.1"])
    assert.deepEqual(rules(project(withTest('- Test: unverified (needs a real server)'))), [])
    assert.deepEqual(rules(project(withTest('- Test: `src/secrets.test.ts` (unverified: the retry delay)'))), [])
  })

  test('named test files exist and carry the statement ID', () => {
    assert.deepEqual(rules(project(withTest('- Test: `src/secrets.test.ts`, `src/gone.test.ts`'))), ['test: src/gone.test.ts does not exist'])
    const other = project({ 'src/secrets.test.ts': "test('STORE.SECRET-12: something else', () => {})\n" })
    assert.deepEqual(rules(other), ['test: src/secrets.test.ts has no test carrying STORE.SECRET-1'])
  })

  test('a statement names its levels, each declared in docs/README.md', () => {
    const levelLine = (line) => ({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '- Test: `src/secrets.test.ts`\n- Level: unit', `- Test: \`src/secrets.test.ts\`${line}`) })
    assert.deepEqual(rules(project(levelLine(''))), ["statement: STORE.SECRET-1 has no '- Level:' line"])
    assert.deepEqual(rules(project(levelLine('\n- Level: unit, smoke'))), ['statement: STORE.SECRET-1: level smoke is not declared in docs/README.md levels'])
    assert.deepEqual(rules(project(levelLine('\n- Level: Unit'))), ["statement: STORE.SECRET-1: 'Unit' is not a level name"])
    const noLevels = project({ 'docs/README.md': docsIndex('audit-from: 1') })
    assert.deepEqual(rules(noLevels), ["front-matter: missing key 'levels'", "front-matter: missing key 'scenario-levels'"])
  })

  test('a level may be wanted, with a reason, and is then not required', () => {
    const levelLine = (line) => ({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '- Test: `src/secrets.test.ts`\n- Level: unit', `- Test: \`src/secrets.test.ts\`\n- Level: ${line}`) })
    assert.deepEqual(rules(project(levelLine('unit (wanted e2e: no run reaches the target yet)'))), [])
    assert.deepEqual(rules(project(levelLine('unit (wanted e2e)'))), ["statement: STORE.SECRET-1: 'unit (wanted e2e)' is not a level name"])
    assert.deepEqual(rules(project(levelLine('unit (wanted smoke: later)'))), ['statement: STORE.SECRET-1: level smoke is not declared in docs/README.md levels'])
    assert.deepEqual(rules(project(levelLine('unit (wanted unit: later)'))), ['statement: STORE.SECRET-1: level unit is both required and wanted'])
  })

  test("'none yet' is only for new statements", () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '- State: new (RFC-0001)\n', '') })
    assert.deepEqual(rules(root), ["statement: 'none yet' is only for a statement with State new", 'use-case: STORE.SECRET-2 is verified at e2e, and no scenario names it'])
  })

  test('statement codes must be declared, and statements unique', () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, '#### STORE.SECRET-2 · Planned cleanup', '#### STORE.SECRET-1 · Planned cleanup') })
    assert.ok(rules(root).some(r => r.startsWith('statement: STORE.SECRET-1 is already defined')))
  })

  test('every mentioned ID and statement is defined', () => {
    const root = project({ 'docs/rfcs/0001-cleanup.md': edit(RFC, 'Implements STORE.SECRET-2 (STORE.D-1).', 'Implements STORE.SECRET-9 (STORE.D-7).') })
    assert.deepEqual(rules(root).sort(), ['id: STORE.D-7 is not defined', 'statement: STORE.SECRET-9 is not defined'])
  })

  test('the register lists every ID and nothing else', () => {
    const root = project({ [INDEX_BACKGROUND_PATH]: edit(INDEX_BACKGROUND, '| STORE.S-1 | a spike | not run | secrets |\n', '| STORE.Q-9 | stale | open | secrets |\n') })
    assert.deepEqual(rules(root).sort(), ['register: STORE.Q-9 is in the register but not defined', 'register: STORE.S-1 is defined but not in the register'])
  })

  test('an ID is defined once', () => {
    const root = project({ [SECRETS_BACKGROUND]: edit(BACKGROUND, '## Verification', '## Closed findings\n\n| STORE.F-1 | Again. | fixed |\n\n## Verification') })
    assert.ok(rules(root).some(r => r.startsWith('id: STORE.F-1 is already defined')))
  })

  test('the parts of an architecture document are required, in order, and those of its background are not in it', () => {
    const decisions = COMPONENT.slice(COMPONENT.indexOf('## Decisions'))
    const swapped = edit(edit(COMPONENT, decisions, ''), '## Specification', `${decisions}\n## Specification`)
    assert.deepEqual(rules(project({ [SECRETS]: swapped })), ["structure: parts: 'Decisions' is out of order (expected Overview, Specification, Decisions, Scenarios)"])
    assert.deepEqual(rules(project({ [SECRETS]: edit(COMPONENT, '### Open findings', '### Findings') })), ["structure: Overview: missing section 'Open findings'", 'id: STORE.F-1 belongs under Open findings (WORKFLOW §5.3)'])
    assert.deepEqual(rules(project({ [SECRETS]: `${COMPONENT}\n## Decisions\n\nNone.\n` })), ["structure: parts: 'Decisions' stands twice"])
    assert.deepEqual(rules(project({ [SECRETS]: edit(COMPONENT, '## Decisions', '## Specification\n\nNone.\n\n## Decisions') })), ["structure: parts: 'Specification' stands twice"])
    assert.deepEqual(rules(project({ [SECRETS]: `${COMPONENT}\n## History\n\nNone.\n` })), ['structure: unknown part ## History: it belongs in secrets.background.md (WORKFLOW §5.2)'])
    assert.deepEqual(rules(project({ [SECRETS]: `${COMPONENT}\n## Notes\n\nNone.\n` })), ['structure: unknown part ## Notes: the parts are Overview, Specification, Decisions, Scenarios (WORKFLOW §5.1)'])
  })

  test('a background belongs to the document it is named after, and has its sections in order', () => {
    assert.deepEqual(rules(project({ 'docs/architecture/store/gone.background.md': '---\ntype: background\n---\n\n# Gone\n' })), ['layout: gone.md is missing: a background belongs to the document it is named after (WORKFLOW §5.2)'])
    assert.deepEqual(rules(project({ [SECRETS_BACKGROUND]: `${BACKGROUND}\n## Closed findings\n\nNone.\n` })), ["structure: background: 'Verification' is out of order (expected Reasons, Author decisions, Closed findings, Verification, History, Register)"])
    assert.deepEqual(rules(project({ [SECRETS_BACKGROUND]: `${BACKGROUND}\n## Notes\n` })), ['structure: unknown section ## Notes: a background has Reasons, Author decisions, Closed findings, Verification, History, Register (WORKFLOW §5.2)'])
  })

  test('every decision has its reasons in the background', () => {
    assert.deepEqual(rules(project({ [SECRETS]: `${COMPONENT}| STORE.D-2 | Rotation is daily | STORE.SECRET-1 | |\n` })), ['id: STORE.D-2 has no reasons: add ### D-2 under ## Reasons of secrets.background.md (WORKFLOW §5.3)', 'register: STORE.D-2 is defined but not in the register'])
  })

  test('a superseded decision stays in the background alone', () => {
    const root = project({ [SECRETS_BACKGROUND]: edit(BACKGROUND, '## Verification', '### D-2\n\n*History.* Superseded by D-1.\n\n## Verification'), [INDEX_BACKGROUND_PATH]: `${INDEX_BACKGROUND}| STORE.D-2 | rotation | superseded | secrets |\n` })
    assert.deepEqual(rules(root), [])
  })

  test('the reasons of a decision stand once under ## Reasons, and say something', () => {
    const background = (from, to) => rules(project({ [SECRETS_BACKGROUND]: edit(BACKGROUND, from, to) }))
    assert.deepEqual(background('## Reasons\n', '## Author decisions\n'), ['id: STORE.D-1 has no reasons: add ### D-1 under ## Reasons of secrets.background.md (WORKFLOW §5.3)'])
    assert.deepEqual(background('## Verification', '### D-1\n\nAgain.\n\n## Verification'), ['id: STORE.D-1 has its reasons twice'])
    assert.deepEqual(background('*Why:* a reason.\n*Cost:* a cost.\n', ''), ['id: STORE.D-1 has a heading and no reasons (WORKFLOW §5.3)'])
    assert.ok(rules(project({ [SECRETS_BACKGROUND]: null })).includes('id: STORE.D-1 has no reasons: add ### D-1 under ## Reasons of secrets.background.md (WORKFLOW §5.3)'), 'without a background')
  })

  test('each entry stands in the section of its category', () => {
    const misplaced = (component) => rules(project({ [SECRETS]: component })).filter(r => r.includes('belongs'))
    assert.deepEqual(misplaced(edit(COMPONENT, '### Open findings', '| STORE.F-2 | Too early. | open |\n\n### Open findings')), ['id: STORE.F-2 belongs under Open findings (WORKFLOW §5.3)'])
    assert.deepEqual(misplaced(edit(COMPONENT, '### Open findings', '**STORE.S-2, a spike.** Run.\n\n### Open findings')), ['id: STORE.S-2 belongs in the background (WORKFLOW §5.3)'])
    const background = `${BACKGROUND}\n## History\n\n| STORE.J-1 | Read | User | STORE.SECRET-1 |\n`
    assert.deepEqual(rules(project({ [SECRETS_BACKGROUND]: background })).filter(r => r.includes('belongs')), ['id: STORE.J-1 belongs in the document (WORKFLOW §5.3)'])
  })

  test('an entry named at the start of a row or a list item elsewhere is a mention', () => {
    const component = edit(edit(COMPONENT, 'Stores secrets.', 'Stores secrets.\n\n- **D-1:** see the decisions.'), '`getSecret` returns `undefined` only on NOT_FOUND.', '`getSecret` returns `undefined` only on NOT_FOUND.\n\n| By | Case |\n| :-- | :-- |\n| `D-1` | all |')
    assert.deepEqual(rules(project({ [SECRETS]: component, [SECRETS_BACKGROUND]: `${BACKGROUND}\n## History\n\n- **D-1:** adopted in 2026.\n` })), [])
  })

  test('a section belongs to its own part: a finding among the decisions is not among the open ones', () => {
    assert.deepEqual(rules(project({ [SECRETS]: `${COMPONENT}\n| STORE.F-2 | Misplaced. | open |\n` })).filter(r => r.includes('belongs')), ['id: STORE.F-2 belongs under Open findings (WORKFLOW §5.3)'])
    const other = `---\ntype: architecture\ntitle: Other\nnamespace: OTHER\ncodes: [RULE]\nverified: abc1234\n---\n\n# Other\n\n## Overview\n\nOther.\n\n### Open findings\n\nNone.\n\n## Specification\n\n| Finding | Effect |\n| :-- | :-- |\n| STORE.F-1 | slows it |\n\nNone.\n\n## Decisions\n\nNone.\n`
    assert.deepEqual(rules(project({ 'docs/architecture/other.md': other })), [])
  })

  test('an ID in backticks, and a list item of any kind, define an entry', () => {
    assert.deepEqual(rules(project({ [SECRETS]: edit(COMPONENT, '| STORE.D-1 |', '| `STORE.D-1` |') })), [])
    assert.deepEqual(rules(project({ [SECRETS_BACKGROUND]: edit(BACKGROUND, '- **STORE.S-1', '* **STORE.S-1') })), [])
  })

  test('a document defines no entry of another subject, and may refer to one in a table', () => {
    const other = (decision) => ({ 'docs/architecture/other.md': `---\ntype: architecture\ntitle: Other\nnamespace: OTHER\ncodes: [RULE]\nverified: abc1234\n---\n\n# Other\n\n## Overview\n\nOther.\n\n| Entry | Here |\n| :-- | :-- |\n| STORE.D-1 | followed |\n\n### Open findings\n\nNone.\n\n## Specification\n\nNone.\n\n## Decisions\n\n${decision}\n` })
    assert.deepEqual(rules(project(other('None.'))), [])
    assert.deepEqual(rules(project(other('**STORE.D-9.** Taken from there.'))).sort(), ['id: STORE.D-9 is an entry of another subject: only its document defines it (WORKFLOW §7.1)', 'id: STORE.D-9 is not defined'])
    const elsewhere = other('None.')
    assert.deepEqual(rules(project({ 'docs/architecture/other.md': edit(elsewhere['docs/architecture/other.md'], '| STORE.D-1 | followed |', '| STORE.D-9 | followed |') })), ['id: STORE.D-9 is not defined'])
    assert.deepEqual(rules(project(other('| # | Decision | Statements | |\n| :-- | :-- | :-- | :-- |\n| STORE.D-1 | Stolen | STORE.SECRET-1 | |'))), ['id: STORE.D-1 is an entry of another subject: only its document defines it (WORKFLOW §7.1)'])
  })

  test('a closed finding does not stay among the open ones', () => {
    assert.deepEqual(rules(project({ [SECRETS]: edit(COMPONENT, '| open |', '| fixed, RFC-0001 |') })), ['finding: a closed finding belongs under ## Closed findings of secrets.background.md (WORKFLOW §5.3)'])
    assert.deepEqual(rules(project({ [SECRETS]: edit(COMPONENT, '| open |', '| holds; accepted by the author |') })), [])
    assert.deepEqual(rules(project({ [SECRETS]: edit(COMPONENT, '| open |', '| *History.* Fixed. |') })), ['finding: a closed finding belongs under ## Closed findings of secrets.background.md (WORKFLOW §5.3)'])
  })

  test('a long statement, and a document with many, are warnings', () => {
    const sizes = (component) => run(project({ [SECRETS]: component })).filter(e => e.rule === 'size').map(e => `${e.level}: ${e.message}`)
    const code = `\n\n\`\`\`ts\n${'word '.repeat(300)}\n\`\`\``
    assert.deepEqual(sizes(edit(COMPONENT, 'only on NOT_FOUND.', `only on NOT_FOUND.${code}`)), [])
    assert.deepEqual(sizes(edit(COMPONENT, 'only on NOT_FOUND.', `only on NOT_FOUND. ${'word '.repeat(200)}`)), ['warning: STORE.SECRET-1 has 206 words (max 200, without code): split it, or state its cases as a table (WORKFLOW §6.1)'])
    const many = Array.from({ length: 24 }, (_, i) => `#### STORE.SECRET-${i + 10} · Rule\n\nIt holds.\n\n- Test: unverified\n- Level: unit\n`).join('\n')
    assert.deepEqual(sizes(edit(COMPONENT, '## Decisions', `${many}\n## Decisions`)), ['warning: 26 statements (max 25): split the document by subject into a directory (WORKFLOW §5.1)'])
    const removed = Array.from({ length: 24 }, (_, i) => `#### ~~STORE.SECRET-${i + 10} · Rule~~\n\nIt held. ${'word '.repeat(200)}\n\n- Test: unverified\n- State: removed (RFC-0001)\n`).join('\n')
    assert.deepEqual(sizes(edit(COMPONENT, '## Decisions', `${removed}\n## Decisions`)), [], 'a removed statement')
  })

  test('an architecture document holds no Critique', () => {
    const root = project({ [SECRETS]: `${COMPONENT}\n## Critique\n\n**Pros**\n- one\n` })
    assert.deepEqual(rules(root), ['structure: an architecture document holds no ## Critique: critiques live in RFCs (WORKFLOW §5.1)'])
  })

  test('a statement outside the Specification is an error', () => {
    assert.deepEqual(rules(project({ [SECRETS]: `${COMPONENT}\n#### STORE.SECRET-3 · Lost\n\nIt holds.\n` })), ['statement: STORE.SECRET-3 is outside ## Specification (WORKFLOW §5.1)', 'statement: STORE.SECRET-3 is not defined'])
  })

  test('a document names the IDs of its own subject without the namespace, except in the heading of a statement', () => {
    const short = (text) => text.replace(/STORE\.([A-Z]+-\d)/g, (id, rest, at) => (/^#{3,4} $/m.test(text.slice(0, at).split('\n').at(-1)) ? id : rest))
    assert.deepEqual(rules(project({ [SECRETS]: short(COMPONENT), [SECRETS_BACKGROUND]: short(BACKGROUND), [INDEX_BACKGROUND_PATH]: short(INDEX_BACKGROUND) })), [])
    assert.deepEqual(rules(project({ [SECRETS]: edit(COMPONENT, '#### STORE.SECRET-1 ·', '#### SECRET-1 ·') })).filter(r => !r.startsWith('link:')), ['statement: the heading of a statement has its ID in full: write STORE.SECRET-1 (WORKFLOW §7.1)'])
    assert.deepEqual(rules(project({ [SECRETS]: edit(COMPONENT, 'Stores secrets.', 'Stores secrets (SECRET-9, D-9).') })).sort(), ['id: STORE.D-9 is not defined', 'statement: STORE.SECRET-9 is not defined'])
  })

  test('an ID of another subject, and every ID of an RFC, has its namespace', () => {
    const rfc = project({ 'docs/rfcs/0001-cleanup.md': edit(RFC, 'STORE.SECRET-2 (STORE.D-1).', 'SECRET-2 (D-1).') })
    assert.deepEqual(rules(rfc), ['id: SECRET-2 has no namespace: write STORE.SECRET-2 (WORKFLOW §7.1)'])
    assert.ok(run(rfc).some(e => e.level === 'warning' && e.message.startsWith('D-1 has no namespace')))
    const other = project({ 'docs/architecture/other.md': `${BACKEND.replace('title: Backend', 'title: Other\nnamespace: OTHER').replaceAll('STORE.', 'OTHER.')}\nSee SECRET-1.\n` })
    assert.deepEqual(rules(other), ['id: SECRET-1 has no namespace: write STORE.SECRET-1 (WORKFLOW §7.1)'])
    assert.deepEqual(rules(project(withTest('- Test: `src/secrets.test.ts` (unverified: the delay, F-9)'))), ['id: STORE.F-9 is not defined'])
  })

  test('only the text of a document is read for short IDs: not its front matter, links or addresses', () => {
    const files = { 'docs/architecture/store/D-1.md': edit(edit(BACKEND, 'title: Backend', 'title: S-3 Backend'), 'Keeps the secrets.', 'Keeps [them](D-1.md), as https://example.com/SECRET-9 and <https://example.com/F-9> say.') }
    const root = project({ ...files, [INDEX_PATH]: edit(INDEX, 'click store', 'click store') .replace('  click store "secrets.md"', '  click store "secrets.md"\n  click app "D-1.md"') })
    assert.deepEqual(rules(root), [])
    assert.equal(analyze(join(root, 'docs')).docs.find(d => d.path.endsWith('D-1.md')).front.title, 'S-3 Backend')
    const tested = project({ [SECRETS]: edit(COMPONENT, '- Test: `src/secrets.test.ts`', '- Test: `src/secrets.test.ts` (unverified: the delay, https://example.com/S-3)') })
    assert.deepEqual(rules(tested), [], 'an address in a Test line')
    const rfc = edit(RFC, 'STORE.SECRET-2 becomes current.', 'STORE.SECRET-2 becomes current, see https://example.com/SECRET-1.')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': rfc })), [])
  })

  test('an ID that is almost right is an error', () => {
    const naming = (id) => rules(project({ [SECRETS]: edit(COMPONENT, 'Stores secrets.', `Stores secrets (${id}).`) }))
    assert.deepEqual(naming('STORE.X-1'), ['statement: STORE.X-1 is not defined'])
    assert.deepEqual(naming('STORE.SECRETT-1'), ['statement: STORE.SECRETT-1 is not defined'])
    assert.deepEqual(naming('STORE.SECRET-1a'), ['statement: STORE.SECRET-1a is not defined'])
    assert.deepEqual(naming('WRONG.SECRET-1'), ['id: WRONG.SECRET-1 is in no namespace of the project (WORKFLOW §7.1)'])
    assert.deepEqual(naming('WRONG.D-1, WRONG.J-1a'), ['id: WRONG.D-1 is in no namespace of the project (WORKFLOW §7.1)', 'id: WRONG.J-1a is in no namespace of the project (WORKFLOW §7.1)'])
    assert.deepEqual(naming('SECRET-1..SECRET-9'), ['statement: STORE.SECRET-9 is not defined'], 'both ends of a range')
  })

  test('a scenario is a heading with its full ID and a title, and a mention names one that is defined', () => {
    const withHeading = (heading) => rules(project(withUseCases(edit(USE_CASES, '### STORE.J-1a · The secret is missing', heading))))
    assert.deepEqual(withHeading('### J-1a · The secret is missing'), ['id: the heading of a scenario has its ID in full: write STORE.J-1a (WORKFLOW §7.1)'])
    assert.ok(withHeading('### STORE.J-1a - The secret is missing').includes("id: 'STORE.J-1a - The secret is missing' is not '<NAMESPACE>.J-<n><letter> · <title>'"))
    assert.deepEqual(rules(project({ [SECRETS]: edit(COMPONENT, '### Open findings', '### D-1 in practice\n\nText.\n\n### Open findings') })), [], 'a heading that is no scenario')
    assert.ok(rules(project(withUseCases(`${USE_CASES}### Notes\n\nText.\n`))).includes("id: 'Notes' is not '<NAMESPACE>.J-<n><letter> · <title>'"))
    const rfc = edit(RFC, 'STORE.SECRET-2 becomes current.', 'STORE.SECRET-2 becomes current (STORE.J-1z).')
    assert.deepEqual(rules(project({ ...withUseCases(), 'docs/rfcs/0001-cleanup.md': rfc })), ['id: STORE.J-1z is not defined'])
  })

  test('a document with Windows line endings is read as any other', () => {
    const windows = (text) => text.replaceAll('\n', '\r\n')
    assert.deepEqual(rules(project({ [SECRETS]: windows(COMPONENT), [SECRETS_BACKGROUND]: windows(BACKGROUND), [INDEX_PATH]: windows(INDEX) })), [])
  })

  test('a namespace and a code are words, of two letters or more', () => {
    assert.ok(rules(project({ [INDEX_PATH]: edit(INDEX, 'namespace: STORE', 'namespace: S') })).includes('front-matter: namespace must be a word in capital letters'))
    assert.ok(rules(project({ [SECRETS]: edit(COMPONENT, 'codes: [SECRET]', 'codes: [SECRET, K]') })).includes('front-matter: codes must be a list of words in capital letters, of two letters or more'))
  })

  test('docs/README.md without flows names IDs in full', () => {
    const root = project({ 'docs/README.md': edit(docsIndex(), "Linked into the caller's process; owns nothing.", "Linked into the caller's process (D-1); owns nothing.") })
    assert.deepEqual(run(root).map(e => `${e.level}: ${e.message}`), ['warning: D-1 has no namespace: if it is an ID, write the namespace of the document that defines it, a dot, and D-1 (WORKFLOW §7.1)'])
  })

  test('a diagram names IDs as the text does', () => {
    const other = `${BACKEND.replace('title: Backend', 'title: Other\nnamespace: OTHER').replaceAll('STORE.', 'OTHER.')}\n## Scenarios\n\n\`\`\`mermaid\nsequenceDiagram\n  A->>B: read (SECRET-1)\n  A->>B: read (SECRET-77)\n\`\`\`\n`
    assert.deepEqual(rules(project({ 'docs/architecture/other.md': other })), ['id: SECRET-1 has no namespace: write STORE.SECRET-1 (WORKFLOW §7.1)', 'id: SECRET-77 has no namespace: write STORE.SECRET-77 (WORKFLOW §7.1)'])
  })

  test('two subjects may use the same word', () => {
    const other = BACKEND.replace('title: Backend', 'title: Other\nnamespace: OTHER').replace('[BACKEND]', '[SECRET]').replaceAll('STORE.BACKEND', 'OTHER.SECRET')
    assert.deepEqual(rules(project({ 'docs/architecture/other.md': other })), [])
    const root = project({ 'docs/architecture/other.md': other, 'docs/rfcs/0001-cleanup.md': edit(RFC, 'STORE.SECRET-2 (STORE.D-1).', 'SECRET-1.') })
    assert.deepEqual(rules(root), ['id: SECRET-1 has no namespace: write OTHER.SECRET-1 or STORE.SECRET-1 (WORKFLOW §7.1)'])
  })

  const FORMER = '---\ntype: former-ids\n---\n\n# Former IDs\n\n| Former | Now |\n| :-- | :-- |\n| `X` | `STORE` |\n| `SEC` | `STORE.SECRET` |\n'
  const former = (text) => text.replaceAll('STORE.SECRET-', 'SEC-').replace(/STORE\.([UDFSQJ])-/g, 'X$1')

  test('a frozen RFC keeps its former IDs, and any other document has the present ones', () => {
    const frozen = edit(edit(former(RFC), 'status: draft', 'status: withdrawn'), 'commit-subject:', 'changes: [SEC-2 added]\ncommit-subject:')
    assert.deepEqual(rules(project({ 'docs/former-ids.md': FORMER, 'docs/rfcs/0001-cleanup.md': frozen })), [])
    assert.deepEqual(rules(project({ 'docs/former-ids.md': FORMER, 'docs/rfcs/0001-cleanup.md': edit(frozen, 'Implements SEC-2', 'Implements SEC-9') })), ['statement: STORE.SECRET-9 is not defined'])
    assert.deepEqual(rules(project({ 'docs/former-ids.md': FORMER, 'docs/rfcs/0001-cleanup.md': former(RFC) })), ['id: SEC-2 is a former ID: write STORE.SECRET-2 (WORKFLOW §7.2)', 'id: XD1 is a former ID: write STORE.D-1 (WORKFLOW §7.2)', 'id: SEC-2 is a former ID: write STORE.SECRET-2 (WORKFLOW §7.2)'])
  })

  test('a former code may still be the word of its subject', () => {
    const kept = FORMER.replace('| `SEC` | `STORE.SECRET` |', '| `SECRET` | `STORE.SECRET` |')
    const root = trackedProject('src', { 'docs/former-ids.md': kept, [SECRETS]: edit(COMPONENT, 'A finding about STORE.SECRET-1.', 'A finding about SECRET-1.'), 'src/a.ts': '// SECRET-1\n' })
    assert.deepEqual(run(root).map(e => `${e.level}: ${e.message}`), ['error: SECRET-1 is a former ID: write STORE.SECRET-1 (WORKFLOW §7.2)'])
  })

  test('each row of former-ids.md says what one former word is now', () => {
    const withRow = (row) => rules(project({ 'docs/former-ids.md': `${FORMER}${row}\n` }))
    assert.deepEqual(withRow('| OTH | STORE.OTHER |'), [], 'backticks are optional')
    assert.deepEqual(withRow('| `OTH` | |'), ["id: '| `OTH` | |' is not '| <former> | <NAMESPACE> |' or '| <former> | <NAMESPACE>.<CODE> |'"])
    assert.deepEqual(withRow('| `OTH` | `STORE.SECRET` |'), ['id: OTH and SEC are both STORE.SECRET: their numbers would collide'])
    assert.deepEqual(withRow('| `SEC` | `STORE.OTHER` |'), ['id: SEC has two rows'])
  })

  test('an RFC from before the workflow is frozen, and so is a changelog', () => {
    const legacy = '---\ntype: rfc\nnumber: 1\ntitle: Cleanup\nstatus: draft\nsections: legacy\ncommit-subject: feat: clean up\n---\n\n# RFC-0001\n\nImplements SEC-2 (XD1).\n'
    const root = trackedProject('src', { 'docs/former-ids.md': FORMER, 'docs/rfcs/0001-cleanup.md': legacy, 'src/CHANGELOG.md': 'Fixes SEC-1, and STORE.SECRET-99.\n' })
    assert.deepEqual(rules(root), [])
  })

  test('an identifier in the code that carries an ID names one that is defined', () => {
    const root = trackedProject('src', { 'src/a.c': 'void test_STORE_SECRET_1_reads(void);\nvoid test_STORE_SECRET_99_reads(void);\nint STORE_SIZE_3;\n// STORE.SECRETT-1, WRONG.SECRET-1\n' })
    assert.deepEqual(run(root).map(e => `${e.level}: ${e.message}`), ['error: STORE.SECRETT-1 is not defined', 'error: STORE_SECRET_99 is not defined', 'warning: WRONG.SECRET-1 looks like an ID, and is in no namespace of the project (WORKFLOW §7.1)'])
  })

  test('an identifier in the code may carry an ID of a document that does not conform, and none that is removed', () => {
    const legacy = '---\ntype: architecture\ntitle: Old\nnamespace: LEGACY\ncodes: [OLD]\nconforms: false\n---\n\n# Old\n'
    const root = trackedProject('src', { 'docs/architecture/old.md': legacy, [SECRETS]: edit(COMPONENT, '#### STORE.SECRET-2 · Planned cleanup', REMOVED), 'src/a.c': 'void test_LEGACY_OLD_1(void); // LEGACY.OLD-1\nvoid test_STORE_SECRET_3_old(void);\n' })
    assert.deepEqual(rules(root), ['reference: STORE_SECRET_3 is removed'])
  })

  test('code names no former ID, and a short one is a warning', () => {
    const root = trackedProject('src', { 'docs/former-ids.md': FORMER, 'src/a.ts': '// SEC-1, XD1\n// SECRET-1\n// SEC-77, XD77 are other things\n' })
    assert.deepEqual(run(root).filter(e => e.rule === 'reference').map(e => `${e.level}: ${e.message}`), [
      'error: SEC-1 is a former ID: write STORE.SECRET-1 (WORKFLOW §7.2)', 'error: XD1 is a former ID: write STORE.D-1 (WORKFLOW §7.2)',
      'warning: SECRET-1 looks like STORE.SECRET-1 without its namespace (WORKFLOW §7.1)'
    ])
  })

  test('an auditing RFC changed each statement it says it changes', () => {
    const { root, hash } = reviewedProject()
    const auditing = (keys) => writeFileSync(join(root, 'docs/rfcs/0001-cleanup.md'), edit(edit(RFC, 'status: draft', 'status: auditing'), 'commits: []', `commits: [${hash}]\nchanges: [STORE.SECRET-1 compatible]${keys}`))
    const stale = [`rfc: RFC-0001 says it changes STORE.SECRET-1, and its text is what it was at ${hash}: update the statement, or take it out of changes (WORKFLOW §8.2)`]
    auditing('')
    assert.deepEqual(rules(root), ['rfc: an auditing RFC names in written-against the commit whose statements it changes (WORKFLOW §8.2)'])
    auditing('\nwritten-against: deadbee')
    assert.deepEqual(rules(root), ['rfc: written-against deadbee is not in the history of HEAD'])
    auditing(`\nwritten-against: ${hash}`)
    assert.deepEqual(rules(root), stale)
    writeFileSync(join(root, SECRETS), edit(COMPONENT, '- Level: unit\n', '- Level: unit, e2e\n'))
    assert.ok(rules(root).includes(stale[0]), 'a level is not the text of a statement')
    writeFileSync(join(root, SECRETS), edit(COMPONENT, 'only on NOT_FOUND.', 'only on NOT_FOUND, never on a timeout.'))
    assert.deepEqual(rules(root), [])
  })

  test('a new title, a new place of a link and a statement no longer new are seen as what they are', () => {
    const linked = edit(COMPONENT, 'only on NOT_FOUND.', 'only on [NOT_FOUND](README.md).')
    const root = project({ [SECRETS]: linked })
    git(root, 'init', '-q')
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'written')
    const hash = git(root, 'rev-parse', '--short', 'HEAD')
    const changing = (id) => writeFileSync(join(root, 'docs/rfcs/0001-cleanup.md'), edit(edit(RFC, 'status: draft', 'status: auditing'), 'commits: []', `commits: [${hash}]\nchanges: [${id} added]\nwritten-against: ${hash}`))
    changing('STORE.SECRET-1')
    writeFileSync(join(root, SECRETS), edit(linked, '(README.md).', '(README.md#overview).'))
    assert.equal(rules(root).length, 1, 'where a link points is not the text')
    writeFileSync(join(root, SECRETS), edit(linked, '· Planned cleanup', '· Cleanup'))
    assert.equal(rules(root).length, 1, 'another statement changed')
    changing('STORE.SECRET-2')
    assert.deepEqual(rules(root), ['rfc: STORE.SECRET-2 still says State: new, and RFC-0001 is auditing: its code is committed, so the statement is current (WORKFLOW §8.2)'])
    writeFileSync(join(root, SECRETS), edit(linked, '- Test: none yet\n- Level: unit, e2e\n- State: new (RFC-0001)', '- Test: unverified\n- Level: unit'))
    assert.deepEqual(rules(root), [], 'a statement drafted before the RFC, and now current')
    changing('STORE.SECRET-1')
    writeFileSync(join(root, SECRETS), edit(linked, 'Absence is only NOT_FOUND', 'Absence is NOT_FOUND alone'))
    assert.deepEqual(rules(root).filter(r => r.startsWith('rfc')), [], 'a title is part of a statement')
  })

  test('an RFC before landing-from need not say what it was written against', () => {
    const { root, hash } = reviewedProject()
    writeFileSync(join(root, 'docs/rfcs/0001-cleanup.md'), edit(edit(RFC, 'status: draft', 'status: auditing'), 'commits: []', `commits: [${hash}]\nchanges: [STORE.SECRET-1 compatible]`))
    writeFileSync(join(root, 'docs/README.md'), docsIndex(DEFAULT_KEYS.replace('landing-from: 1', 'landing-from: 2')))
    assert.deepEqual(rules(root), [])
    writeFileSync(join(root, 'docs/README.md'), docsIndex(DEFAULT_KEYS.replace('landing-from: 1', 'landing-from: soon')))
    assert.deepEqual(rules(root), ['front-matter: landing-from must be an RFC number'])
  })

  test('a statement renamed or moved since the RFC was written is compared with what it was', () => {
    const root = project({ 'docs/README.md': docsIndex(DEFAULT_KEYS), [SECRETS]: former(COMPONENT).replace('codes: [SECRET]', 'codes: [SEC]'), [INDEX_PATH]: INDEX.replace('namespace: STORE', 'prefix: X') })
    git(root, 'init', '-q')
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'before the namespaces')
    const hash = git(root, 'rev-parse', '--short', 'HEAD')
    writeFileSync(join(root, INDEX_PATH), INDEX)
    writeFileSync(join(root, SECRETS), COMPONENT)
    writeFileSync(join(root, 'docs/former-ids.md'), FORMER)
    writeFileSync(join(root, 'docs/rfcs/0001-cleanup.md'), edit(edit(RFC, 'status: draft', 'status: auditing'), 'commits: []', `commits: [${hash}]\nchanges: [STORE.SECRET-1 compatible]\nwritten-against: ${hash}`))
    assert.deepEqual(rules(root), [`rfc: RFC-0001 says it changes STORE.SECRET-1, and its text is what it was at ${hash}: update the statement, or take it out of changes (WORKFLOW §8.2)`])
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
    const implement = (commits) => writeFileSync(join(root, 'docs/rfcs/0001-cleanup.md'), edit(RFC, 'status: draft\ncommits: []', `status: implemented\ncommits: [${commits}]\naudit: [STORE.S-1]`))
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
    implement('\naudit: [STORE.S-1, STORE.D-1, STORE.S-9]')
    assert.deepEqual(rules(root), ['rfc: audit STORE.D-1 is not a Verification entry', 'rfc: audit STORE.S-9 is not defined'])
    writeFileSync(join(root, 'docs/README.md'), readFileSync(join(root, 'docs/README.md'), 'utf-8').replace('audit-from: 1', 'audit-from: 2'))
    implement('')
    assert.deepEqual(rules(root), [])
  })

  test('without audit-from, audits are not checked, and a warning says so', () => {
    const index = docsIndex('levels: [unit, e2e]\ntwo-plane-from: 1\nscenario-levels: [e2e]')
    const root = project({ 'docs/README.md': index })
    const { ancestor } = gitRepository(root)
    writeFileSync(join(root, 'docs/rfcs/0001-cleanup.md'), edit(RFC, 'status: draft\ncommits: []', `status: implemented\ncommits: [${ancestor}]`))
    assert.deepEqual(run(root).map(e => `${e.level}: ${e.rule}: ${e.message}`), ['warning: front-matter: audit-from is not set: the audits of implemented RFCs are not checked (WORKFLOW §8.2)', NO_LANDING])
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
    const legacy = '---\ntype: architecture\ntitle: Old\nconforms: false\n---\n\n# Old\n\nFree-form text with D1 and F2, SECRET-1, SEC-1 and STORE.D-99.\n'
    const background = '---\ntype: background\n---\n\n# Old: background\n\n## Notes\n\nAnything, STORE.D-99.\n'
    const entries = run(project({ 'docs/architecture/old.md': legacy, 'docs/architecture/old.background.md': background, 'docs/former-ids.md': '---\ntype: former-ids\n---\n\n# Former\n\n| Former | Now |\n| :-- | :-- |\n| `SEC` | `STORE.SECRET` |\n' }))
    assert.deepEqual(entries.map(e => `${e.level}: ${e.rule}`), ['warning: conforms'])
  })

  test('front matter is required and its keys are checked', () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, 'verified: abc1234', 'verified: abc1234\nowner: me') })
    assert.deepEqual(rules(root), ["front-matter: unknown key 'owner' for type architecture"])
    const bare = project({ 'docs/architecture/store/secrets.md': '# Bare\n' })
    assert.ok(rules(bare).includes('front-matter: missing front matter'))
  })

  test('a fence closes only with the same marker, at least as long', () => {
    const nested = '\n````\n#### STORE.SECRET-9 · Inside an example\n\n```pseudo\nreturn STORE.D-7\n```\n````\n'
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, 'Old versions are destroyed.\n', `Old versions are destroyed.\n${nested}`) })
    assert.deepEqual(rules(root), [])
  })

  test('references from tracked source files resolve, and name no removed statement', () => {
    const root = trackedProject('src', {
      'docs/architecture/store/secrets.md': edit(COMPONENT, '#### STORE.SECRET-2 · Planned cleanup', REMOVED),
      'src/store.ts': '// STORE.D-1, STORE.S-1a, STORE.SECRET-1\nexport const store = 1 // STORE.D-9\n// STORE.SECRET-7, STORE.SECRET-3\n'
    })
    writeFileSync(join(root, 'src/untracked.ts'), '// STORE.D-8\n')
    assert.deepEqual(rules(root), ['reference: STORE.D-9 is not defined', 'reference: STORE.SECRET-7 is not defined', 'reference: STORE.SECRET-3 is removed'])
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
    assert.deepEqual(rules(project(withUseCases(withScenarioBody('  A->>S: read (STORE.SECRET-1)\n  alt found\n    S-->>A: the value\n  opt cached\n    S-->>A: from the cache\n  end')))), ["diagram: 'alt' is not closed with 'end'"])
    assert.deepEqual(rules(project(withUseCases(withScenarioBody('  A->>S: read (STORE.SECRET-1)\n  end')))), ["diagram: 'end' closes no block"])
    assert.deepEqual(rules(project(withUseCases(withScenarioBody('  loop every second\n    A->>S: read (STORE.SECRET-1)\n  else never\n  end')))), ["diagram: 'else' is outside an 'alt' block"])
    assert.deepEqual(rules(project(withUseCases(withScenarioBody('  par\n    A->>S: read (STORE.SECRET-1)\n  and\n    A->>S: read again: the end\n  end')))), [])
  })

  test('a semicolon in the text of a sequence diagram ends the statement, so it is an error', () => {
    const SEMICOLON = "diagram: ';' ends a statement in a sequence diagram, so Mermaid cannot read the text after it: write ',' or '#59;'"
    const body = (text) => rules(project(withUseCases(withScenarioBody(text))))
    assert.deepEqual(body('  A->>S: read (STORE.SECRET-1); nothing written'), [SEMICOLON])
    assert.deepEqual(body('  A->>S: read (STORE.SECRET-1)\n  Note over A,S: typing sends nothing; the secret stays'), [SEMICOLON])
    assert.deepEqual(body('  A->>S: read (STORE.SECRET-1);\n  %% first; second\n  S-->>A: say #quot;hi#quot;#59; done'), [])
  })

  test('the subgraphs of a flowchart and the braces of a class or entity diagram close', () => {
    assert.deepEqual(rules(project(withUseCases(edit(USE_CASES, '  end\n  app --- STORE.J-1', '  app --- STORE.J-1')))), ["diagram: 'subgraph' is not closed with 'end'"])
    assert.deepEqual(rules(project(withUseCases(edit(USE_CASES, '  app --- STORE.J-1', '  app --- STORE.J-1\n  constructor --> app')))), [])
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
    const root = project({ 'docs/rfcs/0001-cleanup.md': edit(RFC, 'Run the tests.', 'Run the tests.\n\n````markdown\n```mermaid\nnotADiagram STORE.J-9\n```\n````') })
    assert.deepEqual(rules(root), [])
  })

  test('a diagram is not normative, so the Specification holds none', () => {
    const root = project({ 'docs/architecture/store/secrets.md': edit(COMPONENT, 'Old versions are destroyed.\n', 'Old versions are destroyed.\n\n```mermaid\nstateDiagram-v2\n  [*] --> current\n```\n') })
    assert.deepEqual(rules(root), ['diagram: a diagram is not normative: it belongs in the Overview or a scenario, not in the Specification (WORKFLOW §5.4)'])
  })

  test('the IDs and statements a diagram names are defined', () => {
    const root = project(withUseCases(edit(edit(USE_CASES, '    STORE.J-1([Read a secret])', '    STORE.J-1([Read a secret])\n    STORE.J-7([Rotate a secret])'), 'undefined (STORE.SECRET-1)', 'undefined (STORE.SECRET-9)')))
    assert.deepEqual(rules(root).sort(), ['id: STORE.J-7 is not defined', 'statement: STORE.SECRET-9 is not defined'])
  })

  test('a use case names its statements, in its row or through its scenarios', () => {
    const named = (row, scenario) => withUseCases(edit(edit(USE_CASES, '| Application | |', `| Application | ${row} |`), 'undefined (STORE.SECRET-1)', scenario))
    assert.deepEqual(rules(project(named('STORE.SECRET-1, STORE.SECRET-2', 'undefined (STORE.SECRET-1)'))), [])
    assert.deepEqual(rules(project(named('', 'undefined (STORE.SECRET-1)'))), [])
    assert.deepEqual(rules(project(named('', 'undefined'))), ['use-case: STORE.J-1 names no statement', 'use-case: STORE.J-1a names no statement'])
  })

  test('a use case names no removed statement', () => {
    const root = project(withUseCases(edit(USE_CASES, '| Application | |', '| Application | STORE.SECRET-3 |'), edit(COMPONENT, '#### STORE.SECRET-2 · Planned cleanup', REMOVED)))
    assert.deepEqual(rules(root), ['use-case: STORE.J-1 names STORE.SECRET-3, which is removed'])
  })

  test("a scenario's use case is defined, and the register lists use cases", () => {
    const orphan = withUseCases(edit(edit(USE_CASES, '### STORE.J-1a · The secret is missing', '### STORE.J-2a · The secret is missing'), '| Application | |', '| Application | STORE.SECRET-1 |'))
    assert.deepEqual(rules(project(orphan)).sort(), ['register: STORE.J-2 is defined but not in the register', 'use-case: STORE.J-2a is a scenario of STORE.J-2, which is not defined'])
    const unregistered = { ...withUseCases(), [INDEX_BACKGROUND_PATH]: edit(withUseCases()[INDEX_BACKGROUND_PATH], '| STORE.J-1 | read a secret | current | secrets |\n', '') }
    assert.deepEqual(rules(project(unregistered)), ['register: STORE.J-1 is defined but not in the register'])
  })

  test('a scenario names statements in its paragraph and its diagram, not in prose after them', () => {
    const silent = withScenarioBody('  A->>S: getSecret(name)')
    assert.ok(rules(project(withUseCases(`${silent.trimEnd()}\n\nProse about STORE.SECRET-1.\n`))).includes('use-case: STORE.J-1a names no statement'))
    const prose = edit(edit(USE_CASES, '### STORE.J-1a · The secret is missing\n', '### STORE.J-1a · The secret is missing\n\nThe store has none.\n\nUnlike STORE.SECRET-2, nothing is destroyed.\n'), 'undefined (STORE.SECRET-1)', 'undefined')
    assert.deepEqual(rules(project(withUseCases(prose))), ['use-case: STORE.J-1 names no statement', 'use-case: STORE.J-1a names no statement'])
    assert.deepEqual(rules(project(withUseCases(edit(USE_CASES, '### STORE.J-1a · The secret is missing', '### STORE.J-1a · The secret is missing\n\nSTORE.SECRET-1.')))), [])
  })

  test('every current statement at the scenario levels is named by a scenario', () => {
    const e2e = edit(COMPONENT, '- Test: `src/secrets.test.ts`\n- Level: unit', '- Test: `src/secrets.test.ts`\n- Level: unit, e2e')
    assert.deepEqual(rules(project({ 'docs/architecture/store/secrets.md': e2e })), ['use-case: STORE.SECRET-1 is verified at e2e, and no scenario names it'])
    assert.deepEqual(rules(project(withUseCases(USE_CASES, e2e))), [])
    const rowOnly = withUseCases(edit(edit(USE_CASES, '| Application | |', '| Application | STORE.SECRET-1 |'), 'undefined (STORE.SECRET-1)', 'undefined (STORE.SECRET-2)'), e2e)
    assert.deepEqual(rules(project(rowOnly)), ['use-case: STORE.SECRET-1 is verified at e2e, and no scenario names it'])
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
    const root = project({
      'docs/architecture/sign-in.md': exampleArchitecture,
      'docs/architecture/sign-in.background.md': exampleBackground,
      'tests/auth.unit.test.mjs': "test('SIGNIN.SESSION-1: issues a token', () => {})\ntest('SIGNIN.SESSION-4: locks after five failures', () => {})\n",
      'tests/auth.e2e.test.mjs': "test('SIGNIN.SESSION-1, SIGNIN.SESSION-3: signs in and keeps the session', () => {})\ntest('SIGNIN.SESSION-2: answers the same', () => {})\n"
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
    assert.deepEqual(rules(project({ 'src/secrets.test.ts': "it.fails('STORE.SECRET-1: reads', () => {})\n" })), [])
  })

  test('a test written as an identifier carries a statement with an underscore', () => {
    assert.deepEqual(rules(project({ 'src/secrets.test.ts': 'void test_STORE_SECRET_1_reads(void) {}\n' })), [])
  })

  test('a document reached through the diagrams of a linked document is on the map, and one no chain reaches is not', () => {
    const roleOf = (text) => edit(COMPONENT.replace('title: Secrets', 'title: Group\nnamespace: GROUP').replace(/codes: \[[^\]]*\]/, 'codes: [RULE]'), '## Overview\n', `## Overview\n${text}`)
    const lower = COMPONENT.replace('title: Secrets', 'title: Lower\nnamespace: LOWER').replaceAll('STORE.', 'LOWER.')
    const links = '[store](architecture/store/README.md), [rfcs](rfcs/README.md), [group](architecture/group.md), [lower](architecture/lower.md)'
    const index = edit(docsIndex(DEFAULT_KEYS, links), '  click store "architecture/store/README.md"', '  click store "architecture/store/README.md"\n  click app "architecture/group.md"')
    const chained = project({ 'docs/README.md': index, 'docs/architecture/group.md': roleOf('\n```mermaid\nflowchart LR\n  low[Lower]\n  click low "lower.md"\n```\n'), 'docs/architecture/lower.md': lower })
    assert.deepEqual(mapWarnings(chained), [])
    const broken = project({ 'docs/README.md': index, 'docs/architecture/group.md': roleOf(''), 'docs/architecture/lower.md': lower })
    assert.deepEqual(mapWarnings(broken), ['architecture/lower.md is not on the map: no chain of click links from docs/README.md reaches it (WORKFLOW §5.4)'])
  })

  test('two documents a scenario joins are joined on a diagram through the nodes that lead to them', () => {
    const group = edit(COMPONENT.replace('title: Secrets', 'title: Group\nnamespace: GROUP').replaceAll('STORE.', 'GROUP.'), '## Overview\n', '## Overview\n\n```mermaid\nflowchart LR\n  down[Down]\n  click down "backend.md"\n```\n')
    const backend = BACKEND.replace('title: Backend', 'title: Backend\nnamespace: BACKEND').replaceAll('STORE.', 'BACKEND.')
    const system = (edge) => edit(docsIndex(DEFAULT_KEYS, '[store](architecture/store/README.md), [rfcs](rfcs/README.md), [g](architecture/group.md), [b](architecture/backend.md)'), '  click store "architecture/store/README.md"', `  click store "architecture/store/README.md"\n  group[Group]${edge}\n  click group "architecture/group.md"`)
    const files = (edge) => {
      const { 'docs/architecture/store/backend.md': moved, ...store } = storeOf('  secrets[Secrets]')
      return { ...store, [SECRETS]: store[SECRETS].replaceAll('STORE.BACKEND-', 'BACKEND.BACKEND-'), [INDEX_PATH]: INDEX, 'docs/README.md': system(edge), 'docs/architecture/group.md': group, 'docs/architecture/backend.md': backend }
    }
    assert.deepEqual(mapWarnings(project(files('\n  store --> group'))), [])
    assert.deepEqual(mapWarnings(project(files(''))), ['scenario STORE.J-1a joins architecture/backend.md and architecture/store/secrets.md, and the system diagram has no edge between group and store'])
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
    assert.deepEqual(mapWarnings(project(storeOf(nodes))), ['scenario STORE.J-1a joins backend.md and secrets.md, and the Overview diagram has no edge between backend and secrets'])
    assert.deepEqual(mapWarnings(project(storeOf(`${nodes}\n  app[App] & secrets -->|reads| backend`))), [])
    assert.deepEqual(mapWarnings(project(storeOf(`${nodes}\n  backend -- serves --- secrets`))), [])
    assert.deepEqual(mapWarnings(project(storeOf('  subgraph s [Store]\n    secrets[Secrets]\n  end\n  backend[(Backend)] -.-> s'))), [])
  })

  test('docs/README.md keeps the flows across documents under ## Flows, in its own namespace', () => {
    const withFlows = (flows) => edit(docsIndex(`${DEFAULT_KEYS}\nnamespace: FLOW`), '## Documents', `## Flows\n\n${flows}\n\n## Documents`)
    const flows = '| # | Use case | Actors | Statements |\n| :-- | :-- | :-- | :-- |\n| J-1 | Read through the store | Application | |\n\n### FLOW.J-1a · The secret is read remotely\n\nSTORE.SECRET-1, STORE.BACKEND-1.'
    assert.deepEqual(rules(project({ 'docs/README.md': withFlows(flows), 'docs/architecture/store/backend.md': BACKEND })), [])
    assert.deepEqual(rules(project({ 'docs/README.md': withFlows('### FLOW.J-2a · Alone\n\nSTORE.SECRET-1.') })), ['use-case: FLOW.J-2a is a scenario of FLOW.J-2, which is not defined'])
    assert.deepEqual(rules(project({ 'docs/README.md': withFlows('| ID | Where |\n| :-- | :-- |\n| STORE.U-1 | the store |') })), [])
    assert.deepEqual(rules(project({ 'docs/README.md': withFlows('Nothing yet.').replace('namespace: FLOW', 'namespace: STORE') })), ['front-matter: namespace STORE is also declared by README.md'])
    assert.deepEqual(rules(project({ 'docs/README.md': withFlows('Nothing yet, FLOW.SECRET-1.') })), ['statement: FLOW.SECRET-1 is not defined'])
    assert.ok(rules(project({ ...withUseCases(), 'docs/README.md': withFlows('### STORE.J-1a · Taken over\n\nSTORE.SECRET-1.') })).includes('id: STORE.J-1a is an entry of another subject: only its document defines it (WORKFLOW §7.1)'))
  })

  test('a mention at the start of a row belongs to the text around it, not to the entry', () => {
    const { root, hash } = reviewedProject()
    const listed = edit(COMPONENT, 'Stores secrets.', 'Stores secrets.\n\n- **D-1:** see the decisions.')
    writeFileSync(join(root, SECRETS), edit(listed, 'verified: abc1234', `verified: abc1234\nreviewed: ${hash}`))
    assert.deepEqual(analyze(join(root, 'docs')).reviews.find(r => r.path.endsWith('secrets.md')).changed, ['Overview'])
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

  test('a statement, an entry, a reason and the prose of a section changed since the review are reported, and the Test and State lines are not', () => {
    const { root, hash } = reviewedProject()
    const reviewing = (component) => edit(component, 'verified: abc1234', `verified: abc1234\nreviewed: ${hash}`)
    writeFileSync(join(root, SECRETS), reviewing(edit(COMPONENT, '- Test: none yet\n- Level: unit, e2e\n- State: new (RFC-0001)', '- Test: `src/secrets.test.ts`\n- Level: unit, e2e')))
    assert.deepEqual(reviewWarnings(root), [])
    const changed = edit(edit(COMPONENT, 'only on NOT_FOUND.', 'only on NOT_FOUND, never on a timeout.'), 'Stores secrets.', 'Stores and rotates secrets.')
    writeFileSync(join(root, SECRETS), reviewing(`${changed}| STORE.D-2 | Rotation is daily | STORE.SECRET-1 | |\n`))
    writeFileSync(join(root, SECRETS_BACKGROUND), edit(BACKGROUND, '*Cost:* a cost.', '*Cost:* a larger cost.'))
    assert.deepEqual(reviewWarnings(root), [`4 item(s) changed since the review at ${hash}: Overview, STORE.SECRET-1, STORE.D-2, STORE.D-1 (background)`])
  })

  test('a background removed since the review is a change', () => {
    const { root, hash } = reviewedProject()
    writeFileSync(join(root, SECRETS), edit(COMPONENT, 'verified: abc1234', `verified: abc1234\nreviewed: ${hash}`))
    rmSync(join(root, SECRETS_BACKGROUND))
    assert.deepEqual(reviewWarnings(root), [`2 item(s) changed since the review at ${hash}: STORE.D-1 (background), STORE.S-1 (background)`])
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
    assert.deepEqual(run(noCutoff).map(e => `${e.level}: ${e.rule}: ${e.message}`), ['warning: front-matter: two-plane-from is not set: Two-Plane RFC structure and readability are not checked (WORKFLOW §8.1)', NO_LANDING])
    for (const bad of ['soon', '0', '-1']) {
      const invalid = project({ 'docs/README.md': docsIndex(`levels: [unit, e2e]\naudit-from: 1\ntwo-plane-from: ${bad}\nscenario-levels: [e2e]`) })
      assert.deepEqual(rules(invalid), ['front-matter: two-plane-from must be an RFC number'])
    }
    const beforeCutoff = project({ 'docs/README.md': docsIndex('levels: [unit, e2e]\naudit-from: 1\ntwo-plane-from: 2\nscenario-levels: [e2e]'), 'docs/rfcs/0001-cleanup.md': RFC_V5 })
    assert.deepEqual(rules(beforeCutoff), [])
    const atCutoff = project({ 'docs/rfcs/0001-cleanup.md': RFC_V5 })
    assert.ok(rules(atCutoff).some(r => r.startsWith('structure: ## sections must be exactly Summary, Specification, Non-goals, Critique, Implementation, Files, Tests, Steps, Verification')))
    const earlyTwoPlane = project({ 'docs/README.md': docsIndex('levels: [unit, e2e]\naudit-from: 1\ntwo-plane-from: 5\nscenario-levels: [e2e]'), 'docs/rfcs/0001-cleanup.md': edit(RFC, 'Implements STORE.SECRET-2 (STORE.D-1).', 'Updates `src/secrets.ts` for STORE.SECRET-2.') })
    assert.ok(rules(earlyTwoPlane).some(r => r.includes('Plane 1 (Summary) must not contain repository path')))
    const legacyWithImpl = edit(edit(RFC, 'commit-subject: feat: clean up', 'commit-subject: feat: clean up\nsections: legacy'), 'Implements STORE.SECRET-2 (STORE.D-1).', 'Updates `src/secrets.ts` for STORE.SECRET-2.')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': legacyWithImpl })), [])
  })

  test('the worked example of a Two-Plane RFC conforms with the worked architecture example', () => {
    const exampleRfc = template('example-rfc.md')
    const root = project({
      'docs/architecture/sign-in.md': exampleArchitecture,
      'docs/architecture/sign-in.background.md': exampleBackground,
      'docs/rfcs/0001-cleanup.md': null,
      'docs/rfcs/0001-unlock.md': exampleRfc,
      'docs/rfcs/README.md': '---\ntype: rfc-index\n---\n\n# RFCs\n\n| RFC | Title |\n| :-- | :-- |\n| [0001](0001-unlock.md) | Unlock a locked account |\n',
      'tests/auth.unit.test.mjs': "test('SIGNIN.SESSION-1: issues a token', () => {})\ntest('SIGNIN.SESSION-4: locks after five failures', () => {})\n",
      'tests/auth.e2e.test.mjs': "test('SIGNIN.SESSION-1, SIGNIN.SESSION-3: signs in and keeps the session', () => {})\ntest('SIGNIN.SESSION-2: answers the same', () => {})\n"
    })
    assert.deepEqual(rules(root), [])
    assert.deepEqual(run(root).filter(e => e.rule === 'readability'), [])
  })

  test('Plane 1 rejects repo paths, unlisted dirs, sentence-final/uppercase filenames, positional refs, and ID ranges', () => {
    const badPath = edit(RFC, 'Implements STORE.SECRET-2 (STORE.D-1).', 'Implements STORE.SECRET-2 in `packages/core/src/secrets.ts`, `server/a.ts`, Secrets.TS., and `helper.svelte`.')
    const pathEntries = errors(project({ 'docs/rfcs/0001-cleanup.md': badPath }))
    assert.deepEqual(pathEntries.map(e => `${e.line}: ${e.rule}: ${e.message}`), [
      "16: readability: Plane 1 (Summary) must not contain repository path 'packages/core/src/secrets.ts'; move to Plane 2 (WORKFLOW §8.1)",
      "16: readability: Plane 1 (Summary) must not contain repository path 'server/a.ts'; move to Plane 2 (WORKFLOW §8.1)",
      "16: readability: Plane 1 (Summary) must not name source file 'Secrets.TS'; move to Plane 2 (WORKFLOW §8.1)",
      "16: readability: Plane 1 (Summary) must not name source file 'helper.svelte'; move to Plane 2 (WORKFLOW §8.1)"
    ])
    const declaredSource = trackedProject('custom', {
      'custom/a.txt': 'ok\n',
      'docs/rfcs/0001-cleanup.md': edit(RFC, 'Implements STORE.SECRET-2 (STORE.D-1).', 'Touches `custom/module` for STORE.SECRET-2.')
    })
    assert.deepEqual(rules(declaredSource), ["readability: Plane 1 (Summary) must not contain repository path 'custom/module'; move to Plane 2 (WORKFLOW §8.1)"])
    const allowed = edit(RFC, 'Implements STORE.SECRET-2 (STORE.D-1).', 'Runs on Node.js and Ember.js across e2e/integration and test/prod environments per [Secrets](../architecture/store/secrets.md) and https://example.com/app.js. Renames STORE.SECRET-1 to STORE.SECRET-2.\n\n```ts\nexport type Secret = string | null\n```')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': allowed })), [])
    const positionalAndRanges = edit(RFC, 'STORE.SECRET-2 becomes current.', "Matches STORE.SECRET-1’s second row, 2nd row of STORE.SECRET-1, rows 2-3 of STORE.SECRET-1, second row in STORE.SECRET-1, and the table's first two rows, covering STORE.SECRET-1–STORE.SECRET-2, STORE.SECRET-1..STORE.SECRET-2, STORE.SECRET-1–2, STORE.D-1-STORE.S-1, and STORE.D-1 through STORE.S-1.")
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': positionalAndRanges })).sort(), [
      "readability: bare ID range 'STORE.D-1 through STORE.S-1' in Plane 1; name each rule with a short label (WORKFLOW §8.1)",
      "readability: bare ID range 'STORE.D-1-STORE.S-1' in Plane 1; name each rule with a short label (WORKFLOW §8.1)",
      "readability: bare ID range 'STORE.SECRET-1..STORE.SECRET-2' in Plane 1; name each rule with a short label (WORKFLOW §8.1)",
      "readability: bare ID range 'STORE.SECRET-1–2' in Plane 1; name each rule with a short label (WORKFLOW §8.1)",
      "readability: bare ID range 'STORE.SECRET-1–STORE.SECRET-2' in Plane 1; name each rule with a short label (WORKFLOW §8.1)",
      "readability: positional spec reference '2nd row of STORE.SECRET-1'; cite the rule by ID and short label instead (WORKFLOW §8.1)",
      "readability: positional spec reference 'STORE.SECRET-1’s second row'; cite the rule by ID and short label instead (WORKFLOW §8.1)",
      "readability: positional spec reference 'rows 2-3 of STORE.SECRET-1'; cite the rule by ID and short label instead (WORKFLOW §8.1)",
      "readability: positional spec reference 'second row in STORE.SECRET-1'; cite the rule by ID and short label instead (WORKFLOW §8.1)",
      "readability: positional spec reference 'the table's first two rows'; cite the rule by ID and short label instead (WORKFLOW §8.1)"
    ])
    const uiTableProse = edit(RFC, 'STORE.SECRET-2 becomes current.', 'The listing keeps its first column sticky and picks the first matching row.')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': uiTableProse })), [])
    const planeTwoPaths = edit(RFC, '## Files\n\nNone.', '## Files\n\n| File | Change |\n| :-- | :-- |\n| `packages/core/src/secrets.ts` | Destroy expired versions in `helper.ts`. |')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': planeTwoPaths })), [])
  })

  test('HTML comments are stripped without letting inline code `<!--` hide the rest of the document', () => {
    const inlineComment = edit(RFC, 'Implements STORE.SECRET-2 (STORE.D-1).', 'Strips `<!--` tokens.\n\nTouches `src/secrets.ts`.')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': inlineComment })), ["readability: Plane 1 (Summary) must not contain repository path 'src/secrets.ts'; move to Plane 2 (WORKFLOW §8.1)"])
    const multilineComment = edit(RFC, 'Implements STORE.SECRET-2 (STORE.D-1).', '<!-- comment\nsrc/ignored.ts\n-->\nImplements STORE.SECRET-2 (STORE.D-1).')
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
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': edit(RFC, 'STORE.SECRET-2 becomes current.', longSentence) })), ['readability: sentence has 36 words (max 35); split or use a decision table (WORKFLOW §8.1)'])
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': edit(RFC, 'STORE.SECRET-2 becomes current.', semiSentence) })), ['readability: sentence has 2 semicolons (max 1); break into separate sentences, steps, or a table (WORKFLOW §8.1)'])
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': edit(RFC, '- a', longBullet) })), ['readability: bullet has 62 words (max 60); split into shorter bullets or a table (WORKFLOW §8.1)'])
    const splitEdgeCases = edit(
      RFC,
      'STORE.SECRET-2 becomes current.',
      `${new Array(20).fill('word').join(' ')} (e.g. retries, i.e. backoff, etc.). ${new Array(20).fill('word').join(' ')} "quoted." npm runs cleanly after etc. ${new Array(20).fill('word').join(' ')}.`
    )
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': splitEdgeCases })), [])
    const safeProse = edit(RFC, 'STORE.SECRET-2 becomes current.', 'Returns `a; b; c` (i.e. retries vs. timeouts &amp; limits); no other format changes.')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': safeProse })), [])
  })

  test('Two-Plane Tests requires file-grouped Given/When/Then tables with defined statement IDs and <= 1 semicolon per cell', () => {
    const goodTests = edit(RFC, '## Tests\n\nNone.', '## Tests\n\n### `src/secrets.test.ts` (unit)\n\n| Title | Given | When | Then |\n| :-- | :-- | :-- | :-- |\n| `STORE.SECRET-2: destroys old versions` | — | Cleanup runs | Expired versions are deleted |')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': goodTests })), [])
    const minimalGfm = edit(RFC, '## Tests\n\nNone.', '## Tests\n\n### `src/secrets.test.ts` (unit)\n\nTitle | Given | When | Then\n- | - | - | -\n`STORE.SECRET-2: destroys old versions` | — | Cleanup runs | Expired versions are deleted')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': minimalGfm })), [])
    const bulletTests = edit(RFC, '## Tests\n\nNone.', '## Tests\n\n- `src/secrets.test.ts` (unit) › `STORE.SECRET-2: cleans up`: given x, when y, then z.')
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
    const missingId = edit(goodTests, '`STORE.SECRET-2: destroys old versions`', '`destroys old versions`')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': missingId })), ["readability: test title '`destroys old versions`' carries no defined statement ID (WORKFLOW §8.1)"])
    const undeclaredId = edit(goodTests, '`STORE.SECRET-2: destroys old versions`', '`STORE_SECRET_999: destroys old versions`')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': undeclaredId })), ["readability: test title '`STORE_SECRET_999: destroys old versions`' carries no defined statement ID (WORKFLOW §8.1)"])
    const titleSemi = edit(goodTests, '`STORE.SECRET-2: destroys old versions`', 'STORE.SECRET-2: a; b; c')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': titleSemi })), ["readability: Tests 'Title' cell has 2 semicolons (max 1); keep one scenario per row (WORKFLOW §8.1)"])
    const thenSemi = edit(goodTests, 'Expired versions are deleted', 'First case passes; second case passes; third case passes')
    assert.deepEqual(rules(project({ 'docs/rfcs/0001-cleanup.md': thenSemi })), ["readability: Tests 'Then' cell has 2 semicolons (max 1); keep one scenario per row (WORKFLOW §8.1)"])
  })

  test('architecture documents report readability issues only as non-blocking warnings, without flagging Design narrative tables or non-conforming docs', () => {
    const longCell = new Array(36).fill('word').join(' ')
    const designTable = edit(COMPONENT, '| STORE.F-1 | A finding about STORE.SECRET-1. | open |', `| STORE.F-1 | ${longCell} | open |`)
    const specTableAndProse = edit(designTable, 'Old versions are destroyed.', `Old versions are destroyed; first clause; second clause; matches STORE.SECRET-1's second row.\n\n| Case | Outcome |\n| :-- | :-- |\n| All | ${longCell} |`)
    const legacyArch = `---\ntype: architecture\ntitle: Legacy\nconforms: false\n---\n\n# Legacy\n\n## Specification\n\nFirst; second; third.\n`
    const root = project({ 'docs/architecture/store/secrets.md': specTableAndProse, 'docs/architecture/legacy.md': legacyArch })
    assert.deepEqual(rules(root), [])
    const warns = run(root).filter(e => e.level === 'warning' && e.rule === 'readability').map(e => e.message)
    assert.equal(warns.length, 3)
    assert.ok(warns.some(w => w.includes('table cell has 36 words')))
    assert.ok(warns.some(w => w.includes('sentence has 3 semicolons')))
    assert.ok(warns.some(w => w.includes("positional spec reference 'STORE.SECRET-1's second row'")))
  })
})
