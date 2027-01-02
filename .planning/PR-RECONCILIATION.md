# Workstream 3 Phase 3.2 — PR Reconciliation

**Generated:** 2027-01-02  
**Repository:** `rajpunkeshwarrajgautam-boop/AIRA-AI-2026`  
**Source:** Live `gh pr list --state open` (48 open PRs — historical count of 45 was stale)  
**Constraint:** Do NOT close or merge any PR without owner authorization. This document records evidence and recommended disposition only.

---

## Disposition Categories

| Category | Meaning |
|---|---|
| **Merge candidate** | CI green, mergeable, ready for owner-approved merge |
| **Production hold** | Targets prod-release; blocked by production hold / ruleset 25079946 |
| **Dependency update** | Dependabot auto-PR; evaluate for merge or close if stale |
| **Owner decision required** | Needs human review before any action |
| **Requires corrective changes** | DIRTY/UNSTABLE merge state, draft, or failing checks — needs work |
| **Security-sensitive** | P0/security-facing; elevated review needed |
| **Superseded / Duplicate / Obsolete** | Superseded by later work; candidate for close (owner approval needed) |
| **Feature chain** | Targets a feature branch; internal chain, no production impact |

---

## PR #256 — Merge candidate (blocked on owner approval)

| Field | Value |
|---|---|
| Title | `fix(frontend): Phase F selective staging corrective fixes (WCAG 2.2 AA)` |
| Head | `fix/staging-frontend-corrective-20270102` → `staging` |
| Author | raj gautam |
| Created | 2027-01-02T04:49:16Z |
| Draft | No |
| Merge state | CLEAN |
| Mergeable | MERGEABLE |
| CI | Run 53267813918 — ALL checks green (Fast CI, PostgreSQL 18 regression, static-and-security, semantic search, payment durability, browser-viewport, Main/PR certification, GitGuardian, Vercel) |
| Reviews | Zero |

**Evidence:** `gh pr view 256` — mergeStateStatus CLEAN, mergeable MERGEABLE, target staging, head e979661e6a6e7ca1bf1bc72b5b9372b0a9f26e12.  
**Recommended disposition:** **Merge candidate** — technically GO. Administratively NO-GO pending explicit owner authorization (strict hold: do not merge without owner approval). Fixes Sidebar.tsx operator-precedence bug (14 occurrences) + test selector fix.

---

## Production-hold PRs (target prod-release — do not merge)

