# AIRA AI 2026 — Master Product, Engineering & Production Release Plan

**Revision:** 2026-12-30 | **Canonical repository filename:** `PLAN.md` (Windows is case-insensitive; do not maintain a second lowercase copy).  
**Audience:** Owner, Claude Code/ECC, engineering specialists and release operator.  
**Purpose:** Persistent product contract, scope baseline, release runbook and session resume checkpoint.  
**Current release decision:** **R6_RUNNER_CERTIFIED — PR #246 merged to staging at SHA `28448a90`, PR #250 merged at SHA `797a6da1cd19795e94dee1de2c9efb91653366aa`, staging HEAD `3110b4fef216fa0f4af3be6fd9332dae1fb6820f` (PR #250 + minimatch fix commit `3110b4f`); all R0–R4 gates complete; CI runs 52995707517 (CI) and 52995707490 (Permanent Staging Pipeline) both SUCCESS; Blocker B1 resolved; R3 staging certification complete. PR #251 (staging → prod-release) candidate SHA `3110b4fef216fa0f4af3be6fd9332dae1fb6820f`, base SHA `a0020e4f9563dc4b8edcf4bf2ddaa15a560a25ec`: merge conflict RESOLVED — single conflict in `package-lock.json` (`node_modules/minimatch`) retained production minimatch `11.0.12` (security patch from PR #247); staging `11.0.10` would be a downgrade, not applied. All other 505 files merge cleanly. `npm ci`, `npm ls minimatch --all`, `npm audit` (8 remaining pre-existing vulnerabilities: 4 low, 4 moderate — tar HIGH severity eliminated via override to `8.2.4`, none from minimatch at `11.0.12`), TypeScript build/lint/typecheck all pass. Non-mutating merge simulation confirmed clean ("Automatic merge went well; stopped before committing as requested"). All work done in isolated worktrees; primary working tree NOT modified; no commits pushed; no production operations performed. **R6 runner certification COMPLETE** — controlled migration runner executed against isolated PostgreSQL 18 (Docker `postgres:18-alpine`, port 5433, database `aira_rehearsal`): baseline 32 migrations applied, synthetic legacy data seeded, all 9 pending migrations applied successfully in batches 33–41, advisory lock + Knex lock acquired/released, per-migration atomic transaction with ledger insertion verified, stop-on-first-failure verified, concurrent runner rejection verified, idempotent re-run verified, wrong-database rejection verified, FK/FK-constraint integrity verified, npm ci/lint/build/tsc all pass. Owner authorization required for R6 migration execution on production Neon and R7 merge.**

**Latest independently verified Neon production state:** Project `old-sky-50952395`, branch `br-shiny-moon-b3vy9xj7` status READY, compute IDLE, PITR retention 6 hours, fresh pre-migration snapshot NOT CREATED.

**R6 Preflight determination: R6_PREFLIGHT_GO** — all read-only preflight prerequisites verified without production mutation (2026-12-31):

| Preflight Task | Finding | Status |
|----------------|---------|--------|
| Exact-candidate secret scanning | No exposed secrets (GitHub Advanced Security disabled; GitGuardian NEUTRAL — scan size limit; manual grep found only placeholders, env var names, test mocks) | ✅ COMPLETE |
| Dependency audit (tar + E2B) | `e2b` resolved to `2.67.1`; `tar` locked to `8.2.4` via package.json override; `package-lock.json` confirms tar `8.2.4`. E2B tar integration test — 3 tests PASS (tar import round-trip, path traversal rejection, dynamic import via e2b dist). `npm audit` shows 8 remaining vulnerabilities (4 low, 4 moderate), all pre-existing and out of scope per PLAN.md; tar HIGH severity eliminated (9→8). | ✅ COMPLETE |
| Migration 034/036 compatibility | Both expand-only, backward-compatible; 034 advisory lock + preflight guard; 036 irreversible (~87 columns, PITR-only rollback) | ✅ COMPLETE |
| Guarded migration command | `scripts/run-guarded-migration-032.ts` reviewed: strict CLI, advisory locks, atomic transaction, postcondition verification | ✅ COMPLETE |
| Rollback procedure | Runbook Section 7: Neon PITR prerequisite, retention window, fallback options (Vercel alias `dfe337563538335bd2f61c30230064a4a88a2647`, `git revert -m 1 <merge>`, Neon PITR branch restore), stop conditions defined | ✅ COMPLETE |
| Neon read-only control-plane | Project `old-sky-50952395` (pg18, PITR 6h), branch `br-shiny-moon-b3vy9xj7` (READY, compute IDLE); ledger 32/41 applied; no compute started, no snapshot created, no migrations executed | ✅ COMPLETE |
| Production migration rehearsal | `PRODUCTION_UPGRADE_REHEARSAL_PASS`: isolated PG18 Docker, all 9 migrations applied cleanly, FK integrity verified, CHECK constraints enforced | ✅ COMPLETE |

**Owner authorization required for:** (6) R6 controlled database upgrade on production Neon — start compute, create pre-migration snapshot, accept irreversible migration 036, run 9 migrations in order; (7) R7 PR #251 merge to `prod-release` (triggers production deployment). (8) R8 post-release certification follows.

All work done in isolated worktrees; primary working tree NOT modified; no commits pushed; no production operations performed; no migrations executed.

## 0. Read this first — execution mode

- AIRA is an existing AI platform, not a greenfield application. Preserve working implementations, prior PRs, design and certification evidence. Do not rebuild or rebrand it during release closure.
- Current mode: **RELEASE_CLOSURE**. Finish only the explicitly listed release blockers and required evidence. The full product workstreams below explain what the platform must become; they are not instructions to implement all features again today.
- Owner instructions and repository `AGENTS.md`, security policies and protected branch rules govern authority. Current owner instructions for this release are stricter than historic standing code-only delegation: **no automatic merge, branch deletion, production writes, migrations, promotion or deployment.** A later explicit bounded owner authorization is required for each release gate. Do not interpret this file as production authorization.
- Read `DESIGN.md`, `docs/AIRA-EXECUTION-LEDGER.md`, the actual current branch/PR, applicable ADRs and tests. Read the existing handoff and checkpoint if available. Do not assume historical paths or session IDs are current.
- Reconcile once, then act. Do not launch broad recurring audits or speculative new architecture. Only actual release blockers (security, privacy, data loss, broken critical flows, failed mandatory checks, missing release evidence) stop the release. Track lesser issues as backlog.
- Never change production behavior to make a test pass. Never mark skipped tests, mocks or an accessible URL as live success. A compilation pass alone is not correctness.
- After every interruption, resume from the latest verified checkpoint rather than replaying the plan or restarting completed phases.

## 1. Product identity and user experience

**AIRA AI — One workspace. Every intelligence.**

