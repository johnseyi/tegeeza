# Performance — slow-network measurements (GEN-006 §4)

Measured on 2026-12-10. Raw data: `docs/evidence/sprint-004/performance-results.json`.
Nothing here is estimated: every figure comes from that file or from the commands below.

## How to reproduce

```bash
pnpm db:start && pnpm db:reset
pnpm build                    # production build (next build)
pnpm perf                     # playwright test -c playwright.perf.config.ts → test-results/perf/results.json
```

- **Server:** `next start` (production mode) on localhost, using the local Supabase stack.
- **Browser:** Chromium through Playwright 1.65.2, Pixel 7 device emulation
  (412×915, DPR 2.625, mobile user agent). One worker, so runs don't compete
  for CPU.
- **Throttling:** Chrome DevTools Protocol `Network.emulateNetworkConditions`
  plus `Emulation.setCPUThrottlingRate`.

| Profile | Added latency | Download | Upload | CPU slowdown |
|---|---|---|---|---|
| `slow-4g` (Lighthouse mobile default) | 150 ms | 1.6 Mbps | 750 kbps | 4× |
| `3g-constrained` | 300 ms | 400 kbps | 400 kbps | 4× |

- **Cold** load: a new browser context with an empty HTTP cache. **Warm** load:
  a second navigation in the same context (static assets cached; HTML is always
  re-rendered because pages are `no-store`/dynamic).
- 3 runs for each page, profile and cache state. The tables show **medians**.
- Metrics:
  - **TTFB:** `responseStart` from Navigation Timing.
  - **LCP:** last `largest-contentful-paint` entry.
  - **Load:** `loadEventEnd`.
  - **Transferred:** sum of CDP `encodedDataLength`.
  - **JS:** transferred `Script` responses, plus decoded script body size.

## Results

| Profile | Page | Cache | TTFB ms | LCP ms | Load ms | Transferred KB | JS transferred KB | JS decoded KB | HTML KB |
|---|---|---|---|---|---|---|---|---|---|
| slow-4g | sign-in (public) | cold | 152 | 508 | 1322 | 173.8 | 163.7 | 512.7 | 4.6 |
| slow-4g | sign-in (public) | warm | 150 | 236 | 254 | 4.6 | 0.0 | 512.7 | 4.6 |
| slow-4g | workspace overview | cold | 151 | 484 | 1311 | 190.3 | 163.2 | 513.3 | 5.9 |
| slow-4g | workspace overview | warm | 150 | 236 | 261 | 21.5 | 0.0 | 513.3 | 5.9 |
| slow-4g | building | cold | 151 | 476 | 1332 | 189.5 | 166.2 | 522.2 | 6.5 |
| slow-4g | building | warm | 150 | 240 | 263 | 17.7 | 0.0 | 522.2 | 6.5 |
| slow-4g | organisation settings | cold | 151 | 512 | 1317 | 192.0 | 164.6 | 515.0 | 12.7 |
| slow-4g | organisation settings | warm | 150 | 248 | 271 | 21.8 | 0.0 | 515.0 | 12.7 |
| 3g-constrained | sign-in (public) | cold | 301 | 1204 | 4364 | 173.9 | 163.7 | 512.7 | 4.6 |
| 3g-constrained | sign-in (public) | warm | 301 | 428 | 436 | 4.6 | 0.0 | 512.7 | 4.6 |
| 3g-constrained | workspace overview | cold | 301 | 1204 | 4333 | 190.3 | 163.2 | 513.3 | 5.9 |
| 3g-constrained | workspace overview | warm | 300 | 424 | 449 | 21.5 | 0.0 | 513.3 | 5.9 |
| 3g-constrained | building | cold | 301 | 1228 | 4417 | 189.5 | 166.2 | 522.2 | 6.5 |
| 3g-constrained | building | warm | 300 | 432 | 454 | 17.7 | 0.0 | 522.2 | 6.5 |
| 3g-constrained | organisation settings | cold | 301 | 1180 | 4356 | 192.0 | 164.6 | 515.0 | 12.7 |
| 3g-constrained | organisation settings | warm | 300 | 400 | 572 | 21.8 | 0.0 | 515.0 | 12.7 |

