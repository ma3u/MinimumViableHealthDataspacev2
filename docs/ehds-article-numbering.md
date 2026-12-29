# EHDS article numbering: proposal vs adopted

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-11-07 · [All documents](README.md) · Previous: [What the hub implements](ehds/regulation-implementation.md) · Next: [The person's journey](ehds/person-journey.md)

<details open>
<summary>Contents</summary>

- [Chapter IV, secondary use](#chapter-iv-secondary-use)
- [Elsewhere](#elsewhere)
- [Dates, from Art. 105](#dates-from-art-105)
- [The retention claim, resolved](#the-retention-claim-resolved)

</details>

<!-- docs-index:end -->

Most EHDS article references in this repository are the numbers from the 2022
proposal, [COM(2022) 197 final](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:52022PC0197). The Regulation was renumbered before adoption, and
the adopted numbers in [Regulation (EU) 2025/327](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng) are different, in places by more
than twenty.

This matters in one specific room. A regulator who knows the Regulation reads
"secure processing environment, Art. 50" and sees [Art. 50](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_50) of the adopted text,
which is _Applicability to health data holders_. The claim looks wrong even
though the substance is right.

**New material uses the adopted numbers.** Existing material has not been
rewritten: roughly 48 files carry proposal numbers, and a mass renumber before a
demo is the kind of change that quietly breaks something. Use this table when
reading them, and correct a file whenever you are editing it anyway.

## Chapter IV, secondary use

| [Proposal](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:52022PC0197) | Title in the proposal                       |                                                            Adopted | Title as adopted                                   |
| -------------------------------------------------------------------------------------: | ------------------------------------------- | -----------------------------------------------------------------: | -------------------------------------------------- |
|                                                                                     33 | Minimum categories of electronic data       | **[51](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_51)** | Minimum categories of electronic health data       |
|                                                                                     34 | Purposes for secondary use                  | **[53](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_53)** | Purposes for which data can be processed           |
|                                                                                     35 | Prohibited secondary use                    | **[54](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_54)** | Prohibited secondary use                           |
|                                                                                     36 | Health data access bodies                   | **[55](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_55)** | Health data access bodies                          |
|                                                                                     37 | Tasks of health data access bodies          | **[57](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_57)** | Tasks of health data access bodies                 |
|                                                                                     38 | Obligations towards natural persons         | **[58](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_58)** | Obligations towards natural persons                |
|                                                                                     39 | Reporting by health data access bodies      | **[59](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_59)** | Reporting by health data access bodies             |
|                                                                                     41 | Duties of data holders                      | **[60](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_60)** | Duties of health data holders                      |
|                                                                                     42 | Fees                                        | **[62](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_62)** | Fees                                               |
|                                                                                     43 | Penalties by health data access bodies      | **[63](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_63)** | Enforcement by health data access bodies           |
|                                                                                     44 | Data minimisation and purpose limitation    | **[66](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_66)** | Data minimisation and purpose limitation           |
|                                                                                     45 | Data access applications                    | **[67](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_67)** | Health data access applications                    |
|                                                                                     46 | Data permit                                 | **[68](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_68)** | Data permit                                        |
|                                                                                     47 | Data request                                | **[69](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_69)** | Health data request                                |
|                                                                                     49 | Access from a single data holder            | **[72](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_72)** | Simplified procedure, trusted health data holder   |
|                                                                                     50 | Secure processing environment               | **[73](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_73)** | Secure processing environment                      |
|                                                                                     51 | Joint controllers                           | **[74](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_74)** | Controllership                                     |
|                                                                                     52 | Cross-border infrastructure (HealthData@EU) | **[75](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_75)** | HealthData@EU                                      |
|                                                                                     53 | Access to cross-border sources              | **[76](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_76)** | Access to cross-border registries or databases     |
|                                                                                     55 | Dataset description                         | **[77](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_77)** | Dataset description and dataset catalogue          |
|                                                                                     56 | Data quality and utility label              | **[78](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_78)** | Data quality and utility label                     |
|                                                                                     57 | EU Datasets Catalogue                       | **[79](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_79)** | EU dataset catalogue                               |
|                                                                                     58 | Minimum dataset specifications              | **[80](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_80)** | Minimum specifications for datasets of high impact |

No successor: proposal Art. 40 (data altruism in health) and Art. 54 (mutual
recognition) were absorbed elsewhere. Proposal Art. 48 (public sector bodies without a data permit) was dropped: a public sector body processes health data only under a data permit or a health data request, like any health data user ([Art. 54](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_54) as adopted), and [Art. 53](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_53)(2) reserves purposes (a) to (c) to it. New in the adopted text with no proposal
counterpart: [Art. 56](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_56) (Union health data access service), [Art. 61](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_61) (duties of
health data users), [Art. 70](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_70) (templates), [Art. 71](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_71) (opt-out from secondary use),
[Art. 81](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_81) (right to complain).

## Elsewhere

| [Proposal](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:52022PC0197) | Subject                                | Adopted                                                                                                                                                        |
| -------------------------------------------------------------------------------------: | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|                                                                                      3 | Rights of natural persons, primary use | **[3](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_3) to [10](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_10)** (split into eight articles) |
|                                                                                      5 | Priority categories, primary use       | **[14](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_14)**                                                                                             |
|                                                                                      6 | European EHR exchange format           | **[15](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_15)**                                                                                             |
|                                                                                      9 | Identification management              | **[16](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_16)**                                                                                             |
|                                                                                     10 | Digital health authority               | **[19](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_19)**                                                                                             |
|                                                                                     12 | MyHealth@EU                            | **[23](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_23)**                                                                                             |
|                                                                                     29 | Risks and serious incidents            | **[44](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_44)**                                                                                             |
|                                                                                     59 | Capacity building                      | **[82](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_82)**                                                                                             |
|                                                                                     64 | EHDS Board                             | **[92](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_92)**                                                                                             |
|                                                                                     65 | Tasks of the EHDS Board                | **[94](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_94)**                                                                                             |
|                                                                                     66 | Joint controllership groups            | **[95](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_95)** (now steering groups)                                                                       |
|                                                                                     72 | Entry into force and application       | **[105](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_105)**                                                                                           |

There is no constant offset. Art. 36 shifts by 19, Art. 37 by 20, Art. 46 by 22,
Art. 50 by 23. Look it up rather than adding a number.

## Dates, from [Art. 105](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_105)

| Date          | What applies                                                                                                                                                                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 26 March 2027 | The Regulation generally. Access bodies and national contact points designated and notified ([Art. 55](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_55)(6), [75](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_75)(1)).       |
| 26 March 2029 | [Chapter IV](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#cpt_IV) in full. [Chapter II](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#cpt_II) for the first priority categories of data.                                              |
| 26 March 2031 | The further data categories in [Art. 51](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_51)(1)(b), (f), (g), (m), (p), and [Chapter III](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#cpt_III) for EHR systems already in service. |
| 26 March 2035 | Third-country participation in HealthData@EU, [Art. 75](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_75)(5).                                                                                                                          |

## The retention claim, resolved

[`docs/audit-retention-policy.md`](audit-retention-policy.md) used to cite "EHDS Art. 50(3)" for a ten-year
retention duty on access events. Nothing sourced the ten years. The adopted
[Art. 73](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng#art_73)(1)(e) requires access logs for at least one year, and the policy now
keeps twelve months as that floor ([#694](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/694)).