| # | Title | Head | Base | Draft | Merge state | Notes |
|---|---|---|---|---|---|---|
| 252 | chore(deps): bump @isaacs/nonrecursive-glob-match 1.1.0→1.1.15 | dependabot/.../nonrecursive-glob-match-1.1.15 | prod-release | No | CLEAN | Dependabot; production hold |
| 247 | chore(deps): bump minimatch 11.0.12→11.0.33 | dependabot/.../minimatch-11.0.33 | prod-release | No | CLEAN | Dependabot; production hold |
| 232 | Neyrin — customer-facing product rebranding (Phase 1) | feat/neyrin-rebrand-20261216 | prod-release | Yes | DIRTY | Draft; production hold |
| 175 | fix(ui): prevent model/workspace-mode/Studio overlap in responsive header | fix/responsive-header-layout-container-20261114 | prod-release | Yes | DIRTY | Draft; production hold |
| 134 | docs(agents): clarify production release authority on prod-release | docs/agent-policy-prod-20261106 | prod-release | Yes | DIRTY | Draft governance doc; production hold |
| 133 | docs(governance): allow bounded owner-approved cutovers without repeated prompts | docs/pr127-agent-release-authority-clarification-20261106 | prod-release | Yes | DIRTY | Draft governance doc; production hold |
| 132 | docs: map AIRA change impact across application, data, agents and release paths | docs/impact-map-20261105 | prod-release | Yes | DIRTY | Draft governance doc; production hold |
| 131 | DRAFT Release candidate: AIRA autonomous runtime + UNSLOP security & durability fixes | release/aira-unslop-final-rc-20261105 | prod-release | Yes | DIRTY | Draft release candidate; production hold |
| 129 | fix(agent): stop autonomous execution on heartbeat persistence failure | fix/unslop-autonomous-heartbeat-20261105 | prod-release | Yes | DIRTY | Draft agent safety fix; production hold |
| 120 | chore(deps): bump re2js from 2.8.6 to 2.9.1 | dependabot/.../re2js-2.9.1 | prod-release | No | DIRTY | Dependabot; CONFLICTING per ledger; production hold |
| 109 | chore(deps): bump fast-uri from 3.1.8 to 3.1.9 | dependabot/.../fast-uri-3.1.9 | prod-release | No | DIRTY | Dependabot; CONFLICTING per ledger; production hold |
| 105 | chore(deps): bump ip-address from 10.7.3 to 10.7.5 | dependabot/.../ip-address-10.7.4 | prod-release | No | DIRTY | Dependabot; CONFLICTING per ledger; production hold |
| 94 | chore(deps-dev): bump vite from 8.3.2 to 8.3.5 | dependabot/.../vite-8.3.5 | prod-release | No | DIRTY | Dependabot; CONFLICTING per ledger; production hold |
| 93 | infra: permanent preview staging and protected production cicd pipelines | infra/aira-permanent-preview-production-cicd | prod-release | Yes | DIRTY | Draft infra; production hold |
| 82 | feat(inference): honest model verification and real upstream TTFT metrics | fix/nvidia-provenance-real-ttft-20261017 | prod-release | Yes | DIRTY | Draft NVIDIA inference; production hold |
| 80 | feat(nvidia): private hosted model access diagnostic | feat/nvidia-model-access-diagnostic-20261016 | prod-release | Yes | DIRTY | Draft NVIDIA diagnostic; production hold |
| 77 | fix(agent): evidence-gated tool completion (Microsoft agent patterns) | feat/microsoft-agent-patterns-evidence-gate-20261016 | prod-release | Yes | DIRTY | Draft agent safety fix; production hold |
| 108 | feat(ux): UX 2.0A Account Profile Popup, Truthful Switcher, Settings Center & Environment Scoping | feat/aira-ux-account-settings-v2-20261024 | prod-release | Yes | DIRTY | Draft UX feature; production hold |
| 67 | Agent execution fidelity: eliminate invented tool inputs and false mission completion | feat/agent-execution-truth-20261014 | prod-release | Yes | DIRTY | Draft Runtime V2; production hold |
| 63 | P0: quarantine legacy knowledge graph derived from private sources | fix/legacy-graph-provenance-quarantine-20261014 | prod-release | Yes | DIRTY | Draft P0 security; production hold; **security-sensitive** |
| 61 | Fix reminder time zones, duplicate schedules and cron execution claims | fix/automation-intent-timezone-idempotency-20261014 | prod-release | Yes | DIRTY | Draft automations fix; production hold |
| 60 | fix(automations): correct reminders, scheduler execution, deduplication and in-app delivery | fix/automation-reminder-truth-20261014 | prod-release | Yes | DIRTY | Draft automations fix; production hold |
| 47 | ci(staging): isolate frontend builds, require Neon DB gate, restrict Preview branches | fix/aira-staging-deploy-gates-20261011 | prod-release | Yes | DIRTY | Draft CI gates; production hold |
| 38 | fix(certification): strict API checks, truthful missions and tenant isolation | fix/staging-certification-fixture-20261010 | prod-release | No | DIRTY | Not draft; certification fix; production hold |

