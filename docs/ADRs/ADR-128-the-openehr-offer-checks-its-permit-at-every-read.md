# ADR-128: The openEHR offer checks its permit at every read

Date: 2026-12-26

**Status:** Accepted (2026-12-26, by the maintainer: "Accept ADR-128"); proposed 2026-12-26
**Tracks:** [#1386](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/1386) step A7
**Relates to:** [ADR-116](ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md) decision 7 (DSP and DCP stay optional), [ADR-062](ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md) (Art. 71), [ADR-077](ADR-077-a-minimal-set-of-standard-data-sharing-policies.md) (standard policies), [ADR-095](ADR-095-a-push-data-plane-on-the-dataplane-sdk-beside-siglet.md) (push), [ADR-121](ADR-121-the-permit-chooses-what-an-spe-workspace-receives.md) (the permit chooses)

## Context

AlphaKlinik Berlin's openEHR records are to be offered over the Dataspace
Protocol. Three things about the hub's other offers do not fit data that needs
a data permit (EHDS Art. 68):

- An asset id such as `fhir-cohort-bundle` names no dataset, so the UI's permit
  gate falls back to any valid permit of the consumer.
- The gate runs when a transfer starts. A revoked permit does not stop a
  transfer that is already running, and a consumer with its own connector never
  meets the UI.
- The policy names the permit, but EDC does not evaluate that constraint.

## Decision

1. **The asset has the dataset's id**, `dataset:alphaklinik-openehr-cdr`, under
   the existing policy `mvhd-ehds-permit-spe`. The permit, the agreement and the
   access token then name the same thing. The UI's gate holds an asset whose id
   starts with `dataset:` to a permit for that dataset.
2. **The holder checks the permit on every read.** The proxy's
   `/openehr/records` answers a dataspace transfer only, and only while a permit
   for this dataset, held by the token's consumer, is approved and not expired.
   A refusal is a 403 and goes on the access record like a read.
3. **Only the dataset's records leave**: those an openEHR import wrote or
   confirmed, not the rest of the patient's record. Opted-out persons stay out.
4. **The holder pseudonymises before release**, a pull as well as a push. The
   record ids are replaced too, since the seeds put the patient's id into them.

## Consequences

- Revoking a permit stops a running transfer at its next read.
- An administrator who pulls this dataset through the UI sees pseudonyms too.
- The hub's other assets are unchanged: they keep the any-permit fallback, and
  their record ids still carry the seeds' patient ids.
- The offer is optional. `jad/seed-data-assets.sh` registers it; primary use and
  the SPE path need no connector.
