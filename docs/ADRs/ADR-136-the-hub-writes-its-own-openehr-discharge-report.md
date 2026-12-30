# ADR-136: The hub writes its own openEHR discharge report

Date: 2026-12-30

**Status:** Accepted (2026-12-30)
**Relates to:** [ADR-116](ADR-116-openehr-is-an-optional-source-through-ehrbase-openfhir-and-eos.md) (openEHR as an optional source; templates and mappings are files, contributed upstream)

## Context

The hospital discharge report is one of the six priority categories of EHDS
[Art. 14(1)](https://eur-lex.europa.eu/eli/reg/2025/327/oj), and the only document of #1386's
Level 1 an openEHR record could not be exchanged as. ADR-116 takes templates and mappings from
others. For this one there is no set to take: the openEHR CKM lists 306 templates and none for
discharge, and neither openFHIR's tests, nor freshEHR's EHDS set, nor the
[FHIRconnect library](https://github.com/SevKohler/FHIRconnect-mapping-lib) maps one
(checked 2026-12-30). Slovenia's [eKarton discharge summary](https://discourse.openehr.org/t/ehds-compliant-openehr-templates/17457)
is a national template, shared as a link to a sandbox viewer, with no licence stated and no
FHIRconnect mapping.

## Decision

1. The hub writes the template and the FHIRconnect mapping set itself, to the
   [HL7 Europe Hospital Discharge Report 1.0.0](https://hl7.eu/fhir/hdr/).
2. It models nothing new. [`discharge_template.py`](../../scripts/openehr/discharge_template.py)
   joins published archetypes, pinned by checksum, with the diagnosis and procedure of the EPS
   template, so the EPS mappings serve both documents.
3. The template is CC-BY-SA 4.0, as the archetypes are; the mappings are Apache-2.0.
4. Both are drafts (`0.1.0-alpha`, `0.0.1-alpha`) meant for upstream. When upstream publishes a
   set, the hub takes that one and deletes its own.
5. The example that goes through the round trip is a reference, not a record: it has its own subject
   namespace, and nothing imports it into the graph.

## Consequences

- A stay, its diagnoses, its procedures and the hospital course go to openEHR and come back.
- openFHIR's output does not pass the European profile. The patient and the author are missing, the
  document names no language, and a date without a time gains one without a time zone. With these
  four put right the document validates with no error. The hub's own document builder has to add
  them, as it does for the patient summary; it does not write a discharge report yet.
- Medication, allergies and results on discharge are not in the template yet.
- No clinician has reviewed the template. That is part of offering it upstream.

## Alternatives considered

- **Wait for upstream.** No one has announced one.
- **Take the eKarton template.** Without a licence it cannot be copied here, and its mapping would
  still have to be written. It stays the first candidate for a joint European template.
- **Reuse the patient summary template.** It has no place for the stay or the hospital course.
