---
type: architecture
title: <Subject>
namespace: <SUBJECT>
codes: [<WORD>]
verified: <commit>
---

# <Subject>

<!-- In a directory, drop `namespace` from the front matter: the index declares it. Reasons, author decisions, closed findings, verifications and history go in <subject>.background.md (WORKFLOW §5.2). -->

## Overview

What this component is for, who uses it, and where its boundaries are, in a paragraph or two.

<!-- Optional: a Mermaid flowchart of the component's parts and dependencies (WORKFLOW §5.4). -->

<!-- Use cases, and Scenarios at the end: keep them when users or external systems use this component directly (WORKFLOW §5.4); templates/example-architecture.md shows them filled in. -->

### Use cases

```mermaid
flowchart LR
  actor[Actor]
  subgraph component [Subject]
    J-1([Use case])
  end
  actor --- J-1
```

| # | Use case | Actors | Statements |
| :-- | :-- | :-- | :-- |
| J-1 | <Use case>, a goal of the actor | <Actor> | |

### Open findings

| # | Finding | State |
| :-- | :-- | :-- |
| F-1 | A fact about reality, usually a defect or a constraint, with where it was found. | open |

## Specification

### <Group>

#### <SUBJECT>.<WORD>-1 · <Short title>

The normative behavior. Plain present tense means MUST; **SHOULD** and **MAY** in capitals mark
weaker requirements.

- Test: `<test file, from the repository root>`
- Level: <levels from docs/README.md, such as unit, e2e>

<!-- Each test that checks this statement carries `<SUBJECT>.<WORD>-1` in its title. -->

## Decisions

Read a decision's reasons before changing a statement it names.

| # | Decision | Statements | |
| :-- | :-- | :-- | :-- |
| D-1 | A design decision, in one line | <WORD>-1 | [why](<subject>.background.md#d-1) |

## Scenarios

### <SUBJECT>.J-1a · One way the use case runs, as the actor tells it apart

```mermaid
sequenceDiagram
  actor A as Actor
  participant C as Subject
  A->>C: the request
  alt one outcome
    C-->>A: what the actor observes (WORD-1)
  else another outcome
    C-->>A: what the actor observes then
  end
```
