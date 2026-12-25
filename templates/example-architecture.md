---
type: architecture
title: Sign-in
namespace: SIGNIN
codes: [SESSION]
verified: abc1234
---

# Sign-in

<!-- A worked example of diagrams, use cases and scenarios (WORKFLOW §5.4), not a skeleton. Its background is example-architecture.background.md. In a project, the system diagram goes under `## System` in docs/README.md, and a component's Overview shows only its own parts; the example keeps both in one file. -->

## Overview

The auth service signs users in, locks an account after repeated failures, and mails password reset
links. The web client calls it over REST. It reads accounts from the user repository, and sends mail
through the mail service.

```mermaid
flowchart LR
  user[User]
  admin[Administrator]
  mail[Mail service]
  subgraph app [Example app]
    web[Web client] -->|REST| auth[Auth service]
    auth --> users[(User repository)]
  end
  user & admin --> web
  auth -->|reset links| mail
```

### Use cases

```mermaid
flowchart LR
  user[User]
  admin[Administrator]
  mail[Mail service]
  subgraph app [Example app]
    J-1([Sign in])
    J-2([Recover password])
    J-3([Unlock an account])
  end
  user --- J-1 & J-2
  admin --- J-3
  J-2 --- mail
  J-2 -. extends .-> J-1
```

| # | Use case | Actors | Statements |
| :-- | :-- | :-- | :-- |
| J-1 | Sign in | User | |
| J-2 | Recover password | User, Mail service | |
| J-3 | Unlock an account | Administrator | |

### Open findings

None.

## Specification

### Sessions

#### SIGNIN.SESSION-1 · Valid credentials open a session

`POST /sessions` with the email and password of an unlocked account answers `201` with
`{ "token": <string> }`. The token is valid for 12 hours.

- Test: `tests/auth.unit.test.mjs`, `tests/auth.e2e.test.mjs`
- Level: unit, e2e

#### SIGNIN.SESSION-2 · Wrong credentials are indistinguishable

For an unknown email, for a wrong password, and for a locked account, `POST /sessions` answers `401`
with `{ "error": "invalid_credentials" }`.

- Test: `tests/auth.e2e.test.mjs`
- Level: e2e

#### SIGNIN.SESSION-3 · The web client keeps the session

The web client keeps the token in an `HttpOnly`, `Secure` cookie, and sends it with every request
until the token expires.

- Test: `tests/auth.e2e.test.mjs`
- Level: e2e

#### SIGNIN.SESSION-4 · Five failures lock the account

The fifth `401` for one account within 15 minutes locks the account.

- Test: `tests/auth.unit.test.mjs`
- Level: unit

### Recovery

#### SIGNIN.SESSION-5 · A reset link is mailed

`POST /password-resets` with an email answers `202`. When an account has that email, the mail
service receives a reset link for it, valid for 30 minutes.

- Test: unverified (needs the mail service)
- Level: e2e

#### SIGNIN.SESSION-6 · An administrator unlocks an account

`POST /accounts/{id}/unlock` by an administrator answers `204`, and clears the account's failures.

- Test: none yet
- Level: e2e
- State: new (no RFC yet)

## Decisions

Read a decision's reasons before changing a statement it names.

| # | Decision | Statements | |
| :-- | :-- | :-- | :-- |
| D-1 | Wrong credentials get one answer | SESSION-2 | [why](example-architecture.background.md#d-1) |

## Scenarios

### SIGNIN.J-1a · Sign in succeeds

```mermaid
sequenceDiagram
  actor U as User
  participant W as Web client
  participant A as Auth service
  participant R as User repository
  U->>W: email and password
  W->>A: POST /sessions
  A->>R: find the account by email
  R-->>A: the account
  A-->>W: 201 with a session token (SESSION-1)
  W-->>U: signed in, the session kept (SESSION-3)
```

### SIGNIN.J-1b · The credentials are wrong

```mermaid
sequenceDiagram
  actor U as User
  participant W as Web client
  participant A as Auth service
  participant R as User repository
  U->>W: email and password
  W->>A: POST /sessions
  A->>R: find the account by email
  alt no account
    R-->>A: none
  else wrong password
    R-->>A: the account
  end
  A-->>W: 401 invalid_credentials, the same for both (SESSION-2)
  opt fifth failure within 15 minutes
    A->>R: lock the account (SESSION-4)
  end
  W-->>U: "Wrong email or password"
```

### SIGNIN.J-2a · A reset link is mailed

```mermaid
sequenceDiagram
  actor U as User
  participant W as Web client
  participant A as Auth service
  participant M as Mail service
  U->>W: email
  W->>A: POST /password-resets
  A-->>W: 202, whether or not the account exists (SESSION-5)
  opt an account has that email
    A->>M: a link valid for 30 minutes (SESSION-5)
  end
```

### SIGNIN.J-3a · An administrator unlocks an account

SESSION-6. One request and its response: no diagram.
