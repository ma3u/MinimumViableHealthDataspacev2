# ADR-108: The SPE workspaces start when someone who may use them signs in

Date: 2026-11-30

**Status:** Accepted (2026-11-30).
**Amends:** [ADR-072](ADR-072-spe-workspaces-start-on-demand.md) decision 2, "Who starts and stops": a sign-in is added to what starts a workspace. ADR-072 is not edited; its other decisions stand, the idle stop and the evening stop among them.
**Relates to:** [ADR-053](ADR-053-everything-stops-off-hours.md), [ADR-069](ADR-069-two-spe-workspaces-as-aci-confidential-containers.md)

## Context

Under ADR-072 a workspace starts when an operator or the access body presses Start, or when a federated query needs a stopped one. Either way the person waits: a cold start takes 3 to 4 minutes (attest to Trustee, release the key, load the data; measured 2026-11-02), and the query that triggered it is answered 503 with `Retry-After` until then.

On 2026-11-30 the operator opened `/admin/attestation` right after signing in, SPE-1 was still starting, and the page had to wait for it. Everyone who signs in with a role that can use a workspace goes on to need one within minutes, so the start can begin at the sign-in instead.

## Decision

1. **A sign-in starts both workspaces** when the session holds a role whose query may already start a stopped workspace: `EDC_ADMIN`, `HDAB_AUTHORITY` or `DATA_USER` (`SPE_QUERY_START_ROLES` in `ui/src/lib/spe-power.ts`). A patient, a data holder or a trust centre operator signing in starts nothing.
2. **Only what is stopped.** ARM's power state decides: a workspace that runs or is starting is left alone, and so is one ARM cannot tell about. Off Azure nothing happens; the compose workspaces are started with compose.
3. **Audited first, as a press of Start is** (#1236): one `spe-start` record per workspace on the admin audit chain, with the signed-in user as actor and the reason "Started at sign-in (ADR-108)". If the chain cannot record it, nothing starts. A start ARM refuses is recorded as a failure.
4. **The sign-in never waits for it.** NextAuth's `events.signIn` (`ui/src/lib/auth.ts`) calls `startSpesAtSignIn()` without awaiting it, and it never throws.
5. **The stops are unchanged.** A workspace nobody queries stops itself after 30 minutes (ADR-072 decision 5), and the evening run stops both (ADR-053). Signing in outside office hours finds the hub stopped, so it starts nothing either.

## Consequences

- The cold start runs while the person finds their way to the page or query that needs it. A query sent more than 4 minutes after signing in no longer meets a 503.
- Each such sign-in costs up to 30 minutes of two container groups when no workspace is then used: about €0.13 an hour per group (ADR-072), so at most about €0.07 per sign-in.
- The admin audit chain gets two `spe-start` records per sign-in that found the workspaces stopped.
- `/api/admin/spe` now waits up to 15 s for the proxy rather than 5 s. The proxy waits up to 12 s for a workspace that is still booting, so a shorter wait made the whole status say the proxy was unreachable while SPE-1 started.
