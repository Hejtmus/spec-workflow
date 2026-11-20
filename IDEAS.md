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
