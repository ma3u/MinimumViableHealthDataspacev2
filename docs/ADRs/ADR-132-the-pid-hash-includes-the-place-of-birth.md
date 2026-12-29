# ADR-132: The PID hash includes the place of birth

**Status:** Accepted (2026-12-29)
**Date:** 2026-12-29
**Extends:** decisions 1, 2 and 4 of [ADR-067](ADR-067-a-pid-links-to-an-account-by-a-keyed-fingerprint.md); the rest of it stands
**Relates to:** [ADR-065](ADR-065-the-eudi-wallet-sign-in-identifies-the-person.md), [ADR-066](ADR-066-the-hub-runs-its-own-eudi-verifier-behind-a-wallet-only-gate.md), [ADR-036](ADR-036-operator-secrets-in-key-vault.md), #708

## Context

ADR-067 recognises a person by
`HMAC-SHA256(key, given name | family name | birth date)`. Two people who
share all three share the hash. The second one cannot link a wallet, which
ADR-067 accepts. It did not say the other half: **their wallet sign-in opens
the first person's account**, because the sign-in looks for the hash and
finds one. For a health record that is the worse failure. For a full name
with 5,000 bearers in Germany we estimate 0.17 other people with the same
birth date, for one with 30,000 bearers about one.

The PID has no unique identifier the hub could use instead. We looked at
every attribute of the
[German PID rulebook](https://gitlab.opencode.de/bmi/eudi-wallet/eidas-2.0-architekturkonzept/-/blob/ef2becea47caf39f0227094512fe7fdeebc1b305/architecture-proposal/content/features/PID/german-pid-rulebook.md):

| Attribute                       | In the hash? | Why                                                                                    |
| ------------------------------- | ------------ | -------------------------------------------------------------------------------------- |
| Given names, family name        | Yes, as now  | Stable, except when a person changes their name                                        |
| Birth date                      | Yes, as now  | Never changes                                                                          |
| **Place of birth** (`locality`) | **Yes, new** | Never changes, always in the PID, and separates people of one name and birth date      |
| Issuing authority or country    | No           | The same for everyone, so it separates no one, and its text can change                 |
| Issue and expiry date           | No           | The German PID has no issue date; a PID is renewed often, so the account would be lost |
| Document number                 | No           | Not in the German PID, and new with every document                                     |
| Address, nationality            | No           | Change during a life                                                                   |
| Birth name                      | No           | Optional and often empty                                                               |

## Decision

1. **The hash is computed over the given names, the family name, the birth
   date and the place of birth**, with the same HMAC-SHA256 and the same key:
   `HMAC-SHA256(key, JSON ["pid-v2", given, family, birth date, locality])`.
   JSON keeps the fields apart and the label keeps the new input apart from
   the old. The value keeps its form, `k<n>:<64 hex>`, so the Keycloak
   attribute and its pattern do not change.
2. **`ß` counts as `ss`.** Documents write a name in capitals, where Groß
   becomes GROSS. The old hash took these for two people.
3. **Nothing from the PID's issue goes in.** A renewed PID, a new ID card or a
   new phone gives the same hash, and the same account.
4. **A missing place is not an empty place.** Some ID documents have no place
   of birth; the PID then says so, and the hash is computed with an empty one.
   A wallet that did not share the place gets no hash and no sign-in. The hub
   never falls back to the hash without the place.
5. **An old link moves over by itself.** The hub looks for the new hash first,
   then for the old one. An account found by the old hash is signed in to and
   gets the new hash in the same step. After that the old hash finds nothing.
6. **A switch turns it on: `EUDI_PID_BIRTHPLACE=true`.** It stays off until a
   registration certificate names the place of birth, because a relying party
   may not ask for more than it registered (eIDAS Art. 5b(3)) and d-you
   refuses such a request. While it is off, nothing changes. The switch, the
   consent texts and the privacy notice change in one release.

## Consequences

- Two people with the same name and birth date, born in different places, have
  accounts of their own. People who share the place as well remain
  indistinguishable: the second one to link is refused, as before, and their
  sign-in opens the first account. This is now far rarer, not impossible, and a
  service with real health data needs a second check for it.
- **An account that has not moved over keeps the old gap, once.** If a
  namesake signs in before its owner, the hub opens the account and writes the
  namesake's hash on it. The owner can still sign in by password, disconnect
  the wallet and connect their own. We accept this because the hub's linked
  accounts are sandbox accounts with synthetic data. A hub that uses real PIDs
  must start with the switch on, so that it never holds an old link.
- Turning the switch off again locks out every account that has moved over
  until its owner connects the wallet again.
- A changed name still changes the hash. The person signs in by password and
  connects the wallet again.
- A new key still breaks every link (ADR-067). Looking for two hashes, as
  decision 5 does, is also how a key change could move links over; it is not
  built.
- The registration certificate must be issued again, with the place of birth
  in it.

## Alternatives rejected

- **Add issuer and issue date**, as first proposed. The issuer separates no
  one, and the issue date would cut a person off from their account at every
  renewal.
- **Make everybody link again.** Simpler, and it closes the old gap at once,
  but a person who only ever used the wallet and did not keep the generated
  password would lose the account.
- **Ask for the password before an old link moves over.** Closes the gap, with
  the same loss for people without the password.
- **A wallet pseudonym.** The best answer for a returning person, and still
  the plan of ADR-067, but d-you offers none at its launch.
