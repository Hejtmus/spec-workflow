/** A minimal conforming project, for the checkers' tests. Not vendored into projects. */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'

const roots = []

export function removeProjects () {
  while (roots.length > 0) rmSync(roots.pop(), { recursive: true, force: true })
}

export const WORKFLOW = '---\ntype: workflow\nversion: 1.0.0\n---\n\n# Spec Workflow\n\nExamples such as GD1 and STORE.SECRET-4 are not checked here.\n'

export const SYSTEM_DIAGRAM = `
\`\`\`mermaid
flowchart LR
  app[Application] -->|getSecret| store[Secret store]
  store -->|gRPC| backend[(Secret backend)]
  click store "architecture/store/README.md"
\`\`\`
`

export const OVERVIEW_DIAGRAM = SYSTEM_DIAGRAM.replace('architecture/store/README.md', 'secrets.md')

export const DEFAULT_KEYS = 'levels: [unit, e2e]\naudit-from: 1\ntwo-plane-from: 1\nlanding-from: 1\nscenario-levels: [e2e]'

/** docs/README.md with `keys` in its front matter, its system diagram, and `links`. */
export const docsIndex = (keys = DEFAULT_KEYS, links = '[store](architecture/store/README.md), [rfcs](rfcs/README.md)') =>
  `---\ntype: docs-index\nworkflow: 1.0.0\n${keys}\n---\n\n# Docs\n\n## System\n${SYSTEM_DIAGRAM}\n## Placement\n\nLinked into the caller's process; owns nothing.\n\n## Testing and release\n\nThe unit and e2e tests run in the test process on every push.\n\n## Documents\n\n${links}\n`

export const COMPONENT = `---
type: architecture
title: Secrets
codes: [SECRET]
verified: abc1234
---

# Secrets

## Overview

Stores secrets. See [the index](README.md#overview).

### Open findings

| # | Finding | State |
| :-- | :-- | :-- |
| STORE.F-1 | A finding about STORE.SECRET-1. | open |

## Specification

### Runtime

#### STORE.SECRET-1 · Absence is only NOT_FOUND

\`getSecret\` returns \`undefined\` only on NOT_FOUND.

- Test: \`src/secrets.test.ts\`
- Level: unit

#### STORE.SECRET-2 · Planned cleanup

Old versions are destroyed.

- Test: none yet
- Level: unit, e2e
- State: new (RFC-0001)

## Decisions

| # | Decision | Statements | |
| :-- | :-- | :-- | :-- |
| STORE.D-1 | Absence is narrow | STORE.SECRET-1 | [why](secrets.background.md#stored-1) |
`

export const BACKGROUND = `---
type: background
---

# Secrets: background

## Reasons

### STORE.D-1

*Why:* a reason.
*Cost:* a cost.

## Verification

- **STORE.S-1, a spike.** Not run.
`

export const INDEX = `---
type: architecture-index
title: Store
namespace: STORE
codes: []
verified: abc1234
---

# Store

## Overview

The store. Documents: [secrets](secrets.md#storesecret-1--absence-is-only-not_found).
${OVERVIEW_DIAGRAM}
### Documents

| Document | Codes | Covers |
| :-- | :-- | :-- |
| [\`secrets.md\`](secrets.md) | SECRET | secrets |

## Specification

None.

## Decisions

None.
`

export const INDEX_BACKGROUND = `---
type: background
---

# Store: background

## Author decisions

| # | Decision | Where |
| :-- | :-- | :-- |
| STORE.U-1 | Use the store. | STORE.D-1 |

## Register

| ID | Summary | State | Document |
| :-- | :-- | :-- | :-- |
| STORE.U-1 | use the store | decided | README |
| STORE.D-1 | absence | current | secrets |
| STORE.F-1 | a finding | open | secrets |
| STORE.S-1 | a spike | not run | secrets |
`

export const RFC = `---
type: rfc
number: 1
title: Cleanup
status: draft
commits: []
depends: []
architecture: [store/secrets.md]
commit-subject: feat: clean up
---

# RFC-0001: Cleanup

## Summary

Implements STORE.SECRET-2 (STORE.D-1).

## Specification

STORE.SECRET-2 becomes current.

## Non-goals

None.

## Critique

**Pros**
- a

**Cons & trade-offs**
- b

**Blindspots & missed edge cases**
- c

## Implementation

None.

## Files

None.

## Tests

None.

## Steps

1. Do it.

## Verification

Run the tests.
`

