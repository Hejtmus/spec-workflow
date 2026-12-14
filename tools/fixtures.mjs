/** A minimal conforming project, for the checkers' tests. Not vendored into projects. */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'

const roots = []

export function removeProjects () {
  while (roots.length > 0) rmSync(roots.pop(), { recursive: true, force: true })
}

export const WORKFLOW = '---\ntype: workflow\nversion: 1.0.0\n---\n\n# Spec Workflow\n\nExamples such as GD1 and SEC-4 are not checked here.\n'

export const SYSTEM_DIAGRAM = `
\`\`\`mermaid
flowchart LR
  app[Application] -->|getSecret| store[Secret store]
  store -->|gRPC| backend[(Secret backend)]
  click store "architecture/store/README.md"
\`\`\`
`

export const OVERVIEW_DIAGRAM = SYSTEM_DIAGRAM.replace('architecture/store/README.md', 'secrets.md')

export const DEFAULT_KEYS = 'levels: [unit, e2e]\naudit-from: 1\ntwo-plane-from: 1\nscenario-levels: [e2e]'

/** docs/README.md with `keys` in its front matter, its system diagram, and `links`. */
export const docsIndex = (keys = DEFAULT_KEYS, links = '[store](architecture/store/README.md), [rfcs](rfcs/README.md)') =>
  `---\ntype: docs-index\nworkflow: 1.0.0\n${keys}\n---\n\n# Docs\n\n## System\n${SYSTEM_DIAGRAM}\n## Placement\n\nLinked into the caller's process; owns nothing.\n\n## Testing and release\n\nThe unit and e2e tests run in the test process on every push.\n\n## Documents\n\n${links}\n`

export const COMPONENT = `---
type: architecture
title: Secrets
codes: [SEC]
verified: abc1234
---

# Secrets

## Design

### Role

Stores secrets. See [the index](README.md#overview).

### Decisions

**XD1. Absence is narrow.** SEC-1.
*Why:* a reason.
*Cost:* a cost.

### Findings

| # | Finding | State |
| :-- | :-- | :-- |
| XF1 | A finding about SEC-1. | open |

### History

None.

### Verification

- **XS1, a spike.** Not run.

## Specification

### Runtime

#### SEC-1 · Absence is only NOT_FOUND

\`getSecret\` returns \`undefined\` only on NOT_FOUND.

- Test: \`src/secrets.test.ts\`
- Level: unit

#### SEC-2 · Planned cleanup

Old versions are destroyed.

- Test: none yet
- Level: unit, e2e
- State: new (RFC-0001)
`

export const INDEX = `---
type: architecture-index
title: Store
prefix: X
codes: []
verified: abc1234
---

# Store

## Design

### Overview

The store. Documents: [secrets](secrets.md#sec-1--absence-is-only-not_found).
${OVERVIEW_DIAGRAM}
### Documents

| Document | Codes | Covers |
| :-- | :-- | :-- |
| [\`secrets.md\`](secrets.md) | SEC | secrets |

### Decisions

| # | Decision | Where |
| :-- | :-- | :-- |
| XU1 | Use the store. | XD1 |

### History

None.

### Register

| ID | Summary | State | Document |
| :-- | :-- | :-- | :-- |
| XU1 | use the store | decided | README |
| XD1 | absence | current | secrets |
| XF1 | a finding | open | secrets |
| XS1 | a spike | not run | secrets |

## Specification

None.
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

Implements SEC-2 (XD1).

## Specification

SEC-2 becomes current.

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

Implements SEC-2 (XD1).

## Files

None.

## Specification

SEC-2 becomes current.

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
    XJ1([Read a secret])
  end
  app --- XJ1
\`\`\`

| # | Use case | Actors | Statements |
| :-- | :-- | :-- | :-- |
| XJ1 | Read a secret | Application | |

### Scenarios

**XJ1a. The secret is missing.**

\`\`\`mermaid
sequenceDiagram
  participant A as Application
  participant S as Secret store
  A->>S: getSecret(name)
  alt not found
    S-->>A: undefined (SEC-1)
  else any other failure
    S-->>A: the error, unchanged
  end
\`\`\`

`

/** `component` with a use case and its scenario, and INDEX registering the use case, as `project` overrides. */
export function withUseCases (useCases = USE_CASES, component = COMPONENT) {
  return {
    'docs/architecture/store/README.md': edit(INDEX, '| XS1 | a spike |', '| XJ1 | read a secret | current | secrets |\n| XS1 | a spike |'),
    'docs/architecture/store/secrets.md': edit(component, '### Decisions', `${useCases}### Decisions`)
  }
}

/** A second document of the store, with statement BAK-1. */
export const BACKEND = `---
type: architecture
title: Backend
codes: [BAK]
verified: abc1234
---

# Backend

## Design

### Role

Keeps the secrets.

### Decisions

None.

### Findings

None.

### History

None.

### Verification

None.

## Specification

#### BAK-1 · Reads are remote

A read goes to the backend.

- Test: unverified
- Level: unit
`

/** The fixture's sequence diagram with its body replaced by `body`. */
export const withScenarioBody = (body) => USE_CASES.replace(/sequenceDiagram\n[\s\S]*?\n```/, `sequenceDiagram\n${body}\n\`\`\``)

export const TESTS ="test('SEC-1: reads a missing secret', () => {})\n"

/** Writes the project to a temporary directory, with `overrides` by path; `null` leaves a file out. */
export function project (overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'check-docs-'))
  roots.push(root)
  const files = {
    'docs/WORKFLOW.md': WORKFLOW,
    'docs/README.md': docsIndex(),
    'docs/architecture/store/README.md': INDEX,
    'docs/architecture/store/secrets.md': COMPONENT,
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

/** `content` with `from` replaced by `to`; fails when the fixture lacks `from`. */
export function edit (content, from, to) {
  assert.ok(content.includes(from), `fixture lacks ${from}`)
  return content.replace(from, to)
}
