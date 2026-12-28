# QR lifecycle review — reprinting without invalidating signs (GEN-008 §5)

Status (2026-12-11): **DEC-050 approved (GEN-009 §4) and implemented in Sprint 007** —
pending review. Sections 1–4 are the original analysis; §6–§8 describe the
implementation, the migration of existing signs and the updated threat model.

## 1. The problem

Today a reporting code is a 256-bit `loc_` token. Only its SHA-256 hash is stored
(DEC-021/045). The raw value exists once, in the browser that created it. So:

- a lost or damaged sign can't be **reprinted**. The only option is to issue a new code,
  which **rotates** the space: every other copy of the old sign stops working at once;
- a building that puts the same code at two doors (for example a door sign and a
  reception copy) has to reprint both whenever either is replaced.

That's acceptable for demos. GEN-008 asks for a better long-term customer experience.

## 2. What the location code actually protects

A location code is **printed on a wall**. Anyone who passes the sign can photograph it,
so it isn't a secret from the public. What it does grant:

- resolving **one** location's public label and categories (no tenant, no tickets);
- **submitting** a report there, subject to rate limits, idempotency and the abuse
  controls (DEC-022/026).

It grants **no read access** to any ticket, contact detail or tenant. Tracking tokens
(`trk_`) are different. They *are* secret, because each one reads a specific ticket's
status and public updates.

So hash-only storage of location codes protects against one scenario: someone who has
**read the database** learns every location code and can submit spam reports to any
location. That attacker could already read the tickets themselves, which is far more
sensitive.

## 3. Options

| | A. Status quo (hash only, reprint = rotate) | B. Several active codes per space (hash only) | C. Retrievable public location identifier | D. Encrypted recoverable token |
|---|---|---|---|---|
| Reprint the *same* sign | No | No (a new, additional code) | **Yes** | Yes |
| Replace one sign without breaking others | No | **Yes** | Yes (rotate only when needed) | Yes |
| Storage change | None | Small (lift the one-active-code rule; label per code) | New column (plaintext identifier), purpose-limited read function | Ciphertext column + key management |
| Database leak exposes | Nothing usable | Nothing usable | Every location code (spam risk, no data) | Nothing, unless the key also leaks |
| Key management | None | None | None | **Yes** (rotation, KMS, backup of keys) |
| Randomness / abuse controls | Unchanged | Unchanged | Unchanged (≥ 128 bits; same rate limits) | Unchanged |
| Revoke / rotate | Yes | Yes, per code | Yes | Yes |
| Operational complexity | Lowest | Low (more codes to manage) | Low | Highest |
| Fits "tracking tokens stay secret" | Yes | Yes | Yes (only `loc_` changes; `trk_` stays hash-only) | Yes |

Also considered and rejected:

- **Deterministic tokens** (HMAC of the space id): they can't be revoked without changing
  the key for every location.
- **Short tokens:** GEN-007 forbids shortening.

## 4. Recommendation

**Option C, scoped strictly to location codes** (proposed DEC-050):

- **Identifier:** a `loc_` identifier keeps ≥ 128 random bits. It's stored retrievably,
  readable only by admins and the building's managers, through one SECURITY DEFINER
  function (like reporter contact today), and never through table grants.
- **Lifecycle:** **reprint** re-renders the same sign; **rotate** stays available, with
  its warning, for a sign that was abused or replaced.
- **What it can do:** the identifier is purpose-specific. It resolves one public location
  and accepts reports there, nothing else. The existing rate limits, idempotency and abuse
  controls apply unchanged.
- **Tracking tokens stay hash-only** and unrecoverable.
- **Migration:** existing hashed codes keep working until rotated (dual lookup during the
  transition). No sign in the field breaks.

**Interim, if C isn't approved:** Option B, several labelled active codes per space. It
keeps hash-only storage and removes the "one replacement breaks every copy" problem.

**Why not D:** it gives the same customer experience as C but adds a key-management
system to protect a value that's printed on walls.

## 5. QR verification beyond macOS