The table is from the second run. An earlier run the same day was within a few
milliseconds on every metric (e.g. slow-4g sign-in cold LCP 516 vs 508 ms).

### Interactions (3 runs each)

| Profile | Sign-in submit → workspace rendered | Settings save → success announced | Key press → next frame |
|---|---|---|---|
| slow-4g | 880 / 852 / 864 ms | 361 / 357 / 353 ms | 2 / 2 / 2 ms |
| 3g-constrained | 1854 / 1853 / 1857 ms | 987 / 986 / 982 ms | 1 / 3 / 1 ms |

Sign-in includes the server action, Supabase Auth, the redirect and rendering
the workspace (several round trips). "Key press → next frame" is the delay from
a dispatched input event to the next animation frame. It is a proxy for
main-thread responsiveness, **not** a full INP measurement.

### Per-request CSP nonce and dynamic rendering (server time, no throttling)

40 sequential requests after 5 warm-ups, measured with `curl` `time_starttransfer`
against `next start` on localhost:

| Request | What runs | Median | p90 |
|---|---|---|---|
| `/sign-in` | proxy (nonce, CSP, session check) + dynamic render | 2.7 ms | 3.8 ms |
| `/api/health` | route handler only (no proxy, no render) | 1.0 ms | 1.3 ms |
| static JS chunk | file serving | 0.8 ms | 1.0 ms |

## Findings

- **TTFB equals the injected network latency** on every page (≈150 / ≈300 ms).
  The server-side cost of per-request rendering with the nonce CSP is about
  **2 ms locally**, invisible next to mobile round trips.
- **First visit cost is JavaScript:** about 164 KB transferred (513 KB decoded)
  of framework and app JS on every page. HTML is 4.6–12.7 KB. On `3g-constrained`
  a cold load completes in about 4.4 s, but LCP comes at about 1.2 s because the
  server-rendered HTML paints before the JS finishes.
- **Warm visits** transfer 5–22 KB (HTML plus RSC data). LCP is about 240 ms
  (slow-4g) or about 420 ms (3g).
- The settings page HTML (12.7 KB) is the largest because it embeds the full
  IANA time-zone list. That's acceptable, and it could become a search field
  later.
- **Guest reporting shell:** not built yet (M2 public intake awaits the DEC-004
  review), so **not measured**. Budget proposal for it: ≤ 100 KB transferred on
  first load and LCP ≤ 2.5 s on `3g-constrained`. It will be measured with the
  same harness before release.

## Limitations

- Localhost server on a fast development machine (Apple silicon). Production
  adds TLS, real network paths, hosting cold starts and the database round trip
  to a remote Postgres. A 4× CPU slowdown only approximates a mid-range phone.
- CDP throttling applies latency per request and doesn't model packet loss,
  radio wake-up or congestion.
- 3 runs per cell is enough to show consistency here (runs are within a few
  ms), not to give statistical confidence intervals.
- No comparison with a statically rendered build. The nonce cost is shown as
  server time per request instead (table above).

## Sprint 005 — guest reporting interface (GEN-007 §14)

Same harness and profiles (`pnpm perf`, production build, Pixel 7 emulation,
3 runs, medians). Raw data: `docs/evidence/sprint-005/performance-results.json`.

| Profile | Page | Cache | TTFB ms | LCP ms | Load ms | Transferred KB | JS transferred KB | JS decoded KB | HTML KB |
|---|---|---|---|---|---|---|---|---|---|
| slow-4g | guest report form | cold | 151 | 540 | 1363 | 181.9 | 170.2 | 531.3 | 5.8 |
| slow-4g | guest report form | warm | 150 | 180 | 260 | 5.8 | 0.0 | 531.3 | 5.8 |
| 3g-constrained | guest report form | cold | 301 | 1380 | 4514 | 181.9 | 170.2 | 531.3 | 5.8 |
| 3g-constrained | guest report form | warm | 300 | 392 | 457 | 5.8 | 0.0 | 531.3 | 5.8 |

