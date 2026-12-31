---
type: runbook
title: Attacks on the hub, what an alert means and what to do
description: The three attack alerts and the sign-in lockout, with the log queries to look at first, how to open a locked account, how to roll both out and how to undo them.
resource: scripts/azure/set-attack-alerts.sh, scripts/azure/wire-keycloak-lockout.sh, scripts/azure/wire-keycloak-events.sh, .github/workflows/cost-guards.yml
tags: [runbook, azure, security, alerts, keycloak, lockout, issue-586]
timestamp: 2026-12-30T00:00:00Z
---

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-31 · [All documents](../../README.md) · Previous: [Keycloak realm drift](keycloak-realm-drift.md) · Next: [Database certificate check](postgres-certificate-check.md)

<details open>
<summary>Contents</summary>

- [Look first](#look-first)
  - [Failed sign-ins](#failed-sign-ins)
  - [Refused API addresses](#refused-api-addresses)
  - [A hidden file was served](#a-hidden-file-was-served)
- [The lockout](#the-lockout)
- [Switching it on](#switching-it-on)
- [Undoing it](#undoing-it)

</details>

<!-- docs-index:end -->

Every public address is scanned many times a day. That is normal and needs
nobody. Three alerts mail the action group `mvhd-ops` when it is more than
that, and a lockout slows down anyone who guesses passwords.

**State on 2026-12-31:** the alerts and the lockout are on. The first alert came
the same day, from our own Demo Smoke; the limit was raised for that. A real
lock on the live realm has not been tried.

| Alert                     | It fires when                                              | First question                                |
| ------------------------- | ---------------------------------------------------------- | --------------------------------------------- |
| `mvhd-signin-failures`    | more than 15 failed password sign-ins in 30 minutes        | Did one of them succeed?                      |
| `mvhd-api-search`         | more than 200 different `/api` addresses refused in 30 min | Is somebody trying other people's records?    |
| `mvhd-hidden-file-served` | a file such as `.env` was answered with 2xx                | What was in the answer? Treat it as a finding |

## Look first

The same rules over the last days, with every time they would have fired:

```bash
./scripts/azure/set-attack-alerts.sh check 7
```

It needs a fresh `az login`, reads the logs and changes nothing. The queries
below go into the workspace `mvhd-logs` in the Azure portal, under Logs.

### Failed sign-ins

How many, on which application, and why:

```kusto
ContainerAppConsoleLogs_CL
| where TimeGenerated > ago(2h)
| where ContainerAppName_s == "mvhd-keycloak" and Log_s has "LOGIN_ERROR"
| extend Error = extract(@'error="([^"]+)', 1, Log_s), Client = extract(@'clientId="([^"]+)', 1, Log_s)
| summarize Tries = count(), First = min(TimeGenerated), Last = max(TimeGenerated) by Error, Client
| order by Tries desc
```

- `user_not_found`: a name the realm does not have. Somebody works through a
  list of names; none of them can get in.
- `invalid_user_credentials`: the name exists and the password was wrong.
  This is the one to follow up.
- `user_temporarily_disabled`: the lockout refused the attempt.
- `client_not_found`: the health probe. It does not count for the alert.

The log often lacks the name that was tried, and it never has the sign-ins
that worked. Keycloak keeps both for seven days. The newest names that failed:

```bash
./scripts/azure/wire-keycloak-events.sh --check
```

One account's sign-ins, good and bad, newest first:

```bash
./scripts/azure/wire-keycloak-events.sh --account <name>
```

A `LOGIN` right after a row of `LOGIN_ERROR` that its owner cannot explain
means the password is known. Set a new one, which also ends every session of
the account, then see what it did in the
[query audit chain](query-audit-chain.md). Not for a demo login: its password
is published on purpose, so a success there proves nothing.

```bash
./scripts/azure/secure-accounts.sh <name>
```

### Refused API addresses

```kusto
ContainerInstanceLog_CL
| where TimeGenerated > ago(2h) and Message has "handled request"
| extend r = parse_json(Message)
| extend Host = tostring(r.request.host), Path = tostring(r.request.uri), Status = toint(r.status)
| where Path startswith "/api/" and Status in (401, 403, 404)
| summarize Requests = count(), First = min(TimeGenerated), Last = max(TimeGenerated) by Host, Path, Status
| order by First asc
```

Addresses that differ only in a number or an id are a search for records.
Refused means the hub held. Then ask the same query for `Status == 200` on
the same kind of address: that is the one that matters. Addresses of software
the hub does not run come from a scanner and need nothing.

Our own tests cause refusals too: the daily Demo Smoke calls every route once
without a session, 123 addresses on 2026-12-31. If the times match a run of
[`demo-smoke.yml`](../../../.github/workflows/demo-smoke.yml), it was us; then
raise the limit in the script rather than muting the rule. A unit test keeps
the limit above the number of routes.

### A hidden file was served

Open the address yourself. A page of the app with status 200 is a false
alarm: fix the route so that it answers 404. A real file is a leak:

1. Take it offline, by a fix or by stopping the app that serves it.
2. Replace every secret in it. Assume it was copied.
3. Write down what was in it and since when. Personal data in it starts the
   72 hours of
   [GDPR Art. 33](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng#art_33).

## The lockout

After 10 wrong passwords an account waits one minute, after another 10 two
minutes, and never more than five. The right password, or 15 minutes without a
wrong one, sets the count back. The values are in
[`jad/keycloak-realm.json`](../../../jad/keycloak-realm.json).

It is short on purpose. The names of the demo accounts are published, so
anybody can lock one. A locked account shows the same message as a wrong
password. Open all accounts at once, for example before a demo:

```bash
./scripts/azure/wire-keycloak-lockout.sh --unlock
```

The lockout counts per account. Somebody who tries one password on many names
is not slowed down, which is what `mvhd-signin-failures` is for.

## Switching it on

Neither step restarts anything or signs anybody out.

1. The alerts. The workflow creates them after the cost guards; its summary
   must say `true` for all three. By list price the three rules cost about
   1.50 USD a month together.

   ```bash
   gh workflow run cost-guards.yml
   ```

2. The lockout, from a laptop with a fresh `az login`. It reads the setting
   back and fails if the realm differs from the file.

   ```bash
   ./scripts/azure/wire-keycloak-lockout.sh
   ```

3. After the next Demo Smoke run, `set-attack-alerts.sh check 1`: our own
   tests must stay below the limit of 200 addresses.

The realm file is read only when a realm is created, so repeat step 2 after a
change to its values. `--check` compares the two without changing anything.

## Undoing it

```bash
./scripts/azure/set-attack-alerts.sh remove
```

```bash
./scripts/azure/wire-keycloak-lockout.sh --off
```

`remove` needs an account that may delete alert rules. The next run of
`cost-guards.yml` creates them again, so take the step out of the workflow
too.