export const RFC_V5 = `---
type: rfc
number: 1
title: Cleanup
status: draft
commits: []
depends: []
architecture: [store/secrets.md]
commit-subject: feat: clean up
---

# RFC-0001: Cleanup

## Summary

Implements STORE.SECRET-2 (STORE.D-1).

## Files

None.

## Specification

STORE.SECRET-2 becomes current.

## Non-goals

None.

## Tests

None.

## Steps

1. Do it.

## Verification

Run the tests.

## Critique

**Pros**
- a

**Cons & trade-offs**
- b

**Blindspots & missed edge cases**
- c
`

export const USE_CASES = `### Use cases

\`\`\`mermaid
flowchart LR
  app[Application]
  subgraph store [Secret store]
    STORE.J-1([Read a secret])
  end
  app --- STORE.J-1
\`\`\`

| # | Use case | Actors | Statements |
| :-- | :-- | :-- | :-- |
| STORE.J-1 | Read a secret | Application | |

## Scenarios

### STORE.J-1a · The secret is missing

\`\`\`mermaid
sequenceDiagram
  participant A as Application
  participant S as Secret store
  A->>S: getSecret(name)
  alt not found
    S-->>A: undefined (STORE.SECRET-1)
  else any other failure
    S-->>A: the error, unchanged
  end
\`\`\`

`

/** `component` with the use cases and the scenarios of `useCases`, and the register of the index with the use case, as `project` overrides. */
export function withUseCases (useCases = USE_CASES, component = COMPONENT) {
  const [rows, scenarios] = useCases.split('## Scenarios\n')
  return {
    'docs/architecture/store/README.background.md': edit(INDEX_BACKGROUND, '| STORE.S-1 | a spike |', '| STORE.J-1 | read a secret | current | secrets |\n| STORE.S-1 | a spike |'),
    'docs/architecture/store/secrets.md': edit(component, '### Open findings', `${rows}### Open findings`) + `\n## Scenarios\n${scenarios}`
  }
}

/** A second document of the store, with statement STORE.BACKEND-1. */
export const BACKEND = `---
type: architecture
title: Backend
codes: [BACKEND]
verified: abc1234
---

# Backend

## Overview

Keeps the secrets.

### Open findings

None.

## Specification

#### STORE.BACKEND-1 · Reads are remote

A read goes to the backend.

- Test: unverified
- Level: unit

## Decisions

None.
`

/** The fixture's sequence diagram with its body replaced by `body`. */
export const withScenarioBody = (body) => USE_CASES.replace(/sequenceDiagram\n[\s\S]*?\n```/, `sequenceDiagram\n${body}\n\`\`\``)

export const TESTS ="test('STORE.SECRET-1: reads a missing secret', () => {})\n"

/** Writes the project to a temporary directory, with `overrides` by path; `null` leaves a file out. */
export function project (overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'check-docs-'))
  roots.push(root)
  const files = {
    'docs/WORKFLOW.md': WORKFLOW,
    'docs/README.md': docsIndex(),
    'docs/architecture/store/README.md': INDEX,
    'docs/architecture/store/README.background.md': INDEX_BACKGROUND,
    'docs/architecture/store/secrets.md': COMPONENT,
    'docs/architecture/store/secrets.background.md': BACKGROUND,
    'docs/rfcs/README.md': '---\ntype: rfc-index\n---\n\n# RFCs\n\n| RFC | Title |\n| :-- | :-- |\n| [0001](0001-cleanup.md) | Cleanup |\n',
    'docs/rfcs/0001-cleanup.md': RFC,
    'docs/templates/architecture.md': '# <Subject>\n\nNot checked: <P>D1, [broken](nowhere.md)\n',
    'src/secrets.test.ts': TESTS,
    ...overrides
  }
  for (const [path, content] of Object.entries(files)) {
    if (content === null) continue
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

/** `component` with the statement `text` at the end of its Specification. */
export const withStatement = (text, component = COMPONENT) => edit(component, '## Decisions', `${text}\n\n## Decisions`)

/** `content` with `from` replaced by `to`; fails when the fixture lacks `from`. */
export function edit (content, from, to) {
  assert.ok(content.includes(from), `fixture lacks ${from}`)
  return content.replace(from, to)
}