Submission response time: press **Send report** until the confirmation is
visible (includes rate limiting, the database transaction and rendering):

| Profile | Text only (3 runs) | With one photo (3 runs) |
|---|---|---|
| slow-4g (750 kbps up) | 244 / 225 / 242 ms | 13.5 / 13.5 / 13.0 s |
| 3g-constrained (400 kbps up) | 837 / 831 / 862 ms | 24.6 / 24.7 / 24.7 s |

- The photo was a **worst case**: 2400×1800 Gaussian noise, 2.36 MB, about
  1.28 MB after the browser's 2048 px / q0.82 downscale. Noise barely
  compresses. The time matches upload bandwidth (1.28 MB ÷ 750 kbps ≈ 13.7 s;
  ÷ 400 kbps ≈ 25.6 s), so it is **upload-bound**, not server-bound. Real
  phone photos usually compress far better, but this hasn't been measured with
  real photos.
- Interaction responsiveness (key press → next frame): 1–3 ms on both profiles.

**Session guard cost (DEC-038):** `guard.check_request()` takes 7.7 µs per
call against an empty function's 1.3 µs, so it adds about **6.5 µs of database
time per Data API request** (20,000 calls, local).

### Budgets (proposed) and results

| Budget | Target | Result |
|---|---|---|
| Guest form LCP, cold, 3g-constrained | ≤ 2.5 s | **Met** (1.38 s) |
| Guest form first-load transfer | ≤ 100 KB | **Missed** (182 KB; 170 KB is framework/React JavaScript) |
| Text submission, 3g-constrained | ≤ 2 s | **Met** (≈ 0.85 s) |
| Photo submission, 3g-constrained | ≤ 30 s for one photo (worst case) | Met (24.7 s) but slow; real photos expected smaller |

**The 100 KB budget is not met.** The App Router ships its React runtime on
every page. Options for a decision (Sprint 006):

- (a) accept about 180 KB (LCP is fine because the HTML paints first);
- (b) serve the guest form as server-rendered HTML with a plain form POST and
  minimal script (about 10 KB), moving the review step to the server;
- (c) lazy-load the photo-compression code.

(b) is the only option that meets the budget.

## Sprint 006 — re-measurement and M3 (GEN-008 §3)

Same harness (`pnpm perf`), run 2026-12-11 after the M3 work. Raw data:
`docs/evidence/sprint-006/performance-results.json`.

| Page, cold | slow-4g LCP / load | 3g LCP / load | Transferred | JS transferred |
|---|---|---|---|---|
| guest report form | 528 / 1381 ms | 1384 / 4609 ms | 187.2 KB | 175.0 KB |
| sign-in | 560 / 1385 ms | 1408 / 4573 ms | 184.2 KB | 173.2 KB |
| workspace overview | 552 / 1369 ms | 1388 / 4569 ms | 201.8 KB | 173.6 KB |
| building | 568 / 1395 ms | 1416 / 4691 ms | 217.1 / 210.9 KB | 178.8 KB |

- JavaScript grew by about 5 KB on every page against Sprint 005. The shared client
  bundle includes the whole message catalogue, and M3 added many strings. Splitting
  the catalogue is a recommended optimisation (docs/GUEST_PERFORMANCE_OPTIONS.md).
- Guest submission times are unchanged (text ≈ 240 / 850 ms; one worst-case photo
  13–13.5 s / ≈ 24.7 s).
- **The 100 KB guest target is still missed.** See docs/GUEST_PERFORMANCE_OPTIONS.md
  for the A/B comparison and the measurable acceptance criteria.
- The new M3 pages (inbox, ticket, technician) weren't added to the harness. They're
  staff pages, they share the same runtime, and their HTML is bounded by paging (25
  rows).