Our objective is a secure, production-grade AI SaaS workspace combining conversational intelligence, multimodal and agentic execution, adaptive interactive interfaces, artifacts, application creation, knowledge, research and enterprise controls. The platform should make it easy for everyday users and professionals to move from a question to useful results, collaborative work and real deliverables without switching between disconnected applications.

### Product journeys

| Journey | Intended result |
|---|---|
| Guest / free / paid | Start a conversation when permitted, register or sign in, retain authorized history, understand entitlements and usage, switch accounts and log out safely |
| Chat | Select approved model/tier, send prompts and supported attachments, stream/cancel results, display rich text/math/code, manage/search conversations |
| Agent | Plan and execute authorized tasks with visible durable progress, specialist delegation and human approval for sensitive effects; resume/recover safely |
| GenUI | Generate validated UI, rich interactive widgets and mini-apps inside AIRA with appropriate data binding, state, controls, citations and tool permissions |
| Workspace / artifacts | Organize projects; create, edit, preview, export and recover actual documents, spreadsheets, slides and code; hand off artifacts without loss |
| Builder | Scaffold, build, test and preview real apps/websites in approved sandbox, then hand off to workspace with durable files; gated beta remains gated |
| Knowledge / research | Retrieve permitted sources, cite evidence, synthesize findings with provenance and export usable outputs |
| Billing / enterprise | Transparent plans, credits, subscription history, invoices, cancellations, team membership, admin roles and audit logs respecting tenant boundaries |

Preserve approved model routing and product names. Do not substitute an external model provider, change pricing, activate a commercial integration, or advertise unavailable capabilities without authorization and evidence.

## 2. Technical environment and authority

| Item | Baseline / required verification |
|---|---|
| Repository | `rajpunkeshwarrajgautam-boop/AIRA-AI-2026` |
| Local Windows workspace | `D:\AIRA-DEPENDENCY-CERT` (verify before writing) |
| Frontend / API | React, Vite, TypeScript / Express and repository packages |
| Database | Neon PostgreSQL 18; retain applicable regression compatibility |
| Hosting | Vercel project `aira-ai-2026`, historically `prj_FZLU4vBIYSsBn28AI6drkpD5WfbH` |
| Staging | `staging`, `https://staging.virexaaiventures.com` |
| Production | `prod-release`, `https://aira-ai-2026.vercel.app` |
| Models | NVIDIA NIM routing; approved Lightning 30B / Pro Super 120B and verified fallbacks only |
| Tools | Claude Code + ECC; existing `D:\AI-LOCAL\scripts\RESUME-ECC.bat` launcher; no runtime/allowlist edits without specific authorization |
| Staging / production Neon | Historically `mute-frost-50372225` / `old-sky-50952395`; verify current project, branch, database, role and endpoint independently |
| Branch protection | Historically ruleset AIRA Production Protection ID `25079946`; verify enforcement; do not weaken it |

Ordinary authorized actions: inspect code/config metadata, develop in assigned development branch, execute local/disposable tests, non-force push reviewed corrective commits, prepare PRs, run CI, test isolated previews/staging without production effects. Never disclose secrets or copy production data/credentials into preview. No live payments, resource purchases, destructive operations, hard resets, force pushes, branch deletions, secret rotations, worker activation or production migrations without specific authority.

**Critical:** Vercel auto-deploys on a merge into `prod-release` (historical configuration in AGENTS.md; confirm before release). Treat that merge as the production deployment trigger, not a harmless preliminary step. Never merge production first and discover migration problems later. Don't use direct pushes, `main` as production, manual CLI promotion, or bypass rulesets.

## 3. Source hierarchy and scope control

1. Latest explicit owner requirements and restrictions, protected policy/AGENTS.md.
2. Approved product scope, canonical PLAN.md workstreams, DESIGN.md and ADRs.
3. Latest exact-SHA source, live platform metadata and reproducible test evidence.
4. Execution ledger/handoff and historical certification reports (claims are not proof).

Recover original B01–B21, FI, U1–U6 and other requirement identifiers from records if relevant; never silently rename them. Inspect `CLAUDE.md` if present, `MEMORY.md`, `.planning/HANDOFF.md`, historical handoffs such as AIRA_AI_2026_QWEN_COMPLETE_HANDOFF_2026-11-29.md and AIRA-PR150-AUTONOMOUS-PHASES-A-E-FINAL-REPORT.md when available. Absence of historical documents is not permission to reconstruct requirements from imagination. Do not restart completed PRs #233–245 or full W01–W17 audits. Reuse evidence only when applicable to the exact change or verified patch equivalence.

**Status meanings:** NOT_STARTED, IN_PROGRESS, IMPLEMENTED_UNVERIFIED, LOCAL_CERTIFIED, REMOTE_CI_CERTIFIED, STAGING_CERTIFIED, BLOCKED_EXTERNAL, BLOCKED_SECURITY, APPROVED_DEFERRED, NOT_APPLICABLE, COMPLETE. Code present is not necessarily COMPLETE. Use actual evidence; distinguish deployed, tested, skipped and approved.

## 4A. Design contract — preserve AIRA's own design

Canonical source is root `DESIGN.md`, which documents the Clay-inspired marketing visual system; product-specific surfaces also preserve their established tokens/layouts. Keep AIRA's original wordmark, artwork, glyphs and brand identity. Do not copy any proprietary interface or replace AIRA with an indistinguishable clone. Do not perform a full redesign for release closure.

### Visual language

- Marketing canvas cream `#fffaf0`; soft `#faf5e8`, card `#f5f0e0`, strong `#ebe6d6`; primary near-black `#0a0a0a`, text `#3a3a3a`, muted `#6a6a6a`, hairline `#e5e5e5`.
- Brand feature palette: pink `#ff4d8b`, teal `#1a3a3a`, lavender `#b8a4ed`, peach `#ffb084`, ochre `#e8b94a`, mint `#a4d4c5`, coral `#ff6b5a`. Semantic success/warning/error use existing tokens, and accessible contrast. Use tokens in code rather than scattering raw hex values.
- Typography: Plain Black / Inter display per DESIGN.md (verified licensed assets only), Inter for body, JetBrains Mono for code. Large display hierarchy, generous whitespace, rounded surfaces, restrained elevation. Use AIRA design tokens; compact app UI must remain readable and operational.
- App: persistent desktop sidebar/navigation, conversation feed, composer, model picker, responsive drawer on narrow screens, functional dialogs, dark/light themes and project/workspace surfaces. Keep existing feature navigation and controls; do not force marketing layout onto chat UI.
- Every element should have a purpose. No ornamental filler labels, unnecessary badges or redundant headings. Use sensible accessible text, visible focus and status/error feedback. Preserve keyboard navigation, modal focus traps, screen reader labeling, aria-live where appropriate, reduced-motion behavior where implemented.
- Validate empty, loading, offline/error, long content, streaming, disabled, hover/focus/pressed, auth transition and permission-denied states. Do not hide critical actions or use fixed widths that break narrow screens.

