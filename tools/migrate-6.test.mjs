import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { migrate } from '../bin/migrate-6.mjs'
import { check } from './check-docs.mjs'
import { DEFAULT_KEYS, RFC, docsIndex, edit, project, removeProjects } from './fixtures.mjs'

afterEach(removeProjects)

const FORMER_COMPONENT = `---
type: architecture
title: Secrets
prefix: X
codes: [SEC]
verified: abc1234
---

# Secrets

## Design

### Role

Stores secrets.

### Use cases

| # | Use case | Actors | Statements |
| :-- | :-- | :-- | :-- |
| XJ1 | Read a secret | Application | |

### Scenarios

**XJ1a. The secret
is missing.** SEC-1.

### Decisions

| # | Decision | Where |
| :-- | :-- | :-- |
| XU1 | Use the store. | XD1 |

**XD1. Absence is narrow (SEC-1).** SEC-1.
*Why:* a reason.

**XD2. A read has a type (SEC-1).**
\`\`\`ts
type Read = string
\`\`\`
*Cost:* a cost.

**XD3. Rotation is daily.** *History.* Superseded by XD1.

### Findings

Found by reading the code.

| # | Finding | State |
| :-- | :-- | :-- |
| XF1 | SEC-1 is slow. | open |
| XF2 | *History.* SEC-1 was wrong. | fixed |

### History

None.

### Verification

#### Spikes

- **XS1, a spike.** Not run.

## Specification

#### SEC-1 · Absence is only NOT_FOUND

The vectors, one per case:

| Case | Secret |
| :-- | :-- |
| X | \`SEC\` |

- Test: \`src/SEC-1.test.ts\` (unverified: the delay, XF1)
- Level: unit
`

const CODE = "// XD1\ntest('SEC-1: reads', () => {})\nvoid test_SEC_1_reads(void);\nconst size = 'SEC-256'\n"

const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] })

function formerProject (overrides = {}) {
  const root = project({
    'docs/README.md': docsIndex(DEFAULT_KEYS, '| Document | Prefix | Codes |\n| :-- | :-- | :-- |\n| [secrets](architecture/secrets.md) | X | SEC |\n\n[rfcs](rfcs/README.md)').replace('architecture/store/README.md', 'architecture/secrets.md'),
    'docs/architecture/store/README.md': null,
    'docs/architecture/store/README.background.md': null,
    'docs/architecture/store/secrets.md': null,
    'docs/architecture/store/secrets.background.md': null,
    'docs/architecture/secrets.md': FORMER_COMPONENT,
    'docs/rfcs/0001-cleanup.md': RFC.replace('store/secrets.md', 'secrets.md').replaceAll('STORE.SECRET-2', 'SEC-1').replaceAll('STORE.D-1', 'XD1').replace('status: draft', 'status: withdrawn'),
    'src/secrets.test.ts': null,
    'src/SEC-1.test.ts': CODE,
    ...overrides
  })
  git(root, 'init', '-q')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'before')
  return root
}

const read = (root, path) => readFileSync(join(root, path), 'utf-8')
const fill = (root) => writeFileSync(join(root, 'docs/former-ids.md'), edit(edit(read(root, 'docs/former-ids.md'), '<SUBJECT> |', '`STORE` |'), '<SUBJECT>.<WORD> |', '`STORE.SECRET` |'))

/** A project migrated with `overrides` of its files; `log` receives what the migration says. */
function migrated (overrides = {}, log = () => {}) {
  const root = formerProject(overrides)
  migrate(root, () => {})
  fill(root)
  assert.equal(migrate(root, log), true)
  return root
}

const SECRETS = 'docs/architecture/secrets.md'
const SECRETS_BACKGROUND = 'docs/architecture/secrets.background.md'
const errorsOf = (root) => check(join(root, 'docs')).entries.filter(e => e.level === 'error').map(e => `${e.rule}: ${e.message}`)
/** The document and the background that `component` becomes. */
function outcomeOf (component, overrides = {}) {
  const root = migrated({ [SECRETS]: component, ...overrides })
  return { root, main: read(root, SECRETS), background: read(root, SECRETS_BACKGROUND) }
}