The encoder is verified by decoding 135 generated codes (versions 1–10, ECC M/Q) with
Apple CoreImage (`scripts/verify-qr.ts`). That check is macOS-only, so it can't run in
Linux CI. To make it portable, one of these needs approval (**nothing installed**):

| Candidate (dev dependency only) | Licence | Notes |
|---|---|---|
| `jsqr` | Apache-2.0 | Pure JS, no dependencies, decodes from RGBA pixels (works with our own SVG → raster via `sharp`). Appears unmaintained since about 2021 (to verify). |
| `@zxing/library` | Apache-2.0 | JavaScript port of ZXing; larger. |
| `zxing-wasm` | MIT | Current ZXing C++ via WebAssembly; most faithful to phone decoders; ships a WASM binary. |

Recommendation: `zxing-wasm` as a **dev dependency** used only by `verify-qr`, keeping
CoreImage as a second decoder on macOS. Pending your approval. The licences and maintenance notes
above are from memory and **not yet verified**; they'll be checked against the registry and the
version pinned exactly before any install.

## 6. Implementation (Sprint 007)

Migration `20261211150000_dec050_reprintable_location_codes.sql`:

- **Storage:** `location_tokens.public_code` holds the `loc_` code (256 random bits,
  format-checked). A trigger verifies `sha256(public_code) = token_hash` on insert, so
  the stored code always matches the hash guests are looked up by.
- **No direct read:** the column has **no select grant**. The only read path is
  `location_code_for_print(token_id)`. It locks the row, requires organisation admin or
  the building's manager, returns the code only while it's **active**, and appends a
  `reprinted` event. **No function lists codes**, so there's nothing to enumerate.
- **Audit:** `location_code_events` records `issued`, `reprinted`, `rotated` and
  `revoked`, with the actor and time. It's append-only, readable by the building's
  managers, and **never contains the code or its hash**.
- **Revocation and rotation erase the code** (`public_code := null`). A dead code isn't
  retained. Rotation is still deliberate (warning plus confirmation) and makes every
  printed copy stop working.
- **Guest lookups are unchanged:** guests are still looked up by hash, so rate limits,
  idempotency and abuse controls are unchanged.
- **Tracking credentials keep the private model:** `tracking_tokens` has no retrievable
  form (asserted by pgTAP).
- **UI:** the space page offers **Reprint this sign**, which shows the same code, so
  existing copies keep working. A legacy code shows an explanation and the Replace
  option.

Tests (`supabase/tests/90_dec050_location_codes.test.sql`, 29 assertions):

- authorised reprinting;
- two reprints give the same code;
- printed copies keep resolving;
- retrieval refused for another building's manager, technicians, another organisation,
  unknown ids and anonymous callers;
- mismatched, malformed or shortened codes refused;
- no select or update on the column;
- rotation (old code erased and unusable, new code works, event `rotated`);
- revocation (event `revoked`);
- audit append-only and without codes;
- legacy codes can't be recovered;
- tracking tokens hash-only.

## 7. Migration of existing signs (hash-only codes)

**Codes issued before Sprint 007 cannot be recovered.** Only their SHA-256 hash was ever
stored, and a hash can't be turned back into the code. Nothing in the system pretends
otherwise.

- **They keep working:** existing signs keep working unchanged. Nothing is migrated
  automatically, and no sign breaks.
- **What the space page shows:** "This sign was created before reprinting was available,
  so its code can't be shown again."
- **To make a space reprintable,** a manager **replaces** the code deliberately:
  1. Confirm the replacement warning. The **current printed sign stops working
     immediately**.
  2. Print the new sign at once (it can now be reprinted any time).
  3. Physically replace every copy of the old sign. Until a copy is replaced, scanning
     it shows the neutral "This reporting code isn't active" page.
- **Suggested rollout:** replace codes space by space when someone is on site to swap
  the sign, not all at once from the office.

## 8. Updated threat model (location codes vs tracking links)

