# Art. 9 access log from an openEHR CDR

Written by `scripts/openehr/access_log.py check` (#1386 A5, EHDS Art. 9, ADR-045).

| Person | Writes copied from the CDR | Reads by the hub |
| ------ | -------------------------- | ---------------- |
| `9fcadfa3-8101-830a-b36f-0c0f274143d4` | 1 | 1 |
| `P1` | 2 | 2 |
| `P2` | 2 | 2 |
| `fhir-pat-1002` | 1 | 1 |
| `patient-2000` | 1 | 1 |
| `sandbox-demo` | 2 | 2 |

| Check | Result | Observed |
| ----- | ------ | -------- |
| Every version in the CDR is on the chain as a cdr-commit | pass | 9 appended, 9 versions in the CDR |
| Copying again appends nothing | pass | 0 appended by the second copy |
| Every read of path 1 is on the chain as a cdr-read | pass | 9 appended, 9 compositions read |
| The record chain verifies | pass | audit chain "record": intact, 18 record(s) |
| No name or clinical value is on the chain | pass | none of 46 names and values found |

EHRbase 2.40.0 records commits (AUDIT_DETAILS per version) and no reads: a
client that reads a composition over the REST API or AQL leaves no trace in
the CDR. The hub's own reads are on the chain because path 1 records them;
anyone else's are not, and cannot be derived.
