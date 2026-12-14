# Ideas to consider

Changes to the workflow that are not decided. Each one becomes a change to `WORKFLOW.md`, with a
version bump, only when the author decides it.

## Findings in BLUF order, with the four Cs

Raised 2026-11-20, in GenoaCMS, after a finding (`authorization.md` ZF5) that opened with the
mechanism hid the point: a double permission check that a second path bypassed.

- **BLUF**, "Bottom Line Up Front", from the US Army writing standard (AR 25-50): the conclusion in
  the first sentence, then the support.
- **The four Cs of an audit finding**, from auditing (the GAO's *Yellow Book*, the IIA standards):
  *Condition* (what is), *Criteria* (what should be), *Cause*, *Effect*.

Together they would give §5.3 a fixed form for a Findings row: a bold headline stating the effect
(what goes wrong, and for whom), then `Breaks <ID>: …` (the criteria), then `Cause: …` (the
condition in the code). A finding about an inconsistency names both sides of it. The checker could
check the `Breaks` and `Cause` parts.

## Simplified Technical English for statements

Raised 2026-11-20. **ASD-STE100**, the controlled language of aerospace and defence maintenance
documentation, controls words and sentences, not the order of a text. Two of its rules fit
Specification statements and RFCs written for less capable agents:

- **One word, one meaning.** A project glossary of terms that must not be mixed, such as *denied*
  (a permission is missing), *refused* (a rule says no) and *rejected* (a verification failed).
  The checker could flag a glossary term used outside its meaning only by hand, so this is a review
  rule first.
- **Sentence limits**, 20 words for an instruction and 25 for a description, since a long
  statement sentence often holds two requirements.

Not its approved dictionary: it is built for physical maintenance procedures, and design reasoning
(*Why:*, *Cost:*) needs words it lacks.

## Toward a minimal solution set and machine-checkable specifications

Raised 2026-12-14, after adopting Two-Plane RFCs and readability checks (v5.3.0). Readability
lints stop prose compression, but syntactic caps alone do not prove that a specification narrows
valid implementations to a minimal set or that the code satisfies it. A pragmatic ladder built on
top of v5.3.0's structured primitives:

1. **Executable spec blocks (spec-as-oracle).** Extract normative fenced blocks and example tables
   from `## Specification` and check them directly against the codebase: type-check public `ts`
   contract blocks against package exports via `tsc`, validate `json` examples against declared
   schemas, and run `| Input | Expected |` tables as generated data-driven tests. Zero new
   languages, immediate drift elimination.
2. **Exhaustive Parnas decision tables.** Require decision tables to explicitly cover every
   partition of their condition domain or end with a catch-all `Otherwise` row. Where condition
   columns use structured predicates, an SMT or boolean checker can verify completeness (no missing
   case) and disjointness (no two rows contradict).
3. **EARS phrasing for single-trigger rules.** Optionally adopt EARS templates (`WHEN <trigger>`,
   `WHILE <state>`, `IF <condition>`) for single-condition statements where a full decision table is
   overkill, forcing triggers and preconditions to stay explicit.
4. **Formal models for high-stakes cores (Quint / Dafny / Lean 4).** Keep Plane 1 as the human
   review surface, and attach an optional formal artifact only to critical subsystems:
   - **Quint** (`.qnt`, executable TLA+) for stateful protocols, auth session rotation, consent
     flows, or ledger state machines — model-checking invariants and replaying generated traces as
     real tests;
   - **Dafny** or **Lean 4** for pure mathematical or security kernels (e.g., accounting invariants,
     access-control evaluators, parsers) where machine-checked proofs matter most.