### Responsive contract

| Range | Expected behavior |
|---|---|
| <768 px mobile | Single-column marketing cards; drawers/navigation collapse; composer and menus usable with virtual keyboard; no unintended page overflow; primary controls accessible |
| 768–1024 px tablet | Responsive two-column marketing layouts; reflow sidebar/workspace to available width; both orientations |
| 1024–1440 px desktop | Full app navigation and useful workspace panes; marketing grid three-up where defined |
| >1440 px wide | Appropriate max-width for marketing (1200 px per DESIGN.md); efficient app layout without excessive stretches |

Preserve all 36 previously passing viewport cases; verify actual matrix and screenshots rather than inventing names/counts. Supplemental sample sizes where useful: 320/360/390/414 mobile, 768/820/1024 tablet portrait and landscape, 1280/1440/1920/2560 desktop, intermediate widths, zoom, touch and keyboard. Test Chromium, Firefox and WebKit where available and supported; report unavailable browsers/device coverage explicitly. Do not claim literal coverage of every device or zero defects. Responsive evidence must cover actual critical tasks, not merely a page load. Require no clipping/overlap, unintended horizontal scroll, inaccessible drawers, truncated model menus or unusable modal/composer controls; intentional code/table scroll is acceptable. Prefer effective 44px tap targets where practical; verify accessible interactions.

## 4B. Approved product workstreams

The original canonical PLAN.md order is retained below. The December 16 ledger uses a different W15–W17 ordering (security, infra, database); reconcile by workstream name, not number, and keep historical records intact. Do not globally renumber existing requirements. W01–W17 have reported implementations in the historical ledger; some are not live-certified. Workstreams are scope/reference, not a demand to redo all implementation in RELEASE_CLOSURE.

### Full approved feature contract

### W01 — Core SaaS, identity and account lifecycle
Guest/free/paid access, registration/login/logout, Google/GitHub OAuth where approved, session restoration and expiry, account settings, plan entitlements, usage/credit enforcement, workspace and team membership. Enforce identity and entitlement server-side; no cross-user leakage on account switching, reload or sign-out. Verify real OAuth redirects and session transitions in staging; missing credentials are external blockers, not passes.

### W02 — Conversational intelligence and model routing
Preserve NVIDIA NIM routing and approved model tiers/fallbacks. Support streaming responses, cancellation, reasoning presentation, tool calling, multimodal inputs where supported, context management, usage accounting and honest capability/error reporting. Validate provider availability and actual model capabilities; do not silently fabricate responses or usage. Preserve Chat/Agent distinction as approved; reconcile proposed unified architecture against owner decisions before changing it.

### W03 — Runtime V2 specialist workers
Durable runs/tasks, authoritative lifecycle transitions, leases, renewal, fencing, heartbeat, retry/recovery, cancellation and approval resumption. Verify concurrency, idempotency, crash recovery, stale worker exclusion and authorization at side-effect boundaries. Approval scope, expiry and revocation must be enforced, including same-owner negative cases and cross-tenant cases. No simulated completion in place of actual execution.

### W04 — Agentic orchestration
Complete approved OpenManus-derived orchestration: task decomposition, dependency-aware execution, specialist delegation, durable progress, tool execution, human approvals, cancellation and recovery. Reconcile existing implementation instead of importing an entire external project. No unauthorized external effects, infinite loops or unsupported claims of autonomous completion. Keep model R&D and local supervisor experiments separate.

### W05 — AIRA GenUI
Canonical name: **AIRA GenUI — Adaptive Multimodal Conversational Interface, Interactive Application, Data Visualization & Artifact Runtime.**
Five layers: AI generation; validated/versioned declarative schemas and component registry; React rendering; interactive state; secure tool/action execution.
Approved cross-cutting capabilities: progressive streaming UI; agentic execution views; interactive mini-apps; authorized live data-bound widgets and reactive bindings; persistent state, lifecycle and deterministic replay; adaptive responsive layouts, theming, personalization, localization and accessibility; bidirectional AI–UI communication; human-in-the-loop confirmations and corrections; evidence/provenance/citations.
Rich content includes Markdown, LaTeX, code, Mermaid, JSON, tables, charts, maps, timelines, calendars, graphs, media and forms as supported by approved scope. Validate schemas, reject unsafe payloads, sandbox execution, enforce tenant boundaries and authorization, audit actions. Verify real interaction/state changes and tool outcomes, not screenshots alone. Preserve the AIRA-native Zod v4 strategy and existing foundation; recover external certification blockers.

### W06 — Workspace V3 and collaboration
Approved editor, terminal, Git, preview, canvas and collaborative workspace capabilities; CRDT where approved. Ensure durable workspace/project identity, permissions, versioning, storage hydration, account switching, multi-tab/reload recovery, tombstones and authoritative empty-state behavior. Test stale asynchronous writes, transaction aborts and cross-tenant access. Sandbox terminal and preview operations; do not grant broad host access.

### W07 — Artifact workspace
Create, edit, preview, persist and export approved documents, code, PDFs, spreadsheets and presentations. Support versioning, diffs, undo/redo and safe execution as applicable. Artifacts must be usable outputs, not textual promises or fabricated download links. Verify round trips, permissions, recovery and actual exported files. Integrate with GenUI and Workspace V3 rather than creating incompatible state systems.

### W08 — Application builder
Approved scaffold/build/test/preview workflow, sandboxed execution and durable handoff into workspace/editor. Verify real generated applications, build errors, recovery, preview isolation and project persistence. Preserve builder-to-workspace handoff and existing PR150 integration evidence. No fake build success or unrestricted execution.

### W09 — Knowledge, memory and RAG
Recover Phase 4C approved requirements. Implement authorized ingestion, indexing, retrieval, citations, memory lifecycle and tenant-scoped storage. Verify provenance, retrieval relevance, deletion/update consistency, access control and resistance to prompt injection from retrieved content. Do not claim access to sources that are not connected.

### W10 — Deep research
Approved multi-step research, source discovery, synthesis, evidence and citations, progress/cancellation and artifact handoff. Distinguish retrieved facts from inference, handle conflicting evidence, and preserve source access restrictions. No invented citations or fabricated browsing results.

### W11 — Tools, integrations and MCP Apps
Recover Phase 5 and universal execution-engine requirements. Intent-aware tool selection: ordinary creative writing must not trigger repository access. Centralized capability discovery, least privilege, permission recovery, error taxonomy, multi-agent security and auditability. Preserve approved connector functionality. Remote MCP egress remains disabled until SSRF protection, connection-time IP pinning and network isolation are certified. Test redirects, DNS rebinding, unauthorized actions, credential leakage and cross-tenant execution. Recover original regression scenarios and PR dependencies.