| Asset | Before | After DEC-050 | Mitigation |
|---|---|---|---|
| Printed location code | Public by nature (on a wall) | Same | Grants only "show this location's label and categories" and "submit a report here"; rate limits per location, source and organisation; revocable/rotatable |
| Database read by an attacker | Hashes only, so no usable codes | **Active location codes readable** | Impact: spam reports to known locations, no data access. Same rate limits; revoke or rotate per space; codes for revoked tokens are erased. Tickets, contacts and tenants (far more sensitive) are exposed by such a breach anyway. |
| Insider with manager access | Could replace codes (rotation) | Can also **retrieve** active codes of their own buildings | Building-scoped function; every retrieval is attributed in `location_code_events`; no bulk listing |
| Enumeration of other locations | Not possible | Not possible | Retrieval needs a token id (only visible to the building's managers) and passes an access check; unknown ids reveal nothing |
| Tracking link (`trk_`) | Private bearer credential, hash-only | **Unchanged** | Never retrievable; cookie exchange; expiry 30 days after closure; revocable |

## 9. Cross-platform QR decoder — exact proposal (NOT installed)

To run `verify-qr` outside macOS (for example in Linux CI), as a **dev dependency only**.
The registry metadata below was read on 2026-12-11:

| | Proposed | Alternative |
|---|---|---|
| Package | `zxing-wasm` | `jsqr` |
| Version (exact pin) | **3.1.8** (published 2026-11-24; the newer 3.1.9 was published 2026-12-11 and is too new to pin) | 1.4.0 (published 2021-04-24; the last release) |
| Licence | MIT | Apache-2.0 |
| Integrity | `sha512-FpxLK7/lfZrlnmqoRUZd+4qpVlYabsuPx6tRxzN7V/E9IwijQ1dOJSlJGHoA2Yc62hkdvzDD8+qjRPGUx+5j+g==` | `sha512-dxLob7q65Xg2DvstYkRpkYtmKm2sPJ9oFhrhmudT1dZvNFFTlroai3AWSpLey/w5vMcLBXRgOJsbXpdN9HzU/A==` |
| Install scripts | none (no pre/post/install hooks) | none |
| Dependencies | `@types/emscripten` (type definitions only) | none |
| Size | ≈ 3.5 MB unpacked (includes a WebAssembly build of ZXing-C++) | ≈ 280 KB |
| Maintenance | Active (72 releases since 2023) | Unmaintained since 2021 |
| Fidelity | ZXing-C++, the decoder family used by many phone scanners | Independent JavaScript decoder |
| Compatibility | Claims Node support via WebAssembly; **to verify on Node 24** at install | Pure JavaScript; to verify |
| Security review | Dev-only; runs on generated test images; no network access; WASM from a pinned integrity hash. Review the tarball contents before first use. | Same; smaller surface, but unmaintained |

**Recommendation:** `zxing-wasm@3.1.8` as a dev dependency used only by
`scripts/verify-qr.ts`, alongside CoreImage on macOS. **Awaiting your approval; nothing
is installed.**

## 10. Cross-platform decoder — implemented (Sprint 008, DEC-059)

`zxing-wasm@3.1.8` is installed as an exact-pinned dev dependency after the checks in DEC-059.
`scripts/lib/qr-zxing.ts` loads the WebAssembly from `node_modules` and refuses network
access.

- `pnpm verify:qr:cross` passes 131/131 with exact text equality. It covers versions 1–10 at
  ECC M and Q, payloads up to each level's capacity, `/r` and `/g` reporting URLs at A6-sign
  (40 mm @ 300 dpi), sticker (25 mm) and phone-screen sizes, and blurred, lower-contrast
  "printed" variants.
- `tests/e2e/qr.spec.ts` decodes the QR **as rendered in the browser** for the first and the
  rotated code. It then checks that the rotated and revoked codes return 404 on both `/r`
  and `/g`.
- `pnpm verify:qr` (CoreImage, macOS) remains as an independent second decoder.
- **Still required before the pilot:** print a real sign and scan it with several phones
  under building lighting (PILOT_READINESS B19).
