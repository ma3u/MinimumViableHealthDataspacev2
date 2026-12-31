# ADR-138: The discharge report is built from the coded stay, not the clinician's text

Date: 2026-12-30

**Status:** Accepted (2026-12-30)
**Relates to:** [ADR-136](ADR-136-the-hub-writes-its-own-openehr-discharge-report.md) (the openEHR template and mappings)

## Context

ADR-136 brings a hospital stay out of an openEHR record as FHIR, but that FHIR does not pass the
European profile, and the hub had no builder for a discharge report. The hub builds its other
documents from the graph (#1171), and the graph kept only the day a stay began.

A discharge report also has a hospital course: free text a clinician wrote. In the graph, every
signed-in role can open an Encounter node
([`/api/graph/node`](../../ui/src/app/api/graph/node/route.ts)), a researcher too, and free text can
name a person in ways no property filter finds.

## Decision

1. The graph keeps the coded facts of a stay: its end, its reason, where the patient came from and
   went to, and links to the diagnoses (`RECORDED_DURING`) and procedures (`PERFORMED_DURING`).
2. The hospital course is not stored. The document has the section and says that the hospital's own
   report holds the text.
3. The hub writes a discharge report for a finished inpatient stay whose end it knows, and for no
   other. It never guesses a day of discharge.
4. The hub is the document's author and custodian, as for the Patient Summary.

## Consequences

- `GET /api/patient/documents/discharge-report` serves the document to the patient and the operator.
  It passes `bundle-eu-hdr` 1.0.0 with no error, also for a stay that came from an openEHR record.
- The stays already in the graph have no end, so they yield no report until they are loaded again.
- The clinician who wrote the original report is not named.

## Alternatives considered

- **Store the text and hide it by role.** Every reader of the graph would need the rule: the node
  view, the question assistant, the SPE extracts. One miss shows it.
- **Pass openFHIR's document on.** It is not a valid European report, and it exists only for records
  that came from openEHR.
