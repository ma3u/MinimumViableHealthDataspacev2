# Quality Gates — Health Dataspace v2

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-30 · [All documents](README.md) · Previous: [Software development life cycle](SDLC.md) · Next: [AI in this project, in plain language](AGENTIC-AI-explained.md)

<details open>
<summary>Contents</summary>

- [Overview](#overview)
- [Stage 1 — Pre-commit Hooks](#stage-1--pre-commit-hooks)
- [Stage 2 — Pre-push Hooks](#stage-2--pre-push-hooks)
- [Stage 3 — PR Gate (a required check)](#stage-3--pr-gate-a-required-check)
- [Stage 4 — CI Pipeline (GitHub Actions)](#stage-4--ci-pipeline-github-actions)
- [Stage 5 — Compliance Testing (Nightly)](#stage-5--compliance-testing-nightly)
- [Current Coverage Summary](#current-coverage-summary)
- [Future Quality Gates — Recommendations](#future-quality-gates--recommendations)
- [Quality Gate Matrix — Current vs Future](#quality-gate-matrix--current-vs-future)
- [Compliance Mapping](#compliance-mapping)
- [Related Documentation](#related-documentation)

</details>

<!-- docs-index:end -->

> **2026-12-21:** the gates below were corrected on this date. The figures in
> the Current Coverage Summary are still those of 2026-09-26.

This document describes every quality gate enforced in the Health Dataspace v2
project — from local pre-commit hooks to CI/CD pipeline checks — and recommends
future improvements aligned with EHDS regulatory requirements, BSI C5 cloud
security, and OWASP application security standards.

---

## Overview

Quality is enforced at five stages, each progressively stricter:

```
Developer Workstation          CI/CD Pipeline
┌──────────────────┐           ┌───────────────────────────────────┐
│ 1. Pre-commit    │    push   │ 3. PR Gate + E2E ← BLOCKING       │
│    32 hooks      │ ────────► │    checks (ruleset on main)       │
│                  │           │                                   │
│ 2. Pre-push      │           │ 4. Continuous Integration         │
│    2 gates       │           │    9 parallel jobs (advisory)     │
│                  │           │                                   │
│                  │           │ 5. Compliance (nightly)           │
│                  │           │    own suites + Eclipse TCKs      │
└──────────────────┘           └───────────────────────────────────┘
```

**"Blocking" has a precise meaning here.** Only **PR Gate** and **E2E** are
required status checks in the `main` ruleset, so they are the only ones GitHub
itself will refuse a merge over. E2E has no path filter either: it runs the
Playwright specs a change can break and reports on every pull request
([ADR-079](./ADRs/ADR-079-e2e-runs-on-pull-requests-and-fails-visibly.md)). Stage 5 runs at night, not on the PR. Stage 4 runs on the PR and is read
before merging — but its jobs are path-filtered, and a required check
that never starts leaves a PR pending forever, so requiring them would break
more than it protects. See
[SDLC §4.1](./SDLC.md#41-branch-protection-on-main) for the ruleset and the
route to promoting a suite to required.

---

## Stage 1 — Pre-commit Hooks

Run automatically before every `git commit`. Configured in
`.pre-commit-config.yaml`.

| #   | Hook                   | Tool             | Severity   | Action                                                                          |
| --- | ---------------------- | ---------------- | ---------- | ------------------------------------------------------------------------------- |
| 1   | Trailing whitespace    | pre-commit       | Auto-fix   | Strips trailing spaces                                                          |
| 2   | End-of-file fixer      | pre-commit       | Auto-fix   | Ensures trailing newline                                                        |
| 3   | YAML syntax            | pre-commit       | Error      | Validates YAML files                                                            |
| 4   | JSON syntax            | pre-commit       | Error      | Validates JSON files                                                            |
| 5   | Large file check       | pre-commit       | **Blocks** | Rejects files > 5 MB                                                            |
| 6   | Merge conflict markers | pre-commit       | **Blocks** | Detects `<<<<<<<`                                                               |
| 7   | Private key detection  | pre-commit       | **Blocks** | Catches accidental key commits                                                  |
| 8   | Dockerfile linting     | Hadolint v2.14   | **Blocks** | Best-practice Dockerfile rules                                                  |
| 9   | Shell script linting   | ShellCheck v0.11 | **Blocks** | `--severity=error`                                                              |
| 10  | Code formatting        | Prettier v3.1    | Auto-fix   | JS, TS, JSON, YAML, MD                                                          |
| 11  | TypeScript type-check  | `tsc --noEmit`   | **Blocks** | Strict mode, `tsconfig.build.json`                                              |
| 12  | Oxlint                 | Oxlint 1         | **Blocks** | Max 55 warnings threshold                                                       |
| 13  | Secret scan            | Gitleaks (local) | **Blocks** | Staged diff only (optional install)                                             |
| 14  | Static analysis        | Semgrep CE       | **Blocks** | Changed files; registry TS/Next.js/React/secrets + `.semgrep/`; also in PR Gate |

**Static analysis** has two halves. Semgrep runs in pre-commit and in the PR Gate on the changed files and
knows the registry rule sets plus `.semgrep/cypher.yml`: request input must reach Cypher as
a parameter, never as query text (`.semgrep/cypher.ts` is its test, run by the
`semgrep-rule-tests` hook). Semgrep CE cannot follow data across files, so CodeQL runs on
GitHub, free on a public repo, results in the Security tab: `codeql.yml` analyses
JavaScript/TypeScript, Python and the workflows on every PR that changes more than documentation, and weekly. The iPhone app has its
own analysis, [`codeql-swift.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/codeql-swift.yml), in its own repository. Suppress a Semgrep finding with `// nosemgrep: <rule-id> -- <reason>` on the line
above; the reason is not optional.

**Key rules:**

- `prefer-const` and `no-var` are lint **errors** (not warnings)
- `eqeqeq` enforces strict equality (`===`)
- `no-console` allows only `console.warn` and `console.error`
- TypeScript `strict: true` enables all strict type-checking options

---

## Stage 2 — Pre-push Hooks

Run before `git push`. Catch issues that are too slow for pre-commit.

| #   | Hook             | Tool                                            | Severity        | Action                                                                              |
| --- | ---------------- | ----------------------------------------------- | --------------- | ----------------------------------------------------------------------------------- |
| 1   | Unit tests       | Vitest `--bail 1`                               | **Blocks push** | Stops on first failure                                                              |
| 2   | Dependency audit | `scripts/check-npm-audit.py` (npm audit, high+) | **Blocks push** | HIGH + CRITICAL CVEs, except time-boxed entries in `docs/npm-audit-exceptions.json` |

The Stage 1 table above lists the main hooks. All 32 commit hooks and these
two, each with what to do when it fails, are in
[SDLC §5](./SDLC.md#5-the-hooks-on-your-machine).

---

## Stage 3 — PR Gate (a required check)

Workflow: `.github/workflows/pr-gate.yml`. Runs on **every** pull request, with
no path filter — that is its whole purpose. It re-runs the Stage 1 pre-commit
hooks against the PR's diff (`pre-commit run --from-ref origin/main --to-ref
HEAD`) on a neutral runner, plus a gitleaks scan across the PR's commits, since
the local `gitleaks protect --staged` hook has nothing staged to inspect in CI.

| #   | Check                     | Tool                        | Severity         | Why it is here                                            |
| --- | ------------------------- | --------------------------- | ---------------- | --------------------------------------------------------- |
| 1   | Stage 1 hooks on the diff | pre-commit                  | **Blocks merge** | Catches `--no-verify`, or a clone without hooks installed |
| 2   | API spec drift            | `check-api-spec-drift.py`   | **Blocks merge** | No new route without its OpenAPI entry                    |
| 3   | Docs facts current        | `gen-docs-facts.py --check` | **Blocks merge** | A changed docs page must move its date                    |
| 4   | Seed and importer tests   | `unittest`                  | **Blocks merge** | Terminology keys, NeDRex, code mappings, site link check  |
| 5   | API collection coverage   | `check-bruno-coverage.py`   | **Blocks merge** | Every route has a request that can fail                   |
| 6   | HealthDCAT-AP Release 9   | pySHACL                     | **Blocks merge** | The catalogue's golden files pass the official shapes     |
| 7   | Unused code               | knip                        | **Blocks merge** | No unused files, exports or dependencies                  |
| 8   | Secret scan on PR commits | gitleaks `detect`           | **Blocks merge** | The staged-only local hook cannot see CI's history        |

It does **not** re-run Stage 4. The heavy suites stay path-filtered so they
cost nothing on changes they cannot affect.

---

## Stage 4 — CI Pipeline (GitHub Actions)

Triggered on push to `main` and on pull requests (when `ui/**`, `services/**`, or workflow files
change) and on pull requests to main. Workflow: `.github/workflows/test.yml`.

### 4.1 Unit & Integration Tests

| Job                   | Tests | Coverage                    | Gate                                 |
| --------------------- | ----- | --------------------------- | ------------------------------------ |
| **UI Tests (Vitest)** | 4,413 | 86.28% stmts / 88.07% lines | Advisory; fails below the thresholds |
| **Neo4j Proxy Tests** | 796   | 82.85% stmts                | Advisory                             |
| **Lint**              | —     | —                           | In PR Gate (Stage 3)                 |

Counts from `main` on 2026-12-21. The UI thresholds in `ui/vitest.config.ts` are 78% statements, 69% branches, 79% functions and 80% lines.

Coverage reports are uploaded as artifacts (30-day retention) and summarised in
the GitHub job summary.

### 4.2 Security Scanning

| Job                  | Tool             | Standard                  | Gate                                |
| -------------------- | ---------------- | ------------------------- | ----------------------------------- |
| **Secret Scan**      | Gitleaks v8.29.0 | BSI C5 DEV-08             | **Blocks merge** (in PR Gate)       |
| **Dependency Audit** | npm audit        | OWASP A06 / BSI C5 DEV-05 | Advisory (the pre-push hook blocks) |
| **Trivy Scan**       | Trivy v0.69.3    | CVE detection + misconfig | Reports (SARIF → GitHub Security)   |
| **K8s Posture**      | Kubescape        | NSA + CIS v1.23           | Reports only                        |

**Supply-chain hardening:**

- Gitleaks and Trivy are pinned to exact versions. Trivy and the nightly Gitleaks
  are also checked against SHA-256 checksums.
- Trivy v0.69.3 is used explicitly — versions 0.69.4–0.69.6 were compromised
  (CVE-2026-33634).
- Proven false positives are allowlisted in `.gitleaksignore`, each with its
  reason.

### 4.3 E2E Tests (Pull Requests + Nightly)

| Job                   | Tool                | Gate                                                       |
| --------------------- | ------------------- | ---------------------------------------------------------- |
| **Playwright E2E**    | Playwright v1.66    | **Blocks merge** (`e2e.yml`, the specs a change can break) |
| **WCAG 2.2 AA Audit** | axe-core/playwright | Same, and nightly; colour contrast still excluded          |
| **Security Pentest**  | OWASP/BSI patterns  | Same, and nightly                                          |

CI runs them against a seeded Neo4j and the neo4j-proxy, with forged sessions
and no EDC connector or Keycloak (ADR-079). `nightly.yml` runs every spec once
a night when `main` changed; a failure is red and opens an issue. Results from
a JAD stack run on 2026-04-11:

| Suite                        | Passed | Skipped | Failed |
| ---------------------------- | ------ | ------- | ------ |
| E2E (29 specs)               | 581    | 197     | 0      |
| WCAG unauthenticated         | 26     | 0       | 0      |
| WCAG authenticated (7 roles) | 67     | 0       | 0      |

### 4.4 Security Headers (Runtime)

Configured in `ui/next.config.js`, the Content-Security-Policy in `ui/src/middleware.ts` (BSI C5 DEV-07 / OWASP A05):

| Header                    | Value                                                          |
| ------------------------- | -------------------------------------------------------------- |
| `X-Frame-Options`         | `DENY`                                                         |
| `X-Content-Type-Options`  | `nosniff`                                                      |
| `Referrer-Policy`         | `strict-origin-when-cross-origin`                              |
| `Permissions-Policy`      | `camera=(), microphone=(), geolocation=(), interest-cohort=()` |
| `Content-Security-Policy` | `default-src 'self'` + scoped allowlist                        |

---

## Stage 5 — Compliance Testing (Nightly)

Called by `nightly.yml` once a night when `main` changed, and by dispatch.
Workflow: `.github/workflows/compliance.yml`.

| Suite                                  | Protocol                      | Gate                                 |
| -------------------------------------- | ----------------------------- | ------------------------------------ |
| **EHDS dataspace checks (DSP 2025-1)** | Dataspace Protocol            | Floor: at least 25 passed, 0 failed  |
| **DCP v1.0**                           | Decentralised Claims Protocol | Floor: at least 35 passed, 0 failed  |
| **EHDS Domain**                        | EHDS                          | Floor: at least 27 passed, 0 failed  |
| **API collection (Bruno)**             | The hub's routes per persona  | Floor: at least 251 passed, 0 failed |
| **Eclipse DSP TCK**                    | Dataspace Protocol            | Fails the run on any failure         |
| **Eclipse DCP TCK**                    | Decentralised Claims Protocol | Fails the run on any failure         |

The floors are in `scripts/compliance-baseline.json`. Results are aggregated into a compliance report artifact (90-day retention).

---

## Current Coverage Summary

### UI Test Coverage (v8)

| Metric     | Value  | Trend                      |
| ---------- | ------ | -------------------------- |
| Statements | 93.78% | +793% from baseline        |
| Branches   | 81.65% | +1,147% from baseline      |
| Functions  | 89.57% | +1,162% from baseline      |
| Lines      | 94.73% | +826% from baseline        |
| Test count | 1,613  | +3,933% from baseline (40) |
| Test files | 86     | +975% from baseline (8)    |

### Coverage by Component

| Component       | Stmts   | Branch  | Notes                                  |
| --------------- | ------- | ------- | -------------------------------------- |
| API routes (16) | 100%    | 50–100% | All routes have dedicated test suites  |
| Libraries (5)   | 70–100% | 62–100% | `lib/auth.ts` at 73.8%, rest > 84%     |
| Components (3)  | 70–100% | 26–100% | Navigation branch coverage is low      |
| Pages (6)       | 28–96%  | —       | Graph page limited by canvas rendering |

### Known Gaps

| Area                 | Stmts | Reason                                 |
| -------------------- | ----- | -------------------------------------- |
| `auth/[...nextauth]` | 0%    | 8-line NextAuth handler re-export      |
| `admin/audit`        | 0%    | Audit logging route                    |
| Neo4j Proxy          | 28%   | Needs live Neo4j for integration paths |
| Graph page           | 29%   | jsdom cannot test canvas (ForceGraph)  |

---

## Future Quality Gates — Recommendations

The following gates are recommended for future implementation, prioritised by
impact and regulatory alignment.

### Priority 1 — Enforce Coverage Thresholds

**Status (2026-12-21):** done. `ui/vitest.config.ts` enforces 78 / 69 / 79 / 80.

**What:** Add minimum coverage thresholds to `vitest.config.ts`:

```typescript
coverage: {
  thresholds: {
    statements: 85,
    branches: 70,
    functions: 80,
    lines: 85,
  }
}
```

**Why:** Current coverage (93%+ statements) is well above these thresholds, but
without enforcement it can silently regress. This is a zero-effort gate that
protects existing investment.

**Standard:** BSI C5 DEV-03 (test adequacy).

### Priority 2 — Mutation Testing

**What:** Add Stryker Mutator to measure test effectiveness, not just coverage.

```bash
npx stryker run --reporters html,dashboard
```

**Why:** 94% line coverage does not guarantee that tests actually catch bugs.
Mutation testing introduces small changes (mutants) and verifies tests detect
them. A mutation score > 60% is a strong indicator of effective tests.

**Standard:** OWASP Testing Guide v4.2 — test effectiveness measurement.

### Priority 3 — Licence Compliance Scanning

**Status (2026-12-21):** done. `test.yml` runs `license-checker-rseidelsohn` with an allowlist.

**What:** Add `license-checker` or FOSSA to CI to enforce licence compatibility.

```yaml
- name: Licence compliance
  run: npx license-checker --onlyAllow "MIT;Apache-2.0;ISC;BSD-2-Clause;BSD-3-Clause;0BSD"
```

**Why:** EHDS implementations must comply with EU procurement and open-source
licence requirements. A copyleft dependency (GPL) in a proprietary deployment
would create legal risk.

**Standard:** EU Open Source Strategy 2020–2023, BSI C5 OPS-04.

### Priority 4 — API Contract Testing

**Status (2026-12-21):** in part. The `api-spec-drift` and `api-spec-shapes`
hooks check `ui/public/openapi.yaml` against the routes and the fixtures.

**What:** Add OpenAPI schema validation for all 110 API routes using
`@apidevtools/swagger-parser` or Prism.

**Why:** API routes currently return `{ error: string }` on failure but there is
no formal schema enforcing response shapes. Contract tests prevent frontend/
backend drift and are essential for DSP interoperability.

**Standard:** DSP 2025-1 §4.2 (protocol message schemas).

### Priority 5 — SBOM Generation (Software Bill of Materials)

**Status (2026-12-21):** done. `test.yml` and `security-scan.yml` generate a CycloneDX SBOM.

**What:** Generate CycloneDX or SPDX SBOM on every release.

```yaml
- name: Generate SBOM
  run: npx @cyclonedx/cyclonedx-npm --output-file sbom.json
```

**Why:** EHDS Art. 50 requires transparency about software components in
HealthData@EU infrastructure. EU Cyber Resilience Act (CRA) will mandate SBOMs
for software with digital elements by 2027.

**Standard:** EU CRA Art. 13, NTIA SBOM minimum elements.

### Priority 6 — Performance Regression Testing

**Status (2026-12-21):** in part. `nightly.yml` runs a Lighthouse performance budget.

**What:** Add Lighthouse CI or `web-vitals` budgets to the Playwright pipeline.

```typescript
// playwright performance budget
expect(metrics.LCP).toBeLessThan(2500); // Largest Contentful Paint
expect(metrics.FID).toBeLessThan(100); // First Input Delay
expect(metrics.CLS).toBeLessThan(0.1); // Cumulative Layout Shift
expect(metrics.bundleSize).toBeLessThan(500_000); // 500 KB initial JS
```

**Why:** Healthcare professionals use the platform under time pressure. A
regression from 1.2s to 4s page load directly impacts clinical workflow. No
current gate catches performance regressions.

**Standard:** WCAG 2.2 SC 2.2.1 (timing adjustable), Core Web Vitals.

### Priority 7 — Runtime ODRL Policy Enforcement

**What:** Implement the ODRL engine from the Phase 24 plan — validate that API
responses respect the caller's ODRL scope (permitted datasets, temporal limits,
re-identification prohibitions).

**Why:** In part done: a transfer needs a data permit for its dataset, and the
query routes check the caller's ODRL scope. Whether every other
API route applies it (data permits, Art. 68) has not been checked.

**Standard:** EHDS Art. 44, ODRL 2.2 §3 (policy enforcement).

### Priority 8 — Accessibility Regression Budget

**Status (2026-12-21):** in part. The audit has no `continue-on-error` any more;
colour contrast is still excluded (`STRICT_EXCLUSIONS` in `27-wcag-accessibility.spec.ts`).

**What:** Promote the WCAG 2.2 AA audit from `continue-on-error` to a blocking
gate with a zero-violation budget.

```yaml
- name: WCAG 2.2 AA audit
  run: npx playwright test 27-wcag-accessibility.spec.ts
  # No continue-on-error — violations block the pipeline
```

**Why:** Current state is zero violations across all pages and roles, but
without enforcement any new component could introduce regressions undetected.
Healthcare platforms serve users with disabilities; accessibility is a legal
requirement (EU Web Accessibility Directive 2016/2102).

**Standard:** EN 301 549 v3.2.1, WCAG 2.2 AA, EU Directive 2016/2102.

### Priority 9 — Infrastructure-as-Code Validation

**What:** Add `kube-score` or OPA/Rego policy checks for Kubernetes manifests
beyond the current Kubescape scan.

**Why:** The `k8s/` manifests define the production deployment topology. Current
Kubescape scan is informational only. Enforcing resource limits, network
policies, and pod security standards prevents production incidents.

**Standard:** BSI C5 OPS-01 (operational security), NSA K8s Hardening Guide.

### Priority 10 — Dependency Freshness

**Status (2026-12-21):** done. `.github/dependabot.yml` covers npm, GitHub Actions, Docker, pip, Gradle and Compose.

**What:** Add Renovate Bot or Dependabot with auto-merge for patch updates and
weekly PR creation for minor/major updates.

**Why:** Before Dependabot, the project had no automated dependency update mechanism.
Stale dependencies accumulate CVEs and miss performance improvements. Trivy
catches known CVEs but does not proactively update.

**Standard:** OWASP A06 (vulnerable and outdated components).

---

## Quality Gate Matrix — Current vs Future

| Gate                 | Stage           | Current                     | Future Target                  |
| -------------------- | --------------- | --------------------------- | ------------------------------ |
| Type safety          | Pre-commit      | `strict: true`              | No change needed               |
| Linting              | Pre-commit      | Max 55 warnings             | Max 0 warnings                 |
| Unit tests           | Pre-push + CI   | 4,413 tests, thresholds     | 85% stmts minimum              |
| Secret scan          | Pre-commit + CI | Gitleaks v8.29.0            | No change needed               |
| Dependency audit     | Pre-push + CI   | HIGH/CRITICAL               | Add licence scan               |
| Coverage             | CI              | Enforced 78/69/79/80        | Enforce 85/70/80/85            |
| WCAG 2.2 AA          | CI (PR + night) | Blocking, contrast excluded | **Blocking** (zero violations) |
| Security pentest     | CI (PR + night) | Blocking                    | Blocking (critical subset)     |
| Performance          | CI (nightly)    | Lighthouse budget           | Core Web Vitals budget         |
| Mutation testing     | —               | Not implemented             | 60% mutation score             |
| SBOM                 | CI              | CycloneDX                   | CycloneDX on release           |
| API contracts        | Pre-commit      | Spec vs routes, fixtures    | OpenAPI per route              |
| ODRL enforcement     | —               | Transfers and queries       | Runtime enforcement            |
| Licence compliance   | CI              | Allowlist checked           | Allowlist enforcement          |
| IaC validation       | CI              | Kubescape (info)            | Blocking on critical           |
| Dependency freshness | GitHub          | Dependabot                  | Renovate Bot                   |

---

## Compliance Mapping

| Quality Gate        | BSI C5 | OWASP | EHDS      | WCAG   |
| ------------------- | ------ | ----- | --------- | ------ |
| TypeScript strict   | DEV-01 | —     | —         | —      |
| Oxlint              | DEV-02 | A03   | —         | —      |
| Unit tests          | DEV-03 | —     | —         | —      |
| Coverage thresholds | DEV-03 | —     | —         | —      |
| Secret scan         | DEV-08 | A07   | —         | —      |
| Dependency audit    | DEV-05 | A06   | —         | —      |
| Trivy scan          | DEV-05 | A06   | —         | —      |
| Security headers    | DEV-07 | A05   | —         | —      |
| WCAG audit          | —      | —     | —         | 2.2 AA |
| DSP TCK             | —      | —     | Art. 50   | —      |
| DCP compliance      | —      | —     | Art. 50   | —      |
| EHDS tests          | —      | —     | Art. 3–51 | —      |
| ODRL enforcement    | —      | A01   | Art. 44   | —      |
| SBOM                | OPS-04 | A06   | Art. 50   | —      |
| Licence compliance  | OPS-04 | —     | —         | —      |

---

## Related Documentation

- [Test Coverage Report](test-coverage-report.md) — Detailed per-file coverage
- [E2E Test Report](e2e-test-report.md) — Full JAD stack test results
- [Test Report](test-report.md) — Integration and unit test results
- [Simpl-Open Gap Analysis](simpl-ehds-gap-analysis.md) — EU middleware comparison
- [Planning & Roadmap](planning-health-dataspace-v2.md) — Implementation phases