## Sprint 007 — lightweight guest page and catalogue split (GEN-009 §3)

Measured with the same harness. The full comparison table is in
docs/GUEST_PERFORMANCE_OPTIONS.md §4, and the raw data in
`docs/evidence/sprint-007/performance-results.json`.

- **Current guest page:** 173.8 KB transferred (161.6 KB JS) after the catalogue split,
  down from 187.2 KB.
- **Lightweight guest page:** **6.5 KB** (2.0 KB JS). **The 100 KB budget is met.**
- **Sign-in:** 169.6 KB (from 184.2 KB) because of the same split.
- **Harness changes:**
  - DOMContentLoaded is now recorded;
  - results are written after each test, so a failure no longer discards earlier
    samples (that happened once this sprint, and the run was repeated);
  - perf output lives in its own folder.

### Inbox query plans (GEN-009 §13) — measured, no index added

Method:

- 20,000 synthetic tickets in one organisation (5 buildings × 20 spaces), inside a
  rolled-back transaction;
- `EXPLAIN ANALYZE` run **as a signed-in organisation admin** (`authenticated` role with
  claims), so row-level security is in the plan.

| Query | Plan | Execution |
|---|---|---|
| Default inbox page (open, newest activity, 26 rows) | Index scan on `tickets_inbox_idx` (organisation, last_activity_at), stops after 27 rows | **4.7 ms** |
| Search `%water leak%` | Sequential scan of the organisation's tickets, RLS evaluated per row, then sort | **813 ms** |

- **No index was added.** The default page is already indexed.
- Search uses a leading-wildcard `LIKE` over a text built from joined tables (ticket,
  building, floor, space), which no B-tree index can serve.
- **Proposed (needs approval):** a stored `search_text` column on `tickets`, maintained
  by trigger (including location names), with a **trigram GIN index**. This needs the
  PostgreSQL `pg_trgm` extension (bundled with PostgreSQL and available on Supabase), a
  new database dependency.
- **Until then:** search stays acceptable for small organisations (well under 1 s at
  20k tickets on this machine) and is bounded to 26 rows (TD-INBOX-SEARCH).

## Sprint 008 — inbox search with pg_trgm (GEN-010 §8)

Method: `scripts/bench/inbox-search.sql` inserts 20 000 synthetic tickets in **one
rolled-back transaction**, then times each query with `EXPLAIN (ANALYZE, BUFFERS)` as an
authenticated org admin. Raw output: `docs/evidence/sprint-008/inbox-search-before.txt` and
`inbox-search-after.txt`. Local stack, Apple silicon, warm cache. These are not hosted numbers.

| Query (20k tickets) | Before (view, no index) | After (`inbox_search` + trigram) |
|---|---|---|
| Q1 default page (no search) | 4.5 ms | ≈ 5 ms (view path, unchanged) |
| Q2 text search | 803 ms | **5.3 ms** |
| Q3 search + status filter | 814 ms | **2.1 ms** |
| Q4 search in one building, page 2 | 165 ms | **3.7 ms** |
| Q5 search with no match | ~800 ms | **3.7 ms** |

**Finding:** the trigram index alone did **not** help through the RLS-protected view (still
~800–900 ms). `LIKE` isn't leakproof, so PostgreSQL evaluates the row-security policy on
every row before the search predicate. Searching therefore goes through a definer function
that applies the same building authorisation explicitly (DEC-057). The target was < 150 ms:
met with a wide margin.

**Write overhead:** inserting 20k tickets took 324 ms before and 777–884 ms after (two runs),
about 0.02–0.03 ms more per ticket, because of the search-text trigger and GIN maintenance.
The trigram index is 6.6 MB at 20k tickets (`tickets_pkey`: 824 kB). Renaming a location
updates its tickets' search text, which is bounded by that location's tickets.
Classic guest submissions after this change matched Sprint 007: 226–243 ms without a photo
and 13.0–13.5 s with a 1.8 MB photo on slow-4g (Sprint 007: 13.0–13.5 s); 24.6 s on 3g.

