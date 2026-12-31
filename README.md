# Spec Workflow

![Spec Workflow](assets/spec-workflow-brutal-abstract-a.jpg)

A documentation-driven workflow for software built mostly by coding agents.

**People review specifications. Agents write code. Tests connect the two.**

Reading an agent's code change by change does not scale on a large project. This workflow moves
review to a level people can keep up with. Every component has an architecture document whose
**Specification** states exactly what the component does, statement by statement, and each statement
names the tests that check it and the levels it is verified at, from unit to end-to-end, and each of
those tests carries the statement’s ID in its title. People
review changes to the Specification. Agents implement them
through **RFCs**, precise change plans written so that even a less capable agent follows them
exactly. A **checker** keeps every document in the same shape, whichever agent wrote it.

Mermaid diagrams are the way into the documents: the system, the use cases of each actor, and a
sequence diagram for each scenario, the paths the end-to-end tests follow, where each artifact runs
and what each test level runs against. They are never normative.
Each scenario names the statements of its steps, so the verification record shows which use cases and
scenarios the tests verify, and every statement a user can observe appears in some scenario. A chain of
links from the system diagram reaches each document, so it stays a true map. `review.mjs` shows a change as word diffs
and highlighted diagrams, and records what the author has reviewed. `map.mjs` derives the use cases
of each actor, and the statements each scenario names.

The goal is strong: the Specifications alone should be enough to rebuild the system without its code.

## What is in here

| Path | What |
| :-- | :-- |
| [`WORKFLOW.md`](WORKFLOW.md) | the workflow: principles, roles, document formats, lifecycle, the checker's rules |
| [`AGENTS.md`](AGENTS.md) | the block to put in your agents' instructions |
| [`templates/`](templates/) | skeletons for the docs index, an architecture document and its background, a directory index, the RFC list and a Two-Plane RFC, and worked examples: a component with its diagrams, use cases and scenarios, a Two-Plane RFC, and the index of a C library |
| [`tools/check-docs.mjs`](tools/check-docs.mjs) | the documentation checker, plain Node.js ≥ 20, no dependencies, with its tests; it also checks Mermaid diagrams and use cases |
| [`tools/check-results.mjs`](tools/check-results.mjs) | the test results checker: reads JUnit XML and ties each statement to passing tests |
| [`tools/check-release.mjs`](tools/check-release.mjs) | the release checker: packages to release, and whether each version is high enough for its statement changes |
| [`tools/record.mjs`](tools/record.mjs) | runs the checkers and writes `verification.json`, the record a release is gated on |
| [`tools/reuse.mjs`](tools/reuse.mjs) | says whether an earlier run's test reports hold for HEAD, so CI can skip those tests |
| [`tools/review.mjs`](tools/review.mjs) | writes the review page of what changed since the author's review, and records a review with `--approve` |
| [`tools/check-diagrams.mjs`](tools/check-diagrams.mjs) | parses every diagram with Mermaid itself; needs the development dependency `mermaid` |
| [`bin/migrate-6.mjs`](bin/migrate-6.mjs) | migrates a project from 5.x to 6.0: the parts of its documents, their backgrounds, and every ID |
| [`tools/map.mjs`](tools/map.mjs) | writes `docs/MAP.md`: the use cases by actor, the statements with what names them, and the documents the scenarios join |
| [`bin/init.mjs`](bin/init.mjs) | sets up `docs/` in a project, or updates its vendored copy |

## Getting started

```bash
node path/to/spec-workflow/bin/init.mjs path/to/your-project
```

It creates `docs/` with a copy of `WORKFLOW.md`, the templates, the checkers, a docs index and an RFC
list. Nothing existing is overwritten. Then:

1. Add `"docs:check": "node docs/tools/check-docs.mjs docs"` to your scripts, and run it in CI with
   the full history (`fetch-depth: 0` on GitHub Actions).
2. Declare your test levels in `docs/README.md`, such as `levels: [unit, integration, e2e]`. Make each
   level's tests write JUnit XML in CI (for example `node --test --test-reporter=junit`, or Vitest's
   `junit` reporter). After the build and the tests, run
   `node docs/tools/record.mjs docs --junit unit=unit.xml --junit e2e=e2e.xml --build passed` and
   keep `verification.json`.
3. Allow only merge commits or fast-forwards into the main branch: no squash or rebase merges.
   Run CI only on pushes to it and pull requests into it, and require its checks before a pull
   request merges.
4. Release on every push to the main branch: every package version without a release tag, only
   when `verification.json` passed, and attach the record to the release (`WORKFLOW.md` §11).
5. Add the block from [`AGENTS.md`](AGENTS.md) to your agents' instructions.
6. Draw the system under `## System` in `docs/README.md`, linking each document or group of documents
   with `click`, where each artifact runs under `## Placement`, and what each test level runs against and
   what stops a release under `## Testing and release`
   (`docs/templates/example-docs-README.md` shows them for a library), then write your first architecture document from `docs/templates/architecture.md`; `docs/templates/example-architecture.md` shows one
   with its use cases and scenarios.

An existing project can adopt it gradually. Documents that are not restructured yet get
`conforms: false`, and old RFCs get `sections: legacy`. The checker then reports them as warnings, not
errors.

## Updating

```bash
node path/to/spec-workflow/bin/init.mjs path/to/your-project --update
```

This replaces only the vendored files and sets `workflow:` in `docs/README.md`. `WORKFLOW.md` follows
semantic versioning: a major version can make a conforming project fail a checker, and §10 of
`WORKFLOW.md` says how to migrate.

## Development

```bash
node --test tools/*.test.mjs
```

## Prior art

The workflow borrows from projects that maintain large codebases over years:
- **Rust RFCs, Python PEPs and IETF RFCs:** frozen change proposals, next to living reference documents (the Rust Reference, the Python language reference, WHATWG living standards);
- **Kubernetes KEPs:** a fixed template plus machine-checked metadata;
- **arc42 and Architecture Decision Records:** a fixed architecture outline, and decisions with context and consequences;
- **RFC 2119 / RFC 8174:** normative key words;
- **spec-driven agent tooling** such as GitHub Spec Kit and AWS Kiro.

## License

[MIT](LICENSE)
