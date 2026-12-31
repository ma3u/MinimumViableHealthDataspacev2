# ADR-139: Discharge medication is what the source marks as such

Date: 2026-12-30

**Status:** Accepted (2026-12-30)
**Relates to:** [ADR-138](ADR-138-the-discharge-report-is-built-from-the-coded-stay.md) (the discharge report is built from the coded stay)

## Context

The hub's discharge report had diagnoses and procedures. The European profile also has sections for
laboratory results, discharge medication and allergies.

A patient goes home with some of the drugs given in hospital, not with all. FHIR says which: a
prescription can have the category
[`discharge`](https://terminology.hl7.org/CodeSystem-medicationrequest-category.html). The graph kept
neither that category nor the stay of a prescription.

## Decision

1. A prescription is in the report only when its source marks it `discharge` and names the stay. The
   loader keeps the category and links it with `PRESCRIBED_DURING`.
2. Laboratory results are the ones linked to the stay (`PART_OF`), all of them. The hub does not pick
   the significant ones.
3. Allergies are the patient's, as known when the report is written.
4. A section without data says that the record has none, never that there was none.
5. The dosage is not loaded. It is free text, and ADR-138 keeps free text out of the graph.

## Consequences

- The report never presents a drug given on the ward as one to take at home.
- Many systems do not set the category. Their reports have an empty medication section that says so.
- Records already in the graph have no such link until they are loaded again.
- openEHR records do not fill these sections: the hub's template (ADR-136) has only the stay, the
  diagnoses, the procedures and the hospital course.

## Alternatives considered

- **Take every prescription written during the stay.** It would list drugs for the ward as drugs for
  home.
- **Take what was active on the day of discharge.** The graph does not know when most prescriptions
  ended, so this is a guess about medication.