### Sprint 008 finding — intermittent lightweight-page photo stall (open)

In the full `pnpm perf` run, **2 of 6 lightweight-page photo submissions stalled**:
- 3g run 1 took 290 s, and the ticket was stored about 4.8 min after the submit;
- slow-4g run 2 never reached the server (no ticket) and failed the 120 s wait.

The other lite photo submissions took 12.9 s and 24.2 s, the same as the classic page. A
rerun of only the lite tests passed 12 of 12 (photo: 12.9 s and 24.2 s). The classic page,
which sends with `fetch`, never stalled. The lite page uses a native form POST under CDP
network throttling.

Since the server reads the body before any work except the code lookup, the stall is in the
upload or its delivery to the handler. **The cause is not established:** it may be a
throttling artifact or a real issue.

Related resilience gap found in review: after the first submit, the lite page's
double-submit guard blocks every further submit on that page. An occupant whose upload
stalls can only recover by reloading. Proposed fix (not applied): release the guard after
about 20 s, or when the page becomes visible again.

Evidence: `docs/evidence/sprint-008/performance-results-full-run.json` and
`performance-results-lite-rerun.json`. Tracked as **TD-LITE-UPLOAD-STALL**. The next step is
real-device tests on Kampala networks (PILOT_READINESS B18).

## GEN-011 — upload recovery re-measured (`pnpm perf`, 8/8 passed)

Raw data: `docs/evidence/sprint-008/performance-results-gen011.json`.

| | slow-4g | 3g-constrained |
|---|---|---|
| Lite text-only submission | 229–248 ms | 839–854 ms |
| Lite submission with a 1.8 MB photo | 12.96–12.97 s (3/3) | 24.57–24.59 s (3/3) |
| Lite page, cold load | 8.9 KB transferred (3.9 KB JS), LCP ≈ 0.4 s | — |

All 6 photo submissions completed normally with the new background sending path; the Sprint
008 stall (2/6) did not recur. One clean run doesn't prove the cause is gone: real-device tests
remain required (TD-LITE-UPLOAD-STALL). Page weight rose from 6.5 KB to 8.9 KB (the recovery
script), well inside the 100 KB budget.

## GEN-013 — after the redesign (`pnpm perf`, 8/8 passed)

Raw data: `docs/evidence/gen013/performance-results.json`.

| | slow-4g | 3g-constrained |
|---|---|---|
| Lite page, cold | 9.5 KB (3.8 KB JS), LCP 0.42 s | LCP 0.84 s |
| Lite text-only submission | 243–247 ms | 853–859 ms |
| Lite submission with a 1.8 MB photo | 12.95–12.97 s (3/3) | 24.58–24.59 s (3/3) |
| Workspace overview, cold | 190.5 KB, LCP 0.60 s | LCP 1.56 s |
| Sign-in to workspace | 858 ms | 1857 ms |

The guest page grew by 0.6 KB (CSS for the new tiles and colours); no fonts, images or scripts
were added. Worst cumulative layout shift in the 9-width responsive sweep: 0.028.

## GEN-013 revision — Polaris-style console with Inter (`pnpm perf`, 8/8 passed)

Raw data: `docs/evidence/gen013/performance-results-revision.json`. Lite page 12.6 KB (3.8 KB
JS), LCP 0.42 s / 0.84 s; staff overview 246.3 KB cold with LCP 0.74 s on slow-4g (Inter adds
47 KB once); client JavaScript unchanged at about 159 KB; submission times unchanged. Details:
docs/design/GEN013_UIUX.md §13.


## GEN-013C: sorting within inbox search (20,000 tickets)

Method: `scripts/bench/inbox-search.sql` (same rolled-back 20k-ticket fixture as Sprint 008,
now with varied priorities set after the timed insert), run under the local-stack lock as an
authenticated org admin. `EXPLAIN ANALYZE` execution time of `public.inbox_search`, local stack,
warm cache, single run on 2026-12-13. Not hosted numbers.