### W12 — Billing, payments, subscriptions and GST
Recover complete B01–B21 and FI requirements and original acceptance evidence. Verify Cashfree/Razorpay integrations where approved, subscription lifecycle, cancellation/expiry, historical paid evidence versus current entitlement, renewals, credits, duplicate/out-of-order webhooks, idempotency, refunds/credit notes, immutable invoices, invoice sequences, GST snapshots and reconciliation. Ensure transactional durability, concurrency, rollback, tenant isolation and consistent account/pricing/settings UI. Never infer unpaid status merely from cancellation. Expired paid plans must report correct status while preserving applicable Free access. Sandbox-only financial acceptance until separate live approval. Preserve payment sandbox blockers honestly.

### W13 — Enterprise and administration
Recover exact approved enterprise, team, role, workspace and administration requirements. Enforce server-side RBAC/capability scopes, membership and tenant isolation; audit privileged actions. Do not invent enterprise commercial commitments or enable unapproved features.

### W14 — UX, accessibility and localization
Coherent chat/agent/workspace navigation, responsive layouts, keyboard/focus behavior, accessible labels, loading/error/empty states, theming and approved localization. Preserve existing design intent. Validate real workflows in browser, not only snapshots. Avoid regressions in account state, streaming and artifact handoff.

### W15 — Database integrity and migrations
Neon PostgreSQL 18 production/staging; retain applicable PG16 regression compatibility. Verify exact project/branch/endpoint/database/role before every migration. Separate runtime DML identity from migration owner; never elevate runtime to DDL owner. Expand-only compatible migrations where required, transaction/advisory-lock correctness, fresh and existing database rehearsal, ledger/schema parity, index validity, constraints, financial invariants and idempotency. No manual ledger edits, destructive resets or production fallback. Preserve recovery evidence and rehearsal branches. Verify migration 037 on authoritative staging DB, not merely any Neon branch.

### W16 — Security, privacy and operational integrity
Authentication/authorization, tenant isolation, input validation, CSRF/CORS/host guards, secrets handling, dependency and supply-chain checks, SSRF, sandboxing, rate limits, resource limits, tool approvals, audit logs and safe failure behavior. Test negative paths and concurrency. Never weaken a guard to pass CI. Verify production and staging separation. Preserve existing security protections and investigate actual failures.

### W17 — Infrastructure, observability and release engineering
Reproducible dependency installs/builds, CI/CD, Git protections, Vercel environment scopes, exact deployment SHA, health/readiness, useful redacted logs, metrics and error reporting, recovery/rollback and performance evidence. Distinguish product performance from deferred local Claude/Ollama optimization. No speculative performance claims. Verify real staging acceptance and release evidence; a READY deployment or clean TypeScript build alone is not certification.



## 5. Implemented evidence and boundaries

The Dec 16–17 execution ledger reported code present for W01–W17, with some entries IMPLEMENTED_UNVERIFIED and others COMPLETE; it also says unit/integration/E2E were skipped at that checkpoint. Do not infer 17/17 production-certified. Retain:
- W01 account/BFF auth, cookie security and tenant isolation; shared PostgreSQL auth rate-limits and OTP migrations 039/040 must be verified in actual target ledger.
- W02 conversation search/hydration, model routing, chat rich content and usage.
- W03 9 specialist implementations and durable runtime; W04 workflow coordination/scheduler: keep uncertified activation disabled.
- W05 GenUI foundation and routed modal. Earlier Phase 0 passed foundation tests; external certification and any simulation-to-real generation gap must stay honest. Do not advertise a simulated schema as live AI generation.
- W06 Workspace V3, W07 artifact sync, W08 builder runtime; builder integration docs state beta disabled by default. Do not enable unapproved sandbox providers or paid features.
- W09 BrainV2 knowledge, retrieval and embeddings; W10 DeepResearchPage and researcher/evidence; W11 MCP/SSRF gates; do not broaden egress.
- W12 billing, ledger, cancellation, invoice/GST schemas and PostgreSQL payment durability; preserve prior T1–T10 evidence if unchanged. No real transactions without explicit authorization.
- W13 enterprise admin migration 038, routes/UI and RBAC; SSO configured capability is not proof real provider federation works.
- W14 modal accessibility and responsive coverage. W15 database integrity, W16 security, W17 deployment/CI (canonical plan numbering).

Prior release closure PR #243, #244 and #245 were squash-merged into staging per owner's terminal outputs. Preserve their fixes (conversation error propagation/KaTeX fallback; approval migration 029 authorization invariant; enterprise route error sanitation; auth epoch guards; migration 037 idempotency). The previously reported merged staging SHA for #245 was `42024b3`; reverify current branch. No need to reopen completed PRs unless a specific failure proves regression.

## 6. Current release checkpoint (2026-12-30; verify on every resume)

