---
type: rfc
number: 1
title: Unlock a locked account
status: draft
commits: []
audit: []
depends: []
architecture: [architecture/sign-in.md]
changes: [SIGNIN.SESSION-6 added]
written-against: abc1234
commit-subject: "feat(auth): allow administrators to unlock locked accounts"
---

# RFC-0001: Unlock a locked account

<!-- A worked example of a conforming Two-Plane RFC (WORKFLOW §8.1), paired with templates/example-architecture.md. -->

## Summary

Administrators can now unlock accounts locked by SIGNIN.SESSION-4 (five-failure lockout) through a dedicated
unlock endpoint. Clearing the lockout resets the account's recent failure counter so the user can
sign in immediately.

## Specification

Expands SIGNIN.SESSION-6 (administrator unlock), already named by scenario SIGNIN.J-3a (administrator unlocks an
account), to define full response and error behavior.

#### SIGNIN.SESSION-6 · An administrator unlocks an account

| Case | Condition | Outcome |
| :-- | :-- | :-- |
| Administrator, existing account | Caller has the administrator role (locked or unlocked) | Answers `204` and atomically clears the account's failure count |
| Non-administrator | Caller lacks the administrator role | Answers `403` with `{ "error": "forbidden" }` |
| Unknown account | No account matches `{id}` | Answers `404` with `{ "error": "account_not_found" }` |

Endpoint and response payloads:

```http
POST /accounts/{id}/unlock
```

```json
// 403
{ "error": "forbidden" }
// 404
{ "error": "account_not_found" }
```

## Non-goals

- Automatic time-based unlock expiry.
- Self-service unlock through password reset in SIGNIN.SESSION-5 (reset link mail).

## Critique

**Pros**
- Gives support staff a direct recovery path without waiting for manual database edits.
- Resets the failure counter atomically so the user's next login starts clean.

**Cons & trade-offs**
- Requires administrator role verification on every unlock request.

**Blindspots & missed edge cases**
- Concurrent sign-in failures during unlock rely on atomic counter clearing so a stale failure does not re-lock immediately.

## Implementation

Internal repository method wired by the unlock route:

```ts
export interface AccountRepository {
  clearFailures (accountId: string): Promise<'cleared' | 'not_found'>
}
```

## Files

**Modify or create only:**

| File | Change |
| :-- | :-- |
| `src/auth/routes.ts` | Register `POST /accounts/:id/unlock` with administrator role guard. |
| `src/auth/repository.ts` | Add `clearFailures(accountId)` returning `'cleared'` or `'not_found'`. |
| `tests/auth.e2e.test.mjs` | Add e2e tests covering `SIGNIN.J-3a` and `SIGNIN.SESSION-6`. |

## Tests

### `tests/auth.e2e.test.mjs` (e2e)

| Title | Given | When | Then |
| :-- | :-- | :-- | :-- |
| `SIGNIN.J-3a, SIGNIN.SESSION-6: administrator unlocks a locked account` | Account locked after five failures | Administrator calls `POST /accounts/{id}/unlock` | Answers `204` and subsequent valid sign-in succeeds |
| `SIGNIN.SESSION-6: non-administrator cannot unlock an account` | Locked account and standard user token | User calls `POST /accounts/{id}/unlock` | Answers `403` with `{ "error": "forbidden" }` |
| `SIGNIN.SESSION-6: unknown account returns 404` | No account with id `missing` | Administrator calls `POST /accounts/missing/unlock` | Answers `404` with `{ "error": "account_not_found" }` |

## Steps

1. Baseline: run the auth e2e suite and `node docs/tools/check-docs.mjs docs`.
2. Tests: add the `SIGNIN.SESSION-6` tests in `tests/auth.e2e.test.mjs` as expected failures.
3. Implementation: add `clearFailures` and the unlock route, then remove expected-failure markers.
4. Run §Verification, update `architecture/sign-in.md` to current, and set `status: auditing`.
5. Audit: run falsification and scenario audits on `SIGNIN.SESSION-6` and `SIGNIN.J-3a`, then set `status: implemented`.

## Verification

```bash
node --test tests/auth.e2e.test.mjs
# all tests pass, including SIGNIN.J-3a and SIGNIN.SESSION-6
node docs/tools/check-docs.mjs docs
# 0 error(s), 0 warning(s)
```

Run a falsification audit on `SIGNIN.SESSION-6` and a scenario audit on `SIGNIN.J-3a` (WORKFLOW §6.3) by an agent
that did not write the code, recorded as a Verification entry and named in `audit`.