| Search | activity | newest | priority |
|---|---|---|---|
| "number 12" (~111 matches), first page | 5.5 ms | 5.5 ms | 5.5 ms |
| "synthetic" (all 20,000 match), page 2 (sort worst case) | 15.7 ms | 15.7 ms | 16.0 ms |
| "water leak" + open statuses | 3.6 ms | 3.6 ms | 3.6 ms |

Unchanged searches in the same run: F2 4.8 ms, F3 4.1 ms, F4 4.1 ms, F5 3.5 ms. Target 150 ms:
met for every sort; no index was added.

**Separate finding (not caused by this change):** in the same run the non-search view path
(Q1, default inbox page through `ticket_inbox` with RLS) took 774 ms, and 888 ms with the
unmodified committed script, against 4.5 ms recorded in Sprint 008. The plan evaluates
`can_access_building` per ticket row (bitmap heap scan per building, 13,334 rows sorted).
Needs investigation before pilot volumes.

## GEN-014: default inbox regression, investigated and corrected (20,000 tickets)

Method: `scripts/bench/inbox-search.sql` (one rolled-back transaction; 20,000 tickets, 6,667 active
assignments, one user per role, every inbox table analyzed). `EXPLAIN (ANALYZE, BUFFERS)` execution
time, local stack, Apple silicon, three full runs on 2026-12-13 (after the correction below). "After reset" = the first run after
`pnpm db:reset` with only `tickets` analyzed (the old script's condition). Not hosted numbers.

**Comparability findings**

- No schema or policy change touched the view or ticket policies between Sprint 008 and GEN-013C
  (only `occupant_time_zone`, `incident_bulk_acknowledge` and `inbox_search_sort`). The only
  benchmark change was the 20,000-row priority update.
- `ANALYZE` updates `pg_class.reltuples/relpages` in place, so statistics **survive the rollback**:
  each run planned from whatever earlier runs or autovacuum left. After a reset the small tables
  (buildings, floors, spaces, assignments) had no statistics, the planner chose a bitmap scan and a
  full sort, and every one of the 13,334 open rows paid about four `can_access_building` calls
  (tickets, buildings, floors, spaces policies): 0.56–0.87 s. With all tables analyzed the same
  admin page took 5–13 ms (ordered index scan, stops after 27 rows), which is the Sprint 008 plan.
- Independently of statistics, anything that cannot stop early was always slow: home-page counts
  0.92–1.38 s, newest/priority sorts 1.3 s, "unassigned" 1.5 s, technician inbox 0.8 s. The old
  benchmark had no assignments and only an admin, so it did not show this.

**Root cause:** row-security predicates whose arguments come from the row run once per row.
**Fix (DEC-068, migration `20261213120000_inbox_rls_access_sets.sql`):** the same questions are
asked once per query (hashed sub-plans), authorisation unchanged (pgTAP equivalence per role).

| Query (20k tickets) | Before, analyzed | Before, after reset | **After**, analyzed (3 runs) | **After**, after reset |
|---|---|---|---|---|
| Admin default page (D1) | 5–13 ms | 591–605 ms | **1.1–1.6 ms** | 20–21 ms |
| Admin page 2 / all statuses / building+urgent | 5–14 ms | 559–973 ms | **1.2–1.5 ms** | 19–29 ms |
| Admin sort newest / priority | 1,329–1,369 ms | 1,349–1,451 ms | **41–45 ms** | 23–24 ms |
| Admin unassigned filter | 1,456–1,546 ms | 2,083 ms | **43–47 ms** | 59 ms |
| Admin home count (open) | 1,295–1,378 ms | 1,298 ms | **27–29 ms** | 20 ms |
| Manager of 1 of 5 buildings: default page | 11–13 ms | 375–383 ms | **1.4–1.6 ms** | 37–38 ms |
| Manager: sorts / unassigned / count | 915–976 ms | 1,153–1,318 ms | **10–13 ms** | 40–47 ms |
| Technician (empty view, unchanged) | 788–902 ms | 0.3–1,144 ms | **0.4–9.8 ms** | 3.4–43 ms |
| Tenant rep / other organisation (0 rows) | 805–1,296 ms | 796–816 ms | **4.2–4.7 ms** | 4.0–4.4 ms |
| Search (inbox_search) S1–S9, F2–F6 | 3.5–16 ms | 3.4–13.8 ms | **1.2–20 ms** | 3.3–14.5 ms |

"After reset" columns were run back to back from the same post-reset state (original predicates
restored in the transaction, then the new ones). Target (< 150 ms) met for every query and role.

**Statistics hazard (not RLS):** in one post-reset run autovacuum had already set
`ticket_assignments.reltuples = 0` while the transaction held 6,667 assignments; the planner then
nested-looped over all assignments per ticket (89 million join comparisons, about 4.4 s for admin
counts and sorts) although every row-security predicate cost microseconds. Real tables are
analyzed by autovacuum after committed inserts, and the benchmark now analyzes every inbox table.

**Write paths (same runs; before = original predicates restored in the transaction):**
acknowledge 50 tickets 28–75 ms (before 49–62 ms; one 75 ms outlier, the other runs 28 ms); assign
50 33–50 ms (48–49 ms); incident create with 20 / publish / acknowledge 8.7–10.0 / 3.7–3.8 /
13.0–13.6 ms (32–46 / 3.2–3.4 / 12.4–12.5 ms); 20 guest intake submissions 8.1–9.4 ms
(6.0–6.5 ms). Intake is a definer function, so row security is not evaluated; the first batch in a
session is consistently about 2 ms slower (warm-up order). No material regression.

**Correctness note:** a first version of the helper listed every building of an admin's
organisation. A STABLE function sees the statement's starting snapshot, so a building created by
`insert … returning` was hidden from its own statement (E2E "create a building" failed twice). The
shipped helpers never read the table being filtered (admin arm = organisation membership, as in
`can_access_building`), and the equivalence test now covers same-statement inserts.

**Optional (not done):** an index `(organization_id, last_activity_at desc, id desc)` would remove
the incremental sort; not needed for the target (BACKLOG TD-INBOX-INDEX).

## GEN-014 — acceptance runs after the RLS access-set change

- `pnpm perf`: one run had 7/8 (the classic JavaScript form's 1.8 MB photo submission on
  3g-constrained showed its "couldn't reach the server" recovery message after 6 minutes, the
  known intermittent upload stall, TD-LITE-UPLOAD-STALL); the immediate rerun alone was 8/8.
  Lite page 13.0 KB (3.8 KB JS), LCP 0.41 to 0.42 s / 0.85 s; submissions unchanged (lite text
  244 to 264 / 858 to 875 ms; photo 12.97 to 12.98 / 24.60 to 24.62 s). Raw data:
  `docs/evidence/gen013/performance-results-gen014.json`.
- Independent security review of DEC-068 and the publication key fix: no confirmed defects;
  two low items fixed (the equivalence test now asserts its reference queries bypass RLS; the
  publication function checks the event type before reading stored data). pgTAP 823/823.

### Comparable and non-comparable inbox measurements (GEN-015)

The reported "874 ms before, 1.6 ms after" is **not** a controlled like-for-like comparison:
874 ms was measured right after a database reset with no planner statistics, while 1.6 ms is the
analysed state. The controlled comparisons are the paired columns in the DEC-068 table: with
statistics, admin default page 5–13 ms before vs 1.1–1.6 ms after; after a reset, 591–605 ms vs
20–21 ms; and queries that cannot stop at the first page (counts, newest/priority sorts,
unassigned filter, technicians) about 0.8–2.1 s before vs under 60 ms after in both states. One
later run hit a 4.4 s plan after automatic statistics briefly recorded 0 rows for
`ticket_assignments`: a statistics artefact, kept open in BACKLOG.

