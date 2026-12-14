# Delivery plan

Build one milestone at a time. [SPEC.md](SPEC.md) contains confirmed rules and open decisions; [ARCHITECTURE.md](ARCHITECTURE.md) proposes implementation. A proposal is not an approved product change.

## Current status

Through 3B1 complete. The 3B2 invitation database slice is complete for current operations. Delivery and UI have a local first pass. Hosted delivery acceptance and real draft-start integration remain open. See the [next bounded task](#next-bounded-task).

**Implementation order for the 2026 NFL season (playoffs concluding in 2027)**

Keep milestone numbers for reference. Verify the invitation database, finish basic invitation delivery and claiming, then build league setup with labeled synthetic players (4), draft transactions (5) and live UI (6). Before accepting the draft, deploy an isolated test environment and complete a mock draft with separate devices and accounts. Check simultaneous picks, cross-league authorization, reconnects, pause/resume and undo. This moves the multiplayer check from 8 ahead of 7. Deployment still needs separate authorization.

After that mock draft, connect game-stat imports to the existing scoring calculator, rosters and standings (7). Finish deployment and recovery checks (8). Keep real provider integration, projections and visual polish deferred through the mock draft.

### Earlier verification

Milestone 1 is complete for this documentation task: the documents capture the supplied rules, distinguish proposals/open choices, preserve the generated Next.js instructions, and bound the next task. Milestone 2A is also complete: pure draft-order and scoring modules plus automated tests are implemented. Milestone 2A performed no database, authentication, UI, realtime, external API, or deployment work. The user reports the foundation migration applied to development. The rollback-only storage script returned PASS on 2026-11-03; The user accepted this storage verification on 2026-11-04; milestone 2B is complete within the verification limits below. Milestone 3A was accepted on 2026-11-06 based on user-reported real delivery/confirmation, persistence across refresh/browser restart, sign-out protection, and Safari-to-Chrome verification; physical cross-device and access-token-expiry refresh checks remain unverified.

Verified on 2026-10-27: existing App Router starter under `src/app/`; Next.js 16.4.3, TypeScript, Tailwind, npm, ESLint; `npm run lint` and `npx tsc --noEmit` pass. Starter loading was reported in the brief, not independently browser-verified here. No production build, deployment, or multiplayer behavior is claimed.

Existing scripts: `npm run dev`, `npm run build`, `npm run start`, `npm run lint`, `npm test`. Tests use Node’s built-in runner with `tsx` and PGlite. Run `npm run test:browser` separately for mocked Playwright coverage. `npx tsc --noEmit` uses the installed TypeScript compiler. Read relevant installed framework docs in `node_modules/next/dist/docs/` before writing code.

## Milestones and exit checks

| # | Scope | Meaningful verification | Status |
| --- | --- | --- | --- |
| 1 | Repository documentation and starter verification | Requirements/proposals/questions separated; framework guidance preserved; lint/typecheck pass; next task explicit. Runtime evidence qualified above. | Complete |
| 2A | Pure snake-draft order and exact-scoring logic with meaningful tests | Test both 10×8 and 12×7 plus independent settings, round reversals, exact scoring and negative yardage. No database integration, authentication, UI, external services, imports, or deployment. | Complete |
| 2B | Database schema, migrations, constraints, and access-policy design | Foundation applied to development; storage constraints and deny-by-default table access verified by the rollback-only script. RPC and account-deletion behavior remain outside this verification. | Complete (accepted 2026-11-04) |
| 3A | Supabase email sign-in and server sessions | Token-hash email confirmation by explicit POST, server-verified account and sign-out, persistent-session and cross-browser manual checks. | Complete (accepted 2026-11-06; limits below) |
| 3B1 | Active-league reads and league overview | Member-scoped column grants/RLS, own-session pages, safe bootstrap, authenticated/JWT-context isolation tests. | Complete (user-verified 2026-11-10) |
| 3B2 | Commissioner invitations and membership claiming | Verified-email atomic claim; capacity/duplicate/cooldown controls; commissioner isolation; new/existing Auth integration; draft-start races and browser regression. | Reservation and delivery SQL verified in development. Real provider and browser acceptance pending. Real start races tracked in 5 |
| 4 | Eligible pool and configuration | Validate season/team/position and individual kickers; verify no duplicate identities, finalized pool/order, logged rerandomizations, independent league settings, and configuration freeze. Review rank source and cutoff authority. | Not started |
| 5 | Authorized atomic draft operations | Race real draft creation/start against invitation issue, resend and claim in both lock orders. Real database concurrency tests: competing picks, stale versions, successful-request retry, payload conflict, commissioner on-behalf permission, pause/resume races, undo/reuse, final-pick undo, cutoff blocking, and durable recovery. Agree cutoff resolution policy before launch. | Not started |
| 6 | Draft UI and synchronization | Multi-user/mobile checks, refresh/restart/reconnect snapshots, stale notification rejection, periodic refresh fallback, pending/uncertain requests, informational presence. No simulated security/persistence/multiplayer presented as complete. | Not started |
| 7 | Synthetic scoring, imports, rosters, standings | Labeled fixture imports; exact category scoring, safe identical/corrected reimports, failed/incomplete/stale imports preserving scores, shared effects across frozen league scoring, audited admin corrections. Check bye/elimination, tie ranks, freshness/data states, provisional → reconciled → finalized and logged reopening. Resolve mapping/import/finalization policy questions first. | Not started |
| 8 | Deployment and multi-user acceptance | Configure services only in authorized follow-up work. Verify preview/local isolation, secrets, domain/hosting, policy and end-to-end multi-user behavior, protected export and successful restore. | Not started |
| 9 | Actual stats provider research/integration | Compare availability, licensing/access, IDs, category completeness, corrections and provenance. Select explicitly; verify real completed-game imports and safe reimports against fixtures. No assumed API or scraping. | Deferred |
| 10 | Current-matchup projections | Research/select model/source; verify bye/eliminated/pending states, saved model/scoring provenance, and separation from actual scores and overall draft ranks. | Deferred; outside MVP |

Milestone 8 demonstrates a fixture-backed application; real-data readiness additionally requires milestone 9. Live stats remain a long-term goal with no implementation milestone yet.

## Milestone 2A verification

On 2026-10-27, `npm test` passes all 37 tests; `npm run lint` and `npx tsc --noEmit` pass. Tests cover 10×8, 12×7, and 10×7 drafts; odd/even rounds and consecutive boundary turns; first/last picks and one manager; invalid inputs and input immutability. Scoring tests cover each category, a synthetic hand-calculated 68.98-point line, exact passing yards, negative yardage/totals, separate turnovers, complete-zero versus missing stats, no bonuses, safe integer arithmetic, and two-decimal formatting.

Public interfaces:

- `getSnakeDraftTurn(managerIds, rounds, overallPick): DraftTurn` and `generateSnakeDraftOrder(managerIds, rounds): DraftTurn[]` in `src/lib/draft-order.ts`. IDs are already ordered and unique; numbering is one-based. `positionInRound` is chronological within the round. Neither function randomizes or mutates inputs.
- `scoreFantasyStats(stats: Readonly<NormalizedStats>): FantasyScore` in `src/lib/scoring.ts` requires all 19 categories and returns category breakdown plus total in integer hundredths. Negative integer yardage is valid; counts must be nonnegative safe integers. Unsafe products or intermediate totals are rejected.
- `formatFantasyPoints(hundredths): string` renders exactly two decimals, including negatives, without floating-point rounding.

Field-goal band assignment (under 40, 40–49, 50+) belongs to normalization; no raw-distance classifier is implemented. Normalizers must keep TD categories disjoint, exclude conversion plays from ordinary stats, and deduplicate source plays. Tests consume normalized synthetic data; they do not detect duplicate provider plays or establish database concurrency, persistence, or authorization correctness. Blocked-kick and unusual recovery-TD classifications remain unresolved.

## Milestone 2B foundation slice

Prepared on 2026-10-28: [20261028000000_league_draft_foundation.sql](../supabase/migrations/20261028000000_league_draft_foundation.sql), with 14 tables for NFL identities/season eligibility, leagues/memberships, exact versioned scoring, draft state/order/pool, soft-reversed picks, successful idempotent requests, and audit history. Composite FKs bind league/draft/season references; partial indexes protect active picks. All new tables enable RLS and revoke ordinary-client privileges, without policies or RPCs. See [ARCHITECTURE.md](ARCHITECTURE.md) for table/constraint details, deferred invariants, deletion behavior, and exact review/apply commands.

Supabase CLI 2.122.0 version/help inspected. Initialized config and generated ignores reviewed; signing-key JSON exclusion added. User reports the repository linked to `playoff-fantasy-dev`; Docker is absent. No hosted schema/credential inspection or migration/database command was run. Config is versionable and unchanged; local link/cache state and secrets remain ignored. No dependencies, UI, authentication flows, commits, or pushes were added.

Verification on 2026-10-28: `npm test` (37 tests), `npm run lint`, `npx tsc --noEmit`, and `git diff --check` pass. Static review checks scoring-column parity, table-by-table RLS/revocations, FK targets, and ignore behavior. At that point the SQL was **unexecuted**, not database-tested; the later execution evidence is recorded below. Pure tests establish no database authorization/concurrency guarantees.

## Milestone 2B storage verification

On 2026-11-03 the user reported migration 20261028000000 applied to `playoff-fantasy-dev`, with dashboard-confirmed RLS on all 14 tables and no `anon`/`authenticated` SELECT privilege. After authorizing direct query execution, the linked CLI query of [foundation-verification.sql](../supabase/tests/foundation-verification.sql) returned `foundation_verification: PASS`, exit status 0. The whole script runs inside `BEGIN ... ROLLBACK`, with generated synthetic fixture UUIDs and no schema or `auth.users` changes.

The script explicitly asserts table/RLS/access defaults, valid storage inserts, cross-league/draft FK rejection, active-pick uniqueness, reversal/reuse, duplicate request rejection, all scoring weights, invalid positions, and original-request preservation. Account detachment is catalog-checked only; behavior testing awaits authorized authentication fixtures. This is storage-constraint evidence, not RPC authorization, turn-order enforcement, concurrency, or retry-implementation evidence. The user accepted the successful development run on 2026-11-04, completing milestone 2B. RPC authorization, turn enforcement, concurrency, retry behavior, and account-deletion behavior are not yet tested.

To rerun in the development SQL Editor, use the entire file as `postgres`, require `foundation_verification = PASS` with no errors and final rollback completion. **After any test failure, run `ROLLBACK;` before other SQL in that session.** Detailed run instructions and limits are in [ARCHITECTURE.md](ARCHITECTURE.md#running-the-foundation-verification).

Existing checks on 2026-11-03: `npm test` (37 tests), `npm run lint`, `npx tsc --noEmit`, and `git diff --check` pass. No dependencies, migrations, commits, or pushes were added/applied during this verification task.

## Milestone 3A implementation and verification

Implemented on 2026-11-05: browser/server Supabase utilities, Next.js 16 session-refresh proxy, `/login` with an email-only local preference, sessionless email-link request action (`shouldCreateUser: false`), token-hash GET/POST confirmation, protected `/account`, and server-action sign-out. Only the configured application origin and `/account` post-login destination are used. No service key, league-table policies, or membership claims are added. Hosted settings, users, SMTP, migrations, and deployments were not changed; no real emails were sent.

[AUTH_SETUP.md](AUTH_SETUP.md) contains exact environment/hosted URL settings, the required custom Magic Link HTML, supported confirmed test-account provisioning, signup disabling, the user-reported Resend SMTP setup, and manual verification steps. The default template is incompatible with this explicit-POST confirmation flow. GET has no third-party assets, uses origin-only `strict-origin` referrer policy, and does not consume the token; POST uses `verifyOtp` without a requesting-browser verifier cookie. Server identity uses `getClaims`/`getUser`; authentication remains separate from membership.

Checks: `npm test` passes 49 tests (37 existing pure tests plus 12 auth tests). New tests use mocked sender/verifier callbacks and synthetic in-memory storage, not real Supabase Auth or browser cookies. `npm run lint`, `npx tsc --noEmit`, and `git diff --check` pass. `npm run build` was attempted: the sandbox could not fetch the scaffold's Google Fonts; a network-enabled retry failed in Turbopack CSS processing because a local process/port bind was denied (`EPERM`). A subsequent production build during confirmation-POST debugging passed in this environment; those initial failures are historical. The production dependency audit reported no vulnerabilities; npm's full installation audit reported moderate development-tool findings, which were not automatically upgraded.

Confirmation POST follow-up: an isolated Chrome fixture reproduced `Origin: null` for a native form under `no-referrer`, and a matching Origin with no referrer path/query under `strict-origin`. Confirmation header/meta/config now agree on `strict-origin`; exact-Origin validation and rejection of null/missing origins remain. Development-only origin/Fetch Metadata/rejection diagnostics and regression tests were added. The full suite now passes 60 tests; lint, typecheck, production build, and diff checks pass. This reproduction used synthetic local forms, not real Auth tokens. The user subsequently confirmed the real manual results below.

User-reported manual verification accepted on 2026-11-06:

- Real email delivery and successful confirmation.
- Session survives page refresh and browser restart.
- Sign-out makes `/account` require sign-in again.
- A link requested in Safari successfully verifies in Chrome.

Milestone 3A is complete with limits: physical cross-device testing and session refresh after access-token expiry remain unverified. One-time/expired-link edge cases and other checklist items are not implied by these reported results. Sanitized diagnostics remain enabled only in development; browser messaging stays generic. Scanner protection reduces accidental consumption but cannot stop scanners that submit forms. Localhost works across browsers on the same computer; physical cross-device testing waits for an authorized deployed HTTPS origin.

## Milestone 3B1 implementation (2026-11-10)

Added [20261110000000_league_membership_reads.sql](../supabase/migrations/20261110000000_league_membership_reads.sql) with column-scoped authenticated SELECT on leagues, safe membership roster fields, and scoring versions. A non-exposed, postgres-owned helper derives identity from `auth.uid()` and checks active membership without recursive RLS. No user UUID/email column or mutation privilege is granted; eleven other tables stay closed. The applied foundation migration is unchanged.

Added server-rendered `/leagues` and `/leagues/[leagueId]` with the existing verified user's client/session, account navigation, generic nonmember not-found, genuine empty state, unavailable states, explicit season/configuration/roster/scoring presentation, and no-store/proxy coverage. No elevated keys, invitations, drafts, creation UI, or imports are used.

Prepared a separate atomic, rerunnable [development bootstrap](../supabase/setup/development-league.sql) with a private confirmed-user UUID placeholder, one named 2026 league (10 slots × 8 rounds), exact scoring, and only that account as commissioner. Prepared [authenticated/JWT-context verification](../supabase/tests/league-membership-reads.sql) requiring three separately provisioned confirmed test accounts. Updated foundation verification checks exact column grants while retaining all storage/closed-table assertions. [LEAGUE_ACCESS.md](LEAGUE_ACCESS.md) explains setup, grants/helper safety, scripts, expected results, and HTTP/browser checks.

Checks on 2026-11-10: `npm test` passes 63 tests; `npm run lint`, `npx tsc --noEmit`, `npm run build`, and `git diff --check` pass. The three new pure tests cover league UUID validation, safe projections, and season/scoring presentation.

User-reported acceptance on 2026-11-10: the read migration was applied to `playoff-fantasy-dev`; `league_membership_reads_verification` and the updated `foundation_verification` both returned PASS; the development bootstrap executed successfully. The commissioner can view the development league and scoring. A separate confirmed account sees no leagues and cannot access the commissioner's league by direct URL. Milestone 3B1 is complete on this evidence. The parenthesized CASE comparison fix is saved in the repository verification script; repository test/bootstrap files retain UUID placeholders.

Database PASS results and browser checks are user-reported, not inferred from mocked tests or rerun during documentation finalization. A separate direct Data API HTTP probe is not claimed. Physical cross-device use, access-token-expiry refresh, and account-deletion behavior remain outside this acceptance. That 3B1 acceptance did not cover the later invitation work.

## Milestone 3B2 design (2026-11-10)

[INVITATIONS.md](INVITATIONS.md) records the recommended flow, official Supabase/Resend references, private storage/RPC boundaries, capacity locking, email-bound atomic claim, independent reservation/delivery states, safe retry limits, and acceptance cases. The recommendation uses Supabase Invite User for new/unconfirmed accounts and a separate Resend notification for confirmed existing accounts, preserving their existing login tokens/sessions. A separate token-hash invitation confirmation preserves scanner protection and strict-origin validation; claiming is another explicit POST. Server-only privileged credentials would require independent commissioner authorization for every dispatch.

At design time, expiry/cooldown/normalization, sending integration and lifecycle/retention choices were proposals. On 2026-11-11 the user authorized seven-day expiry without extension, at least 60-second cooldown, trim/lowercase preserving dots/plus, retained failed/uncertain reservations, and valid claims surviving issuer demotion for the database slice below. The additional Resend integration/key and production retention remain proposals. The design task itself added no code/schema or hosted changes. Existing 3A verification limits remain unchanged.

Implementation sequence: (1) storage and authorized operations; (2) identity/email integration; (3) commissioner/recipient UI; (4) real database and browser verification. Details and required acceptance cases are in [INVITATIONS.md](INVITATIONS.md#bounded-implementation-sequence).

## Milestone 3B2 database implementation (2026-11-11)

Prepared [20261111000000_league_invitations.sql](../supabase/migrations/20261111000000_league_invitations.sql), **unapplied**. Four RLS-enabled private tables hold reservations, original request outcomes, delivery preparation generations and lifecycle audit. Six authenticated RPCs issue, prepare resend, revoke, list commissioner invitations, list recipient offers, and claim. New operations use shared league-first locking, post-lock database time, capacity/expiry/cooldown checks, current role checks, live confirmed Auth email, atomic member-role insertion and payload-bound idempotency. Private table/helper access is revoked; no function can mark delivery accepted. Applied migrations, existing foundation/3B1 checks and public-table grants remain intact. No Auth records, emails, UI, dependencies or hosted application are changed.

Prepared [league-invitations.sql](../supabase/tests/league-invitations.sql) with four provisioned Auth UUID placeholders (A/B/C confirmed, D unconfirmed), synthetic rollback-only application fixtures, authenticated/anon contexts, ACL/role/privacy/lifecycle/claim/FK assertions and explicit PASS. Prepared rollback-only [session A](../supabase/tests/invitation-last-slot-session-a.sql)/[session B](../supabase/tests/invitation-last-slot-session-b.sql) last-slot blocking tests using a privately supplied existing pre-start development league/commissioner. These prove blocking plus single-transaction capacity rejection if passed; they deliberately do not commit a winning reservation. [INVITATIONS.md](INVITATIONS.md#database-interfaces-and-verification) documents exact run order, placeholders, outputs and rollback/error handling.

Local checks: `npm test` passes all 63 existing tests (required IPC access outside the initial sandbox restriction); `npm run lint` and `npx tsc --noEmit` pass. `npm run build` fails because Turbopack's CSS subprocess cannot bind a local port (`EPERM`), including the permission retry. The documented `npm run build -- --webpack` fallback also fails because Google Fonts DNS/network access is unavailable (`ENOTFOUND fonts.googleapis.com`). No source/configuration was changed to bypass those environment limits. Whitespace checks include tracked diffs and each new SQL/document file. These application checks do **not** execute SQL or establish invitation RLS, capacity, authorization, retry, or concurrency correctness. No local PostgreSQL server/client or parser is installed; Docker is absent. Development migration application and all new SQL tests remain pending. Milestone 3B2 is not complete.

## Local 3B2 review (2026-12-13)

The unapplied migration now rejects unrelated callers before taking league-wide locks and gives a consistent denial for unknown and inaccessible leagues. Current authorization is still checked under lock. Added rollback-only tests for error consistency, replaying rejected requests after capacity and cooldown change, and denial while another session holds the lock. SQL execution remains pending.

## Development verification (2026-12-13)

Verified the link to playoff-fantasy-dev. CLI 2.122.0 used the existing login after CLI 3.6.0 could not access it. The dry run identified only 20261111000000_league_invitations.sql. Applied with Vault updates skipped and confirmed all three remote versions matched. Preserve this migration as applied. Use a new migration for any corrections.

Foundation, league membership reads, league invitations and both last-slot sessions returned PASS with successful rollback scripts. Four temporary Auth Admin fixtures (three confirmed and one unconfirmed) were removed and absence verified. The development bootstrap league matched its pre-test checksum. Final counts showed three Auth users, one season, one league, one membership, one scoring version, no drafts and no rows in the four invitation tables. No emails sent.

The earlier two-session rollback test checked outsider denial and commissioner lock timeout (55P03) during a held reservation. It could not show the result after a winner commits.

### Committed contention follow-up (2026-12-13)

The [committed contention runner](INVITATIONS.md#committed-contention-and-retry-verification) passed on playoff-fantasy-dev. PostgreSQL observed blocking between distinct commissioners in both isolated leagues. READ COMMITTED returned capacity_full after the winner committed. REPEATABLE READ produced 40001, left no losing request after rollback and returned capacity_full on a fresh same-key retry. Each league retained exactly one live reservation, one attempt, one audit event and two request outcomes after replays.

Cleanup verified zero scoped fixture rows and removed both temporary confirmed Auth users. Foundation, membership reads and invitation rollback scripts then returned PASS again. Four additional Auth fixtures were removed. Final totals matched the earlier baseline with no temporary users or invitation rows. All 63 application tests, lint and TypeScript passed.

A second development run on 2026-12-13 confirmed both blocking outcomes, pre-replay persistence, unchanged request records and correct winner attribution for the prepared attempt and issued event. Both isolated leagues and their two Auth accounts were removed, including checks by UUID and email. The three rollback suites passed again and their four Auth fixtures were removed. Final counts were three users, one season, one league, one membership, one scoring version, zero drafts and zero rows in each invitation table. The 63 application tests, lint, TypeScript and runner syntax checks passed again.

The database slice is complete within this scope. The paused draft fixture verifies existing state gates only. [Real start races](INVITATIONS.md#future-draft-start-integration) belong to milestone 5. Milestone 3B2 as a whole remains open.

## 3B2 invitation experience (local first pass)

Implemented delivery admission, completion and recovery, server-only Supabase Admin and Resend calls, the dedicated invitation confirmation route, and commissioner and recipient controls. [Delivery migration](../supabase/migrations/20261213000000_invitation_delivery.sql) was applied in the follow-up below. The earlier development checks cover the original reservation migration only.

Local verification on 2026-12-13 passed 70 Node tests, lint, TypeScript and the production build. Two Playwright tests passed in headless Chrome with synthetic Auth, database and provider responses. Coverage includes strict-origin confirmation, same-browser session protection, explicit claim, both notification branches, cooldown, unknown result and explicit resend, revocation and cross-origin rejection. The in-memory SQL checks and browser mocks are separate. No hosted configuration changes, real accounts, email or deployment were used for this pass.

## Hosted delivery SQL follow-up (2026-12-13)

Verified playoff-fantasy-dev and its ref, three matching remote migrations and a dry run listing only 20261213000000_invitation_delivery.sql. Applied it with Vault updates skipped. All four versions matched afterward and the final dry run reported no pending migrations.

Foundation, membership reads, invitations and [delivery](../supabase/tests/invitation-delivery.sql) returned PASS with rollback. Provider outcomes were simulated. Both last-slot sessions passed and the bootstrap league checksum matched. Committed contention passed again with READ COMMITTED capacity_full and REPEATABLE READ 40001 followed by a successful same-key capacity_full retry. Cleanup removed four regression and two concurrency Auth fixtures plus the two temporary leagues. The final counts matched baseline with three Auth users, one season, one league, one membership, one scoring version, zero drafts, zero synthetic leagues or fixture addresses and zero rows across the four private invitation tables.

## Next bounded task

Complete the [development setup and acceptance checklist](AUTH_SETUP.md#invitation-delivery-setup-3b2) under separate authorization. Verify server credentials, dedicated template, real new/unconfirmed/confirmed delivery, existing login continuity, access isolation and failure recovery across browsers. Keep 3B2 open until these pass.

Freeze, cutoff, turn/role checks, retry semantics, and pause/undo synchronization need future authorized transactions (milestone 5). The plan does not itself authorize hosted changes, account creation, email sending, schema application, deployment, commits, or pushes.

## Working boundaries

- Explain focused changes and verification; update documents when accepted decisions change.
- Keep synthetic/demo data visibly separate from production behavior.
- Keep credentials out of Git; use SQL migrations and minimal infrastructure.
- Do not install third-party skills or execute their scripts without review.
- Future tasks are governed by their explicitly authorized scope; milestone descriptions do not authorize external setup or dependency installation by themselves.
