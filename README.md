# Tegeeza

[![ci](https://github.com/johnseyi/tegeeza/actions/workflows/ci.yml/badge.svg)](https://github.com/johnseyi/tegeeza/actions/workflows/ci.yml)

Multi-tenant building operations platform. Occupants scan a QR sign to report a maintenance problem without an app or an account. Managers triage and assign the work, technicians record the fix, and the person who reported it confirms the result.

![A report going from the sign on the wall to the manager, the technician and back to the person who reported it](docs/images/demo.gif)

![Request inbox with search, filters, priority, status and assignee](docs/images/request-inbox.png)

*All screenshots use synthetic data.*

## What it does

| Area | Capability |
|---|---|
| Reporting | Each space has a printable QR sign. The report page is about 13 KB, works without JavaScript, and accepts photos. |
| Tracking | The reporter gets a private link showing status, updates and a "Yes, it's fixed" or "Still a problem" response. |
| Triage | Inbox with full-text search, filters, priority, assignment, internal notes and updates that the occupant can see. |
| Shared incidents | Several reports of one fault are grouped. One published update reaches every linked report. |
| Field work | Technicians get a phone-sized work list. Managers can record progress for contractors who have no account or smartphone. |
| Administration | Organisations, buildings, floors, spaces, tenant companies, occupancy history, staff roles and building-level access. |
| Notifications | Transactional outbox with leases, retries and backoff. Sends to a local mail catcher in development. |

![Occupant report, occupant tracking and technician views on a phone](docs/images/mobile-flow.png)

## Architecture

```mermaid
flowchart LR
  O[Occupant phone] -->|QR code| P[Public report and tracking routes]
  S[Managers and technicians] -->|session cookie| W[Workspace pages and server actions]
  P -->|intake_gateway login<br/>EXECUTE on named functions only| DB[(PostgreSQL 17)]
  W -->|authenticated role<br/>row-level security| DB
  DB -->|trigger, same transaction| Q[Notification outbox]
  N[Notification worker] -->|notify_gateway login| Q
  N --> M[Email provider]
```

Next.js serves both sides. Supabase supplies PostgreSQL, authentication and private file storage. The browser never talks to Supabase directly.

### Engineering decisions

- **Tenant isolation lives in the database.** Row-level security is enabled and forced on every tenant-owned table, with separate policies per command and role. Composite foreign keys stop rows from pointing across organisations.
- **Guests have no table access.** Public routes use a separate database login that can only execute a short list of intake functions. The service-role key is not used by the app.
- **Tokens are single-purpose.** Location and tracking tokens carry 256 bits of randomness and a type prefix, and tracking tokens are stored only as SHA-256 hashes. Tracking links keep the token in the URL fragment, so it does not reach server logs or referrer headers.
- **Submissions are idempotent.** Sending the same report twice returns the original reference. Rate limits are counted inside the same transaction.
- **History is append-only.** Corrections are recorded as retractions, not edits.
- **Scripts need a nonce.** The content security policy uses a fresh nonce for each request and does not allow inline scripts.
- **Search respects permissions.** Inbox search uses a trigram index, and a database test checks that it returns the same rows as the access policies.

![Shared incident with three linked reports and its activity log](docs/images/shared-incident.png)

![Building page with floors and spaces](docs/images/building.png)

## Tech stack

Next.js 16 (App Router), React 19, TypeScript 6 in strict mode, Tailwind CSS 4, Zod 4, Supabase, PostgreSQL 17, Vitest 5, Playwright, pgTAP, pnpm 11, Node.js 24.

## Run it locally

You need Node.js 24, pnpm 11.9 and a running Docker engine. Everything runs on your machine with synthetic data.

```bash
pnpm install --frozen-lockfile
pnpm db:start                    # local Supabase stack
pnpm db:reset                    # migrations and synthetic seed
node scripts/demo.ts setup       # demo organisation, building and staff
pnpm dev:guest                   # http://localhost:3000 with QR reporting on
```

Demo staff receive a "choose your password" email in the local mail catcher at http://127.0.0.1:54324. No passwords are printed. `.env.example` lists the optional settings, and the defaults work locally.

## Tests

| Command | Covers |
|---|---|
| `pnpm check` | Types, lint, formatting and unit tests |
| `pnpm db:test` | pgTAP suite: isolation, privileges, lifecycle, search equivalence |
| `pnpm test:integration` | Authorisation, intake, incidents and notifications through the API |
| `pnpm test:e2e` | Playwright on desktop and Pixel 7, including accessibility checks and reflow at 320 px |
| `pnpm perf` | Page weight and timing on throttled 3G and slow 4G |

CI runs the first four on every push to `main` and on every pull request, against a temporary local stack.

On an emulated Pixel 7 with slow 4G, the report page reaches largest contentful paint in about 0.42 s, compared with 0.54 s and 182 KB for the earlier React version. The method and its limits are in [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Project layout

```
src/app/            routes: workspace (o/[org]), report (r), tracking (t), APIs
src/lib/            intake, notifications, QR, security headers, Supabase clients
supabase/           migrations, seed and pgTAP tests
scripts/            demo data, staff accounts, notification worker, QR verification
tests/              unit, integration, end-to-end and performance
docs/               design system, accessibility, performance, QR lifecycle
```

## Status

Working software that has been tested locally with synthetic data. It is not a hosted service. Accessibility is covered by automated checks only and has not been certified. Some code comments cite internal decision numbers (`DEC-…`) whose records are not part of this repository.

## Licence

Copyright © 2026 John Oluwaseyi. All rights reserved. The source is published for viewing and evaluation. Third-party components keep their own licences, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