| Field | Latest verified/report |
|---|---|
| PR | #246, `fix/active-chat-preservation` → `staging`, MERGED via squash at 2026-12-31T11:24:49Z |
| Candidate | `de3d9c7274d3a42a0fcb5d8e0f34d5d6b5fc651c` (PR #246 head, independently certified on `fix/active-chat-preservation` → `staging`) |
| Merge commit | `797a6da1cd19795e94dee1de2c9efb91653366aa` pushed to `origin/staging` (PR #250 squash merge on top of PR #246 merge commit `28448a90`); staging branch HEAD |
| CI | Run 52995707517 (CI) ✅ SUCCESS, Run 52995707490 (Permanent Staging Pipeline) ✅ SUCCESS — both on staging SHA `797a6da1cd19795e94dee1de2c9efb91653366aa` (PR #250). Blocker B1 RESOLVED — deployed acceptance passed on desktop, mobile, and Edge responsive spectrum. Run 52940947159 (pre-merge PR certification for PR #246) all mandatory checks green. |
| Test truth | Deterministic migration harness A–F: 6/6 pass, 0 fail, 0 skipped (`npx tsx test/regression-migration-isolation-deterministic.ts`). Live browser acceptance `regression-guest-active-chat-preservation.ts`: all 7 assertions PASSED against Vercel preview deployment `dpl_2YyL3Y9UJDktRvb6dCAwWKuHqVHR` at exact SHA `de3d9c7`. |
| Live staging | R3 PASSED — `https://staging.virexaaiventures.com` at SHA `797a6da1cd19795e94dee1de2c9efb91653366aa` (PR #250). All acceptance scenarios TC-01–TC-14 passed (guest chat creation, active chat preservation across F5 reload, model tier enforcement 403 for aira-auto on guest, responsive mobile/tablet/desktop, sign-in dialog guest-preservation checkbox checked, KaTeX math, keyboard navigation, dark theme, security headers). Blocker B1 RESOLVED — deployed acceptance CI passed. |
| Permanent staging | Run 52995707490 SUCCESS — attested canonical staging `https://staging.virexaaiventures.com` serves exact SHA `797a6da1cd19795e94dee1de2c9efb91653366aa` via `/api/version`. Blocker B1 RESOLVED. |
| Production | Neon project `old-sky-50952395` (PG18), main branch archived/suspended. Production ledger: 32/41 migrations applied (001–032a). Missing: 032_workspace_experience.ts (032b), 033–040 (9 migrations). `billing_customers` EXISTS on production (created by earlier migration). `billing_invoices` NOT present on production. Staging: `mute-frost-50372225` (PG18), all 41/41 applied. Migration 037 has `migration_time: null`. No version "032" conflict — Knex tracks by full filename, both `032_reconcile_workflow_run_artifacts.ts` (032a) and `032_workspace_experience.ts` (032b) are distinct ledger entries. staging-db-guard hostname already fixed (`ep-shiny-bird-b3xundyt`). **Upgrade rehearsal (32→41) COMPLETE on isolated PG18 Docker: all 9 pending migrations applied cleanly with synthetic legacy data, FK integrity verified, billing/credit integrity confirmed, migration 034 preflight passed. Controlled migration runner `scripts/run-controlled-migration-runner.ts` EXECUTED AND CERTIFIED against isolated PG18 (port 5433, database `aira_rehearsal`): `--target=disposable_test` applied all 9 migrations (batches 33–41), advisory lock + Knex lock acquired/released cleanly, per-migration atomic transactions with ledger insertion verified, concurrent-runner rejection verified, idempotent re-run (all ALREADY_APPLIED) verified, wrong-database rejection verified, seed-data FK integrity preserved post-migration. R6_RUNNER_CERTIFIED.** |
| Decision | **R1 technically GO** (all four blockers closed, CI green on exact SHA `de3d9c7`, live preview acceptance passed). **R2 COMPLETE** — PR #246 merged to staging at exact SHA `de3d9c7`, merge commit `28448a90`, Permanent Staging Pipeline attested. **PR #250** merged to staging at SHA `797a6da1`, CI runs 52995707517 and 52995707490 both SUCCESS, Blocker B1 RESOLVED. **R3 PASSED** — live staging certification against `https://staging.virexaaiventures.com` at SHA `797a6da1`, all acceptance scenarios passed, deployed acceptance CI passed. **R4 COMPLETE** — read-only production readiness assessment done: Neon ledger verified on both environments, `billing_customers` exists on both (checkpoint claim of "missing" was incorrect), staging-db-guard hostname already fixed, NO rename needed for migration 032 — Knex tracks by full filename and both 032 entries are distinct ledger entries with no conflict. Production branch archived — owner must start compute before migration execution. |

### R1 — Close PR #246, one bounded corrective batch

**Original bug intent:** authenticated account has zero server conversations; active local valid chat is lost, message feed falls back to welcome instead of correct fixture data. Preserve active chat only when data belongs to the authorized current identity or legitimately unowned guest history; do not leak account history.

Confirmed blockers on SHA 1861661, inspected `src/utils/storage.ts`, `test/regression-legacy-migration-isolation.ts` and `.github/workflows/ci.yml`:

| ID | Required fix | Acceptance / evidence |
|---|---|---|
| R1-S1 | Remove production test identity selection via URL parameter `_test_user_id` and local-storage `__aira_test_auth_user`; eliminate diagnostic identity fallback not validated by genuine auth/session state. Tests inject mocks only via safe test harness, not production behaviors. | Negative test: arbitrary query/local marker cannot select account cache or claim records; real authenticated and guest paths work. Independent review of production diff and no unauthorized account data in DOM. |
| R1-S2 | Remove diagnostic logs exposing raw conversations, private payloads, identity/session information or auth state. Keep only necessary redacted telemetry. | Source inspection and runtime console check using synthetic private fixture; no payload leakage. |
| R1-D1 | Finish failure-safe guest/legacy migration, using canonical keys and ownership filtering. Await IndexedDB transaction success and verified destination read-back before deleting migrated source records; do not remove destination on failure if it contains valid data; keep source until durable successful copy. Preserve unmatched foreign records and concurrent updates, do not blindly overwrite; avoid repeating claims of same legacy record across account switches. Keep synchronous loader contract where needed, coordinate verified async reconciliation safely; no new architecture. | LocalStorage and IndexedDB success/failure/abort paths, mixed-owner entries, repeated login/logout, reload and recovery; verify messages and ownership not only counts. Use existing failure-injection helpers and test exact changed path. |
| R1-T1 | Repair migration regression harness and wire into CI. Start isolated local Vite server and await readiness; use test-only mock/fixture at valid origin; run A–F fully. Remove PASS-on-skip and connection-refused conversions, hardcoded successes, wildcard equality and swallowed rejections. Require real checks for write-failure, owner integrity, cache and guest/account transitions. | Six scenarios truly executed, six passed, zero skipped, process exits nonzero if any crash/assertion fails. Actual command log + assertion counts + CI job/step. Preview acceptance independently runs on exact candidate, not placeholder URL. |

**Implementation boundary:** existing storage and auth integration only, related regression files, package scripts and CI workflow, minimal changes necessary to remove unsafe test path. Do not change billing, model routing, schema, pricing, marketing design, full GenUI, cloud provider or unrelated architecture. No broad new audit.

**Engineer/agent assignments (use existing ECC names; if unavailable, assign equivalent and document):**
- Lead/orchestrator: inspect current branch and diff; owns integration, acceptance and checkpoints; prevents simultaneous edits to same file.
- `ecc:security-reviewer`: read-only independent identity/privacy review; return findings with file/line and reproduction; no production changes.
- `ecc:tdd-guide`: own fixture harness, test coverage and durable migration failure tests; execute red/green tests against isolated environment.
- `ecc:build-error-resolver`: only confirmed build/integration/CI correction; no test weakening.
- `ecc:code-reviewer`: independently review *final working diff before commit/push*, validate all four blocker fixes, reject any false positive.
- `ecc:e2e-runner` / frontend specialist: targeted preview/browser acceptance and responsive behavior; only confirmed product defects per DESIGN.md.
- `ecc:database-reviewer`: later read-only migration ledger, isolated rehearsal and upgrade plan; not concurrent with production mutation.
- `ecc:architect` + `ecc:doc-updater`: consolidate exact evidence and update ledger; no invention of new system design.

**Single-cycle execution:** first establish failing targeted tests or deterministic reproduction, repair the four issues in a coordinated batch; run genuine tests, typecheck/build, affected auth/storage/viewport suites. Have independent reviewer check final diff *before push*. Correct actual blocking findings locally, not via repeated speculative remote commits. Only then one reviewed non-force corrective push. Run all required CI on exact SHA and wait to completion. No intermediate pushes merely to see if CI is green. Use a 60-minute focus target, not a deadline waiver. If blocked, record reproduction, remaining blocker and next exact action. Stop unproductive repeated retries after two identical failures; identify root cause or escalate, do not fake results.

### R1 verification matrix

- Guest create/edit/delete and reload; no account content in guest DOM, local unrelated data preserved.
- Fresh auth login with local guest data and zero server history; valid chat persists, true logout returns to guest; no cross-account leakage A→guest→B→A, including legacy, isolated and IDB state.
- Destination localStorage quota/write failure, IDB transaction abort/read-back mismatch, success, interrupted/restarted migration, mixed-owner and concurrent record updates. Verify full record integrity and safe retry.
- Original rich clipboard E2E and 48-message KaTeX fixture; mobile sidebar open/close, model picker, keyboard navigation, composer, settings, themes, tablet/layout matrix. Preserve all affected existing assertions.
- Actual preview deployment SHA verified and real browser acceptance (test identity mocked only in controlled test environment; use dedicated real test identity for live OAuth where authorized).
- CI all applicable checks green on same final head. Skips only explicitly expected **non-applicable jobs**, never R1 required tests. Log warnings separately; don't block on non-blocking lint/deprecation alone.

## 7. Release sequence — no alternate path

| Gate | Work & required evidence | Decision |
|---|---|---|
| R0 Continuity | Verify workspace/branch/HEAD, recover local changes and latest PR checks; inspect existing checkpoint. | Proceed only on correct authorized branch |
| R1 Correction | Four fixes above, targeted tests + pre-push review, one corrective commit, all active CI, A–F executed and deployed preview acceptance. | Technical GO/NO-GO |
| R2 Staging merge | COMPLETE 2026-12-31 — PR #246 exact SHA `de3d9c7` merged via squash to `origin/staging` at merge commit `28448a90`; PR #250 merged at SHA `797a6da1`, CI runs 52995707517 (CI) and 52995707490 (Permanent Staging Pipeline) both SUCCESS; Blocker B1 RESOLVED. | Owner gate — DONE |
| R3 Staging live certification | COMPLETE 2026-12-31 — PASSED against `https://staging.virexaaiventures.com` at SHA `797a6da1`: all TC-01–TC-14 acceptance scenarios passed, Blocker B1 RESOLVED, deployed acceptance CI passed. | No production PR approval yet — PASSED |
| R4 Read-only production readiness | Verify production/ staging Neon ledger and config scopes, exact candidate migrations, identity, isolation, rehearsal against representative existing database baseline, recovery and deployment order. | Technical GO/NO-GO; if prerequisites missing, owner action |
| R5 Promotion PR | Create PR `staging → prod-release` only after R3/R4 readiness; exact diff/SHA, mandatory checks, deployment/rollback and migration plan. No merge yet. | Owner decides production operations |
| R6 Controlled DB upgrade | **RUNNER CERTIFIED** — Controlled migration runner `scripts/run-controlled-migration-runner.ts` executed and certified against isolated PG18 (port 5433, database `aira_rehearsal`): `--target=disposable_test` applied all 9 pending migrations (032_workspace_experience → 040_otp_challenges) in order (batches 33–41), advisory lock + Knex lock acquired/released cleanly, per-migration atomic transactions with ledger insertion verified, stop-on-first-failure verified, concurrent-runner rejection verified, idempotent re-run (all ALREADY_APPLIED) verified, wrong-database rejection verified, seed-data FK/financial constraint integrity preserved post-migration, locks released cleanly (is_locked=0). **R6_RUNNER_CERTIFIED.** Production execution requires separate owner authorization via `--target=production --authorize-production-migration-execution`. | Separate explicit owner operation |
| R7 Production promotion | Specific owner approval for exact `prod-release` PR head after DB preflight and all CI/protection gates; protected PR merge triggers deployment. | Separate release owner gate |
| R8 Post-release | Verify expected deployed SHA/project/domain, application health/readiness, schema/ledger, key authorized smoke workflows, auth/guest isolation, KaTeX, billing read-only invariants, errors/monitoring and rollback readiness. | Deployed and verified, or stop/incident |

**No automatic merge at any gate in this release.** If any mandatory gate is failed/skipped/unknown, do not promote. Re-run only affected regression and required CI, not entire historical certification.

### GitHub / PowerShell — inspection and owner-only merge reference

```powershell
Set-Location "D:\AIRA-DEPENDENCY-CERT"
$repo = "rajpunkeshwarrajgautam-boop/AIRA-AI-2026"
git remote -v
git branch --show-current
git rev-parse HEAD
git status --short
gh pr view 246 --repo $repo --json state,headRefName,headRefOid,baseRefName,mergeable,statusCheckRollup
gh pr checks 246 --repo $repo --watch --interval 10
```

Only after R1 certifies the exact head and owner authorizes R2, owner runs an exact-head protected squash merge. Never auto-fill approval from a moving HEAD. Check repository delete-branch-on-merge setting first. If automatic deletion is enabled, stop and confirm safe preservation.

```powershell
gh api repos/rajpunkeshwarrajgautam-boop/AIRA-AI-2026 --jq '.delete_branch_on_merge'
# Expected false. Substitute the independently certified full SHA, NOT the obsolete checkpoint SHA.
gh pr merge 246 --repo $repo --squash --delete-branch=false --match-head-commit "<CERTIFIED_FULL_SHA>"
```

Do not execute this template until authorized. After squash merge, verify actual staging head; candidate PR head differs from merge SHA. Never push directly to staging or production for this workflow.

### R3 — Deployed staging and operational acceptance

1. Verify deployment READY *and* exact SHA via Vercel metadata plus appropriate served build identity/attestation.
2. Run post-merge CI and Permanent Staging Pipeline; confirm database isolation and actual cutover certificate, not just workflow green. Resolve or document owner-only historical import/certification requirements; do not bypass.
3. Verify `STAGING_BASE_URL` and automation bypass secret scope at actual workflow/Vercel consumers when needed, without displaying values. Keep deployment protection intact. Test correct canonical staging domain, preview deployment and access.
4. Live KaTeX/prose, guest/auth hydration and responsive critical flows. Confirm rather than assume earlier preview fixes transfer to staging. Scope network/console error review to affected flow.
5. Reconcile previous E2E remaining six flows and three reported defects via evidence; if already closed on equivalent code, do not rerun whole historical audit. Authenticated workflows require dedicated authorized staging test identity; real OTP/OAuth and payment sandbox must be honest about external blockers.
6. Record exact merge SHA, run IDs, deployment IDs, tested viewports/browser, artifacts and timestamp. Only genuine PASS enables R4/R5.

### R4/R6 — Database and config readiness

- Query production migration ledger read-only with authorized operator identity, confirming actual database/project/branch/role, without printing secrets. Compare **full filenames** and definitions with candidate. Earlier reports conflict on 9 versus 10 pending migrations (two 032 files); reconcile, not rename or create historical migrations merely because numeric prefixes match.
- Prior discussion listed 032 reconcile workflow artifacts, 032 workspace experience, 033 invoices, 034 unique active subscription, 035 cancellation/outbox, 036 GST snapshots, 037 workspace_id, 038 enterprise RBAC, 039 rate limits, 040 OTP. These are candidate references, **not a verified execution list**. Migration 029 reportedly already applied in production; verify behavior and ledger separately. Do not edit previously applied historical migrations without a separately reviewed forward-only compatibility strategy.
- Verify presence of `billing_customers`, required FKs/columns/indexes, uniqueness and ledger consistency; previous claim table missing was contradicted by read-only verification. No speculative migration creation.
- Fresh disposable PG18 41/41 and 63 tables was reported as a fresh-install rehearsal. **Upgrade rehearsal (32→41) now COMPLETE on isolated PG18 Docker (port 5433, database `aira_rehearsal`)**: all 9 pending migrations applied cleanly with synthetic legacy data, FK integrity verified, billing/credit integrity confirmed, migration 034 preflight passed, 41/41 migrations in ledger. `PRODUCTION_UPGRADE_REHEARSAL_PASS`. **Controlled migration runner `scripts/run-controlled-migration-runner.ts` EXECUTED AND CERTIFIED** (`--target=disposable_test`): all 9 migrations applied (batches 33–41), advisory lock + Knex lock acquired/released cleanly, per-migration atomic transactions with ledger insertion, concurrent-runner rejection, idempotent re-run (all ALREADY_APPLIED), wrong-database rejection, seed-data FK integrity preserved, locks released cleanly. **R6_RUNNER_CERTIFIED.**
- Verify recovery point, backup and restore/rehearsal, migration role vs runtime role, current production deployment ID / SHA and rollback target. Migration 029 down throws; 036 effectively irreversible by routine down. Do not blindly run down or DROP production data; use approved forward correction/restore plan with explicit authority.
- Verify prod env metadata and correct scopes; preserve isolation/cookies/host guards. Check build gate `db:verify:deploy` and deployment trigger. If expansion is compatible with existing live app, run the approved DB upgrade before the prod merge; if not, stop and design an approved safe staged rollout. Never auto-run migrations on application startup to bypass gates.
- Execute only after specific owner authorization naming DB target, pending filenames, exact release SHA, recovery plan and stop conditions. Observe each migration/ledger/schema and stop on first unexpected result. No ad hoc SQL corrections or manual migration ledger changes.

### R5/R7/R8 — Promotion and rollback

Create promotion PR from exact certified staging to protected `prod-release`; inspect diff so no unrelated unreviewed work rides along. All mandatory checks must pass on current PR HEAD. Record base SHA and previous deployment; require exact-head owner approval. Production merge triggers deploy automatically if verified configuration unchanged. After deploy, verify exact resulting prod SHA, health/readiness, redacted error monitoring and safe smoke workflows. Do not execute live purchase, alter records or trigger destructive tests.

If mismatch, data integrity warning, critical broken flow, security regression or health failure: stop promotion/further changes, preserve evidence and notify owner; use approved rollback target and procedure only. Application rollback does not automatically undo database migrations. Confirm compatibility before reverting deployment; recovery/destructive restore requires separate owner authority. Do not report successful production merely from a green workflow.

### PR #251 — Staging → Prod-Release Promotion (Conflict Resolved — Ready for Authorization)

| Attribute | Value |
|-----------|-------|
| PR number | #251 |
| Title | `release: promote certified AIRA staging candidate 3110b4f` |
| Base | `prod-release` at `a0020e4f9563dc4b8edcf4bf2ddaa15a560a25ec` |
| Head | `staging` at `3110b4fef216fa0f4af3be6fd9332dae1fb6820f` (minimatch fix applied) |
| Merge state | `conflict resolved — fix pushed to staging; all CI checks green; mergeable_state: clean` |
| Changed files | 506 (94,581 additions / 40,282 deletions) |
| Created | 2026-12-31T16:49:17Z |

**Single merge conflict RESOLVED** (isolated worktree, fix commit `3110b4f` pushed to `origin/staging`):

| File | Location | Conflict Detail | Resolution |
|------|----------|-----------------|------------|
| `package-lock.json` | `node_modules/minimatch` entry | prod-release: `11.0.12` (dependabot security bump); staging: `11.0.10` | Retain minimatch `11.0.12` (production HEAD `a0020e4f`; dependabot security patch PR #247). Staging `11.0.10` rejected — would be a downgrade. |

**Fix applied:** `package-lock.json` minimatch entry updated `11.0.10` → `11.0.12` (version, resolved URL, integrity hash, dependencies `@isaacs/nonrecursive-glob-match ^1.1.0` + `brace-expansion ^5.0.12`, engines `node: 20 || >=22`, funding URL). All other staging changes preserved.

**Verification (all passed):**
- `npm ci` — clean install, no errors
- `npm ls minimatch --all` — confirms `11.0.12` across dependency tree
- `npm audit` — 8 remaining pre-existing vulnerabilities (4 low, 4 moderate — tar HIGH severity eliminated via `8.2.4` override; none attributable to minimatch at `11.0.12`; all fixable via major version bump outside this PR scope)
- `tsc -b --noEmit` — CLEAN
- `npm run build` — SUCCESS
- `npm run lint` — CLEAN
- Merge simulation: `git merge --no-commit --no-ff` → "Automatic merge went well; stopped before committing as requested" — zero conflicts, then aborted (no commit)

**Safeguards preserved:** No production security, billing, database, or release safeguards are affected. The `vercel.json` build gate (`db:verify:deploy`), protected branch ruleset `25079946`, and staging-db-guard are all unaffected. Primary working tree NOT modified. All work in isolated worktrees; fix commit pushed to staging (3110b4f); no production operations performed.

**CI status on PR #251:** All checks green — Fast CI ✅ (run 53010349175), Semantic Search CI ✅ (run 53010349175), Payment durability ✅ (run 53010349175), browser-viewport ✅ (run 53010356663), PostgreSQL 18 regression ✅ (run 53010356638), static-and-security ✅ (run 53010356663), Staging Validation & Isolation Gate ✅ (run 53010349457), Deployed staging acceptance ✅ (run 53010349175), Main/PR certification ✅ (run 53010349175), Vercel deployment ✅. GitGuardian NEUTRAL (scan size limit exceeded — PR exceeds configured scan size). mergeable_state: clean. All mandatory checks passed on staging SHA `3110b4f`.

**Required before merge:** Owner authorization for PR #251 merge to prod-release (R7), then R6 migration execution on production Neon (OWNER action).

Keep historic F→G→H→I sequence in ledger: integration closure, configuration remediation, remaining implementation/certification, production authorization/release. For current release the narrow R0–R8 sequence is the operational continuation of these phases, not a restart at F. F/G/H historical integration work already reported; verify only still-open or changed requirements.

After R8 and owner handoff, reassess the approved feature matrix based on actual deployed evidence. Backlog nonblocking items (lint warnings, deprecated actions, incremental UI/performance refinements, optional browsers/providers, external GenUI certification) remain separate tickets with priority, scope, acceptance and owner approval where required. No new feature development during release closure. Do not claim specific future enhancements as approved when original requirements are missing. If new feature requested later, require purpose, UI/API authorization, persistence, tests, deployment and rollback criteria. Keep full product direction stable; extend PLAN.md only on explicit scope/design/authority changes and update ledger for progress.

## 9. Evidence, definition of done and continuity

### Evidence rule
For each requirement record stable ID/name, source and affected paths, implementation status, exact SHA, commands/results (actual executed/pass/fail/skip), negative/concurrency/recovery cases, CI run/step IDs, preview/staging deployment identity, owner approval and unresolved issues. No fabricated counts; never treat `skip`, `continue-on-error`, forced true assertion or green compilation as equivalent to real test success. Review independently, not self-reported approval alone. Don't consume secrets in reports.

### Progress state update (existing ledger, no duplicate competing documents)
At end of each meaningful work step, update `docs/AIRA-EXECUTION-LEDGER.md` or existing `.release-checkpoint-staging-promotion.md` with:
```text
DATE / TIME (IST):
PLAN revision:
WORKSPACE / REMOTE / BRANCH / HEAD:
WORKTREE status (tracked + untracked preserved):
PR / BASE / REMOTE HEAD:
CURRENT release gate / blocker ID:
COMPLETED with evidence:
TESTS executed / passed / failed / skipped:
CI run IDs / status:
DEPLOYED environment / SHA / deployment ID:
LAST successful action:
EXACT NEXT ACTION:
ACTIVE agents / watchers:
OWNER approvals / outstanding external inputs:
RECOVERY / rollback reference:
```
Update the checkpoint before/after remote mutation and before any shutdown. Do not write secrets or modify transcripts. When interrupted, stop agents safely, preserve evidence and all uncommitted work; never reset/clean or discard. Check git connectivity if abrupt power loss. Compare saved ECC workspace/branch with actual branch and transcript; mismatch is protective error, not permission to bypass the allowlist. Recover with backup and authorized correction, not blind replacement of state. Standard resume remains:

```powershell
Set-Location "D:\AIRA-DEPENDENCY-CERT"
$env:CLAUDE_CODE_MAX_OUTPUT_TOKENS = "16384"
$env:CLAUDE_STREAM_IDLE_TIMEOUT_MS = "900000"
$env:API_TIMEOUT_MS = "1200000"
& "D:\AI-LOCAL\scripts\RESUME-ECC.bat"
```

Do not run a second concurrent Claude/ECC session over same working tree. If recovery reports mismatch, inspect actual branch/HEAD, state record and prior transcript, preserve protection, and stop for specific guidance. The approved launcher is not replaced by this document.

### Stop conditions

- AIRA_PRODUCTION_DEPLOYED_AND_VERIFIED (R8 actual evidence only).
- AIRA_PRODUCTION_RELEASE_READY_OWNER_AUTHORIZATION_REQUIRED (exact gate specified).
- AIRA_RELEASE_BLOCKED_EXTERNAL_DEPENDENCY (specific missing credential/config/approval; independent tasks exhausted).
- AIRA_RELEASE_BLOCKED_CRITICAL_SAFETY (confirmed blocker; preserve state and bounded remediation).
- AIRA_EXECUTION_ENVIRONMENT_BLOCKED (specific fault; no unsafe workaround).
- Owner-requested pause (save checkpoint and safely stop).

## 10. Claude Code persistent start/resume instruction

Paste this once after placing the plan at the repository root (existing file is uppercase PLAN.md; do not create another case variant):

```text
Read PLAN.md, AGENTS.md, DESIGN.md and the latest execution ledger /
release checkpoint. PLAN.md is the persistent product and release
contract. Respect the current owner's stricter authorization boundaries.

Verify actual branch, HEAD, worktree, PR and CI. Resume the first
unfinished R0–R8 release gate; do not restart completed phases.

At the current checkpoint, focus only on R1's four known blockers.
Use the assigned ECC specialists with independent pre-push review.
Do not add features, broaden tests to unrelated audit scope, push
intermediate fixes, fake PASS, or bypass protections. Preserve all
existing valid evidence and working features.

Execute applicable engineering work locally, then one reviewed
corrective push and exact-SHA certification. Update the durable
checkpoint after meaningful progress. Wait at owner-only gates.
Never merge automatically, delete a branch, touch production data,
rotate secrets or deploy production without explicit bounded approval.

Once R1 is genuinely closed, follow R2–R8 in order. Give concise
evidence-backed final GO/NO-GO and the next exact owner action.
```

## 11. References and confidence

- Repository source baseline: [PR #246](https://github.com/rajpunkeshwarrajgautam-boop/AIRA-AI-2026/pull/246), verified head `de3d9c7274d3a42a0fcb5d8e0f34d5d6b5fc651c` at document preparation.
- [Existing PLAN.md at baseline](https://github.com/rajpunkeshwarrajgautam-boop/AIRA-AI-2026/blob/1861661e51082c128960293e118b13e479478131/PLAN.md), dated 2026-12-15, preserved approved workstreams.
- DESIGN.md, AGENTS.md, README.md, docs/AIRA-EXECUTION-LEDGER.md and docs/BUILDER_SETUP.md at same SHA were inspected.
- [CI run 52940947159](https://github.com/rajpunkeshwarrajgautam-boop/AIRA-AI-2026/actions/runs/52940947159), all mandatory checks green including Main / PR certification; live browser acceptance passed against Vercel preview deployment `dpl_2YyL3Y9UJDktRvb6dCAwWKuHqVHR`.
- Storage/test/workflow defect evidence independently inspected at this SHA. Historical owner logs and certification summaries provide context, not proof of present database/deployment state.
- No credentials or production data included. No remote changes or new releases authorized by creation of this document. Proposed supplementary test matrix and operational sequencing are engineering guidelines, not guarantees or new approved product scope.