describe('migrate-6', () => {
  test('the first run asks what each prefix and code is now, and changes nothing else', () => {
    const root = formerProject()
    const lines = []
    assert.equal(migrate(root, line => lines.push(line)), false)
    assert.match(read(root, 'docs/former-ids.md'), /\| `X` \| <SUBJECT> \| Secrets \|\n\| `SEC` \| <SUBJECT>\.<WORD> \| Secrets \|/)
    assert.equal(migrate(root, line => lines.push(line)), false)
    assert.match(lines.at(-1), /does not say what these are now: X, SEC/)
    assert.equal(read(root, 'docs/architecture/secrets.md'), FORMER_COMPONENT)
  })

  test('a migrated project conforms', () => {
    assert.deepEqual(check(join(migrated(), 'docs')).entries.filter(e => e.level === 'error').map(e => `${e.rule}: ${e.message}`), [])
  })

  test('the document keeps what holds now, and its background the rest', () => {
    const root = migrated()
    const main = read(root, 'docs/architecture/secrets.md')
    const background = read(root, 'docs/architecture/secrets.background.md')
    assert.match(main, /namespace: STORE\ncodes: \[SECRET\]/)
    assert.ok(main.includes('| D-1 | Absence is narrow | SECRET-1 | [why](secrets.background.md#d-1) |\n| D-2 | A read has a type | SECRET-1 | [why](secrets.background.md#d-2) |'))
    assert.ok(main.includes('### STORE.J-1a · The secret is missing\n\nSECRET-1.'))
    assert.ok(main.includes('| F-1 | SECRET-1 is slow. | open |') && !main.includes('F-2') && !main.includes('D-3'))
    assert.ok(background.includes('### D-2\n\n**A read has a type (SECRET-1).**\n\`\`\`ts\ntype Read'))
    assert.ok(background.includes('### D-3\n\n**Rotation is daily.** *History.* Superseded by D-1.'))
    assert.ok(background.includes('## Closed findings\n\n| # |') && main.includes('### Open findings\n\nFound by reading the code.\n\n| # |') && background.includes('| F-2 |'))
    assert.ok(background.includes('## Verification\n\n### Spikes\n\n- **S-1, a spike.**'))
    assert.ok(background.includes('| U-1 | Use the store. | D-1 |'))
  })

  test('only IDs change: not the cells of other tables, a file name, a frozen RFC or a word that is no ID', () => {
    const root = migrated()
    const main = read(root, 'docs/architecture/secrets.md')
    assert.ok(main.includes('| X | `SEC` |'))
    assert.ok(main.includes('- Test: `src/SEC-1.test.ts` (unverified: the delay, F-1)'))
    assert.ok(read(root, 'docs/README.md').includes('| Document | Namespace | Codes |\n| :-- | :-- | :-- |\n| [secrets](architecture/secrets.md) | STORE | SECRET |'))
    assert.match(read(root, 'docs/rfcs/0001-cleanup.md'), /Implements SEC-1 \(XD1\)/)
    assert.equal(read(root, 'src/SEC-1.test.ts'), "// STORE.D-1\ntest('STORE.SECRET-1: reads', () => {})\nvoid test_STORE_SECRET_1_reads(void);\nconst size = 'SEC-256'\n")
    assert.ok(existsSync(join(root, 'src/SEC-1.test.ts')))
  })

  test('it runs once, on a project whose work is committed', () => {
    const root = formerProject()
    const lines = []
    const again = () => { assert.equal(migrate(root, line => lines.push(line)), false); return lines.at(-1) }
    migrate(root, () => {})
    fill(root)
    writeFileSync(join(root, 'src/a.ts'), '// work in progress\n')
    assert.match(again(), /not committed/)
    rmSync(join(root, 'src/a.ts'))
    assert.equal(migrate(root, () => {}), true)
    const after = read(root, SECRETS)
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'migrated')
    assert.match(again(), /secrets\.md has a namespace already/)
    assert.equal(read(root, SECRETS), after)
  })

  test('a prefix that is given a code, or a code that is given a namespace, is refused', () => {
    const root = formerProject()
    const lines = []
    writeFileSync(join(root, 'docs/former-ids.md'), '---\ntype: former-ids\n---\n\n# Former\n\n| Former | Now |\n| :-- | :-- |\n| X | STORE.MAIN |\n| SEC | STORE |\n')
    assert.equal(migrate(root, line => lines.push(line)), false)
    assert.match(lines.at(-1), /does not say what these are now: X, SEC/)
  })

  test('two former words that would be one are refused, and so is a flow prefix without a namespace', () => {
    const root = formerProject({ 'docs/README.md': docsIndex(`${DEFAULT_KEYS}\nprefix: FL`) })
    const lines = []
    migrate(root, () => {})
    const filled = (rows) => writeFileSync(join(root, 'docs/former-ids.md'), `---\ntype: former-ids\n---\n\n# Former\n\n| Former | Now |\n| :-- | :-- |\n${rows}\n`)
    filled('| X | STORE |\n| SEC | STORE.SECRET |')
    assert.equal(migrate(root, line => lines.push(line)), false)
    assert.match(lines.at(-1), /does not say what these are now: FL/)
    filled('| X | STORE |\n| SEC | STORE.SECRET |\n| FL | STORE |')
    assert.equal(migrate(root, line => lines.push(line)), false)
    assert.match(lines.at(-1), /FL and X are both STORE/)
  })

  test('Windows line endings stay, and change nothing else', () => {
    const windows = (text) => text.replaceAll('\n', '\r\n')
    const { root, main, background } = outcomeOf(windows(FORMER_COMPONENT), { 'src/SEC-1.test.ts': windows(CODE) })
    const plain = migrated()
    assert.equal(main, windows(read(plain, SECRETS)))
    assert.equal(background, windows(read(plain, SECRETS_BACKGROUND)))
    assert.equal(read(root, 'src/SEC-1.test.ts'), windows(read(plain, 'src/SEC-1.test.ts')))
  })

  test('no text is lost: not under Design, beside Role, before the first scenario, in a second section or an unknown part', () => {
    const component = edit(edit(edit(FORMER_COMPONENT, '## Design\n', '## Design\n\nBefore the role.\n'), '### Use cases', '### Overview\n\nAn older overview.\n\n### Role\n\nA second role.\n\n### Use cases'), '### Scenarios\n', '### Scenarios\n\nHow it runs.\n')
    const { main } = outcomeOf(`${component}\n## Appendix\n\nKept for the reader.\n`)
    for (const text of ['Before the role.', 'Stores secrets.', 'A second role.', 'An older overview.', 'How it runs.', '## Appendix\n\nKept for the reader.']) assert.ok(main.includes(text), text)
  })

  test('a finding is closed by its state too, in every table, and code is not a heading or a table', () => {
    const tables = '| XF2 | *History.* SEC-1 was wrong. | fixed |\n| XF3 | SEC-1 leaked. | fixed, RFC-0001 |\n\nFrom the audit:\n\n| # | Finding | State |\n| :-- | :-- | :-- |\n| XF4 | SEC-1 is loud. | open |\n| XF5 | SEC-1 was loud. | withdrawn |\n\n````md\n```ts\n```\n### No heading\n````'
    const { main, background } = outcomeOf(edit(FORMER_COMPONENT, '| XF2 | *History.* SEC-1 was wrong. | fixed |', tables))
    const open = main.slice(main.indexOf('### Open findings'), main.indexOf('## Specification'))
    for (const id of ['F-1', 'F-4']) assert.ok(open.includes(`| ${id} |`), id)
    for (const id of ['F-2', 'F-3', 'F-5']) assert.ok(!open.includes(`| ${id} |`) && background.includes(`| ${id} |`), id)
    assert.ok(open.includes('From the audit:') && open.includes('````md\n```ts\n```\n### No heading\n````'))
  })

  test('a document without findings says so', () => {
    const component = FORMER_COMPONENT.replace(/### Findings[\s\S]*?(?=### History)/, '').replace(' (unverified: the delay, XF1)', '')
    const { root, main } = outcomeOf(component)
    assert.ok(main.includes('### Open findings\n\nNone.'))
    assert.deepEqual(errorsOf(root), [])
  })

  test('a decision without an ID gets the next number of its subject', () => {
    const lines = []
    const root = migrated({ [SECRETS]: edit(FORMER_COMPONENT, '**XD1. Absence', '**Versions are ETags (SEC-1).** They are.\n*Why:* cheap.\n\n**XD1. Absence') }, line => lines.push(line))
    assert.ok(read(root, SECRETS).includes('| D-4 | Versions are ETags | SECRET-1 | [why](secrets.background.md#d-4) |'))
    assert.ok(read(root, SECRETS_BACKGROUND).includes('### D-4\n\n**Versions are ETags (SECRET-1).** They are.'))
    assert.ok(lines.includes('numbered decisions without an ID, or registered them, in docs/architecture/secrets.md'))
    assert.deepEqual(errorsOf(root), [])
  })

  test('a decision without an ID after one that has it gets a number when it names an ID, and is listed for the author otherwise', () => {
    const lines = []
    const root = migrated({ [SECRETS]: edit(FORMER_COMPONENT, '**XD2. A read', '**Reads are consistent (SEC-1).** Always.\n\n**The usual form.** As above.\n\n**XD2. A read') }, line => lines.push(line))
    assert.ok(read(root, SECRETS).includes('| D-4 | Reads are consistent | SECRET-1 |'))
    assert.ok(read(root, SECRETS_BACKGROUND).includes('**Reads are consistent (SECRET-1).** Always.\n\n**The usual form.** As above.'))
    assert.ok(lines.some(line => /^check {4}is this a decision of its own, without an ID\? docs\/architecture\/secrets\.md:\d+: The usual form$/.test(line)), lines.join('\n'))
  })

  test('a decision under a subheading of the decisions gets a number too', () => {
    const root = migrated({ [SECRETS]: edit(FORMER_COMPONENT, '**XD2. A read', '#### Later\n\n**Reads are consistent (SEC-1).** Always.\n\n**XD2. A read') })
    assert.ok(read(root, SECRETS).includes('| D-4 | Reads are consistent | SECRET-1 |'))
  })

  test('a decision that gets its ID is in the register of its directory', () => {
    const index = '---\ntype: architecture-index\ntitle: Vault\nprefix: V\ncodes: []\nverified: abc1234\n---\n\n# Vault\n\n## Design\n\n### Overview\n\nThe vault.\n\n```mermaid\nflowchart LR\n  a[A] --> b[B]\n  click b "keys.md"\n```\n\n### Documents\n\n| Document | Codes |\n| :-- | :-- |\n| [keys](keys.md) | VLT |\n\n### Decisions\n\nNone.\n\n### Register\n\n| ID | Summary | State | Document |\n| :-- | :-- | :-- | :-- |\n| VD1 | keys | current | keys |\n\n## Specification\n\nNone.\n'
    const keys = '---\ntype: architecture\ntitle: Keys\ncodes: [VLT]\nverified: abc1234\n---\n\n# Keys\n\n## Design\n\n### Role\n\nKeys.\n\n### Decisions\n\n**Keys rotate.** Daily.\n\n**VD1. Keys are long.** Very.\n\n## Specification\n\nNone.\n'
    const root = formerProject({ 'docs/architecture/vault/README.md': index, 'docs/architecture/vault/keys.md': keys })
    writeFileSync(join(root, 'docs/former-ids.md'), '---\ntype: former-ids\n---\n\n# Former\n\n| Former | Now |\n| :-- | :-- |\n| X | STORE |\n| SEC | STORE.SECRET |\n| V | VAULT |\n| VLT | VAULT.KEY |\n')
    assert.equal(migrate(root, () => {}), true)
    assert.ok(read(root, 'docs/architecture/vault/README.background.md').includes('| D-1 | keys | current | keys |\n| D-2 | Keys rotate | current | [`keys.md`](keys.md) |'))
    assert.deepEqual(errorsOf(root), [])
  })

  test('a decision lists the statements of a range, or those it names later, and keeps words that are no ID', () => {
    const statements = ['SEC-2', 'SEC-3', 'SEC-5'].map(id => `#### ${id} · Rule\n\nIt holds.\n\n- Test: unverified\n- Level: unit\n`).join('\n')
    const component = `${edit(edit(edit(FORMER_COMPONENT, '**XD1. Absence is narrow (SEC-1).** SEC-1.', '**XD1. Absence is narrow (SHA-256).** SEC-1 to SEC-5.'), '*Cost:* a cost.', '*Cost:* a cost, see SEC-3.'), '**XD2. A read has a type (SEC-1).**', '**XD2.** A read has a type. It is a string.')}\n${statements}`
    const { main, background } = outcomeOf(component)
    assert.ok(main.includes('| D-1 | Absence is narrow (SHA-256) | SECRET-1, SECRET-2, SECRET-3, SECRET-5 |'))
    assert.ok(main.includes('| D-2 | A read has a type | SECRET-3 |'))
    assert.ok(background.includes('### D-2\n\n**A read has a type.** It is a string.'))
  })

  test('a title without a full stop keeps the blank line after it', () => {
    assert.ok(outcomeOf(edit(FORMER_COMPONENT, '**XD3. Rotation is daily.** *History.* Superseded by XD1.', '**XD3.** Keep it in memory\n\n*Why:* fast.')).background.includes('**Keep it in memory.**\n\n*Why:* fast.'))
  })

  test('the text before a table of findings goes with its rows', () => {
    const { main, background } = outcomeOf(edit(FORMER_COMPONENT, '| XF2 | *History.* SEC-1 was wrong. | fixed |', '\n#### Resolved audit\n\n| # | Finding | State |\n| :-- | :-- | :-- |\n| XF2 | SEC-1 was wrong. | fixed |'))
    assert.ok(!main.includes('Resolved audit'))
    assert.match(background, /#### Resolved audit\n\n\| # \|/)
  })

  test('a superseded decision with its ID alone in bold keeps its text', () => {
    const { background } = outcomeOf(edit(FORMER_COMPONENT, '**XD3. Rotation is daily.** *History.*', '**XD3.** *History.*'))
    assert.ok(background.includes('### D-3\n\n*History.* Superseded by D-1.'))
  })

  test('links follow the headings that got a new name or moved, in a frozen RFC too', () => {
    const links = '[a](../architecture/secrets.md#sec-1--absence-is-only-not_found), [b](../architecture/secrets.md#history), [c](../architecture/secrets.md#findings), [d](../architecture/secrets.md#role), [e](../rfcs/README.md)'
    const rfc = RFC.replace('store/secrets.md', 'secrets.md').replaceAll('STORE.SECRET-2', 'SEC-1').replaceAll('STORE.D-1', 'XD1').replace('status: draft', 'status: withdrawn')
    const { root } = outcomeOf(edit(FORMER_COMPONENT, '### History\n\nNone.', '### History\n\nIt was otherwise.'), { 'docs/rfcs/0001-cleanup.md': edit(rfc, 'Run the tests.', links) })
    assert.ok(read(root, 'docs/rfcs/0001-cleanup.md').includes('[a](../architecture/secrets.md#storesecret-1--absence-is-only-not_found), [b](../architecture/secrets.background.md#history), [c](../architecture/secrets.md#open-findings), [d](../architecture/secrets.md#overview), [e](../rfcs/README.md)'))
    assert.deepEqual(errorsOf(root), [])
  })

  test('links within a document, to a heading that names another ID, and to a flow follow too', () => {
    const inside = 'Stores secrets: [design](#design), [history](#history), [one](#sec-1--absence-is-only-not_found-sec-1), [flow](../README.md#flj1a--read).'
    const component = edit(edit(edit(FORMER_COMPONENT, 'Stores secrets.', inside), '· Absence is only NOT_FOUND', '· Absence is only NOT_FOUND, SEC-1'), '### History\n\nNone.', '### History\n\nSee [one](#sec-1--absence-is-only-not_found-sec-1) and [checks](#spikes).')
    const readme = `${docsIndex(`${DEFAULT_KEYS}\nprefix: FL`, '[secrets](architecture/secrets.md), [rfcs](rfcs/README.md)').replace('architecture/store/README.md', 'architecture/secrets.md')}\n## Flows\n\n| # | Use case | Actors | Statements |\n| :-- | :-- | :-- | :-- |\n| FLJ1 | Read | User | |\n\n### FLJ1a · Read\n\nSEC-1.\n`
    const root = formerProject({ [SECRETS]: component, 'docs/README.md': readme })
    writeFileSync(join(root, 'docs/former-ids.md'), '---\ntype: former-ids\n---\n\n# Former\n\n| Former | Now |\n| :-- | :-- |\n| X | STORE |\n| SEC | STORE.SECRET |\n| FL | FLOW |\n')
    assert.equal(migrate(root, () => {}), true)
    assert.ok(read(root, SECRETS).includes('[design](#overview), [history](secrets.background.md#history), [one](#storesecret-1--absence-is-only-not_found-secret-1), [flow](../README.md#flowj-1a--read)'))
    assert.ok(read(root, SECRETS_BACKGROUND).includes('See [one](secrets.md#storesecret-1--absence-is-only-not_found-secret-1) and [checks](#spikes).'))
    assert.deepEqual(errorsOf(root), [])
  })

  test('only the tables of an index list prefixes and codes', () => {
    const rfc = RFC.replace('store/secrets.md', 'secrets.md').replaceAll('STORE.SECRET-2', 'SEC-1').replaceAll('STORE.D-1', 'XD1')
    const table = '| Prefix | Code |\n| :-- | :-- |\n| `X` | `SEC` |'
    const example = '```yaml\nstatus: implemented\n```'
    const root = migrated({ 'docs/rfcs/0001-cleanup.md': edit(rfc, '## Implementation\n\nNone.', `## Implementation\n\n${table}\n\n${example}`) })
    const after = read(root, 'docs/rfcs/0001-cleanup.md')
    assert.ok(after.includes(table))
    assert.ok(after.includes('Implements STORE.SECRET-1 (STORE.D-1).'), 'a draft that shows the front matter of another RFC is not frozen')
  })

  test('identifiers in the code get underscores, and a changelog keeps its text', () => {
    const code = 'void SEC_1_reads(void);\nvoid test_XJ1a_SEC_1_reads(void);\nint SEC_1a;\n'
    const root = migrated({ 'src/a.c': code, 'src/CHANGELOG.md': 'Fixed SEC-1.\n' })
    assert.equal(read(root, 'src/a.c'), 'void STORE_SECRET_1_reads(void);\nvoid test_STORE_J_1a_STORE_SECRET_1_reads(void);\nint SEC_1a;\n')
    assert.equal(read(root, 'src/CHANGELOG.md'), 'Fixed SEC-1.\n')
  })

  test('a former code that stands alone is reported, not changed', () => {
    const lines = []
    const root = migrated({ [SECRETS]: edit(FORMER_COMPONENT, 'Stores secrets.', 'Stores secrets, as SEC says.') }, line => lines.push(line))
    assert.ok(read(root, SECRETS).includes('as SEC says.'))
    assert.ok(lines.some(line => /^check {4}SEC stands alone in \d+ place\(s\): .*secrets\.md:\d+/.test(line)), lines.join('\n'))
  })

  test('a document that does not conform keeps its parts', () => {
    const old = '---\ntype: architecture\ntitle: Old\nconforms: false\n---\n\n# Old\n\n## Design\n\n### Role\n\nOld, after XD1.\n'
    const root = migrated({ 'docs/architecture/old.md': old })
    assert.equal(read(root, 'docs/architecture/old.md'), old.replace('XD1', 'STORE.D-1'))
    assert.ok(!existsSync(join(root, 'docs/architecture/old.background.md')))
  })
})
