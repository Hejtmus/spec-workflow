---
type: rfc
number: <N>
title: <Title>
status: draft
commits: []
audit: []
depends: []
architecture: [<document>]
changes: [<SUBJECT>.<WORD>-1 <breaking|compatible|added|editorial>]
written-against: <the commit whose statements this RFC changes>
commit-subject: <type(scope): subject>
---

# RFC-<NNNN>: <Title>

<!-- Plane 1 — Behavior & Decisions (Human Review Surface).
     Stop here to review 100% of observable behavior, DX, boundaries, and trade-offs.
     KEEP IN PLANE 1: high-value concrete fenced snippets (before/after usage, authoring syntax,
     public types, schemas, payloads) — never paraphrase a clear usage snippet into abstract prose.
     FORBIDDEN IN PLANE 1: internal repo file paths, source filenames/extensions (.ts, .js, .svelte),
     internal helper names, mock/harness details, positional spec refs, bare ID ranges. -->

## Summary

The problem, the findings it fixes with short labels, and the behavioral outcome. Keep this first
paragraph concise: release notes copy it verbatim (WORKFLOW §11.4). Follow with a short before/after
fenced snippet when it clarifies the change immediately.

## Specification

<!-- Only when the RFC changes more than two subsystems (WORKFLOW §5.4, Change map). Otherwise delete
     this subsection. -->

### Where the changes are

Each block names the statements that change in it. Green is new, amber is changed, dashed red is removed.

```mermaid
flowchart TB
  %% the labels are placeholders; <br/> starts a new line in one
  a["Changed component: SUBJECT.WORD-1, SUBJECT.WORD-2"]
  b["New component: SUBJECT.WORD-3"]
  c[Unchanged component]
  a --> b
  b --> c
  classDef new stroke:#1a7f37,stroke-width:3px
  classDef changed stroke:#9a6700,stroke-width:3px
  classDef removed stroke:#cf222e,stroke-dasharray:5 5
  class a changed
  class b new
```

Exact normative text of each statement added, changed, or removed. `changes` in the front matter
classifies each change and removal (WORKFLOW §11.3). Use decision tables
(`Case | Condition | Outcome`) for branching rules, fenced code blocks for public contracts,
schemas, or concrete usage examples, and `ID (short label)` for cross-references. Show target
Mermaid diagrams with changes marked when structure or a scenario changes (WORKFLOW §5.4).

#### <SUBJECT>.<WORD>-1 · <Short title>

| Case | Condition | Outcome |
| :-- | :-- | :-- |
| <Case> | <Condition> | <Outcome> |

## Non-goals

- What is explicitly out of scope so the implementer does not touch it.

## Critique

**Pros**
- …

**Cons & trade-offs**
- …

**Blindspots & missed edge cases**
- …

<!-- Plane 2 — Implementation & Proof (Agent Blueprint).
     Caps: table cell ≤ 35 words, prose sentence ≤ 35 words and ≤ 1 semicolon, bullet ≤ 60 words. -->

## Implementation

Verbatim fenced code blocks (`ts`, `json`, etc.) for *internal* contracts, private helper
signatures, exact internal error strings, and wiring notes that do not belong in Plane 1, or `None.`
when `## Specification` is complete on its own.

## Files

**Modify or create only:**

| File | Change |
| :-- | :-- |
| `<path/to/file>` | Concise summary of the change (≤ 35 words). |

## Tests

Group tests by file and declared level, with one scenario per row (`—` when `Given` is empty), or
`None.` when no test changes.

### `<path/to/file.test.ts>` (<level>)

| Title | Given | When | Then |
| :-- | :-- | :-- | :-- |
| `<SUBJECT>.<WORD>-1: <title>` | <precondition or —> | <action> | <observable outcome> |

## Steps

1. Baseline: record current test counts and check results.
2. Tests: write the tests above from the Specification and this RFC as expected failures, and commit
   them before the code; SHOULD be by an agent session that has not seen the implementation.
3. Implementation: remove expected-failure markers without changing assertions.
4. Run §Verification, update the architecture document to current, and set `status: auditing` with `commits`.
5. Audit: fix findings by amending this RFC through steps 2 to 4, then set `status: implemented` with `audit`.

## Verification

```bash
# commands, each with its expected output below
```

Run a falsification audit on each statement added or changed, and a scenario audit on each scenario
added or changed (WORKFLOW §6.3), by an agent that did not write the code. Record the audit as a
Verification entry and name it in `audit`. Until the audit finds nothing open, this RFC stays
`auditing` and its findings are fixed by amending it (WORKFLOW §8.2).