**Recommended disposition for all above:** **Production hold** — no merge without separate owner authorization; ruleset 25079946 blocks prod-release pushes. Dependabot PRs (#252, #247, #120, #109, #105, #94) are also dependency-update candidates for later evaluation.

---

## Feature-chain PRs (target feature branches — internal, no production impact)

| # | Title | Head | Base | Draft | Merge state | Chain |
|---|---|---|---|---|---|---|
| 72 | AIRA Runtime V2 Phase 4: durable specialist worker recovery and real Docker isolation certification | feat/aira-v2-durable-specialist-workers-20261015 | feat/aira-v2-persistent-browser-delegation-20261015 | Yes | CLEAN | Runtime V2 (72→71→70→69→68→67) |
| 71 | AIRA Runtime V2 Phase 3: durable browser fencing and real specialist child-run control | feat/aira-v2-persistent-browser-delegation-20261015 | feat/aira-v2-isolated-build-bridge-20261015 | Yes | CLEAN | Runtime V2 |
| 70 | AIRA Runtime V2 Phase 2: isolated Docker build bridge with exact approvals | feat/aira-v2-isolated-build-bridge-20261015 | feat/aira-autonomous-agent-runtime-v2-20261014 | Yes | CLEAN | Runtime V2 |
| 69 | AIRA Autonomous Runtime V2: signed model planning, independent verification, workspace security | feat/aira-autonomous-agent-runtime-v2-20261014 | feat/durable-autonomous-missions-20261014 | Yes | CLEAN | Runtime V2 |
| 68 | Autonomous Missions Phase 1: durable, evidence-verified multi-step execution | feat/durable-autonomous-missions-20261014 | feat/agent-execution-truth-20261014 | Yes | CLEAN | Runtime V2 |
| 62 | Cloudflare Free Cron dispatcher — staging-only, fail closed | feat/cloudflare-automation-scheduler-staging-20261014 | fix/automation-intent-timezone-idempotency-20261014 | Yes | CLEAN | Automation cron |
| 6 | Aira Bot: durable worker execution fencing | feat/aira-bot-durable-workers | feat/aira-bot-skills-connectors | Yes | CLEAN | Aira Bot chain (6→5→4→3→2→1) |
| 5 | Add Aira Bot reusable skills and safe MCP connectors | feat/aira-bot-skills-connectors | feat/aira-bot-orchestration | Yes | CLEAN | Aira Bot chain |
| 3 | Add Aira Bot isolated persistent computer and human takeover | feat/aira-bot-isolated-computer | feat/aira-bot-computer-runtime | Yes | CLEAN | Aira Bot chain |
| 2 | Add Aira Bot persistent computer runtime | feat/aira-bot-computer-runtime | feat/aira-bot-service | Yes | CLEAN | Aira Bot chain |
| 46 | fix(vercel): decouple preview frontend build from branch-scoped database validation | fix/vercel-preview-db-build-separation-20261011 | feat/aira-builder-cloud-artifacts-20261010 | Yes | CLEAN | Builder (46→45→44→43→42) |
| 16 | feat(ui): add animated conversation actions dropdown | feat/conversation-dropdown-actions | fix/production-api-routing | Yes | CLEAN | Conversation dropdown |

**Recommended disposition:** **Feature chain** — internal branch chains with no production impact. Owner decision required for merge/close; none are staging- or prod-release-targeted.

---

## Main-targeted PRs (owner decision required)

| # | Title | Head | Base | Draft | Merge state | Notes |
|---|---|---|---|---|---|---|
| 135 | docs(agents): establish canonical scoped release policy on main | docs/agent-policy-main-20261106 | main | Yes | CLEAN | Draft governance doc |
| 40 | fix(agent): route application-build requests truthfully; audit missing build sandbox | audit/app-build-execution-truth-20261010 | main | No | DIRTY | Not draft; needs corrective work |
| 18 | release: integrate certified Aira Bot Phase 7 into main | release/aira-bot-mainline-integration | main | No | DIRTY | Not draft; Aira Bot release; needs corrective work |
| 14 | cert: CI/CD test | cert/cicd-branch-trigger | main | No | CLEAN | Certification test PR |
| 1 | Add Aira Bot sidebar workspace with persistent bots and bounded task execution | feat/aira-bot-service | main | Yes | DIRTY | Draft; needs corrective work |

**Recommended disposition:** **Owner decision required** — governance docs (#135, #14) need review; code PRs (#40, #18, #1) are DIRTY and need corrective changes before merge consideration.

---

## Builder chain PRs (UNSTABLE — requires corrective changes)

| # | Title | Head | Base | Draft | Merge state | Notes |
|---|---|---|---|---|---|---|
| 45 | feat(builder): immutable cloud artifacts and compiled output persistence | feat/aira-builder-cloud-artifacts-20261010 | feat/aira-builder-recovery-20261010 | Yes | UNSTABLE | Builder chain; UNSTABLE merge state |
| 44 | feat(builder): idempotent worker recovery and durable source archives | feat/aira-builder-recovery-20261010 | feat/aira-builder-dispatcher-chat-20261010 | Yes | UNSTABLE | Builder chain; UNSTABLE merge state |
| 43 | feat(builder): durable dispatcher and cross-process run-event integration | feat/aira-builder-dispatcher-chat-20261010 | feat/aira-isolated-application-builder-20261010 | Yes | UNSTABLE | Builder chain; UNSTABLE merge state |
| 42 | feat(builder): isolated Docker worker and real application execution vertical slice | feat/aira-isolated-application-builder-20261010 | audit/app-build-execution-truth-20261010 | Yes | UNSTABLE | Builder chain; UNSTABLE merge state |
| 4 | Add Aira Bot delegation routines and orchestration | feat/aira-bot-isolated-computer | feat/aira-bot-orchestration | Yes | UNSTABLE | Aira Bot chain; UNSTABLE merge state |

**Recommended disposition:** **Requires corrective changes** — UNSTABLE merge state indicates failing checks or conflicts; needs work before merge consideration. Owner decision required.

---

## Staging-targeted docs PR (owner decision required)

| # | Title | Head | Base | Draft | Merge state | Notes |
|---|---|---|---|---|---|---|
| 136 | docs(agents): align staging branch release instructions | docs/agent-policy-staging-20261106 | staging | Yes | DIRTY | Draft docs PR to staging; DIRTY merge state |

**Recommended disposition:** **Owner decision required** — docs PR to staging; DIRTY state needs review before any action.

---

## Summary matrix

| Disposition | PRs | Count |
|---|---|---|
| Merge candidate (blocked on owner approval) | 256 | 1 |
| Production hold | 252, 247, 232, 175, 134, 133, 132, 131, 129, 120, 109, 105, 94, 93, 82, 80, 77, 67, 63, 61, 60, 47, 38 | 23 |
| Dependency update (subset of production hold) | 252, 247, 120, 109, 105, 94 | 6 |
| Security-sensitive | 63 | 1 |
| Feature chain (internal, no prod impact) | 72, 71, 70, 69, 68, 62, 46, 16, 6, 5, 3, 2 | 12 |
| Owner decision required | 136, 135, 40, 18, 14, 1 | 6 |
| Requires corrective changes (UNSTABLE/DIRTY) | 45, 44, 43, 42, 4, 40, 18, 1 | 8 (overlaps with owner decision) |
| **Total** | | **48** |

## Ordered Owner Decision List (PR Disposition)

The following is the recommended order for owner decisions. No PR will be closed or merged without explicit authorization.

| Priority | PR | Recommended Disposition | Reason |
|---|---|---|---|
| 1 | #256 | Merge (technically GO) | All CI green, mergeable, targeting staging. Blocked solely on owner approval. |
| 2 | #136 | Review / Close | Docs PR to staging; DIRTY merge state. Needs owner review before any action. |
| 3 | #135 | Review | Governance doc to main; draft, CLEAN. Low risk. |
| 4 | #14 | Review | Cert CI/CD test to main; CLEAN. Low risk. |
| 5 | #252 | Evaluate / Close | Dependabot to prod-release; CLEAN but production hold. |
| 6 | #247 | Evaluate / Close | Dependabot to prod-release; CLEAN but production hold. |
| 7 | #120 | Evaluate / Close | Dependabot to prod-release; DIRTY/CONFLICTING; production hold. |
| 8 | #109 | Evaluate / Close | Dependabot to prod-release; DIRTY/CONFLICTING; production hold. |
| 9 | #105 | Evaluate / Close | Dependabot to prod-release; DIRTY/CONFLICTING; production hold. |
| 10 | #94 | Evaluate / Close | Dependabot to prod-release; DIRTY/CONFLICTING; production hold. |
| 11 | #63 | Security review | P0 legacy KG quarantine to prod-release; DIRTY draft; security-sensitive; production hold. |
| 12 | #40, #18, #1 | Corrective changes | Main-targeted; DIRTY; needs work before merge consideration. |
| 13 | #45, #44, #43, #42, #4 | Corrective changes | UNSTABLE merge state; needs work before merge consideration. |
| 14 | #232, #175, #134, #133, #132, #131, #129, #93, #82, #80, #77, #67, #61, #60, #47 | Production hold | Draft prod-release PRs; no action without separate owner authorization. |
| 15 | #72→#67 Runtime V2 chain, #62, #46→#42 Builder chain, #16 | Owner decision | Feature-chain PRs; internal, no production impact. Owner decides merge/close. |

**Key constraints maintained:**
- No PR closed or merged without owner authorization
- PR #256 remains blocked on explicit owner merge approval (technically GO)
- All prod-release-targeted PRs under production hold (ruleset 25079946)
- PR #215 remains STRICT_HOLD (not in open list — already closed/merged per ledger)
- No bypass of ruleset 25079946