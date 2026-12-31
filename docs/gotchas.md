# Gotchas

<!-- docs-index:start, written by scripts/gen-docs-index.py -->

**Last updated:** 2026-12-31 · [All documents](README.md) · Previous: [Stack and environment](developer/stack-and-environment.md) · Next: [What the hub implements](ehds/regulation-implementation.md)

<details>
<summary>Contents</summary>

- [2026-12-31: a draft's green E2E stayed on the commit once it was marked ready](#2026-12-31-a-drafts-green-e2e-stayed-on-the-commit-once-it-was-marked-ready)
- [2026-12-31: Azure keeps a budget's start date, so a script worked for one month only](#2026-12-31-azure-keeps-a-budgets-start-date-so-a-script-worked-for-one-month-only)
- [2026-12-30: an element passed to a client component can arrive without a type](#2026-12-30-an-element-passed-to-a-client-component-can-arrive-without-a-type)
- [2026-12-30: the public names were away for seconds, and no app showed it](#2026-12-30-the-public-names-were-away-for-seconds-and-no-app-showed-it)
- [2026-12-30: a second `az login` in a workflow keeps the old access token](#2026-12-30-a-second-az-login-in-a-workflow-keeps-the-old-access-token)
- [2026-12-29: LIMIT at the end of a Cypher list limits the answer, not the work](#2026-12-29-limit-at-the-end-of-a-cypher-list-limits-the-answer-not-the-work)
- [2026-12-29: the API collection counted its loud skips as passes](#2026-12-29-the-api-collection-counted-its-loud-skips-as-passes)
- [2026-12-28: npx installed a bru whose dependency did not exist yet](#2026-12-28-npx-installed-a-bru-whose-dependency-did-not-exist-yet)
- [2026-12-28: `sslmode=verify-full` is spelled differently by every driver](#2026-12-28-sslmodeverify-full-is-spelled-differently-by-every-driver)
- [2026-12-27: EDC does not end a transfer whose data plane reports an error](#2026-12-27-edc-does-not-end-a-transfer-whose-data-plane-reports-an-error)
- [2026-12-26: a Cypher lock on the property you then read locks nothing](#2026-12-26-a-cypher-lock-on-the-property-you-then-read-locks-nothing)
- [2026-12-25: ACI cannot change a container group's memory, and deleting one drops its roles](#2026-12-25-aci-cannot-change-a-container-groups-memory-and-deleting-one-drops-its-roles)
- [2026-12-24: an SPE extract outgrew V8's longest string](#2026-12-24-an-spe-extract-outgrew-v8s-longest-string)
- [2026-12-23: an SPE extract outgrew Node's 1 GB heap](#2026-12-23-an-spe-extract-outgrew-nodes-1-gb-heap)
- [2026-12-22: a participantId in a management path steered the hub's service token](#2026-12-22-a-participantid-in-a-management-path-steered-the-hubs-service-token)
- [2026-12-21: kafka-clients 4.4.0 cannot push to Azure Event Hubs](#2026-12-21-kafka-clients-440-cannot-push-to-azure-event-hubs)
- [2026-12-21: a revision restart did not give pmanager its new config](#2026-12-21-a-revision-restart-did-not-give-pmanager-its-new-config)
- [2026-12-10: a Neo4j started by another program in its own image, three things it does not say](#2026-12-10-a-neo4j-started-by-another-program-in-its-own-image-three-things-it-does-not-say)
- [2026-11-26: a gating EEHRxF profile can fail every resource with CI green](#2026-11-26-a-gating-eehrxf-profile-can-fail-every-resource-with-ci-green)
- [2026-11-25: Event Hubs answers a consumer group's offsets to a consumer, not to the admin client](#2026-11-25-event-hubs-answers-a-consumer-groups-offsets-to-a-consumer-not-to-the-admin-client)
- [2026-11-24: after a restart of the data plane the proxy refused its tokens for up to 30 s](#2026-11-24-after-a-restart-of-the-data-plane-the-proxy-refused-its-tokens-for-up-to-30-s)
- [2026-11-20: a day of ECG was 1,440 requests, and the proxy allows a participant 200 heavy ones a minute](#2026-11-20-a-day-of-ecg-was-1440-requests-and-the-proxy-allows-a-participant-200-heavy-ones-a-minute)
- [2026-11-19: siglet renews a token only with three things nothing created, and its hour cannot be shortened](#2026-11-19-siglet-renews-a-token-only-with-three-things-nothing-created-and-its-hour-cannot-be-shortened)
- [2026-11-19: a push that finishes fast is refused by the consumer, and EDC does not ask again](#2026-11-19-a-push-that-finishes-fast-is-refused-by-the-consumer-and-edc-does-not-ask-again)
- [2026-11-19: the control plane image cannot verify an ES256 token](#2026-11-19-the-control-plane-image-cannot-verify-an-es256-token)
- [2026-11-19: a pull is pseudonymised in the UI, so a push would have carried names](#2026-11-19-a-pull-is-pseudonymised-in-the-ui-so-a-push-would-have-carried-names)
- [2026-11-19: on EDC RC8 a Linked Data credential meets no verifier, and the refusal has a new name](#2026-11-19-on-edc-rc8-a-linked-data-credential-meets-no-verifier-and-the-refusal-has-a-new-name)
- [2026-11-19: a rehearsal that keeps the Neo4j volume fails EEHR-3.4 and Bruno 03/02](#2026-11-19-a-rehearsal-that-keeps-the-neo4j-volume-fails-eehr-34-and-bruno-0302)
- [2026-11-18: CodeQL for Swift cannot run on macOS 27, Rosetta or not](#2026-11-18-codeql-for-swift-cannot-run-on-macos-27-rosetta-or-not)
- [2026-11-17: on EDC RC7 the issuer could not sign, because its key has a new name in Vault](#2026-11-17-on-edc-rc7-the-issuer-could-not-sign-because-its-key-has-a-new-name-in-vault)
- [2026-11-12: on EDC RC6 no credential arrived, and nothing said why](#2026-11-12-on-edc-rc6-no-credential-arrived-and-nothing-said-why)
- [2026-11-12: the deploy hold for load tests never held; the workflow token cannot read repository variables](#2026-11-12-the-deploy-hold-for-load-tests-never-held-the-workflow-token-cannot-read-repository-variables)
- [2026-11-11: a transfer needs a data plane on the consumer's side, and a failed transfer policy reads "agreement not found or not valid"](#2026-11-11-a-transfer-needs-a-data-plane-on-the-consumers-side-and-a-failed-transfer-policy-reads-agreement-not-found-or-not-valid)
- [2026-11-11: a build from nothing met two things Azure decides, not the scripts](#2026-11-11-a-build-from-nothing-met-two-things-azure-decides-not-the-scripts)
- [2026-11-11: a `contracts` load run on Azure left 132 negotiations retrying, and real ones queued behind them](#2026-11-11-a-contracts-load-run-on-azure-left-132-negotiations-retrying-and-real-ones-queued-behind-them)
- [2026-11-11: four things the first CFM deploy on Container Apps found](#2026-11-11-four-things-the-first-cfm-deploy-on-container-apps-found)
- [2026-11-11: a DCP scope extractor runs on the provider's messages too, and the consumer answers 401](#2026-11-11-a-dcp-scope-extractor-runs-on-the-providers-messages-too-and-the-consumer-answers-401)
- [2026-11-09: a NATS restart takes the control plane's task streams, and every negotiation answers 500](#2026-11-09-a-nats-restart-takes-the-control-planes-task-streams-and-every-negotiation-answers-500)
- [2026-11-06: `$(curl -w '%{http_code}' ... || echo 000)` is never 000](#2026-11-06-curl--w-http_code---echo-000-is-never-000)
- [2026-11-06: the compose stack is EDC 1.0, and an old volume lacks its databases](#2026-11-06-the-compose-stack-is-edc-10-and-an-old-volume-lacks-its-databases)
- [2026-11-06: EDC 1.0 ignores `edc.iam.trusted-issuer`, and says nothing](#2026-11-06-edc-10-ignores-edciamtrusted-issuer-and-says-nothing)
- [2026-11-06: a Container App reads a secret volume only when its revision starts](#2026-11-06-a-container-app-reads-a-secret-volume-only-when-its-revision-starts)
- [2026-11-06: ARM answers an ACI start only after 15 to 40 s](#2026-11-06-arm-answers-an-aci-start-only-after-15-to-40-s)
- [2026-11-05: `az containerapp update --set` is `--set-env-vars`](#2026-11-05-az-containerapp-update---set-is---set-env-vars)
- [2026-11-03: Bruno's cookie jar drops the forged session behind sticky sessions](#2026-11-03-brunos-cookie-jar-drops-the-forged-session-behind-sticky-sessions)
- [2026-11-02: the PIM role cannot define roles, so the off-hours identity cannot get mvhd-aci-power](#2026-11-02-the-pim-role-cannot-define-roles-so-the-off-hours-identity-cannot-get-mvhd-aci-power)
- [2026-11-01: a Key Vault reference keeps the newline the shell drops](#2026-11-01-a-key-vault-reference-keeps-the-newline-the-shell-drops)
- [2026-11-01: `az container restart` does not re-run an init container](#2026-11-01-az-container-restart-does-not-re-run-an-init-container)
- [2026-11-01: two ACI hosts, two TCBs, so the TCB is a minimum](#2026-11-01-two-aci-hosts-two-tcbs-so-the-tcb-is-a-minimum)
- [2026-11-01: a failed extended SEV-SNP report request breaks every request after it](#2026-11-01-a-failed-extended-sev-snp-report-request-breaks-every-request-after-it)
- [2026-11-01: a PIM role activated after `az login` is not in the token](#2026-11-01-a-pim-role-activated-after-az-login-is-not-in-the-token)
- [2026-10-28: the wallet sign-in expired at once on six UI replicas](#2026-10-28-the-wallet-sign-in-expired-at-once-on-six-ui-replicas)
- [2026-10-28: a participant context without its config cannot send DSP, and CI never had one](#2026-10-28-a-participant-context-without-its-config-cannot-send-dsp-and-ci-never-had-one)
- [2026-10-28: an IssuerService issues each credential type once, and IdentityHub's list hides new credentials](#2026-10-28-an-issuerservice-issues-each-credential-type-once-and-identityhubs-list-hides-new-credentials)
- [2026-10-16: the console guard told Keycloak every request was plain HTTP](#2026-10-16-the-console-guard-told-keycloak-every-request-was-plain-http)
- [2026-10-12: fixtures hid two broken backends behind `/api/tasks`](#2026-10-12-fixtures-hid-two-broken-backends-behind-apitasks)
- [2026-10-06: one stuck credential request made 30 Keycloak tokens a second](#2026-10-06-one-stuck-credential-request-made-30-keycloak-tokens-a-second)
- [2026-10-06: every load test made the next one slower, through the graph view](#2026-10-06-every-load-test-made-the-next-one-slower-through-the-graph-view)
- [2026-10-06: Grafana on an Azure Files share lost Prometheus, and the next revision could not start](#2026-10-06-grafana-on-an-azure-files-share-lost-prometheus-and-the-next-revision-could-not-start)
- [2026-10-04: the Klarbefund QR pairing lived in one replica of three](#2026-10-04-the-klarbefund-qr-pairing-lived-in-one-replica-of-three)
- [2026-10-04: a stopped Container App answers 404, and the Keycloak check read it as a missing realm](#2026-10-04-a-stopped-container-app-answers-404-and-the-keycloak-check-read-it-as-a-missing-realm)
- [2026-10-04: the deploy smoke tests signed in on the wrong host, and continue-on-error hid it](#2026-10-04-the-deploy-smoke-tests-signed-in-on-the-wrong-host-and-continue-on-error-hid-it)
- [2026-10-04: an old Neo4j revision held the lock, and the one with the traffic could not start](#2026-10-04-an-old-neo4j-revision-held-the-lock-and-the-one-with-the-traffic-could-not-start)
- [2026-10-03: a Vault role write keeps the fields it does not send](#2026-10-03-a-vault-role-write-keeps-the-fields-it-does-not-send)
- [2026-10-03: the Azure Vault was emptied every evening, and `min=0` alone would do it too](#2026-10-03-the-azure-vault-was-emptied-every-evening-and-min0-alone-would-do-it-too)
- [2026-10-02: Neo4j on Azure has run an April revision since April, and nobody saw](#2026-10-02-neo4j-on-azure-has-run-an-april-revision-since-april-and-nobody-saw)
- [2026-10-02: the fix for the 2026-09-30 wipe was the thing that breaks Postgres](#2026-10-02-the-fix-for-the-2026-09-30-wipe-was-the-thing-that-breaks-postgres)
- [2026-09-30: a declared volume that nothing mounts, and three guards that called it green](#2026-09-30-a-declared-volume-that-nothing-mounts-and-three-guards-that-called-it-green)
- [2026-09-28: an EDC web context you do not configure still binds, somewhere else](#2026-09-28-an-edc-web-context-you-do-not-configure-still-binds-somewhere-else)
- [2026-09-26: a readiness endpoint says nothing about identity](#2026-09-26-a-readiness-endpoint-says-nothing-about-identity)
- [2026-09-26: a Vault restart takes every participant's ability to sign, and the identity checks keep passing](#2026-09-26-a-vault-restart-takes-every-participants-ability-to-sign-and-the-identity-checks-keep-passing)
- [2026-09-26: the `issuer` Keycloak client exists on every laptop and no CI runner](#2026-09-26-the-issuer-keycloak-client-exists-on-every-laptop-and-no-ci-runner)
- [2026-09-26: the STS exists, on a port nothing publishes](#2026-09-26-the-sts-exists-on-a-port-nothing-publishes)
- [2026-09-26: a healthy NATS that cannot store a single message](#2026-09-26-a-healthy-nats-that-cannot-store-a-single-message)
- [2026-09-26: one ACA app, one reachable port, and the version is a path segment](#2026-09-26-one-aca-app-one-reachable-port-and-the-version-is-a-path-segment)
- [2026-09-26: repairing a broken step can re-arm the destructive thing it was blocking](#2026-09-26-repairing-a-broken-step-can-re-arm-the-destructive-thing-it-was-blocking)
- [2026-09-26: a bash suite that has to read Neo4j on Azure needs cypher-shell](#2026-09-26-a-bash-suite-that-has-to-read-neo4j-on-azure-needs-cypher-shell)
- [2026-09-20: on a device screen, the nearest word above a value is not its name](#2026-09-20-on-a-device-screen-the-nearest-word-above-a-value-is-not-its-name)
- [2026-09-20: a lone leading zero is not a thousands separator](#2026-09-20-a-lone-leading-zero-is-not-a-thousands-separator)
- [2026-09-20: re-reading a stored scan loses the resolution it was read at](#2026-09-20-re-reading-a-stored-scan-loses-the-resolution-it-was-read-at)
- [2026-09-20: an incremental device build can leave the app unsigned](#2026-09-20-an-incremental-device-build-can-leave-the-app-unsigned)
- [2026-09-19: a letter that is not the letter it looks like](#2026-09-19-a-letter-that-is-not-the-letter-it-looks-like)
- [2026-09-19: Vision reads a downsampled copy, so a tall image loses its small print](#2026-09-19-vision-reads-a-downsampled-copy-so-a-tall-image-loses-its-small-print)
- [2026-09-19: the first number on a line is not always the measurement](#2026-09-19-the-first-number-on-a-line-is-not-always-the-measurement)
- [2026-09-19: the measurement that justified the OCR hybrid was taken on the wrong OS](#2026-09-19-the-measurement-that-justified-the-ocr-hybrid-was-taken-on-the-wrong-os)
- [2026-09-19: a parser fallback that rescues one layout can misread another](#2026-09-19-a-parser-fallback-that-rescues-one-layout-can-misread-another)
- [2026-09-19: a generator that scrapes its source loses whatever Prettier reformats](#2026-09-19-a-generator-that-scrapes-its-source-loses-whatever-prettier-reformats)
- [2026-09-18: a Vitest hook that returns the mock calls it after the test](#2026-09-18-a-vitest-hook-that-returns-the-mock-calls-it-after-the-test)
- [2026-09-17: Neo4j's HTTP port 7474 does not exist on Azure](#2026-09-17-neo4js-http-port-7474-does-not-exist-on-azure)
- [2026-09-17: ACA internal ingress, job logs, and stale-revision panics](#2026-09-17-aca-internal-ingress-job-logs-and-stale-revision-panics)
- [2026-09-13: CFM participant provisioning had three independent breaks](#2026-09-13-cfm-participant-provisioning-had-three-independent-breaks)
- [2026-04 — Neo4j 5 vector indexes are single-label only](#2026-04--neo4j-5-vector-indexes-are-single-label-only)
- [2026-04 — `gds.graph.project.cypher` fails on dangling relationships](#2026-04--gdsgraphprojectcypher-fails-on-dangling-relationships)
- [2026-04 — GDS heap is greedy: bump Neo4j memory before enabling](#2026-04--gds-heap-is-greedy-bump-neo4j-memory-before-enabling)
- [2026-04 — `AZURE_OPENAI_GPT4O_URL` is a misleading env-var name](#2026-04--azure_openai_gpt4o_url-is-a-misleading-env-var-name)
- [2026-04 — ACA `:latest` tag is cached; job won't re-pull on start](#2026-04--aca-latest-tag-is-cached-job-wont-re-pull-on-start)
- [2026-04 — Personal `az` CLI loses ACA write perms after ~1 hour](#2026-04--personal-az-cli-loses-aca-write-perms-after-1-hour)
- [2025 — Neo4j short service name required on ACA TCP ingress](#2025--neo4j-short-service-name-required-on-aca-tcp-ingress)
- [2026-04-21 — ACA NATS needs `--transport tcp` + `--exposed-port`](#2026-04-21--aca-nats-needs---transport-tcp----exposed-port)
- [2026-09-20 — `xcodegen generate` drops the iOS signing team](#2026-09-20--xcodegen-generate-drops-the-ios-signing-team)
- [2026-09-20 — a TestFlight upload needs no issuer id, only a signed-in Xcode](#2026-09-20--a-testflight-upload-needs-no-issuer-id-only-a-signed-in-xcode)
- [2026-09-20 — an accessibilityIdentifier on a chart renames everything inside it](#2026-09-20--an-accessibilityidentifier-on-a-chart-renames-everything-inside-it)
- [2026-09-20 — walking XCUITest elements one at a time races a recycling list](#2026-09-20--walking-xcuitest-elements-one-at-a-time-races-a-recycling-list)
- [2026-09-20 — a PDF's text layer hands over an embedded font's own icons](#2026-09-20--a-pdfs-text-layer-hands-over-an-embedded-fonts-own-icons)
- [2026-09-21 — `State(initialValue:)` in an initialiser undoes what a person typed](#2026-09-21--stateinitialvalue-in-an-initialiser-undoes-what-a-person-typed)
- [2026-09-25: two traps in verifying a deploy with the journeys](#2026-09-25-two-traps-in-verifying-a-deploy-with-the-journeys)
- [2026-09-26 — gitleaks does not scan `.bru` files at all](#2026-09-26--gitleaks-does-not-scan-bru-files-at-all)
- [2026-09-26 — the pinned Neo4j proxy image is six months older than its source](#2026-09-26--the-pinned-neo4j-proxy-image-is-six-months-older-than-its-source)
- [2026-09-27 — a workflow does not re-run when the scripts it runs change](#2026-09-27--a-workflow-does-not-re-run-when-the-scripts-it-runs-change)
- [2026-09-28 — every custom image is arm64-only, so CFM has never run in CI](#2026-09-28--every-custom-image-is-arm64-only-so-cfm-has-never-run-in-ci)

</details>

<!-- docs-index:end -->

Non-obvious pitfalls across the stack. Ordered newest first; add a new
entry at the top when you hit something that cost you more than 30 minutes.

## 2026-12-31: a draft's green E2E stayed on the commit once it was marked ready

The gate of `e2e.yml` reported `E2E` green on a draft's commit, though the
draft's run skips the selection and the shards. `gh pr ready` starts a new run,
and its gate gets a check only once its shards are done, about ten minutes
later. Tested on #1679:

- The ruleset of `main` reads only the newest run of a workflow on a commit, as
  GitHub's [troubleshooting page](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks)
  says. With a green `E2E` on the commit the pull request was `CLEAN`; marked
  ready again, it was `BLOCKED` until the new run's gate reported.
- GitHub creates the new run about 3 s after `gh pr ready`. Until then the
  draft's green was the newest `E2E`: #1122 and #1124 were merged 4 and 3 s
  after being marked ready (2026-11-17), and their browser tests ended 8 and 6
  minutes after the merge.
- `gh pr checks --required` listed the older `E2E` as passed for the whole run
  and exited 0 (#1675: 12 minutes). Before a run's gate exists, it leaves `E2E`
  out and exits 0 as well.

On a draft the gate now runs under another name, so the commit has no check
named `E2E` at all. Skipping the gate would not have helped: a job skipped by
its `if` [reports success](https://docs.github.com/en/actions/using-jobs/using-conditions-to-control-job-execution)
under its name. Before a merge, read `gh pr view --json mergeStateStatus`, not
the exit code of `gh pr checks --required`. `TheGate` in
`scripts/test_select_e2e_specs.py` fails on the old gate.

## 2026-12-31: Azure keeps a budget's start date, so a script worked for one month only

`set-cost-guards.sh` wrote the budget with the first of the current month as its
start. The run of 7 October passed. The next one, on 31 December, ended with
`Start date of budgets cannot be updated. Please delete and create a new budget`,
and the workflow step after it, which creates the attack alerts, never ran. The
script now reads the start date of the budget that exists and sends it back. A
"safe to re-run" script that computes a date has to be tried in another month,
or tested with one.

## 2026-12-30: an element passed to a client component can arrive without a type

`/docs/roadmap` answered 500 under `npm run dev` with "Element type is invalid:
expected a string or a class/function but got: undefined". No import was missing.
React cuts a server page into rows: once a row holds more than 3,200 bytes, it
sends the next elements as lazy references (`$L…`). A client component gets such
a reference in place of the element, and it has no `type`. `T`
(`ui/src/lib/i18n/translate.tsx`) cloned the elements in its `tags`, and
`cloneElement` on a reference makes an element of type undefined.

Which element lands past the limit depends on the page's text and on the bundler,
so the page worked with `npm run dev:webpack` and in the production build. The
limit is the same there: a longer page could have failed on the hub.

`T` now goes through `Children.map`, which resolves the reference first. In a
client component, do not read `type` or `props` of an element that a server
component passed, and do not call `cloneElement` on it directly. Rendering it is
safe. Vitest runs React 18 and the app router the React that Next.js bundles, so
`ui/__tests__/unit/lib/i18n-tags-lazy.test.tsx` loads the bundled one.

## 2026-12-30: the public names were away for seconds, and no app showed it

The soak test lost 375 of 177,815 requests in two bursts of `connection reset by
peer`, while no app restarted and none returned a 5xx. The public names do not
point at the apps: they point at `mvhd-tls-proxy` (ADR-115), a single container
group in front of them, and that restarted. `az container show` gave the end of
its previous run as SIGKILL at 11:17:43Z, the end of the second burst. Its memory
curve shows 13 restarts that day, ten of them before the test and at almost no
load.

- Azure's events for the group say `Liveness probe failed` and `Killing`. The
  probe set neither `timeoutSeconds` nor `failureThreshold`, and Container
  Instances probes [behave like those of Kubernetes](https://learn.microsoft.com/azure/container-instances/container-instances-liveness-probe),
  where the [defaults](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/#configure-probes)
  are one second and three misses. That a slow moment of the host ran into this
  limit is likely, not proven.
- Caddy's [`grace_period`](https://caddyserver.com/docs/caddyfile/options#grace-period)
  is unlimited by default: on SIGTERM it takes no new connection and waits for
  the open ones until it is killed.
- The group's events are merged and its log holds only the last lines, so
  neither could show the earlier restarts. Both go to `mvhd-logs` now.

When a client sees resets and the apps see nothing, look up where the public name
points (`dig +short ehds.mabu.red`) before you suspect the network.

## 2026-12-30: a second `az login` in a workflow keeps the old access token

`hold-deploys.sh wait` logged in to Azure again every 30 minutes, and the deploy
that waited for the soak test still failed after 51 minutes with `AADSTS700024:
Client assertion is not within its valid time range`. The Azure CLI takes an
access token from its cache as long as one is valid, also right after a new
`az login --service-principal --federated-token`. The login therefore only
replaced the GitHub token (valid for five minutes) and not the access token
(valid for an hour). When the access token ran out, the CLI tried the GitHub
token, 15 minutes too late. Run `az account clear` before the new login; it
deletes the cache, so each login starts a new hour.

## 2026-12-29: LIMIT at the end of a Cypher list limits the answer, not the work

`GET /api/admin/audit?limit=20` took 7 s on the hub on 2026-12-21, 40 s a day
later and 102 s on 2026-12-29. On 2026-12-23 it answered 502 and Demo Smoke went
red (#1578). The query matched each transfer with its parties, its asset and
every audit event of its contract, counted those, and only then sorted and cut
the list to 20. Each load test adds transfers, negotiations and audit events, so
the time grew with their product: on a laptop 20.5 million database accesses at
1,000 transfers and 10,000 events, 180 million at three times both.

The queries (`ui/src/lib/audit-trail.ts`) now sort and limit the records first
and look the rest up for those only: 1.2 million accesses at the larger size,
and 12,500 with the new index on `TransferEvent.contractId`. The hub gets the
index with its next schema run; the queries do not need it.

The activity report had the same fault with another shape (#1593). Before
merging a query that lists records of a label load tests write to
(`DataTransfer`, `ContractNegotiation`, `TransferEvent`), read its `PROFILE`:
no step may return a row for each pair of two such labels.

## 2026-12-29: the API collection counted its loud skips as passes

A request whose subject cannot exist on a stack skips loudly, with a test named
`SKIPPED: <reason>` (ADR-031 point 4). `scripts/run-api-tests.sh` counted such a
request as skipped only when every test it reported started with SKIPPED and it
had no assert (#350). But every request also reports the collection's own test,
`response is not a server error`, there since 2026-04-19, so the rule never
matched: every summary read 0 skipped, and the 39 requests with a SKIPPED branch
counted as passed whenever they skipped. Two more things stood in its way: 16 of
them assert the status before they skip, and some run a check beside the skip
that passes over an empty list (`03 Data User/30`).

A request now counts as skipped when nothing failed and it reported a SKIPPED
test (`scripts/summarise-bruno-report.py`), and the summary lists each skipped
request with its reason. The CI floor went from 260 to 251 passed (14 skips):
nothing regressed, the counting changed. On Azure the collection had also grown
from 217 to 232 requests; counted the new way, its floor is 224, a day with
SPE-1 cold (ADR-072) and no failure.

## 2026-12-28: npx installed a bru whose dependency did not exist yet

Demo Smoke ran `npx --yes @usebruno/cli`, which takes the newest version of
everything below it. At 15:28 UTC an AWS SDK package in that tree asked for
`@smithy/core@^3.44.0`, which npm published at 15:31. npx failed with ETARGET, no
request ran, and the job went green: the suite step is `continue-on-error`, and
the baseline gate printed "no report produced" for every suite and then "no
regression" (run 52325964684).

Pinning `@usebruno/cli` alone would not have helped, since its own dependencies
float. bru now comes from `bruno/package-lock.json` with its whole tree, and the
gate takes `--require <suite>`: Demo Smoke and the compliance workflow name the
API collection, so a run that produced no report fails.

## 2026-12-28: `sslmode=verify-full` is spelled differently by every driver

`sslmode=require` accepts any certificate. `verify-full` checks it, but the
same URL does not work everywhere: Java looks for `~/.postgresql/root.crt` and
refuses every server unless `sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory`
is added, `psql` needs `sslrootcert=system`, and siglet reads that same word as
a file name and does not start. `scripts/azure/env.sh` holds the three forms and
`scripts/test-postgres-tls.sh` proves them against the real images.

Also from #442: an environment's `staticIp` is where traffic comes in, not
where the apps connect from. A firewall rule for it locks every app out
(ADR-131).

## 2026-12-27: EDC does not end a transfer whose data plane reports an error

A push without a data permit was refused, nothing reached the workspace, and
the transfer still read STARTED on both sides. That is by design: the Data
Plane Signaling specification leaves an `errored` flow to the operator, so EDC
1.0.0 logs a warning, raises `transfer.process.dataflow.errored` and changes no
state ([Connector#6198](https://github.com/eclipse-edc/Connector/pull/6198)).

`ErroredDataFlowExtension` in `runtimes/edc/controlplane` listens for that event
and terminates the transfer with the data plane's reason, as ADR-095 decided. It
runs only in a control plane image built after this date; an older one keeps such
transfers STARTED.

## 2026-12-26: a Cypher lock on the property you then read locks nothing

Three decisions of the access body could be taken twice (#1074). The first fix
took the write lock with `SET f.status = f.status` and then checked
`f.status`. Asked one after the other, the second call got its 409. Six calls
at once all got 200: the right-hand side reads the status before the lock is
held, and Cypher reuses that value for the check after it.

Write another property instead, so the first read of the status comes after
the lock: `SET f.lock = true REMOVE f.lock WITH f WHERE f.status <> 'CLOSED'`.
Then one of the six wins and five get 409. A unit test with a mocked
`runQuery` sees neither, so send the calls at once to a running hub.

## 2026-12-25: ACI cannot change a container group's memory, and deleting one drops its roles

The rollout with more memory for `spe-ingest` (1 to 4 GB, the group 5 to 8 GB)
stopped at `--workspaces`: `InvalidContainerGroupUpdate`. Azure Container
Instances updates images and environment in place, not CPU or memory; the group
has to be deleted and made again. The data is no loss, since the store is in
memory and is loaded from the sealed extract at every start. The role
assignments are: `id-mvhd-offhours` and `mvhd-ui` each had one on the group
itself, and they went with it, so the hub could not have started the workspaces
nor the off-hours job stopped them. Run `18-offhours-jobs.sh` after
`--workspaces`, it grants both again; the order is in
[the runbook](knowledge/runbooks/spe-attestation-azure.md#phase-21-in-order).

The same rollout showed 210 patients with 283,938 nodes on SPE-1 and 211
patients with 5,160 on SPE-2: halves of a list sorted by id put Synthea's UUIDs
on one side and the generator's `patient-<n>` on the other
([ADR-125](ADRs/ADR-125-a-shared-datasets-patients-are-shared-out-by-a-hash-of-their-id.md)).
Since the rollout of ADR-125 on 2026-12-29 it is 221 patients with 129,850
nodes and 200 with 159,853.

## 2026-12-24: an SPE extract outgrew V8's longest string

The next try of the same rollout, with 4 GB, failed one line later:
`error: Invalid string length`, after the loader had read SPE-1's 210 of 421
eligible patients, 283,938 nodes and 667,659 relationships. Memory was not the
limit this time. V8 caps one string at 536,870,888 characters (about 512 MiB)
whatever the heap, and `toJsonl()` joined the whole extract into one; the
workspace's ingest did the same in reverse (`plaintext.toString("utf8")`). The
2026-12-23 estimate had counted only the FHIR records; the OMOP rows and their
relationships doubled it. Again nothing changed on Azure: the export failed
before a key was made.

Now the export gzips the JSON lines a chunk at a time (`gzipJsonl`) and seals
the compressed bytes (`sealGzipped`), and the ingest reads the lines out of the
Buffer one at a time (`parseJsonl` takes a Buffer). The envelope is the same,
so an extract sealed before still opens. A synthetic extract of SPE-1's size
(546 MiB of JSON) fails the old way and goes through the new one on Node 22
with `--max-old-space-size=3072`: about 0.7 GB RSS to export and seal, 0.8 GB
to open and parse. A Buffer's limit on 64-bit Node 22 is 2^53 - 1 bytes, so
only the workspace's memory bounds the extract now.

## 2026-12-23: an SPE extract outgrew Node's 1 GB heap

The ADR-121 rollout's `21-aci-confidential-spe.sh --extracts --rekey` failed in
the admin job (`mvhd-trustee-admin`, 1 CPU, 2Gi): `JavaScript heap out of
memory` at about 1 GB, while exporting SPE-1. Node sizes its default heap from
the container, and the loader builds an extract in memory: it reads the nodes
and relationships, joins them into one JSONL string, and seals it. Nothing had
changed on Azure: a key reaches Trustee only after a finished export, and
`extract-all.sh` writes to `.tmp` first, so the workspaces still unlocked.

The hub had grown, not the code. Counted read-only on the hub that morning:
`dataset:synthea-fhir-r4-mvd` holds 423 patients (the runbook still expected
about 215), and one half, 211 patients, has 146,979 clinical records (mean 224
Observations per patient, max 6,998), 266,471 outgoing relationships and 31.6 M
characters of text. The old split would take the same 211.

The workspace would have failed next. Parsing a synthetic extract of that size
(294,169 nodes, 560,000 relationships, 194 MB of JSONL) peaks at 1.1 GB RSS
before a single write, and `spe-ingest` had 1 GB. Both now have 4 GB and
`NODE_OPTIONS=--max-old-space-size=3072`. The admin job is the most a
Consumption job gets; a workspace group is 2 vCPU and 8 GB. The next step, when
the hub grows again, is an export and an ingest that stream, not more memory.

## 2026-12-22: a participantId in a management path steered the hub's service token

The routes that read a participant's transfers, negotiations, assets and
policies built the management path as `/v5/participants/${participantId}/...`
from the caller's query or body, and `ui/src/lib/edc/client.ts` sends
`${baseUrl}${path}` with the hub's own service token, whose `role: admin`
claim reaches every participant context. `fetch` parses that string as a URL:
`../` climbs out of the participant's path, `?` and `#` end it, and `/` adds
segments. On the compose stack a PATIENT session, forged as the Bruno runner
forges one, read through `GET /api/transfers/[id]` and
`GET /api/negotiations/[id]`, which return the connector's answer as it is:

- `participantId=<context>%23`: the participant context, not a transfer.
- `participantId=..%2Fparticipants%23`: every participant context.
- the `[id]` segment `..%2Fconfig`: the context's config (STS client id,
  token URL, the alias of its secret). Next.js hands the segment over
  decoded, `%2F` included.
- through `GET /api/transfers`, `participantId=<context>%2Fcontractnegotiations%2Frequest%3F`:
  the context's negotiations as rows of the transfer list.

`encodeURIComponent`, which two routes used, does not help: it leaves `.` and
`..` as they are, and `fetch` reads `%2e%2e` as `..` too. The base URL's host
and port cannot be steered, so the reach was the management API; writes were
not tried.

Every route now checks each id the caller names with `refuseNonPlainIds()`
(`ui/src/lib/edc/path-id.ts`) before it calls a connector: 400 `{ error }`
unless the id is a string and one segment of `[A-Za-z0-9._:@~-]`, and not
`.` or `..`. `POST /api/credentials/actions` checks the holder context it
takes from a credential in the graph the same way.
`ui/__tests__/unit/api/connector-path-ids.test.ts` reads every route with
the TypeScript compiler and fails on a handler that puts a value into a
connector path, itself or through a helper, without checking it first, and
`bruno/MVHDv2/09 Access control/49` and `/50` assert the 400 against a
running hub.

The check keeps each request inside the endpoint its route names.

## 2026-12-21: kafka-clients 4.4.0 cannot push to Azure Event Hubs

Moving the push data plane to 1.0.0 on Azure, `23-dataplane.sh check-streaming`
failed: the agreement was negotiated, the transfer stayed STARTED for 600 s, and
`mvhd-dataplane` logged `writing the stream failed: Timeout after waiting for
60000 ms`, while the consumer group in SPE-1 looped on a metadata response for a
topic that never appeared (0 event hubs in the namespace). The data plane's own
code had not changed since the RC8 image that passed in November, only copyright
headers. Among the libraries, kafka-clients had gone 4.3.2 to 4.4.0 (#1394). The
same commit built with 4.3.2 (`mvhd-edc-dataplane:1.0.0-31c7d486d681`) passed on
the first try: Kafka-PUSH COMPLETED in 28 s, 121 of 121 records in SPE-1.

The local stack runs Apache Kafka, where 4.4.0 passes, so no local gate can see
this. Why 4.4.0 fails against Event Hubs' Kafka endpoint is not known yet.
`kafkaClients` stays at 4.3.2 and Dependabot ignores 4.4 and later; lift that
only with `check-streaming` passing on Azure.

## 2026-12-21: a revision restart did not give pmanager its new config

Moving CFM to `cfm_v100` (#1444), `20-cfm-fork.sh apps` PUT all three apps with
configs naming the new database. tmanager and the agents had new images, so they
started new revisions and read the new configs. pmanager's image had not changed:
the PUT started no revision, the script restarted the latest one as the entry of
2026-11-06 says, a new replica came up, and it still read `cfm`. `seed` reported
"orchestration definition exists" (it was in the old database) and
`check-onboarding` failed 9/1: on dispose, the control plane context stayed
(200, want 404). A new
revision (`az containerapp update --revision-suffix ...`) read `cfm_v100`, `seed`
then said "created", and the check passed 10/0. When the PUT starts no
revision, the script now starts one with a suffix; a restart is not enough.

## 2026-12-10: a Neo4j started by another program in its own image, three things it does not say

Found while building the prebuilt store of
[ADR-110](ADRs/ADR-110-a-workspace-starts-on-a-sealed-prebuilt-store.md), where
`spe-loader` starts Neo4j inside the Neo4j image
(`services/spe-loader/src/store-engine.ts`):

- **Every `NEO4J_*` variable is a setting.** The image's entrypoint writes each
  one into `neo4j.conf`, and Neo4j 5 refuses to start on a setting it does not
  know. A job that has `NEO4J_URI` and `NEO4J_PASSWORD` for the hub's graph
  must not hand them on. But `NEO4J_HOME`, `NEO4J_EDITION`, `NEO4J_SHA256` and
  `NEO4J_TARBALL` are the image's own, and without `NEO4J_HOME` it does not
  start either.
- **`/data` is not empty in the image.** It ships with empty `databases/` and
  `transactions/` directories, so "is this an empty Neo4j" means "no file
  anywhere", not "no entry".
- **A load leaves three times the database in transaction logs.** 89 MB of
  logs beside a 35 MB database, until the builder ran with
  `db.tx_log.rotation.size=4m` and `db.tx_log.rotation.retention_policy=keep_none`:
  1.5 MB. The store Neo4j starts on later needs only the last checkpoint.

And one of Node's: `mkdirSync(dir, { mode })` and `writeFileSync(file, { mode })`
are cut by the umask. Files another user's group must write (Neo4j is uid 7474
with group 7474; the init container is 1000:7474) need an explicit `chmodSync`.

## 2026-11-26: a gating EEHRxF profile can fail every resource with CI green

`epa-medication-request-de` (gematik ePA, published, so gating) failed all 27
of the hub's MedicationRequests on `main`, and the EEHRxF validation job
passed. The gate in `scripts/eehrxf/validate.py` is a ratchet: a gating
profile may keep the failures the committed `validation-report.json` records
for it, and only a new failure fails the run. A profile that failed
everything from its first committed run is therefore never checked.

Read `"failed"` in the committed report, not the job's colour, before saying a
gate holds. Bring a gating profile's count down and commit the new report:
that becomes the new allowance. Validate against `main`'s report
(`--baseline <file>`) when a run in a worktree has already overwritten the
local one, or the gate compares the change with itself.

## 2026-11-25: Event Hubs answers a consumer group's offsets to a consumer, not to the admin client

The first Kafka-PUSH on Azure wrote all 121 records of the one-hour ECG to
`evhns-mvhd-b53a0449`, the consumer had read them into SPE-1's inbox 4 s
later, and the transfer stayed `STARTED`. The provider reports completion only once the consumer's group has
committed the end of the topic, and it read that offset with
`AdminClient.listConsumerGroupOffsets`. Event Hubs answers that call with
nothing, for each of the three logins; `kafka-consumer-groups.sh --list` and
`--describe` show no group at all. After 13 minutes the provider gave up,
reported the flow errored and deleted the topic. On compose Apache Kafka
answers the call, so every compose run had passed.

A probe on a throwaway topic showed what does work: a `KafkaConsumer` of the
same group, never subscribed, gets the offset back from `committed()`, also
with a login other than the one that committed.

Fix: `KafkaTransport.consumed()` asks through such a consumer, never through
`AdminClient`.

Rule: Event Hubs speaks the Kafka protocol for producing and consuming, not
all of the admin API. Before the provider relies on a broker call, run it
once against the namespace (runbook dataplane-on-azure, "ADR-096 level 3").

## 2026-11-24: after a restart of the data plane the proxy refused its tokens for up to 30 s

On compose the push data plane generates its signing key at each start
(`DATAPLANE_SIGNING_KEY_JWK` is set on Azure only). Right after a restart two
Kafka-PULL prepares ended `TERMINATED` with `Data-plane responded with 409 ...
"The data plane token is not valid"`. The proxy keeps the data plane's key set
with `jose`'s `createRemoteJWKSet`, which fetches again for an unknown `kid`,
but at most once every 30 s by default (`cooldownDuration`). Until then every
token signed with the new key was refused.

Fix: the proxy waits 2 s, not 30, before it fetches again
(`JWKS_REFETCH_COOLDOWN_MS` in `services/neo4j-proxy/src/dataplane-token.ts`,
tested by rotating the key). A stream that was in flight during the restart
is still lost: it lives in the data plane's memory.

Rule: a cached remote key set needs a refetch wait shorter than the time a
restart of the signer may take to matter. Read the library's default.

## 2026-11-20: a day of ECG was 1,440 requests, and the proxy allows a participant 200 heavy ones a minute

The first 24 hour stream over Kafka (ADR-095, `ecg-holter-stream`) stopped
after 161 of 2,881 records. The provider's data plane read the recording from
`/dataspace/push-source` in one-minute pages, as fast as it could, and a page
answered `429 Query rate limit exceeded`: a page is a heavy request, of which
a participant has 200 a minute (#519; the message says "max 20", which is one
person's budget, whoever is limited). The data plane took the 429 for a
refusal and reported the transfer errored. The reader on the other side then
waited ten minutes on a topic nothing would arrive on. The check script
reported "in no state" for a third reason: its own token had expired after
five minutes.

Fix: the two ECG datasets are read in ten-minute pages, the route's largest
(144 requests for the day); the data plane waits out a 429 for as long as the
proxy says; the reader of a stream asks between polls whether its transfer
was ended; and the check takes a fresh token every minute. What arrived of
the failed stream stayed in the workspace marked incomplete, with
`push-stream-started` and no `push-received` on the audit chain, as designed.

Rule: when one transfer becomes many requests, count them against the limit
before the first run, and treat 429 as "later", not as "no".

## 2026-11-19: siglet renews a token only with three things nothing created, and its hour cannot be shortened

A pull stopped working one hour after its transfer started (#888, #881
finding 23). The consumer's siglet renews the access token at the provider's
with a proof it signs through Vault's transit engine, and it finds the key in
a signing-key mapping per participant context. Nothing made one, so every
renewal answered `500 {"error":"Internal server error"}` and siglet logged
`Failed to resolve signing key: no signing key mapping for participant
context '<id>'`.

Three things are needed, and `scripts/seed-siglet-key-mappings.sh` (phase 5
of `jad/seed-all.sh`) and the hub's onboarding now make them: a transit key
`siglet-proof-<context>` (ed25519; IdentityHub's own keys are in the KV
store, where siglet cannot sign with them), its public half in the
participant's DID document as `<did>#siglet-<fingerprint>`, and the mapping
in siglet. With the mapping and without `SIGLET__VAULT__USE_HTTP_RESOLUTION`
the provider fails next: `Failed to fetch DID document ...
https://identityhub:7083/...`, because the stack's `did:web` is http.

siglet 0.1.6 has no setting for the token's lifetime (`token_duration` is a
builder default of 3600 s that nothing sets), so a renewal can be proven only
by waiting the hour. `scripts/check-siglet-token-renewal.sh` does: on
2026-11-19 a transfer pulled data 3,713 s after it started, with a second
token.

Rule: on compose siglet keeps mappings and flows in memory. After a restart
of siglet run `./jad/seed-all.sh --only 5`, or every renewal fails again.

## 2026-11-19: a push that finishes fast is refused by the consumer, and EDC does not ask again

The push data plane (ADR-095) delivered a small bundle within a second, told
the provider's control plane `completed`, and the transfer ended `TERMINATED`
on both sides. A stream of the same dataset, a few seconds slower, completed.
The provider logged: `Counter Party responded with ... 400 ...
"Cannot process TransferCompletionMessage because transfer cannot be completed"`.

On a start message the consumer's control plane only notes "startup
requested"; it becomes `STARTED` later, after it has called its own data
plane's `started`. A completion that arrives in between is answered 400
([`TransferProcessProtocolServiceImpl.completedAction` at `v1.0.0-RC8`](https://github.com/eclipse-edc/Connector/blob/v1.0.0-RC8/core/control-plane/control-plane-aggregate-services/src/main/java/org/eclipse/edc/connector/controlplane/services/transferprocess/TransferProcessProtocolServiceImpl.java)),
where the suspension next to it answers "retry later", and the provider
treats a 400 as final. Data Plane Signaling gives the provider's data plane
no way to know the consumer's state.

Fix: the two sides meet at the SPE inbox. The consumer's data plane tells the
inbox when its control plane calls `started`
(`POST /spe/<id>/inbox/<flow>/started`), and the provider's reads
`.../ready` before it delivers, then waits one more second
(`DATAPLANE_SETTLE_MILLIS`) for the consumer to save its state. Three suite
runs, nine pushes, nine `COMPLETED`.

Rule: a data plane that can finish before the start message is processed
must wait for a sign from the consumer's side. Raising it upstream (answer
the early completion with 503, as RC8 does for other early messages) is open,
on Matthias's go.

## 2026-11-19: the control plane image cannot verify an ES256 token

The push data plane first signed its callbacks with ES256. The control plane
answered each with 500, and the log said `NoClassDefFoundError: Could not
initialize class org.bouncycastle.jce.provider.BouncyCastleProvider`, caused
by `UnsatisfiedLinkError: /tmp/bc-lts-jni.../libbc-probe-le.so: Error loading
shared library ld-linux-aarch64.so.1`.

EDC verifies an ECDSA signature through BouncyCastle
(`CryptoConverter.getEcdsaVerifier`). The BouncyCastle classes in the
launcher's jar are the LTS build's, which unpacks a native library made for
glibc; the image is Alpine (musl). The load fails once, the provider class
never initialises, and every later ECDSA verification in that process fails.
Nothing hit it before: the participants' and the issuer's keys are Ed25519,
and Keycloak signs RS256.

Fix here: the data plane signs RS256, which EDC verifies with the JDK alone.
Not fixed: the control plane itself. A partner with P-256 keys would be
refused with a 500. Open: find which dependency brings the LTS classes into
the shadow jar, or force the Java implementation
(`-Dorg.bouncycastle.native.cpu_variant=java`, not tried).

Rule: when a Java service on Alpine answers 500 on a signature, look for
`UnsatisfiedLinkError` further up the log; the class that "could not
initialise" names the victim, not the cause.

## 2026-11-19: a pull is pseudonymised in the UI, so a push would have carried names

Building the push into an SPE (ADR-095), reading the code before the first
real push showed that it would deliver patients' names and birth dates; none
did. `/dataspace/data` serves the graph as it is; a data user's pull is pseudonymised afterwards, in the hub's
web server (`pseudonymiseFhir` in `ui/src/lib/transfer-data.ts`, #475). A push
goes from the proxy to the inbox and never passes the UI.

Fix: the proxy pseudonymises what `/dataspace/push-source` hands out, with
the UI's rule and the UI's key (`PATIENT_PSEUDONYM_KEY`, so a patient has one
pseudonym on both ways; in production an unset key answers 503). The inbox
is a second line: it refuses a Patient that still carries a name, an address,
an identifier or a full birth date, and writes the refusal to the audit chain.

Rule: a privacy rule that lives in one caller does not cover a second way to
the same data. Put a check at the place the data arrives.

## 2026-11-19: on EDC RC8 a Linked Data credential meets no verifier, and the refusal has a new name

The move to EDC 1.0.0-RC8 (#930) broke none of the five gates. One thing of
ours read an RC7 log line: `scripts/run-simpl-issuer-interop.sh --diagnose`
ended "the reason is not logged, rerun with --diagnose" although it had run
with it. The script matched `No SignatureSuite found`, and RC8 no longer gets
that far.

From RC8 Linked Data credentials are opt-in ([Connector
#6242](https://github.com/eclipse-edc/Connector/pull/6242)): the DCP feature
set verifies JWT credentials (VCDM 1.1 JWT and VCDM 2.0 JOSE) only, and the
Linked Data verifier with its `JsonWebSignature2020` suite moved to the
extension `decentralized-claims-ldp`. Our launchers do not add it, so the
control plane refuses a Linked Data presentation with `Unauthorized: No
verifier could handle the input data`, at debug level only, and the
management API answers 502. Every credential the hub issues is `VC2_0_JOSE`
and is not affected.

Fix: the script matches the new line and keeps the logs it captured in
`test-results/simpl-issuer/`, so an unknown refusal can be read without a
second run.

The other RC8 changes named in discussion 1092, read against what our scripts
write, and why they did not break:

- **Vault key validation** ([#6249](https://github.com/eclipse-edc/Connector/pull/6249)):
  it rejects a key with a path segment `.` or `..` and nothing else. The
  encoding is RC7's. `did:web:issuerservice%3A10016:issuer#key-1` and the
  `<did>#key1@<context id>` aliases pass.
- **Unknown `credentialStatus` type** ([#6243](https://github.com/eclipse-edc/Connector/pull/6243)):
  our issuers write `BitstringStatusListEntry`, which has a revocation
  service. A credential from another issuer with another status type is now
  refused; `edc.iam.credential.revocation.unknowntypes.ignore=true` brings
  the old behaviour back, and we do not set it.

Rule: a script that explains a refusal from a log line pins an upstream
message. Keep the log it read, so the next wording is one `grep` away.

## 2026-11-19: a rehearsal that keeps the Neo4j volume fails EEHR-3.4 and Bruno 03/02

The RC8 rehearsal reset the four EDC volumes and kept `neo4j_data`, which
holds work no seed restores. `bootstrap-jad.sh` loads the graph only into an
empty Neo4j ("the graph is left as it is"), so the kept graph predated the
EEHRxF validation results of #1144: the health domain suite failed EEHR-3.4
("0 of 0 profiles carry a validation result") and Bruno `03 Data User/02`
failed on an empty `categories`. Neither has anything to do with EDC.

Fix, on the kept graph (idempotent, touches only the EEHRxF nodes):

    docker exec -i health-dataspace-neo4j cypher-shell -u neo4j -p healthdataspace \
      < neo4j/register-eehrxf-profiles.cypher

Rule: when a gate fails after a rebuild that kept Neo4j, check first whether
`main` changed a seed file since the graph was loaded.

## 2026-11-18: CodeQL for Swift cannot run on macOS 27, Rosetta or not

On macOS 27.2 the pre-push hook (removed when the app moved to ma3u/relate-hackathon-team) `codeql-swift` failed every push with "Bad
CPU type in executable", and installing Rosetta did not help. CodeQL's build
tracer runs some system tools as x86_64 under Rosetta, and macOS 27 ships 85
of the 672 binaries in `/usr/bin` without an x86_64 slice
(`lipo -archs /usr/bin/sandbox-exec` prints `arm64e arm64e.x1`). Separately,
CodeQL does not support Swift 6.4 (Xcode 27.2) on any platform yet
([GitHub changelog, 2026-10-19](https://github.blog/changelog/2026-10-19-codeql-changes-for-macos-27-xcode-27-and-swift-6-4)).
GitHub's `codeql-swift.yml` runs on `macos-26` with an older Xcode and passes.

Fix: [`apps/ios/Scripts/codeql-swift.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/codeql-swift.sh) skips with a warning on macOS 27
or Swift 6.4 and later; `CODEQL_SWIFT_TRY=1` runs it anyway. Rule: when the
script skips, the analysis of record is the workflow's, [`codeql-swift.yml`](https://github.com/ma3u/relate-hackathon-team/blob/main/.github/workflows/codeql-swift.yml);
read its result before a release.

## 2026-11-17: on EDC RC7 the issuer could not sign, because its key has a new name in Vault

After the move to EDC 1.0.0-RC7 (#930) every MembershipCredential request
was accepted and none arrived. The issuance processes stayed `APPROVED`
(100) and retried, and at the default log level nothing said why. At
`--log-level=debug` the IssuerService said: `Attempt #8 failed to Record
Credentials. Cause: JWSSigner cannot be generated for private key
'did:web:issuerservice%3A10016:issuer#key-1': ... not found in Config`.

RC7 fixed a double encoding in EDC's Vault client ([Connector
#6213](https://github.com/eclipse-edc/Connector/pull/6213), issue #6212).
Up to RC6 the alias was encoded twice, so Vault looked up the encoded alias
as a name, `did%3Aweb%3Aissuerservice%253A10016%3Aissuer%23key-1`; from RC7 it
looks up the alias itself, `did:web:issuerservice%3A10016:issuer#key-1`. Keys
IdentityHub creates are written and read by the same code and move with it.
Only a key a script writes under the old name is lost: the issuer's signing
key, from `jad/bootstrap-vault.sh` locally and `scripts/azure/issuer-identity-job.sh`
on Azure. Both now write it under both names, so a rollback to RC6 still
signs. The vault CLI stores a path's last segment as given, `#` and `%`
included; over curl the plain alias is the alias encoded once.

Rule: before moving to a new EDC release, read the changes to
`extensions/common/vault`. A silent issuance stall is found at debug level,
not at info.

## 2026-11-12: on EDC RC6 no credential arrived, and nothing said why

After the move to EDC 1.0.0-RC6 (#1094) every MembershipCredential request
was accepted and none arrived: the issuance processes sat in `DELIVERING`
(state 150) and retried. The issuer logged `Attempt #8 failed to Deliver
Credentials. Cause: ` with an empty cause, even at debug; the holder's
IdentityHub logged nothing.

A capture on the IdentityHub's port 7082 showed the answer: `403 No
credential request was made for Credentials of type '[VerifiableCredential,
MembershipCredential]' serialized as 'VC2_0_JOSE'`. IdentityHub RC6
([#1248](https://github.com/eclipse-edc/IdentityHub/pull/1248)) gives a
credential definition the format of the issuer's DCP profile
(`vc20-bssl/jwt`, so `VC2_0_JOSE`) and ignores the `format` the admin API
receives; the holder then refuses a delivery in another format than it
requested, and our requests said `VC1_0_JWT`. The empty cause is upstream:
`IssuanceProcessManagerImpl.deliverCredentials` drops the detail, and
`DcpCredentialStorageClient` does not log a non-2xx answer.

Fix: request the format the definition holds; the request script, the hub's
provisioning and Bruno `10/40` read it from the issuer.

Rule: when a DCP delivery retries without a cause, capture the holder's
credential port (`tcpdump` in the IdentityHub's network namespace); the
answer is in the response body and nowhere else.

## 2026-11-12: the deploy hold for load tests never held; the workflow token cannot read repository variables

`deploy-azure.yml` waited while the repository variable `LOAD_TEST_RUNNING`
was set (#571, PR #648), read with
`gh api repos/$GITHUB_REPOSITORY/actions/variables/LOAD_TEST_RUNNING` and
`GH_TOKEN: ${{ github.token }}`. That token has no permission for variables
at all; `actions: read` is a different scope, and there is no `variables:`
key to grant. Every read answered `HTTP 403 Resource not accessible by
integration`, and the step took every error other than "Not Found" as
"could not read; deploying". Every deploy from 2026-11-11 05:35 to
2026-11-12 10:12 UTC logged the warning, and the #1090 deploy replaced the UI
and the proxy in the middle of run `20261112-1012-contracts-aca`. A warning on
a green run is read by nobody.

Two more faults waited behind it: the job's `timeout-minutes: 30` would have
cancelled any real wait, and the Azure token of the job's OIDC login lasts
about an hour, so the deploy after a long wait could not have signed in.

Fix (ADR-092): the deploy reads signals it can read.
`scripts/azure/hold-deploys.sh wait` holds while an execution of
`mvhd-load-test` runs (Azure login) or a deployment to the GitHub environment
`load-test` is open (`deployments: read`; `load-tests/run.sh azure` opens and
closes it). Three failed reads fail the deploy, with the override in the
error. The job's timeout is 220 minutes, and the script renews the Azure
login with a fresh GitHub OIDC token while it waits.

Rule: a guard that cannot read its input fails; it never takes "unknown" as
"clear". Prove the read on a run (`-f hold_check_only=true`), not by the YAML
parsing. `${{ vars.X }}` reads a variable without a token, but only once, when
the job starts.

## 2026-11-11: a transfer needs a data plane on the consumer's side, and a failed transfer policy reads "agreement not found or not valid"

Two things from the first pull of the bonus programme's answer (#934 step 8,
ADR-091), both on EDC 1.0.0-RC5:

- AlphaKasse's negotiation was FINALIZED, and its transfer ended TERMINATED
  "No dataplane found" at once. The provider never heard of it: the
  **consumer's** control plane refuses to start a transfer when its own
  participant context has no data plane for the transfer type.
  `jad/seed-contract-negotiation.sh` registers one for the participants CFM
  creates; a context a script creates (`scripts/seed-second-data-space.sh`)
  needs its own `PUT /participants/<ctx>/dataplanes`, with a `dataplaneId`
  that is unique across participants (#542).
- A policy that fails in the transfer scope is not reported as a policy. With
  AlphaKasse's credential attesting "premium-setting", a transfer under its
  existing agreement ended with the provider's
  `409 Cannot process TransferRequestMessage because agreement not found or
not valid`. The agreement exists and had started a transfer minutes before;
  EDC folds "the policy does not hold for this consumer now" into the same
  message. The negotiation scope, by contrast, names the constraint (400
  "Policy in scope contract.negotiation not fulfilled"). DELIVER-8.6 asserts
  the 409 after 8.1 has used the same agreement, so the two cases cannot be
  mixed up.

## 2026-11-11: a build from nothing met two things Azure decides, not the scripts

The rebuild rehearsal in a second resource group (#927,
`docs/azure-deployment-guide.md` section 4) stopped twice on the subscription
rather than on our code:

- **Key Vault needs purge protection.** The tenant's policy "Key vaults should
  have deletion protection enabled" (`ass-ssg-prd-cloud-inf_stg-restrictions`)
  denies a vault created without it. So a deleted vault keeps its name for its
  soft-delete days and cannot be purged sooner: a second rehearsal takes a new
  suffix. `01-foundation.sh` now creates it with `--enable-purge-protection`.
- **West Europe gave no new `Standard_B1ms`.** `az postgres flexible-server
create` answered `SkuNotAvailable` after three minutes, in every zone,
  although `list-skus` offered B1ms there; the hub's server, made on
  2026-10-02, is unaffected. North Europe took it. A refused create leaves the
  server `Dropping` for a few minutes, during which phase 1 of
  `13-postgres-flexible-server.sh` used to report "done", and its name stays
  bound to West Europe for a while after, so the retry elsewhere needs a new
  name.

Rule: a rebuild sets `PG_FLEX_LOCATION` (and a fresh `PG_FLEX_NAME`) when West
Europe refuses, and expects the Key Vault name to be spent for a week.

## 2026-11-11: a `contracts` load run on Azure left 132 negotiations retrying, and real ones queued behind them

`load-tests/platform.js` sent `http://controlplane:8082/api/dsp` as the
counterparty address, the compose name. On Azure the app is
`mvhd-controlplane`, so every negotiation of the run failed with
`controlplane: Name does not resolve` and went on retrying, each one at a
time through the NATS consumer. Real negotiations waited behind them: the
Demo Smoke run three quarters of an hour later failed its data-user contract
requests and Playwright journey 53. The control plane never gave up on its
own; the retry interval only grew.

It also means no `contracts` run on Azure had negotiated for real since the
scenario came in (#579, 2026-10-06): the October numbers measured requests to
a name that does not resolve.

Fix: the runners set `DSP_ADDRESS` (`run-load-test.sh` and `run.sh azure`
use `mvhd-controlplane`, `run.sh local` the compose name, and a run against
any other URL with `contracts` refuses to start without it). The stuck ones
were ended through the management API, `POST
/v5/participants/<ctx>/contractnegotiations/<id>/terminate` with
`"@context": ["https://w3id.org/edc/connector/management/v2"]`, from a job
inside the environment. Each logs one SEVERE line (the termination message
has no provider process to name) and lands in `TERMINATED`; that is expected.

Rule: an address a test sends to the connector comes from the stack it runs
against, never from a constant. After a load run against Azure, check the
control plane's log for `Name does not resolve` before calling it done.

## 2026-11-11: four things the first CFM deploy on Container Apps found

- `az acr build` cannot build the CFM fork's Dockerfiles: ACR Tasks' dependency
  scanner fails on `FROM --platform=$BUILDPLATFORM` ("unable to understand
  line"), and a git context `repo.git#<tag>` fails to download (it takes a
  branch or commit). `20-cfm-fork.sh images` builds with local buildx for
  linux/amd64 and pushes.
- `az containerapp create --yaml` (extension 1.3.0b5) gets a 400 "The JSON
  value could not be converted to System.Boolean. Path: $" for an app whose
  definition is valid. `az rest --method put` of the same ARM body works.
- NATS has TCP ingress: `nats://mvhd-nats:4222` reaches it, the `.internal`
  FQDN does not. The client retries silently (`RetryOnFailedConnect`), so the
  only symptom is a KV `context deadline exceeded` at start.
- Six containers in one app share one network namespace: each CFM agent
  needs its own `httpport`, or all but one fail with `bind: address already
in use`.

## 2026-11-11: a DCP scope extractor runs on the provider's messages too, and the consumer answers 401

The first policy term the control plane enforces, `ehds:attestedPurpose`
(ADR-090), needs the consumer to present its
`DataProcessingPurposeCredential`, so `AttestedPurposeScopeExtractor` maps the
term to that credential's DCP scope. On compose, AlphaKasse's negotiation then
stayed REQUESTED. The provider had accepted the purpose and built the
agreement; sending it answered 401:

    Attempt #1 failed to [Provider] send agreement ... code=401 ... /negotiations/<id>/agreement

A scope extractor runs on every outgoing DSP message whose policy carries the
term, the provider's agreement and termination included. The extractor asked
AlphaKlinik's IdentityHub for a purpose credential it does not hold, its
presentation failed, and AlphaKasse refused the message. Limit the extractor
to the consumer's `ContractRequestMessage` and `TransferRequestMessage`, as
EDC's own `DynamicScopeExtractor` does with its `SUPPORTED_MESSAGES`.

Two more things learned on the way:

- EDC's configured scopes (`edc.iam.dcp.scopes.<alias>.prefix.mapping`) match
  a left operand with `startsWith`, and a stored left operand is an expanded
  IRI (`https://w3id.org/ehds/...`), so a prefix such as
  `DataProcessingPurposeCredential` never matches it. Map the IRI in code.
- A consumer that holds no credential of a requested scope is refused at DCP
  with 401, before any policy function runs, and EDC 1.0 logs no reason
  (#881). Only a consumer that holds a credential reaches the function and its
  400 "Policy in scope contract.negotiation not fulfilled".

## 2026-11-09: a NATS restart takes the control plane's task streams, and every negotiation answers 500

On the EDC 1.0 compose stack every negotiation start answered HTTP 500, and
`jad/seed-contract-negotiation.sh` (seed step 5) stopped at "Negotiation
failed to start". The control plane logged, from `NatsTaskPublisher.created`:

    java.io.IOException: Error Publishing: 503 No Responders Available For Request

NATS had restarted at 10:36 during the #927 rollback rehearsal, under a
control plane running since 10:25. EDC 1.0 runs negotiations and transfers as
tasks on JetStream: the control plane publishes each one to `cn-stream` or
`tp-stream` and consumes it from there. It creates both only at startup
(`edc.nats.cn.subscriber.autocreate` and `edc.nats.tp.subscriber.autocreate`
in `docker-compose.jad.yml`), and with `"storage": "memory"`, so the
`nats_data` volume does not keep them. After the restart no stream takes the
subjects, and a JetStream publish that no stream takes is answered with 503
No Responders. NATS itself stays healthy.

Restart the control plane, which recreates both streams and their consumers
(they were back two seconds after the restart):

    docker restart health-dataspace-controlplane

`docker compose restart controlplane` does the same, but only from the
worktree the stack runs under or with its `COMPOSE_PROJECT_NAME`; the
container name works from anywhere.

Two things make the stack look fine while it is broken:

- `edc-events` is a memory stream too, and it was back by 10:36:41 without a
  restart, so a `nats stream ls` that shows a control plane stream says
  nothing about the other two. Look for them by name.
- `cfm-stream` and `KV_cfm-bucket` are file streams and survive, and the
  JetStream round trip in `bootstrap-jad.sh` (2026-09-26) brings its own
  stream, so it passes as well.
- The control plane's own healthcheck stayed `healthy` with both streams
  gone (measured on a throwaway stack): it read `/api/check/health`, which is
  only the startup status, and EDC's subscriber check in liveness sees only
  the connection, which the client reopens. Since ADR-084 the healthcheck
  reads `/api/check/liveness`, and liveness asks NATS for both streams.

### Since the same day: file streams, created before the control plane

No setting makes the control plane create the streams on disk:
`NatsSubscriber.prepare` (1.0.0-RC5) passes `StorageType.Memory`. But it
leaves a stream that exists alone (`NatsFunctions.createStream` asks
`streamExists` first) and attaches its durable consumer with
`addOrUpdateConsumer`. So the one-shot compose service `nats-streams`
(`jad/create-nats-streams.sh`, nats-box 0.20.2) creates both as file streams
on `nats_data` before the control plane starts: the control plane's own
configuration, file storage, and a seven-day maximum age, because on disk a
stream is no longer emptied by every restart. Measured on a throwaway stack
with the real control plane image: NATS restarted under the running control
plane, both streams and both consumers were still there, and the next message
on each subject was delivered and acknowledged, with no control plane
restart.

`bootstrap-jad.sh --seed` checks, before `seed-all.sh`, that both streams
exist with their consumers (`cn-subscriber`, `tp-subscriber`), fails with the
commands that recreate them when one is missing, and warns about a stream
still in memory. It does not restart the control plane itself: `--seed`
starts and restarts no service, and the local stack is shared by several
sessions.

A stack whose control plane created the streams before this keeps them in
memory. `nats-streams` leaves an existing stream alone, because deleting one
under a running control plane takes its consumer, which the control plane
attaches only at startup. Convert it once, while nobody needs the control
plane; any task not yet handled is lost:

    docker stop health-dataspace-controlplane
    docker run --rm --network health-dataspace-edcv natsio/nats-box:0.20.2 \
      nats --server nats://nats:4222 stream rm cn-stream -f
    docker run --rm --network health-dataspace-edcv natsio/nats-box:0.20.2 \
      nats --server nats://nats:4222 stream rm tp-stream -f
    docker compose -f docker-compose.yml -f docker-compose.jad.yml \
      -f docker-compose.live.yml up -d controlplane

### On Azure: liveness restarts the control plane (ADR-084)

`mvhd-nats` has no volume, so file streams would not survive there either,
and Azure Files is no fit for a NATS store (ADR-084). Instead the launcher's
`NatsTaskStreamsLivenessExtension` fails liveness when NATS has lost
`cn-stream` or `tp-stream`, and the control plane's liveness probe restarts
it, whose startup creates both again: about two minutes of 500s after a NATS
restart, not until someone notices. In the 30 days to 2026-11-09 NATS never
restarted under a running control plane on Azure: the morning start brings it
up 3 to 4 minutes earlier. What would do it is a change to `mvhd-nats` alone,
such as a new NATS image; the scripts that make one restart the control
plane after it. To see what the check sees:

    script -q /dev/null az containerapp exec -n mvhd-controlplane -g rg-mvhd-dev \
      --command "wget -qO- http://127.0.0.1:8080/api/check/liveness"

The component `NATS task streams` names a missing stream.

Drilled on Azure on 2026-11-09, on the control plane revision with the probes
(`mvhd-controlplane--0000198`): `az containerapp revision restart` of
`mvhd-nats--0000179` at 16:27:36 UTC; the new NATS container started at
16:27:55 without either stream; liveness answered 503 at 16:28:13, 16:28:42
and 16:29:13; Container Apps logged "failed liveness probe, will be
restarted" and `ProbeFailure`; the control plane started again at 16:29:33,
in the same replica, and both streams with their consumers were back at
16:29:38. About two minutes end to end. The API collection's `03 Data User`
on Azure-Dev passed afterwards, 26 of 26 requests (FINALIZED, STARTED, the
data, the SPE import). IdentityHub, IssuerService and the catalog enricher
logged one disconnect each and reconnected by themselves.

Two more things the drill showed:

- **NATS's other streams go too.** `cfm-stream` and `KV_cfm-bucket` are file
  streams, but on Azure they sit on the NATS container's own storage, and CFM
  creates them only when its managers start. Since #1024 nothing on EDC 1.0
  calls CFM and the morning start leaves its apps stopped, so nothing broke.
  CFM back as eclipse-cfm releases (ADR-085) meets this again: on Azure its
  streams need the same answer as the control plane's.
- **`az containerapp exec` right after a NATS restart** can answer "Cannot
  attach to a container that is not running", because it picked the replica
  being removed. Name the new one with `--replica` (from
  `az containerapp replica list`).

The last command, from the worktree the stack runs under, runs `nats-streams`
and then starts the control plane.

Not covered: the Azure NATS (`mvhd-nats`, `scripts/azure/04-edc-services.sh`)
has no volume, so there even a file stream lives only as long as its replica,
and the Azure control plane creates memory streams the same way.

`edc-events` stays in memory, and it cannot be created first:
`NatsPublishingExtension` calls `addStream` (memory, interest retention,
`events.>`) and refuses to boot when a stream of that name exists with
another configuration; `edc.events.nats.stream.create.force` would only
delete it and create it in memory again. Nothing consumes it, so with
interest retention it holds nothing. After a NATS restart, which no longer
needs a control plane restart, the control plane logs `[NATS events] Error
publishing event` with the same `503 No Responders Available For Request`
for every event until its next restart. That one is harmless: tell them
apart by the class in the stack trace, `NatsEventPublisher.on` for the
events, `NatsTaskPublisher.created` for a task stream. Measured on the shared
stack after the conversion: NATS restarted, then seed step 5 finalized two
negotiations and started two transfers in 14 s, with 28 of the first and
none of the second in the log.

### Upstream: EDC keeps liveness to the runtime (2026-11-10)

ADR-084's decision 6 proposed the stream check for EDC itself
([eclipse-edc/Connector#6210](https://github.com/eclipse-edc/Connector/issues/6210),
draft PR [#6211](https://github.com/eclipse-edc/Connector/pull/6211)). The
maintainers declined it on 2026-11-10:

- Streams and consumers are provisioned infrastructure, like a database
  schema, and a missing one already fails visibly: `503 No Responders`, a 500
  from the API, both logged.
- Liveness should mean the runtime itself is broken. With the streams
  provisioned outside EDC (`autocreate=false`) a restart cannot create them,
  so a failing liveness would restart the control plane in a loop.
- `autocreate` is meant for tests. In production the streams are provisioned
  with file storage outside EDC; the EDC docs say so since
  [eclipse-edc.github.io#253](https://github.com/eclipse-edc/eclipse-edc.github.io/pull/253).

They called a liveness provider in our own launcher "a good fit". So
`NatsTaskStreamsLivenessExtension` stays, and decision 6's "the extension
goes once the launcher's EDC version covers it" will not happen. Two
consequences:

- The check is right only while the control plane creates the streams
  itself, with `edc.nats.{cn,tp}.subscriber.autocreate=true` as
  `docker-compose.jad.yml` and `scripts/azure/04-edc-services.sh` set it. A
  deployment that provisions the streams outside EDC sets
  `MVHD_NATS_TASKSTREAMS_LIVENESS_ENABLED=false`, or a lost stream restarts
  the control plane in a loop.
- The compose stack already does what EDC recommends (`nats-streams`, the
  file streams above). Azure would need a NATS with persistent storage, which
  ADR-084's decision 5 leaves out; changing that takes a new ADR that
  supersedes ADR-084.

## 2026-11-06: `$(curl -w '%{http_code}' ... || echo 000)` is never 000

curl prints `000` for its `-w` code when nothing answers, and exits non-zero,
so the fallback appends a second one: the variable holds `000000`, and a
`!= 000` wait passes on its first attempt. `bootstrap-jad.sh` waited this way
for months and hid three bugs on a fresh stack: `vault-unseal` was never
started, so the file-backed Vault stayed sealed and `vault-bootstrap` gave up;
the Neo4j proxy started before Neo4j and crash-looped until a restart caught
up; and the Postgres "probe" pointed curl at port 5432, which never answers
HTTP. Write `code=$(curl ...) || code=000`, or compare with `= 200`, which a
doubled code cannot fake. `scripts/azure/05-edc-seed.sh` still has the
pattern. `scripts/azure/check-keycloak-health.sh` had it until 2026-12-30: one
lost request on 2026-12-29 was reported as a realm that is not served, and its
"did not answer" (exit 3) could never happen.

## 2026-11-06: the compose stack is EDC 1.0, and an old volume lacks its databases

`docker-compose.jad.yml` runs the EDC 1.0 launchers (`mvhd/edc-*:1.0.0-RC5`,
built from `runtimes/edc` by `docker compose up` when missing) on their own
`*_v1` databases, and siglet 0.1.6 as the data plane (#881). A fresh
`postgres_data` volume gets the databases from `jad/init-postgres-edc1.sql`; a
volume created before that does not, and the control plane then fails at boot
with `database "controlplane_v1" does not exist`. Run the file once:

    docker exec -i health-dataspace-postgres psql -U cp -d controlplane < jad/init-postgres-edc1.sql

The CFM managers and agents and JAD's two data planes are 0.18 only and sit
behind the `edc018` profile until #927 removes them; the 2026-03 CFM agents
call APIs 1.0 no longer has. The 0.18 databases stay as they were.

## 2026-11-06: EDC 1.0 ignores `edc.iam.trusted-issuer`, and says nothing

After the Azure cutover every DSP request between two participants answered
401, with nothing in the control plane's log. Azure's control plane still
carried `edc.iam.trusted-issuer.issuer.*`: #754 had moved compose and the
scripts to `edc.iam.trustedissuer`, but the app was never redeployed, and 0.18
kept reading the old key with a deprecation warning. 1.0 reads only
`trustedissuer`, so it trusted no issuer and refused every credential. A green
local gate cannot see this; `scripts/azure/migrate-edc-to-v1.sh diff` compares
the setting names on Azure with compose and names the old key.

## 2026-11-06: a Container App reads a secret volume only when its revision starts

siglet ended every transfer TERMINATED on Azure ("Refresh endpoint rejected by
policy: scheme must be https") although the `siglet-toml` secret held the file
with `allow_http = true`. `17-siglet.sh` started the new revision, then wrote
the secret, then sent an update whose template had not changed, which starts
no revision. The running replica kept the file it had mounted at start, the
0.18 one. Restart the revision after changing a secret it mounts; the script
does now.

## 2026-11-06: ARM answers an ACI start only after 15 to 40 s

`POST .../containerGroups/{name}/start` returns its 202 only once the Container
Instances provider has accepted the start: 15 to 23 s on 2026-11-06, and once
40 s, when ARM's own gateway gave up (`GatewayTimeout`) and the group started
anyway. The hub gave every ARM call 8 s and started the two SPE workspaces one
after the other, so a federated query (`03 Data User/07`) took 16 s, logged
"a query could not start SPE-1: 502 The operation was aborted due to timeout"
for both, and answered that both were stopped while ARM was starting them. The
activity log shows it (`az monitor activity-log list -g rg-mvhd-dev`, operation
`containerGroups/start/action`: Started, then Accepted or Failed, then
Succeeded). Now a start or stop gets 60 s at ARM, the hub waits at most 3 s for
a refusal and takes silence as asked, and the starts run side by side
(`powerGroup()` in `ui/src/lib/spe-power.ts`).

Same runs: the import reads (`/api/spe-imports`, `/api/spe-imports/[id]/graph`,
requests 24 and 25) asked the proxy without asking ARM first (ADR-072 decision
4), the proxy waited 5 s for the starting workspace and answered 500 for the
driver's `ServiceUnavailable`, and the UI passed that on as 502. They now ask
ARM first and start nothing, since an import lives in the workspace's memory;
the proxy answers 503 with Retry-After for a workspace it cannot reach.

## 2026-11-05: `az containerapp update --set` is `--set-env-vars`

`az containerapp update` has no generic `--set`. Python's argparse accepts a
unique prefix of a long option, so `--set properties.configuration.ingress.additionalPortMappings=[...]`
ran as `--set-env-vars` and exited 0: `mvhd-siglet` got an environment variable
of that name and no extra port. 8081 stayed unreachable from 2026-10-07, and
every transfer on Azure stopped at "failed to prepare data flow: Connect timed
out" (#876). Change Container App configuration through `--yaml` (show, edit
the JSON, update), then read the property back. `17-siglet.sh --check` now
fails without the ports, and the API collection's live DSP journey (`03 Data
User/15`-`20`, Azure-Dev) fails when a transfer does not reach STARTED.

Same issue, same day: Azure's participant contexts all stay `CREATED`, and
`/api/participants` kept only `ACTIVATED` ones, so the live UI served the
compose stack's mock participants for months. `CREATED` contexts answer DSP.

## 2026-11-03: Bruno's cookie jar drops the forged session behind sticky sessions

From 2026-10-28 every Azure-Dev run of the API collection answered 401 on all
but the anonymous requests (Demo Smoke, 30 of 166 passed). The secret was not
the cause: a session forged with the live `nextauth-secret` and sent by curl got 200. Sticky sessions on `mvhd-ui` (#745) make the ingress set an `acaAffinity`
cookie on every response. The Bruno CLI keeps a cookie jar, and from the second
request on the jar's cookies replaced the request's own `Cookie` header, so the
session never reached the hub. A local listener that sets one cookie shows it:
the first request carries the session, every later one only the jar's cookie.
Fix (#839): `scripts/run-api-tests.sh` runs Bruno with `--disable-cookies`; the
same run against the live hub went from 30 to 165 of 166.

## 2026-11-02: the PIM role cannot define roles, so the off-hours identity cannot get mvhd-aci-power

`18-offhours-jobs.sh` creates the custom role `mvhd-aci-power` (read, start,
stop, restart container groups) for `id-mvhd-offhours`, so the evening job can
stop the SPE workspaces. It never could: `rol-ssg-prd-project_owner` has
`Microsoft.Authorization/roleDefinitions/write` in its notActions. The script
warns and carries on, and the groups kept running (and billing) overnight on
2026-11-01. Instead the maintainer assigned the built-in "Azure Container
Instances Contributor Role" on the two groups only. The warning about the
custom role is now expected. See
`docs/knowledge/runbooks/spe-attestation-azure.md`.

## 2026-11-01: a Key Vault reference keeps the newline the shell drops

After `--wire-proxy`, both SPE workspaces refused the proxy with
`Neo.ClientError.Security.Unauthorized`, and `/admin/attestation` showed no
evidence. The Neo4j passwords were stored in Key Vault with a trailing newline.
The group got its password through the shell, which drops it; the proxy got it
through a `keyvaultref`, which keeps it. Fix (#809): the proxy trims a trailing
line break from a workspace password, and `--policy` writes new passwords
without one.

## 2026-11-01: `az container restart` does not re-run an init container

After pinning the reference values, both SPE groups were restarted with
`az container restart`. Neither contacted Trustee again: the init container
`spe-unlock`, which attests and fetches the key, did not run. Run
`21-aci-confidential-spe.sh --workspaces` (a redeploy) or
`az container stop` followed by `az container start`; a stopped group starts
fresh and attests again.

## 2026-11-01: two ACI hosts, two TCBs, so the TCB is a minimum

`mvhd-spe-1` and `mvhd-spe-2` ran on hosts with different firmware: bootloader
10 and 12, microcode 84 and 88, snp 23 and 28. A single pinned value would
refuse one of them, and any later start that lands on another host. Trustee's
default policy compares each value as "one of" a list, so at first every TCB
value seen was pinned (#801; the admin job posts lists over HTTP inside the
environment, #805). A list refuses the next host with newer firmware too, the
better-patched one. Since ADR-073 (#833) the access body sets its own
attestation policy (`trustee/policies/attestation-ear-cpu.rego`, as
`default_cpu`), and the TCB is pinned as a minimum per component,
`snp_bootloader_min` 10, `snp_microcode_min` 84, `snp_snp_svn_min` 23,
`snp_tee_svn_min` 0: any value at or above passes. A start refused with
`ear.status contraindicated` after it worked before is now a host below a
minimum (refused by design) or a Trustee that still runs its built-in
`default_cpu` (`21-aci-confidential-spe.sh --check` says which; `--trustee`
sets it). Watch for one Rego trap when writing such a rule: Trustee answers
null for a reference value it does not hold, and `10 >= null` is true, so a
minimum must pass `is_number` before it is compared.

## 2026-11-01: a failed extended SEV-SNP report request breaks every request after it

In ACI confidential groups, Trustee v0.22.0's snp-attester failed with
`get composite evidence failed … Failed to get attestation report`, and a
fallback to the plain report failed too. A probe against `/dev/sev-guest`
(kernel 6.1.10) showed why: the plain report works at every VMPL, the extended
one fails, and after that failure the guest driver has dropped its VMPCK, so
every later request answers `ENOTTY`. A fallback after the failure can never
succeed. Fix (#798): the attester asks for the plain report only
(`services/spe-loader/patches/snp-attester-plain-report.patch`); Trustee
fetches the VCEK from AMD KDS.

## 2026-11-01: a PIM role activated after `az login` is not in the token

Phase 21's first `--trustee` failed with `AuthorizationFailed` on the share
`trustee-data`, although `rol-ssg-prd-project_owner` was active and the role
assignment step reported success. The CLI token was older than the PIM
activation. Activate PIM first, then `az login`, or log in again after.

## 2026-10-28: the wallet sign-in expired at once on six UI replicas

On https://ehds.mabu.red/auth/eudi-qr the page said "This sign-in request
expired." about two seconds after it loaded, before any QR code showed.
`POST /api/auth/eudi/start` answered 200 and the first
`GET /api/auth/eudi/status` answered 404 `unknown or expired session`.

The sign-in lives in an in-memory Map (`ui/src/lib/eudi-store.ts`), whose
comment said the Azure UI runs one replica. ADR-061 (#648, 2026-10-16) raised
`UI_MAX_REPLICAS` to 6 with no session affinity, so a poll mostly reached a
replica that had never seen the sign-in. Nothing caught it: the unit tests run
one process, and the compose stack runs one UI.

Fix: sticky sessions on the `mvhd-ui` ingress, set by `size-ui.sh` and by
`05-cfm-ui.sh` on a fresh deploy. `size-ui.sh --check` shows `affinity`. The
wallet never calls the UI (it posts to the verifier), so the browser's cookie is
the only affinity needed. A store shared by the replicas is still the lasting fix.

2026-12-26: that store is
[ADR-126](ADRs/ADR-126-the-uis-replicas-share-sign-in-state-through-the-proxys-postgres.md).
Once `mvhd-ui` runs with `UI_STATE_STORE=proxy`, `size-ui.sh` turns sticky
sessions off.

## 2026-10-28: a participant context without its config cannot send DSP, and CI never had one

CI never had a DSP path: CAT-1.1 failed for every participant, Bruno's
`10 Connecting partner/16` answered 502, and the trust checks TRUST-6.3 to 6.5
skipped. The control plane said why, but no CI job printed its log:

```
500  EdcException: No configuration found for participant context <ctx>
```

Before the control plane sends a DSP message for a participant, it fetches
that participant's token from the IdentityHub's STS. The client id, the token
URL and the Vault alias of the client secret come from the context's config
(`PUT <v>/participants/{id}/config`), not from the context itself. Locally, the
CFM EDC-V agent writes that config when it provisions. CI creates its contexts
with `scripts/azure/05-cp-participants.sh`, which wrote none, so every call
died before it left. The secret needs no copying: an IdentityHub participant
created without a per-participant Vault config keeps its STS secret at
`secret/<ctx>-sts-client-secret`, the mount the control plane reads.

`scripts/seed-cp-participant-config.sh` writes the config for every context
that has none and never touches one that has (CFM's also carries an encrypted
per-participant Vault config). It runs in the DCP job and in
`scripts/seed-identity-layer.sh`, which the TCK and Bruno jobs now both use.
Reproduced and fixed on the local stack with a throwaway participant made the
CI way: 500 before the config; after it, 401 until the participant had a
membership; then the catalogue.

A second finding from the same day: when the IssuerService did not come back
after its restart, the diagnostic printed the last 40 log lines, and all 40
were the OpenTelemetry agent failing to reach a collector CI does not run.
`seed-issuer-identity.sh` now prints the log since the restart without them.

Two more from the same evening. **The trusted-issuer key is
`edc.iam.trustedissuer`**: the 0.18 control plane still reads
`edc.iam.trusted-issuer`, but warns that it is deprecated and that "No
configured trusted issuer" exists under the new prefix. Compose and Azure use
the new one; TRUST-6.1 accepts both. **CAT-1.4 cannot pass on this build**: the
connector has no Federated Catalog API (none in
`jad/openapi/management-api.yaml`, 404 on every path), and the hub's federated
discovery is `services/catalog-crawler` (#8). The check skips on a 404 with
that reason.

## 2026-10-28: an IssuerService issues each credential type once, and IdentityHub's list hides new credentials

Three things found while making a second issuer trusted for membership (#710).

**One IssuerService, one definition per credential type.** A second issuer
context on the hub's IssuerService was created by API without trouble, key
and DID document included, but its `MembershipCredential` definition answered
409 "A Credential definition with credential type 'MembershipCredential'
already exists": the check is across every context of the service. A second
issuer of a type the hub already issues needs its own IssuerService, which is
why the fictional Simpl Governance Authority and the rogue issuer are
containers of their own (`simpl-ga-issuer`, `rogue-issuer`).

**IdentityHub's credential list leaves out what it just stored.**
`GET /v1alpha/participants/<ctx>/credentials` returned five credentials for a
holder whose `credential_resource` table had eight, and never the newly
ISSUED ones (state 500), with or without `limit` and `offset`.
`request-participant-credentials.sh` counted that list to see a credential
arrive and reported a delivered one as missing. It now also takes the request
record's `ISSUED` status as arrival; the trust checks read the table.

**A local stack older than a week refuses every DSP request.** Membership
credentials are valid for 604800 seconds. After that a holder presents none,
the provider logs "Number of requested credentials does not match the number
of returned credentials" and answers 401, and the catalogue request comes back 502. Nothing else is wrong: `scripts/request-participant-credentials.sh` (and
`scripts/seed-simpl-ga.sh` for irs) issues fresh ones.

The control plane names the refused issuer, which is what TRUST-6.4 reads:
"Credential types '[VerifiableCredential, MembershipCredential]' are not
supported for issuer '<did>'". Read it from a captured `docker logs`, not
through `docker logs | grep -q`, which fails under `pipefail` (see
`scripts/seed-issuer-identity.sh`).

## 2026-10-16: the console guard told Keycloak every request was plain HTTP

The Caddy sidecar of `guard-keycloak-console.sh` (F10, 2026-10-15) proxies to
Keycloak over `127.0.0.1:8080` with `trusted_proxies private_ranges`. The
Container Apps ingress reaches it from `100.100.0.0/16`, which is not a
private range, so Caddy discarded the ingress's `X-Forwarded-Proto: https`
and sent its own `http`. Keycloak then logged "Non-secure context detected"
on every request, and the master realm, whose `sslRequired` is `external`,
answered `403 {"error":"invalid_request","error_description":"HTTPS required"}`
to the token endpoint. Sign-in kept working because the `edcv` realm allows
plain HTTP, so nothing noticed for a day; every admin script that logs in to
the master realm (`wire-keycloak-events.sh`, `wire-ui-client-scope.sh`,
`wire-keycloak-theme.sh`, the reseed and restore scripts) failed. They failed
silently too: `TOKEN="$(admin_token)"` under `set -o pipefail` ends the script
before its own "login failed" line, hence `|| true` there now.

The fix is two lines in the Caddyfile: `trusted_proxies private_ranges
100.64.0.0/10` and `header_up X-Forwarded-Proto https`, which is the truth
since the ingress terminates TLS. `--check` now probes the master realm's
token endpoint and wants 401, not 403.

Second lesson: `az containerapp secret set` changes the secret and nothing
else. The Caddyfile is a secret mounted as a file, read when the sidecar
starts, so re-running the guard script with an unchanged template created no
revision and the old rules kept serving. `az containerapp revision restart`
on the serving revision is what picks the new file up; the script does that
itself now when the update produced no revision.

## 2026-10-12: fixtures hid two broken backends behind `/api/tasks`

Under load on Azure every Tasks page was fixtures plus a failed round trip:
the UI's `EDC_MANAGEMENT_URL` had drifted to the ingress FQDN, which reaches
only port 8080, so the management API answered 404 on every call, and on
compose the proxy's task store answered 500 (`must be owner of table tasks`:
`jad/init-postgres.sql` created the table as the superuser, so the proxy's
`CREATE INDEX IF NOT EXISTS` failed before it could read). Neither showed,
because the route fell back to `public/mock/tasks.json` and answered 200 with
plausible tasks. Two days of k6 runs measured fixture reads.

The route now says who answered (`source`: `edc` or `store`, with the
connector's error in `backend.edc`) and answers 502 with both errors when the
store fails too; the page shows either. `deploy-azure.yml` sets the two EDC
URLs on every deploy, and the table belongs to `taskuser`. A fallback that
answers 200 with made-up data is a fault that cannot be seen; a fallback has
to say that it is one (#571).

## 2026-10-06: one stuck credential request made 30 Keycloak tokens a second

Keycloak 26.8 logs a `full-scope-allowed` warning for every token a client
with "Full scope allowed" gets, and the new revision logged thousands a minute
for client `admin`. The upgrade had not caused it: Keycloak had answered about
31 requests a second all day. The caller was `mvhd-cfm-obagent`, retrying the
credential request of a failed test tenant that stayed `REQUESTED` after the
issuer gave up (#503, fault 4). At CFM 9aa627f38 the onboarding agent treats
`REQUESTED` as a retry error, `handleRetryError` naks it with no delay, and the
consumer has no `MaxDeliver`, so JetStream redelivers it as fast as the agent
runs: a Keycloak token, an IdentityHub call and a state write each time,
about 110,000 log lines every half hour. The Tenant Manager cannot clear it:
it disposes only active VPAs and deletes only tenants without participants.

`jad/cfm-patches/0001` polls `REQUESTED` every 5 s and lets a retry error ask
for a wait; `scripts/build-cfm-images.sh` applies it (#577).

Rule: a request rate on a service that does not fall to zero at idle has a
caller; find it before reading the rate as load. Log Analytics lines per app
(`summarize count() by ContainerAppName_s`) names it in one query.

## 2026-10-06: every load test made the next one slower, through the graph view

The Azure `load` run at 14:00 failed with every endpoint at 5 to 18 s p95, two
hours after the same run passed at 151 ms. `mvhd-ui` sat at its 0.5-core limit
while Neo4j and the proxy idled. `/api/graph` alone took 1.3 to 8 s on an idle
hub: its default view selected every `TransferEvent` with no limit, and the
proxy writes one per data access (the Art. 73 access log, kept a year). Each
k6 NLQ question added one, so the day's runs had put 10,521 into the view,
6.1 MB of JSON per call (locally 15,683 and 7.9 MB). The cache (#540) hid it
for a while; serialising the cached answer was the cost.

Log-like labels (`TransferEvent`, `DataTransfer`) are now shown as the newest
30 (#571), and a k6 run's accesses carry `loadTest` like its audit records.

Rule: a view never selects a label that grows with use without a `LIMIT`.
When a run is slower than the last one, compare the payload sizes too, not
only the timings.

## 2026-10-06: Grafana on an Azure Files share lost Prometheus, and the next revision could not start

`mvhd-observability` (ADR-045) kept everything in the replica, so each deploy
and each evening stop emptied it, the morning's k6 runs included. Its `/data`
is now the `observability-data` share. Two things broke on the way:

- Grafana answered `Plugin not registered` for Prometheus, Loki, Tempo and
  Infinity while `/api/health` said ok. Grafana 13 runs them as plugin
  binaries, `grafana/otel-lgtm` puts `GF_PATHS_PLUGINS` under `/data`, and the
  share is mounted `file_mode=0640`, without the exec bit. The image now keeps
  plugins on the container's own disk (`/var/lib/grafana-plugins`).
- The next deploy's revision stayed `ActivationFailed` for ten minutes with
  "Prometheus exited before becoming ready" while the old one ran healthy. It
  is the Neo4j store lock of 2026-10-04 again: Prometheus, Loki and Tempo lock
  their directories, so a revision on the same share cannot start until the
  old one is gone. `16-observability-app.sh` retires the old revision first
  and restarts the new one if its first start met the lock; Grafana is away
  for a minute or two.

Rule: an app with a single-writer store on a share is stop-then-start, never
`--when-healthy`. And check a plugin's queries, not `/api/health`.

## 2026-10-04: the Klarbefund QR pairing lived in one replica of three

"Connect to EHDS" (#473, ADR-049) kept each QR pairing in a `Map` on
`globalThis`, on the premise that the UI runs one replica, as the EUDI
sign-in assumes (ADR-028). On Azure `mvhd-ui` scales from one to three, and
three were running. A pairing touches three requests: the patient screen
starts it, the phone registers under it, the screen polls it. Each reached
whichever replica the ingress chose, so the phone's registration answered
403 "scan a new QR code" two times in three, and the screen never saw
"Connected". The compose stack has one UI, so every local check passed.
`scripts/check-klarbefund-connect.sh` against ehds.mabu.red found it: steps 1
to 4 passed by luck, then the status poll reached another replica and read
nothing.

Pairings are now `(:AppPairing)` nodes in Neo4j, with the id, the login, the
expiry and the phone, never the device code. Any state that one request
writes and another reads belongs in Neo4j or Postgres, not in the process.
`ui/src/lib/eudi-store.ts` still keeps its transactions in memory and has the
same fault on Azure.

## 2026-10-04: a stopped Container App answers 404, and the Keycloak check read it as a missing realm

Every Azure deploy on Sunday 2026-10-04 failed in "Auth is actually working"
with `FAIL: realm 'edcv' does not exist. Import it`. The realm was intact.
Since ADR-053 Keycloak stops off hours, and a stopped Container App answers
every path with 404 and Azure's own page, titled `Azure Container App -
Unavailable`. `check-keycloak-health.sh` mapped any 404 on the authorize
endpoint to "realm missing", the one answer that sends you to
`restore-keycloak-realm.sh`.

The check now exits 4 when the 404 is that page. The deploy step passes on 4
only when the UI answers the offline notice (503 with `staticSite`, as Demo
Smoke reads it) and then skips the Azure E2E job; `restore-keycloak-realm.sh`
stops on 4 instead of importing; the start in `aca-schedule.yml` stays red on
4, because right after a start a stopped Keycloak is a failure.

Rule: on Azure, a 404 is not an answer from your app until the body says so.

## 2026-10-04: the deploy smoke tests signed in on the wrong host, and continue-on-error hid it

The deploy workflow's live smoke
tests ran against the raw ACA host (`mvhd-ui.<hash>.azurecontainerapps.io`)
while `NEXTAUTH_URL` is `https://ehds.mabu.red`. A sign-in started on one host
sets its state cookie there and gets its callback on the other, so every
sign-in ended in `OAuthCallbackError: State cookie was missing`, about 115
stack traces per deploy, the largest source of billed UI log lines. The step
is `continue-on-error`, so 39 failed tests in a run read as green.
`reset-demo.yml` had fixed exactly this before; `deploy-azure.yml` now uses
the same custom-domain lookup.

## 2026-10-04: an old Neo4j revision held the lock, and the one with the traffic could not start

On a Sunday the graph was down while `az containerapp list` showed Neo4j
`Running`. Two revisions were active: `mvhd-neo4j--0000181` with 100 % of the
traffic, crash-looping (104 restarts), and `--0000179`, Healthy, with none.
`0000181` logged `FileLockException: Lock file has been locked by another
process: /data/databases/store_lock`. Both mount the same `neo4j-data` share,
and the old one had it.

How it happens: in single-revision mode a new revision replaces the old one
only once the new one is healthy. A replica-count change makes a new revision
(the Saturday-night manual start did), the new one cannot take the lock, so it
never becomes healthy, so the old one is never retired. Nothing resolves it.
The same rule kept two April data-plane revisions (`ActivationFailed`, two
replicas each) and an idle `mvhd-postgres--0000148` running for months.

Look at revisions, not the app: `az containerapp revision list -n <app> -g
rg-mvhd-dev --query "[?properties.active]"`. A revision that is active, not
the latest and has no traffic serves nothing; `scripts/azure/retire-stale-revisions.sh`
deactivates those (`--dry-run` first), and the start job of
`aca-schedule.yml` runs it before any app starts, because a stop and start
(ADR-053) keep every active revision.

## 2026-10-03: a Vault role write keeps the fields it does not send

Onboarding on Azure stopped at "Participant Context" with the whole stack up.
The EDC-V agent logged `POST .../api/identity/v1alpha/participants giving up
after 6 attempt(s)`; the cause was one level down, in IdentityHub:
`Failed to obtain vault token ... invalid audience (aud) claim: audience claim
does not match any expected audience`.

That message means the role **has** `bound_audiences` and none match. The
bootstrap did not set any. The first Azure bootstrap (177b773) did:
`bound_audiences ["account"]`, `user_claim sub`, `claim_mappings`. A `POST` (or
`vault write`) to an existing role updates only the fields in the body, so
every later rewrite, #468's included, left those three in place, and once
Vault became persistent (ADR-046) they stayed for good. Reproduced on
`hashicorp/vault:2.0`.

Replace a role, never update it: `DELETE` then `POST`, and read it back. The
bootstrap in `scripts/azure/06-post-deploy.sh` does that for both JWT roles
now. The same holds for anything else in Vault written as a partial update.

Two more things hid it. Outside the operating window (ADR-042) the Tenant
Manager is at zero, so `/api/participants` could not reach it and recorded a
demo participant saying the deployment "does not run the CFM provisioning
stack"; it now answers 503 and says when the stack runs. And `/onboarding`
called a tenant Active as soon as its profile had an identifier, which the
route has sent with every profile since #468, so a registration the agents
had rolled back (`error: true`, every activity `disposed`) showed as Active.
The page now reads the outcome off the Tenant Manager: every activity
`active` is Active, `error: true` is "Provisioning failed".

## 2026-10-03: the Azure Vault was emptied every evening, and `min=0` alone would do it too

Found on #455: the CFM Keycloak and EDC-V agents had never started on Azure.
About 1,090 panics each in 14 days, every one a failed Vault login.

`mvhd-vault` ran `vault server -dev` (no command, `VAULT_DEV_*` in its env),
so it held everything in memory. ADR-017 mounted `vault-data` at
`/vault/data`, but nothing ever told Vault to use it. Three things empty an
in-memory Vault on Container Apps, and the stack had all three:

- **The evening stop.** Setting `min=0` is a revision change, so it starts a
  new container (`--0000175`, 2026-10-02 21:55).
- **Scale to zero.** `min=0` with a 300 s cooldown.
- **Any platform move of the replica.**

The morning bootstrap job put the configuration back, but never the
participant keys, and it ran a cached `:latest` image without the provisioner
role.

Four traps on the way to the fix (ADR-047 is the stopgap, ADR-046 the fix):

- `hashicorp/vault:2.0` runs as the `vault` user, so `apk add` in a derived
  image fails with `Unable to open log: Permission denied`. Add `USER root`.
- Vault on `storage "postgresql"` exits at startup when the database is not
  reachable (`failed to check for native upsert`), and the backend does not
  create its own table. The sidecar creates the table; Container Apps
  restarts Vault.
- In Container Apps, as in Kubernetes, a container's `command` replaces the
  image's ENTRYPOINT. Vault's `docker-entrypoint.sh` is what turns
  `VAULT_LOCAL_CONFIG` into `/vault/config/local.json`, so with `command` set
  Vault started with no config: `A storage backend must be specified`
  (revision `--0000177`). Put the start words in `args`. A local
  `docker run image vault server ...` passes them as CMD and keeps the
  entrypoint, so it cannot show this.
- A local `docker run --network container:<vault>` test loses the shared
  namespace when Vault restarts. Use a third "pod" container that owns the
  namespace, as ACA's pause container does.

## 2026-10-02: Neo4j on Azure has run an April revision since April, and nobody saw

Found while removing the `/logs` mount (#418). Three faults, each hiding the next.

**1. Every Neo4j revision since April was OOM-killed at startup.**
`.github/workflows/graphrag-deploy.yml` set heap 2G initial / 4G max and a 2G
page cache on a container with 2 GiB. ADR-019 planned a bigger container; it
was never applied. Each new revision dies about 13 s after start with
`exit code '137'` in `ContainerAppSystemLogs_CL`. The console shows only the
plugin installs and `Changed password ...`: the kill comes before the server
writes its first line.

**2. Single revision mode kept the April revision alive, and serving.**
ACA keeps the last _ready_ revision running until a new one is ready, and
routes traffic to it, **whatever the traffic table says**. `revision list`
showed `mvhd-neo4j--0000001` (image `neo4j:5-community`, APOC only, default
memory) at 0 % and the failing revision at 100 %, yet the April revision
answered every query; its `debug.log` showed queries up to the minute it was
stopped. So the demo served the graph all summer **without GDS**. It also holds
`/data/databases/store_lock` on the shared volume, so even a correctly sized new
revision fails with `Lock file has been locked by another process`. Deactivating
it once is not enough: the next `az containerapp update` re-activated it within
seconds. Deactivate every other revision **after** each update.

**3. The checks called it green.** The workflow waited for
`properties.runningStatus == Running`. That field describes the app, and the
April revision kept it `Running`.

**What it cost to find out.** Reading the traffic table as the truth, we took
the graph to be down since revision 177 (10:55) and deactivated the April
revision to free the lock. It had been serving; that deactivation caused the
outage, about 19:49 to 20:01 UTC (UI Neo4j errors: 0 before, 133 during, 0
after). Before stopping a revision, check whether it is serving: the UI or
proxy's Neo4j errors, or the revision's own query activity. Do not trust the
traffic weight.

Resolved 2026-10-02 20:01: revision 179 with the memory below and the `/logs`
mount removed, sole active revision, `latestReadyRevisionName` current for the
first time since April, GDS 2.13.11 loaded, existing store (system database
created 2026-04-14).

Check with:

```bash
az containerapp revision list -n mvhd-neo4j -g rg-mvhd-dev \
  --query "[?properties.active].{rev:name,running:properties.runningState,traffic:properties.trafficWeight}" -o table
az containerapp show -n mvhd-neo4j -g rg-mvhd-dev --query properties.latestReadyRevisionName -o tsv
```

More than one active revision, or a `latestReadyRevisionName` older than the
latest revision, means Neo4j is not running what you deployed.

Fixed in the repo: `graphrag-deploy.yml` sizes memory to fit 2 GiB (heap 1G
fixed, page cache 384M, ample for a 5,300-node graph), deactivates every other
revision, and waits on the latest revision's replica being ready, failing if it
never is. `scripts/azure/02-data-layer.sh` deactivates other revisions too. The
GDS sizing in the 2026-04 entry below is superseded by this.

## 2026-10-02: the fix for the 2026-09-30 wipe was the thing that breaks Postgres

The entry below diagnosed the 2026-09-30 data loss as a missing mount and made
mounting `pg-data` the fix. **That diagnosis is wrong.** Mounting it does not
give Postgres a durable disk, it stops Postgres booting.

Sign-in was 404 again that morning: the `edcv` realm had never been re-imported
after 09-30, so `/realms/edcv/...` had no realm to serve. Note the difference
from the 500s below, and that it matters: 404 means Keycloak reached its
database and found nothing, 5xx means it could not reach it at all. Only the
second one makes importing the realm pointless.

Running `repair-live-stack.sh 1`, the phase written as the fix, produced this
in `mvhd-postgres`:

```
chmod: changing permissions of '/var/lib/postgresql/data/pgdata': Operation not permitted
initdb: error: could not change permissions of directory ".../pgdata": Operation not permitted
```

The replica went `NotRunning`, the revision `Failed`. `initdb` chmods PGDATA
unconditionally and SMB cannot do POSIX chmod, so **no `mountOptions`
(`uid`, `gid`, `dir_mode`, `file_mode`) can make this work.** Azure Files NFS
would, but it needs a Premium FileStorage account and a VNet-injected ACA
environment; `stmvhddev3e2079` is `Standard_LRS` and `mvhd-env` has no VNet.
ACA has no block-storage volume type, so no option remains.

Which means the live app's `volumeMounts: null` was most likely a deliberate,
undocumented workaround by whoever hit this first, not the drift the entry
below calls it. `mvhd-neo4j` and `mvhd-vault` mount the same account fine
because nothing in their startup chmods a directory.

**The site stayed up, by luck.** ACA was in Single revision mode and the new
revision never went healthy, so the old replica kept serving:

```
mvhd-postgres--0000148   Healthy     RunningAtMaxScale   traffic 0
mvhd-postgres--0000149   Unhealthy   Failed              traffic 100
```

A replica list alone shows only the latest revision, reports `NotRunning`, and
reads as a total outage. It was not one. Check `revision list` before declaring
the database down, and note that the data then lives only in a replica of a
revision receiving no traffic.

The decision that ends this is
[ADR-041](ADRs/ADR-041-managed-postgres-on-azure-containerised-locally.md):
Azure Database for PostgreSQL Flexible Server on Azure, containerised Postgres
locally. Verified the same day, local Kubernetes runs the identical image and
PGDATA path with `fixing permissions ... ok`, mode `700`, and data surviving a
pod delete. The problem is SMB, not Postgres and not the config.

Two things to take from it:

- A guard that checks a setting was applied is not a guard that the service
  started. `02-data-layer.sh` and `repair-live-stack.sh` phase 1 both read the
  `mountPath` back and reported success over a crash-looping database. Check
  the process, not the knob.
- The second incident was the first one's fix. A runbook written during an
  outage encodes the theory you had at the time; it is worth re-testing the
  theory before running it a month later.

## 2026-09-30: a declared volume that nothing mounts, and three guards that called it green

> **Superseded in part by the 2026-10-02 entry above.** The failure described
> here is real and the guard analysis still holds. The _cause_ is misattributed:
> mounting `pg-data` is not the fix, it is a crash loop. See ADR-041.

Every token grant and every browser sign-in on the live stack returned **500**
for an hour and a half, and the deploy that ran through the middle of it was
green.

```
POST /realms/master/.../token   (admin-cli, password grant)   500
GET  /realms/edcv/.../auth      (browser sign-in entry)       500
POST /realms/edcv/.../token     (provisioner, WRONG secret)   401
GET  /realms/edcv               (discovery)                   200
```

The 401 is what makes the rest readable. The endpoint routes and validates
credentials fine, and only falls over once it has something to accept and has
to attach a session. Keycloak's log:

```
Caused by: org.postgresql.util.PSQLException: ERROR: relation "offline_user_session" does not exist
	at ...JpaUserSessionPersisterProvider.loadUserSession(...)
	at ...AuthenticationProcessor.attachSession(...)
```

Not one table. Grouped by the missing relation, Log Analytics returned
`offline_user_session`, `offline_client_session`, `realm`,
`client_initial_access`, `realm_attribute` and `revoked_token`, all first seen
that morning and none in the thirteen days before. `mvhd-postgres` said why:

```
04:00:05Z  fixing permissions on existing directory /var/lib/postgresql/data/pgdata ... ok
04:00:05Z  running bootstrap script ... ok
04:00:06Z  database system is ready to accept connections
```

`initdb` ran. ACA had recreated the replica at 03:59:55Z on its own, with no
workflow within seven hours either side, and Postgres came up on an empty
cluster. The `keycloak` and `cfm` databases went with it.

**The cause.** The app declared the volume and mounted nothing:

```
volumes:       [{"name": "pgdata", "storageName": "pg-data", "storageType": "AzureFile"}]
volumeMounts:  null
PGDATA=/var/lib/postgresql/data/pgdata
```

`scripts/azure/02-data-layer.sh` adds both, so the live app looked like it had
drifted from its own script. `PGDATA` was therefore ordinary container-local
storage and had been since revision `0000148` on 2026-09-14. The data lasted
sixteen days only because nothing restarted the replica in between.
`mvhd-neo4j` and `mvhd-vault` mount their shares correctly, so this was one
app, not the pattern.

> Read this with the 2026-10-02 entry: that "drift" was almost certainly
> somebody removing a mount that crash-loops Postgres. The script was wrong,
> not the app.

This is also the answer to the question `.github/workflows/aca-schedule.yml`
had carried open since 2026-09-14, about why the `edcv` realm does not survive
a stop/start when `KC_DB=postgres` says it should. It does not persist because
Postgres does not persist.

**Why nothing caught it.** Three guards, three different ways of being wrong:

1. `restore-keycloak-realm.sh` decided the realm was fine from
   `GET /realms/edcv`. Keycloak serves realm metadata from its Infinispan
   cache, so discovery answers 200 long after the `realm` table has gone. The
   morning scale-up printed `realm edcv is present` and repaired nothing.
2. That step is `continue-on-error: true`. The script did fail, and the GitHub
   jobs API still reports `conclusion: success` for a continue-on-error step,
   so the run was green and the step looked green in the API too.
3. `Verify UI is reachable` and `E2E Tests (Azure)` both only prove the home
   page renders, which it does perfectly well for a visitor who cannot log in.
   All three E2E steps also carry `continue-on-error: true`.

**The probe that does work** is the authorize endpoint, because it has to
reach the database to look up a realm and a client before it can reject
anything:

```
healthy  -> 200 login form, or 400/404 for a bad client or a missing realm
broken   -> 5xx
```

It needs no client id, no redirect URI and no secret: a request that is wrong
in every one of those ways still has to hit the database to find that out.
Measured against the broken stack, a bogus client and even a realm that does
not exist both returned 500. That is `scripts/azure/check-keycloak-health.sh`,
which now gates the deploy and the morning scale-up with no
`continue-on-error`, and exits 2 specifically for "the database is gone, do not
bother importing the realm".

Three things to take from it:

- A declared volume is not a mounted one. (`02-data-layer.sh` was changed to
  read the mount back and refuse. On 2026-10-02 that guard was inverted: it now
  refuses if the mount is _present_, because Postgres cannot boot with it.)
- `az containerapp show -o yaml` returns secrets with names and no values, so
  feeding that back into `az containerapp update --yaml` blanks them. Drop the
  block. `05-cfm-agents.sh:mount_config` already did; `02-data-layer.sh` was
  round-tripping the Postgres password and the registry pull credential.
- A 200 from a cache is not a health check. Ask the question that has to touch
  the thing you are actually worried about.

## 2026-09-28: an EDC web context you do not configure still binds, somewhere else

`GET /api/credentials/definitions` answered **502** on the Azure demo and
**200** on the local stack and in CI, for as long as the demo existed (#373).
The guess in the issue was a missing issuer identity answering 401 or 404. It
was not. The body said so all along, because the route reports its cause:

```json
{
  "error": "Could not reach IssuerService",
  "detail": "The operation was aborted due to timeout"
}
```

An EDC launcher gives every web context its own port **and** path, and a
context you do not configure does not fail to start: it quietly takes a
built-in default. The ACA container app was created with one setting,
`WEB_HTTP_PORT=10013`, so its own log recorded twelve fallbacks:

```
no setting found for 'web.http.issueradmin.port', falling back to default value '15152'
no setting found for 'web.http.issueradmin.path', falling back to default value '/api/issuer'
...
HTTP context 'issueradmin' listening on port 15152
HTTP context 'default'     listening on port 10013
```

ACA ingress publishes exactly one port, 10013, and the callers ask for
`/api/admin`. So the admin API was listening on a port nothing could route to,
at a path nobody requested, while the port that _was_ exposed served an
unrelated context. `jad/issuerservice.env` sets all twelve values, which is
why local and CI never saw it; `scripts/azure/04-edc-services.sh` carried one
of them across.

Two things to take from it:

- **A timeout is not always a network problem.** Here ingress was healthy and
  the process was up; the request reached a listener that had no such route.
  `runningStatus: Running` and a bound ingress port say nothing about whether
  the API you want is the one behind it.
- **Grep the startup log for `falling back to default value`** after deploying
  an EDC runtime anywhere its env file does not follow it. Every divergence
  between an environment that works and one that does not is listed there, for
  free, at DEBUG.

```bash
az containerapp logs show -n mvhd-issuerservice -g rg-mvhd-dev --tail 300 --format text \
  | grep -E "falling back to default value|HTTP context .* listening"
```

## 2026-09-26: a readiness endpoint says nothing about identity

`ISS-4.1: IssuerService readiness check passed` was true in CI on every run
while the service had no participant context, no loaded signing key and no
DID (#345). Readiness answers "the process is up"; the issuer's identity is
three separate things `scripts/bootstrap-jad.sh` does after the process is up,
and `docker compose up -d` does none of them:

| piece                            | where it comes from                                                                                 |
| -------------------------------- | --------------------------------------------------------------------------------------------------- |
| signing key in Vault             | `vault-bootstrap` sidecar running `jad/bootstrap-vault.sh`                                          |
| the `issuer` participant context | `jad/seed-jad.sh` Step 2, a POST to the issuer's own identity API on 10015, from inside the network |
| activation records               | `jad/seed-issuer-identity.sql` through `psql`, then a restart                                       |

How it showed: the `issuer` Keycloak client's token (claim
`participant_context_id=issuer`) got **401** from the issuer admin API while
the `admin` client's token got **404** `IdentityHubParticipantContext with
ID=issuer was not found`, on the same fresh stack in the same minute. One
accepted, one rejected, same signing key: not an auth or JWKS problem, the
claim's referent was missing. `scripts/seed-issuer-identity.sh` reproduces the
three pieces where CFM is absent and reads the DID document back.

The check to reach for is the one that needs the identity to exist:

```bash
docker run --rm --network health-dataspace-edcv curlimages/curl -sf \
  http://issuerservice:10016/issuer/did.json | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["verificationMethod"]), "key(s)")'
```

Small shell trap from the same script, because it cost a run: under
`set -o pipefail`, `docker logs c | grep -q pattern` fails on the very line
it finds. `grep -q` exits on the first match and closes the pipe, `docker logs`
gets SIGPIPE, and the pipeline's status is non-zero. Capture first, then
match: `logs=$(docker logs c 2>&1 || true); case "$logs" in *pattern*) ...`.

## 2026-09-26: a Vault restart takes every participant's ability to sign, and the identity checks keep passing

CLAUDE.md gotcha 1 says Vault is in-memory and to re-run `bootstrap-jad.sh`.
Two things it does not say, both found while trying to issue a credential over
DCP on the local stack (#345):

**What is lost.** Per participant, the signing private key IdentityHub uses
(`did:web:identityhub%3A7083:<slug>#key1`) and the STS client secret the
control plane uses (`<contextId>-sts-client-secret`). The key and context
_records_ survive in Postgres. The secrets do not. On this laptop Vault was
restarted on 2026-09-24 (`docker inspect health-dataspace-vault` shows
`server -dev`); the keys date from 2026-03-22.

**How it shows.** In the services' own words, which is how it was confirmed:

```
identityhub   HolderCredentialRequest ... ERROR:
              JWSSigner cannot be generated for private key 'did:web:identityhub%3A7083:irs#key1':
              Private key with ID '...#key1' not found
controlplane  HTTP 502 [{"type":"BadGateway","message":"Unable to obtain credentials:
              Failed to fetch client secret from the vault with alias:
              772f6576b2a6472cb2e373dabc928517-sts-client-secret"}]
```

So: every DSP catalog request fails (`run-ehds-dataspace-checks.sh` shows
`CAT-1.1` x3, `CAT-1.2`, `CAT-1.3` red, 27/5/1 locally against 25/0/8 in CI),
and every DCP credential request ends in `ERROR`.

**What keeps passing, wrongly.** `KEY-2.2` reports the provider's key pair
ACTIVATED, because it reads the record in Postgres. `VC-3.2`/`VC-3.3` pass on
the credentials CFM planted in March, which are also in Postgres. Nothing
asserts "this participant can sign", so the identity suite scored 21/0 on a
stack where no participant could. The DSP suite _did_ catch it, and only since
#333: before that the 502 envelope above scored `CAT-1.1` as a pass.

**Remedy status, honestly.** `bootstrap-jad.sh` re-runs `jad-seed` and applies
`jad/seed-issuer-identity.sql` for the _issuer_; it re-creates the siglet
transit key. It does not restore participant keys or STS secrets. Two ad-hoc
scripts exist for exactly this incident, `scripts/_provision_signing_keys.py`
and `scripts/_rotate_keypairs.py`, and both hardcode participant context ids
from a previous incarnation of the stack (`5c0ed83a...` against today's
`24be78bf...`), so they are evidence that it has happened before rather than a
fix. Until there is one, the reliable path after a Vault restart is a full
`docker compose down -v` and re-bootstrap, which regenerates the participants
and their secrets together. Verify afterwards with a request that has to sign:

```bash
ONLY=irs WAIT_SECONDS=60 ./scripts/request-participant-credentials.sh   # must not end in ERROR
./scripts/run-ehds-dataspace-checks.sh 2>&1 | grep 'CAT-1.1'            # must be green
```

**Fixed at the root on 2026-09-26.** The compose Vault now runs
`vault server -config=/vault/config/vault.hcl` with file storage on the
`vault_data` volume, and a `vault-unseal` sidecar (the Azure deployment's own
`scripts/vault-init-or-unseal.sh`) initialises once and unseals on every start.
`docker restart health-dataspace-vault` no longer loses anything; proven on a
throwaway project across `restart` and `down`/`up`, then applied to the real
stack. Two things the switch exposed, both fixed in the same PR:

- `scripts/vault-init-or-unseal.sh` could not unseal: it grepped compact JSON,
  `vault operator init -format=json` pretty-prints, the key came out empty and
  `unseal` prompted on a terminal that was not there. Azure uses this script;
  whether it has been failing there too is still to be checked.
- `jad/bootstrap-vault.sh` assumed the `secret/` mount that only `-dev` mode
  creates, and died at its first write (404 on `secret/data/aes-key-alias`),
  which is also why siglet had been restarting for days. It now enables
  `secret/` and the transit engine itself.

**The check that is missing** is proposed on #345 as `KEY-2.4`: obtain a
self-issued token for the participant from the IdentityHub STS
(`identityhub:7084/api/sts`, see the STS entry below), which signs with the
participant key and fails exactly when the material is gone. That needs 7084
published to the host, or the check run from inside the network.

## 2026-09-26: the `issuer` Keycloak client exists on every laptop and no CI runner

`jad/seed-jad.sh` created it at runtime through the admin API, behind the
compose profile `seed` that only `bootstrap-jad.sh` activates. CI never ran
it, so every seed that logs in as `issuer` failed there, and the three DCP
checks depending on them (`ISS-4.3`, `VC-3.2`, `VC-3.3`) could not fail until
#341. The client is now in `jad/keycloak-realm.json` and pinned by
`ui/__tests__/unit/config/keycloak-realm.test.ts`. Full write-up and the rule
it adds: `docs/knowledge/runbooks/keycloak-realm-drift.md`. Quick check for
the same class elsewhere:

```bash
grep -rn 'admin/realms/edcv/clients' --include='*.sh' jad scripts   # scripts that mint clients
python3 -c "import json;print([c['clientId'] for c in json.load(open('jad/keycloak-realm.json'))['clients']])"
```

Every clientId a script POSTs must appear in that list.

## 2026-09-26: the STS exists, on a port nothing publishes

Phase 1 of #338 needs an STS for the DCP TCK, and the work plan in discussion
#110 recorded it as unknown, because `run-ehds-identity-checks.sh`
authenticates through Keycloak and never touches one. Both EDC services do run
an STS. Neither port is published to the host, so nothing on the laptop can
see it and `docker ps` does not hint that it exists:

| service       | container port | path       | published to host? |
| ------------- | -------------- | ---------- | ------------------ |
| IdentityHub   | 7084           | `/api/sts` | no, only 7081      |
| IssuerService | 10011          | `/api/sts` | no, only 10013     |

Read them off the container rather than guessing:

```bash
docker inspect health-dataspace-identityhub | jq -r '.[0].Config.Env[]' | grep '^web.http.sts'
```

It is a working OAuth2 client-credentials endpoint. Probing it needs a
sidecar on the `health-dataspace-edcv` network, and the method matters: `GET`
gives 405 and a bodyless `POST` gives a bare Jetty 500, both of which read
like a broken service. A well-formed request is what shows it is healthy:

```bash
docker run --rm --network health-dataspace-edcv curlimages/curl -s -X POST \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  -d 'grant_type=client_credentials&client_id=x&client_secret=y&audience=did:web:example' \
  http://health-dataspace-identityhub:7084/api/sts/token
# {"error":"invalid_client","error_description":"Invalid client or Invalid client credentials"}
```

The consequence for the TCK is that the runtime has to **join
`health-dataspace-edcv`**, not reach the stack through
`--add-host host.docker.internal:host-gateway` as the #110 work plan assumed.
On that network the callback direction is free as well, since the connector
can address the TCK by container name. Publishing 7084 and 10011 to the host
would be the alternative and is a compose change nobody has needed yet.

## 2026-09-26: a healthy NATS that cannot store a single message

`/healthz` returns 200, `docker ps` says healthy, the server log is clean, and
every JetStream publish fails with `nats: invalid jetstream publish response`.
The only thing a human sees is a CFM participant whose VPAs go straight to
`error`, several services away from the cause (#191).

It is the `nats_data` volume, not the server version. Both arms were run
rather than assumed:

| NATS server | volume   | result              |
| ----------- | -------- | ------------------- |
| 2.14.3      | existing | every publish fails |
| 2.11.17     | fresh    | works               |
| 2.14.3      | fresh    | works               |

So the pin from #100 is fine and should stay. Recovery is to drop the volume;
the managers recreate `cfm-stream` and `KV_cfm-bucket` on startup, so it costs
nothing.

`bootstrap-jad.sh` now does a JetStream **round trip** during bring-up —
create a stream, publish, read the count back — rather than trusting
`/healthz`. It has to be a round trip and not a check on stream metadata: the
broken volume's streams looked unremarkable from outside, with
`KV_cfm-bucket` holding 53 messages between `first_seq` 26 and `last_seq`
243439, and an empty stream legitimately reporting `first_seq = last_seq + 1`.
There is nothing there to pattern-match; publishing a message and reading it
back is unambiguous.

Two things the probe itself taught, both caught by running it rather than
reasoning about it:

- **`nats stream add` prompts for every unset option** and dies with `cannot
ask for confirmation without a terminal` in a non-interactive shell, which
  reads exactly like a JetStream fault. `--defaults` is required.
- **A server with JetStream disabled answers `no responders available for
request`**, not a clear "JetStream is off". Any check that greps for a
  friendly message will miss it.

## 2026-09-26: one ACA app, one reachable port, and the version is a path segment

Three compliance suites failed at the EDC Management API for months and cost
three issues (#205, #303, #307) to narrow down, because the failure was a
`curl -sf` that printed neither the status nor the body. Two independent
causes, each sufficient on its own.

- **An ACA app has exactly one address that works, and it is the ingress
  `targetPort`.** `https://<app>.internal.<domain>` reaches that port and
  nothing else. An EDC connector serves each web context on its own port, so
  `mvhd-controlplane`'s `/api/mgmt` on 8081 and `mvhd-identityhub`'s
  `/api/identity` on 7082 are reachable only as
  `http://<short-app-name>:<port>`, through `additionalPortMappings`. The
  runner was calling `<fqdn>/api/mgmt`, which is port 8080, where that path
  does not exist. `edc-probe-cp.yml` had the right addressing since May 2026;
  nothing else had copied it.

- **The Management API version is a path segment and the environments differ.**
  The deployed `jad-controlplane:2026-04-14` serves `/v4alpha`. The 0.18
  launchers in `docker-compose.jad.yml` serve `/v5beta`, which is what the
  suites defaulted to, and `/v5alpha` is what the UI route and the probe
  workflow use. Two of those three are 404 on Azure at any given time. A
  script that hardcodes one is wrong somewhere, so
  `scripts/lib/edc-mgmt-api.sh` tries the candidates on a 404 and says which
  one answered.

The general lesson is about the error, not the ports: `curl -sf` turns a wrong
path, a wrong version, a bad token and a refused connection into the same
sentence. Print the status and the body, and name the case where there was no
response at all by curl's exit code. Three issues were spent on elimination
that one printed body would have ended.

Related, from the same afternoon: the CFM tenant manager on Azure has held
three `pending` provisioning activities per participant since 2026-09-17,
because the four CFM agents were never deployed there. The onboarding page had
been showing an animated "Provisioning" for nine days. A state that cannot
progress is not the same as a slow one, and a UI that cannot tell them apart
will always pick the flattering reading (#203, #318).

## 2026-09-26: repairing a broken step can re-arm the destructive thing it was blocking

`reset-demo.yml`'s "Re-import Keycloak edcv realm" step hardcoded `admin` /
`admin`. That matched when it was written and stopped matching when the admin
password was rotated into Key Vault (2026-09-13, ADR-034/ADR-036), so from then
on every run spent six attempts on HTTP 400 and failed. Three things came out
of fixing it, in increasing order of how much they matter.

- **A credential literal in CI does not fail loudly when it rots.** The step
  logged a bare `HTTP 400` and nothing else, so a wrong password read as a
  flaky endpoint for two weeks. The token response says exactly what is wrong
  (`{"error":"invalid_grant","error_description":"Invalid user credentials"}`)
  and carries no token and no credential, so there is no reason not to print
  it. Read the credential from the resource that owns it instead of copying
  it: `az containerapp show`/`secret show` against `mvhd-keycloak`, never a
  literal, so a rotation cannot desynchronise anything.

- **Contributor grants nothing on an RBAC-mode Key Vault.** `kv-mvhd-b53a0449`
  has `enableRbacAuthorization=true`. The CI service principal
  `mvhd-github-actions` is Contributor on `rg-mvhd-dev`, whose definition is
  `actions: ["*"]` with no relevant `notAction`, so it can call
  `Microsoft.App/containerApps/listSecrets` and read an ACA secret, but it is
  not Key Vault Secrets User and `az keyvault secret show` returns nothing.
  This is why `aca-schedule.yml`'s realm restore had been failing on every run
  behind `continue-on-error: true`: the thing added to restore a missing realm
  could not read the password to do it. `kc_admin_password()` in
  `scripts/azure/env.sh` now falls back from the vault to the ACA secret, which
  holds the same value.

- **The breakage was load-bearing.** The step continues into an unconditional
  `DELETE /admin/realms/edcv` and a re-POST of `jad/keycloak-realm.json`, which
  carries `admin`, `provisioner` and `health-dataspace-ui` and not the
  `meinbefund-ios` client or the real accounts (ADR-034) or the quota counter
  (ADR-035). The cron had been disabled on 2026-09-13 for exactly this reason,
  but that removed the weekly occurrence and left the operation one
  `workflow_dispatch` away. The failing login was the only thing stopping it,
  and fixing the login removed that. The realm wipe is now behind an explicit
  `wipe_realm` input that defaults to false, and the opt-in path lists the live
  clients the import file will not restore before it deletes anything.

  The general shape: before repairing a step that has been failing for a while,
  read what it does _after_ the point it fails at. A failure can be the only
  thing holding back something worse, and the repair is what releases it.

See #310, #311 and #304.

## 2026-09-26: a bash suite that has to read Neo4j on Azure needs cypher-shell

Closing out issue #205: `scripts/azure/status.sh` and the compliance-runner job
were the last two callers of Neo4j's transactional HTTP API on port 7474, which
ACA does not serve. Both are shell, so neither could reuse `runQuery()`, and the
fix is `cypher-shell` over Bolt in each of them.

- **Inside the environment** (the `mvhd-compliance-runner` job): the image is
  alpine, so cypher-shell needs a headless JRE and the zip from
  `dist.neo4j.org`, the same install `pages.yml` does. `08-compliance-runner.sh`
  now passes `NEO4J_BOLT_URI=bolt://mvhd-neo4j:7687` and the credentials.
  Twenty-odd Neo4j checks in the EHDS suite had been failing on transport alone.
- **From a workstation** (`status.sh`): the internal ingress is not reachable on
  any port, Bolt included, so the query has to run inside the container through
  `az containerapp exec`, which needs a TTY. The section had printed
  "(Neo4j not reachable from this network)" on every run since it was written.
- **cypher-shell has no JSON output**, and `--format plain` quotes like CSV.
  To keep `run-ehds-tests.sh`'s existing `.results[0].data[0].row[N]` readers,
  the Bolt helper sends two statements in one invocation: the query itself,
  whose first output line names the columns in RETURN order, and the same query
  wrapped in `apoc.cypher.run` + `apoc.convert.toJson`, which `--format plain`
  prints as a JSON string literal that `jq fromjson` reads back exactly.
  The column line is not optional: `apoc.convert.toJson` serialises a map, and
  the key order it produces does **not** follow the RETURN clause — measured
  against the local graph, `count(c) AS cnt, collect(c.name) AS names` came back
  as `{names, cnt}`, which would have silently swapped every `row[0]`.
- `NEO4J_HTTP_URL` and `NEO4J_INTERNAL_URL` are gone from `scripts/azure/env.sh`
  and off `mvhd-ui`, and `docs/azure-deployment-guide.md` no longer lists a
  Neo4j HTTP row. All of them were the `*.internal.<domain>` FQDN, which is the
  HTTP ingress name and serves neither Bolt nor HTTP for this app.
  `NEO4J_BOLT_URI` replaces them.
- Two live findings a local check could not have produced.
  `az containerapp exec` enters the **latest** revision, and the latest is not
  always the one serving: on 2026-09-26 `mvhd-neo4j--0000166` held 100% of the
  traffic in `ActivationFailed` with zero replicas while `mvhd-neo4j--0000001`
  ran the database. Resolve a revision that has a running replica and pass
  `--revision` and `--replica`. And the CLI does not relay the container's
  output on a stable stream — from `status.sh` it comes back on stderr, so
  `2>/dev/null` swallowed a query that had succeeded.
- The ACA environment's default domain is `happysand-37f82e30`, not
  `blackforest-0a04f26e`. The old one is still written into
  `docs/azure-deployment-guide.md` and `docs/azure-deployment-plan.md`, and was
  `neo4j/seed.sh`'s default Bolt host until now — where it was doubly wrong,
  since an `*.internal.<domain>` name is HTTP ingress and times out on Bolt
  whatever the domain. Address Neo4j as `bolt://mvhd-neo4j:7687`.
- Do not reach for `additionalPortMappings: [7474]`. It was tried on
  2026-04-13, and reverting it produced a new revision that wiped the graph —
  that incident is what ADR-017 was written about.
- `.github/workflows/reset-demo.yml` still POSTs to `https://<neo4j fqdn>:7474`
  for its dirty check. That call cannot answer either, so the `|| echo "-1"`
  fallback fires and every scheduled run resets the environment as "assumed
  dirty". Fail-safe, but not free. Not fixed here — issue #304.

Two claims on `/admin/audit` went with it: the subtitle said "Tamper-evident
audit trail" and a green badge said "HIPAA COMPLIANT". The records are ordinary
Neo4j properties with no hash, chain or seal (sealing them is #204), and HIPAA
is a US statute that nothing in the codebase checks. A compliance page that
asserts a control it does not have is worse than one that says nothing.

## 2026-09-20: on a device screen, the nearest word above a value is not its name

A gym scale's card prints the metric, then a red verdict badge, then the value:

    Körperfett
    A Niedrig
    10,6 kg

Taking the nearest line above the value as the label makes the analyte
"A Niedrig", and the row codes as nothing. The cure is the same one the printed
short-code rule uses: **let the dictionary arbitrate.** Walk upwards, take the
first line it knows as an analyte, and fall back to the nearest line that is
neither a unit nor one of the device's own verdict words.

The badge is worth ignoring for its own sake as well. `< 12.3 Niedrig` is the
manufacturer's band, not a guideline's, and the app compares only against
ranges it can cite (ADR-039).

## 2026-09-20: a lone leading zero is not a thousands separator

The German number rule says `.` before exactly three digits groups thousands,
so `1.240` pg/mL is 1240. A real sheet prints Lp(a) as `< 0.300 g/l`, and the
same rule read that as **300**, a thousandfold error on the value that decides
a cardiovascular referral. It also stored a reference bound of `< 0.050` as 50.

No grouping ever produces a leading lone zero, so `0.` now always starts a
decimal. Both parsers were fixed, because the rule is mirrored in Swift and
TypeScript, and an audit of the reports already on the phone found one stored
reference bound that had to be re-read.

## 2026-09-20: re-reading a stored scan loses the resolution it was read at

Keeping the pages lets a report be read again after the parser improves. A
stored PDF carries no resolution of its own, so the re-read picked 300 dpi,
which **upsampled** a 1206 pixel phone photograph to 2479 and read it worse:
19 coded values became 11, and the worse reading was saved over the better one.

Three changes, and the second is the one that matters:

- a record now stores the pixel width its pages were recognised at, so a
  re-read reproduces it;
- a re-read that finds fewer values than are stored is **discarded**, not
  saved. A repair that can lose data is not a repair;
- an older record with no resolution recorded is tried at two, and the better
  reading wins.

## 2026-09-20: an incremental device build can leave the app unsigned

`xcodebuild` reported BUILD SUCCEEDED and `devicectl` refused the result with
`No code signature found`. `codesign -dv` on the product said "code object is
not signed at all": the incremental build had skipped the signing phase after a
Swift-only change. A `clean build` fixed it. Worth checking the signature
rather than the build log when an install fails on integrity.

## 2026-09-19: a letter that is not the letter it looks like

A scanned report came back with `МСH` where the sheet printed `MCH`. The glyphs
are identical on screen; the code points are Cyrillic Em and Es. `normaliseLabel`
keeps only `a-z0-9` after folding, so both were stripped and the key became
`h`. The row was reported as an unknown analyte, which to a reader looks exactly
like an analyte nobody had added yet.

Homoglyphs are now folded to Latin before normalising, because in a German
laboratory's analyte name a Cyrillic letter is never anything but damage.

The same sheet showed the mirror case in units: `U/l` came back as `U/I` and as
`UII`, and `µIU/ml` as `ulU/ml`. Capital i, lower-case L, lower-case i, the
digit one, a pipe and a slash are one glyph as far as a recogniser is
concerned. A repair now tries those substitutions, under three guards that keep
it from inventing units:

- it runs **only** when the printed spelling is not already a unit, so a real
  unit is never rewritten;
- the token must contain at least one character that is not itself confusable,
  so a run of `III` cannot become `l/l`, which is a haematocrit;
- the substitutions must lead to exactly one UCUM code, or the repair is
  refused rather than guessed.

## 2026-09-19: Vision reads a downsampled copy, so a tall image loses its small print

A photograph of a practice-software printout coded **nothing**: 0 of about 40
values. The dictionary was not the problem and neither was the layout. The file
held **two A4 pages stacked in one image** (1206x2098), and at that size the
recogniser never read the result column at all.

Measured, which is the only way this was ever going to be found:

| Input              | Fragments | Decimal values |
| ------------------ | --------- | -------------- |
| Whole image        | 152       | 7              |
| Its top half alone | 165       | 12             |

Half the page yields more text than the whole page. Vision works on a
downsampled copy, so thin digits fall below what it can resolve, while headings
survive. Nothing in the output says so: the rows come back with their labels,
units and reference ranges, missing only the number.

A page taller than A4 is therefore read in overlapping bands, with each band's
coordinates lifted back onto the full page so a citation still points at the
right row. An ordinary page is untouched, which keeps the skew and degradation
measurements in `ScanningTests` comparable.

The lesson generalises past Vision: **when a recogniser returns less than the
page contains, measure a crop before blaming the parser.** A missing column
looks exactly like a parser bug from the outside.

## 2026-09-19: the first number on a line is not always the measurement

A real German report prints `HDL-Cholesterin Gen. 4 (SE) - 0.96 mmol/l`. The
line grammar's first match takes `4` as the value and `(SE)` as the unit, the
unit check fails, and the whole row was thrown away as unreadable. Two of the
five lipids on the sheet were lost this way, and the value that was lost is the
one a cardiologist reads first.

A regex that is anchored cannot backtrack on semantics, so the parser now
retries: a match whose unit is not a unit is not a failure, the search moves
past that number and tries again, and whatever was skipped becomes part of the
label. Four attempts, then the line is reported as unread.

The same sheet also explains why the label is not simply cut at the first
bracket: `Lp(a)` is an analyte and `Kreatinin (n. Jaffe) i. S. (SI) (SE)` is
creatinine. The dictionary arbitrates, full spelling first.

## 2026-09-19: the measurement that justified the OCR hybrid was taken on the wrong OS

`DocumentReconciler` exists because two Vision engines read a lab sheet
differently: the new document recogniser drops a lone `%`, the legacy
`VNRecognizeTextRequest` reads it, and reconciling them recovers the character
that decides HbA1c's LOINC code. That was measured with `swift test`, which
runs on **macOS**.

On **iOS 26.5** both passes lose it. A diagnostics record pulled from the
simulator shows 42 recognised fragments on the page and not one containing a
`%`, with the document pass's unit cell empty as well. The app had been
shipping a recovery that cannot fire on the only platform it runs on.

Worse, the row then vanished: an empty unit cell was skipped, and the
"does this look like a measurement" check needs a unit to say yes, so an
HbA1c row reached neither the coded list, the unmatched list nor the unread
list. 8 printed rows became 7 with nothing to show for the eighth.

Rules that follow:

- **A measurement row must always land in one of the three buckets.** The
  self-test now asserts conservation (`coded + unmapped + unread >= printed`),
  which is the check that would have caught this on day one.
- **A cross-platform claim needs a measurement on each platform.** `swift test`
  on this repository is macOS Vision, not iPhone Vision. Anything about what
  the recogniser reads has to be confirmed from a device or simulator
  diagnostics record.
- **Never fill in a missing unit.** `%` is 4548-4 and `mmol/mol` is 59261-8, so
  a guessed unit is a wrong code on a real measurement. Report the row instead.

## 2026-09-19: a parser fallback that rescues one layout can misread another

`LabLineParser` gained a rule for `HbA1c mmol/mol Hb  34,3  < 42.0`: when the
token after the value is not a unit but the label contains one, take the unit
from the label. Correct for that row. On the study centre's sheet, which
prints `Analyt  Einheit  Referenz  Wert`, the same rule turned
`Natrium [P]  mmol/l  136 - 145  141` from "unread" into a coded value of
**136**, the lower reference bound. Every unit test passed. The replay of a
real record (`swift run ScanReplay`) was what showed it, before the build
reached the phone.

Two rules that follow:

- A fallback that makes a previously refused line parse must be run against
  the layouts it was **not** written for, and a real sheet's record is the
  cheapest way to do that. Refused was safe; parsed-wrong is the one outcome
  the pipeline exists to prevent.
- On the line path the fallback now fires only when the label is one printed
  cell (no two-space column separator inside it) and the remainder is exactly
  a reference range. Unit-before-value layouts belong to the table path,
  which reads them by column role.

## 2026-09-19: a generator that scrapes its source loses whatever Prettier reformats

`generate-swift-analytes.ts` recovered the unit map by regex over
`analytes.ts`, matching quoted keys (`"fl": "fL",`). Prettier's default
`quoteProps: "as-needed"` unquoted `fl` and `pg`, the regex no longer saw
them, and the generated Swift table silently lost two units. `--check`
reported the table current, because the committed file matched a generation
that was itself wrong. Labels built by a helper (`differential(...)`) were
missed the same way, since there was no `labels: [...]` literal to scrape.

The fix is the general rule: a generator reads **data the source module
exports** (`UNIT_SPELLINGS`, `ANALYTE_LABELS`), never the source text.
Data cannot be reformatted away, and a test now asserts every analyte key
and the once-lost units appear in the emitted table. Same class as ADR-031:
a check that cannot fail is not a check.

## 2026-09-18: a Vitest hook that returns the mock calls it after the test

`beforeEach(() => mockRunQuery.mockReset())` looks harmless. `mockReset()`
returns the mock, so the arrow returns a function, and Vitest 4 runs a
function returned from a hook as that test's teardown. Every test in the
block therefore called `runQuery()` once more after it finished. That is
invisible until a test installs a throwing or rejecting implementation: the
teardown call throws, and Vitest fails the test with the mock's own error,
although the code under test caught it. It looked like Vitest attributing a
"swallowed rejection" to the test; the earlier workaround (no hook, reset
inside the first test) treated the symptom.

Rules that follow:

- Hooks that touch a mock use braces: `beforeEach(() => { m.mockReset(); })`.
  Same for `mockClear()` and `mockRestore()`, which also return the mock.
- When a test fails with an error the code under test demonstrably catches,
  look for a hook or callback that returns something.

## 2026-09-17: Neo4j's HTTP port 7474 does not exist on Azure

`/admin/audit` was blank on https://ehds.mabu.red on every revision (issue
#205). The route rewrote `NEO4J_URI` (`bolt://mvhd-neo4j:7687`) into
`http://mvhd-neo4j:7474/db/neo4j/tx/commit` and called the transactional HTTP
API. The compose stack publishes 7474 next to 7687, so it worked locally. On
ACA `mvhd-neo4j` has TCP ingress on 7687 and nothing else, so the call died
with `TypeError: fetch failed`, and the page stored the 502 body as if it were
data.

Rules that follow:

- Reach Neo4j from the UI only through `runQuery()` in `ui/src/lib/neo4j.ts`
  (Bolt). Grep for `tx/commit` and `:7474` before adding a route; the policies
  route carried the same copy.
- `NEO4J_HTTP_URL` on `mvhd-ui` pointed at the TCP ingress and served no HTTP.
  Nothing read it; it and `NEO4J_INTERNAL_URL` are gone, along with the last
  two shell callers of port 7474 — see the 2026-09-26 entry at the top.
- A client that does `r.json()` and stores the result must check `r.ok` or
  `body.error` first, or a 502 renders as an empty page instead of an error.
- Bolt wants `neo4j.int()` for `LIMIT` and `SKIP` parameters; a plain JS
  number arrives as a float and Cypher rejects it.
- The Access Logs tab of the same page was empty on every stack for a second
  reason: it read a `DataAccessLog` label that nothing writes. The recorder
  is the neo4j-proxy, which stores every data request as a `TransferEvent`
  (the label `init-schema.cypher` documents as the access event). When a tab
  is empty everywhere, compare the reader's label with the writer's before
  suspecting the seed.

## 2026-09-17: ACA internal ingress, job logs, and stale-revision panics

Each of these cost one run of `cfm-seed.yml` while bringing the CFM managers up
on Azure (issue #203).

**1. Internal ingress answers on 80/443 of the FQDN only.** The short name plus
target port, `http://mvhd-tenant-mgr:8080`, connects to nothing. The bare short
name, `http://mvhd-tenant-mgr`, connects and then hangs while the upstream is
unhealthy, which looks like the address being wrong. The form that works is
`https://<app>.internal.<domain>/api`, the one `05-cfm-ui.sh` already puts in
`EDC_TENANT_URL`; its certificate is publicly trusted, so no `-k`. The identity
hub's `http://mvhd-identityhub:7082` in `edc-seed-participants.yml` works only
because that app carries an `additionalPortMappings` entry for 7082. Binary
protocols are the other special case (`--transport tcp`, NATS entry below).

**2. Job console logs have an empty `ContainerAppName_s`.** Rows from an ACA
Job land in `ContainerAppConsoleLogs_CL` with `ContainerJobName_s` set and
`ContainerAppName_s` empty, so `where ContainerAppName_s == 'mvhd-cfm-seed'`
returns nothing and a failing job looks as if it printed nothing. Ingestion
also lags one to three minutes.

**3. A revision being deactivated keeps logging its panics** for minutes after
the new one is up, under its own `RevisionName_s`. A health check that greps
the app's newest lines fails on the old revision. Filter by
`properties.latestRevisionName`, and look at
`az containerapp replica list --revision <rev>` (ready, restartCount) first,
which has no ingestion lag.

Two smaller ones from the same session: `CODE=$(curl -w '%{http_code}' ... ||
echo 000)` yields `000000` on failure, because curl prints 000 through `-w`
before the fallback runs; write `CODE=$(curl ...) || CODE=000`. And when
`az containerapp update --yaml` finds the template unchanged it provisions no
revision, so a changed secret never reaches a secret volume until the running
revision is restarted (`05-cfm-configure.sh` now does that).

## 2026-09-13: CFM participant provisioning had three independent breaks

Symptom: every VPA stays `pending`, `bootstrap-jad.sh` still prints "ready".
Issue #181. Three unrelated causes had to be fixed together, and each one alone
was enough to stop provisioning.

**1. GHCR `:latest` for the four CFM agents was overwritten on 2026-04-11** with
a rewritten agent that requires a Fulcrum job coordinator this stack does not
run, so it panics at launch:

```
panic: error launching Fulcrum CFM Agent: missing parameters:
  cfm-agent.tmanager_url is empty, cfm-agent.pmanager_url is empty
```

Setting those two values is not the fix. The 2026-04-11 binary contains no EDC
management API calls at all (`strings` finds `FulcrumClient` and
`/api/v1/jobs/pending`, and nothing about participant contexts), so it would
start and then poll a coordinator forever while provisioning nothing. The fix is
the same one already applied to `cfm-tmanager` and `cfm-pmanager`: pin the
working 2026-03-09 digests, which are still resolvable in GHCR even though the
tag was overwritten. Same class as ADR-029.

**2. EDC 0.18 renamed the Management API segment `v5alpha` to `v5beta`**
(issue #97 Phase B) while the 2026-03-09 CFM agents have `v5alpha` compiled into
`controlplane.HttpManagementAPIClient` and expose only `controlplane.url`. Every
deploy then failed with `cannot create participant context in control plane:
received status code 404`. Worked around by `cfm-cp-shim`, an nginx service that
rewrites only that path segment (`jad/cfm-cp-shim.conf`). It deliberately passes
every other path through unchanged so it cannot hide a route the control plane
genuinely does not serve.

**3. EDC creates its stores with `CREATE TABLE IF NOT EXISTS` and ships no
migrations.** A table created under EDC 0.16 never gains a column added in 0.18,
so on any Postgres volume older than the upgrade, credential issuance dies with:

```
EdcPersistenceException: The column name additional_context was not found in
this ResultSet
```

Repaired idempotently in `jad/seed-issuer-identity.sql`. Expect this again on
the next EDC upgrade: when a store starts failing on a column name, diff the
live table against the `*-schema.sql` inside the service jar.

Bonus, and the reason this went unnoticed for five months: `seed-all.sh` turned
every failed phase into "had warnings (continuing)" and `bootstrap-jad.sh`
printed "JAD stack is ready" regardless. Both now exit non-zero, and the
bootstrap asserts that the agents are running and that a participant actually
reached ACTIVE (ADR-031).

Unrelated but found in the same session: a persistent `nats_data` volume can
reach a state where every JetStream publish fails with `nats: invalid jetstream
publish response`. Recreating the volume fixes it; the NATS server version is
not the cause (2.14.3 works on a fresh volume).

## 2026-04 — Neo4j 5 vector indexes are single-label only

`CREATE VECTOR INDEX foo FOR (n:A|B|C) ON (n.embedding)` **does not
parse** in Neo4j 5 community — the `|` multi-label syntax is reserved for
graph patterns, not index definitions. You get:

```
Invalid input '|': expected ')' (line 2, column 15)
"FOR (n:Patient|Encounter|Condition|..."
              ^
```

**Workaround (ADR-019):** apply a shared marker label to every node you
want in the index, then index that one label.

```cypher
MATCH (n) WHERE n.embedding IS NOT NULL SET n:Embedded;

CREATE VECTOR INDEX node_fastrp_index IF NOT EXISTS
FOR (n:Embedded) ON n.embedding
OPTIONS { indexConfig: {
  `vector.dimensions`: 256,
  `vector.similarity_function`: 'cosine'
}};
```

See `neo4j/register-embeddings-fastrp.cypher`. The existing schema label
(`:Patient`, `:HealthDataset`, etc.) is preserved; `:Embedded` is
additional and carries no semantic meaning beyond "this node has an
embedding and lives in the vector index."

## 2026-04 — `gds.graph.project.cypher` fails on dangling relationships

When the Cypher relationship-query returns edges whose target node is
not in the node-query (e.g. a `TransferEvent` linked out to an audit
node that isn't part of the curated label set), GDS throws:

```
Failed to load a relationship because its target-node with id 33174
is not part of the node query or projection.
```

**Fix:** pass `validateRelationships: false` as the fourth argument:

```cypher
CALL gds.graph.project.cypher(
  'health-dataspace-rp',
  'MATCH (n) WHERE any(l IN labels(n) WHERE l IN [...]) RETURN id(n), labels(n)',
  'MATCH (a)-[r]->(b) WHERE type(r) IN [...] RETURN id(a), id(b), type(r)',
  { validateRelationships: false }
)
```

The out-of-projection relationships are silently skipped; only edges
between projected nodes contribute to the FastRP walk. Acceptable for
our use — we pick the label set deliberately.

## 2026-04 — GDS heap is greedy: bump Neo4j memory before enabling

`NEO4J_PLUGINS=["apoc","graph-data-science"]` on a 512m-heap container
boots fine but dies the moment `gds.graph.project.cypher` runs:

```
Java heap space
```

**Settings that work locally (`docker-compose.yml`):**

```yaml
NEO4J_server_memory_heap_initial__size: 1G
NEO4J_server_memory_heap_max__size: 2G
NEO4J_server_memory_pagecache_size: 1G
```

**Settings that work on Azure (`scripts/azure/graphrag-deploy.yml`):**

```yaml
NEO4J_server_memory_heap_initial__size: 2G
NEO4J_server_memory_heap_max__size: 4G
NEO4J_server_memory_pagecache_size: 2G
```

The full 5300+ node 5-layer graph is small (FastRP finishes in
~300 ms), but GDS's working set is still heap-hungry — give it room.

## 2026-04 — `AZURE_OPENAI_GPT4O_URL` is a misleading env-var name

`services/neo4j-proxy/src/index.ts` reads
`process.env.AZURE_OPENAI_GPT4O_URL` for the chat-completions endpoint.
The name dates from the ADR-019 draft, which assumed a `gpt-4o-mini`
deployment. The deployed model on this project is **`gpt-5-mini`**; the
env var is still `AZURE_OPENAI_GPT4O_URL` for back-compat.

The URL it points to is the full deployment-specific chat-completions
URL, e.g.

```
https://oai-mvhd-5f53b7.openai.azure.com/openai/deployments/gpt-5-mini/chat/completions?api-version=2024-10-21
```

Do not rename the env var without also updating every consumer — see
`scripts/azure/07-ai-foundry.sh` for the Azure wiring and
`.github/workflows/graphrag-deploy.yml` for how it's refreshed.

## 2026-04 — ACA `:latest` tag is cached; job won't re-pull on start

Pushing a new `mvhd-neo4j-seed:latest` to ACR and calling
`az containerapp job start` re-runs the **old** image. ACA pulls
`:latest` only when the container-app spec changes — a simple tag push
doesn't.

**Fix:** `az containerapp job update --image ... --set-env-vars
"SEED_DEPLOY_TS=$(date)"` before starting. The env-var change forces a
spec update, and the `:latest` pull happens on the next execution.

See `.github/workflows/graphrag-deploy.yml` "Force seed job to pull
fresh :latest image" step.

## 2026-04 — Personal `az` CLI loses ACA write perms after ~1 hour

On subscription `INF-STG-EU_EHDS` the personal account holds
`Microsoft.App/*` through a time-limited PIM activation that silently
expires. `az account get-access-token` keeps succeeding; only the
write-side operations fail with:

```
AuthorizationFailed: does not have authorization to perform action
'Microsoft.App/jobs/start/action'
```

**Use the CI service principal for any ACA write.** Every ACA-writing
operation is available via GitHub Actions (`deploy-azure.yml`,
`reset-demo.yml`, `graphrag-deploy.yml`, `fhir-loader.yml`). The SP has
Contributor on `rg-mvhd-dev` + Reader on the subscription, which is
stable.

Memory entry: `project_aca_job_write_via_ci.md`.

## 2025 — Neo4j short service name required on ACA TCP ingress

Connecting to `mvhd-neo4j` from another ACA container must use the short
service name **`bolt://mvhd-neo4j:7687`** — the `*.internal.<domain>`
FQDN used for HTTP ingress silently times out on the Bolt TCP port.

This applies to every Bolt client: `neo4j-proxy`, the `mvhd-neo4j-seed`
job, the forthcoming `mvhd-catalog-enricher`.

See ADR-018 / memory `project_aca_tcp_ingress_shortname.md`.

## 2026-04-21 — ACA NATS needs `--transport tcp` + `--exposed-port`

`mvhd-nats` was originally deployed with `--ingress internal --target-port 4222`
only. ACA defaults to transport=Auto (HTTP via Envoy), which silently breaks the
NATS binary framing. Symptoms:

- `mvhd-catalog-crawler` Schedule Job runs complete "Succeeded" because
  `run_once` mode swallows publish errors.
- `mvhd-catalog-enricher` crashloops with
  `nats.errors.NoServersError: nats: no servers available for connection`.

Fix: add `--transport tcp --exposed-port 4222` on creation. ACA won't let you
change transport in place — the recovery is delete + recreate. See
`.github/workflows/fix-nats-transport.yml` for the one-off and
`scripts/azure/04-edc-services.sh` for the now-correct creation command.

Same class as `project_aca_tcp_ingress_shortname` (Neo4j/7687). Bolt, Postgres,
NATS, Kafka — any binary protocol on ACA needs explicit `--transport tcp`.

## 2026-09-20 — `xcodegen generate` drops the iOS signing team

`apps/ios/MeinBefund.xcodeproj` is generated and git-ignored, and
`project.yml` deliberately carries no `DEVELOPMENT_TEAM`, because the team id
belongs to an account rather than to the repository. So every regeneration
produces a project that builds for the simulator and fails for a device with:

```
error: Signing for "MeinBefund" requires a development team.
```

Adding a Swift file to `Sources/` needs a regeneration, so this appears after
an ordinary change with nothing to do with signing.

Fix: [`apps/ios/Scripts/install-device.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/install-device.sh) builds and installs in one step.
It reads `TEAM_ID` when set and otherwise takes the id from the Apple
Distribution identity in the login keychain, so the id stays out of the repo
and nobody has to rediscover it. `DEVICE_ID` overrides the device when more
than one iPhone is paired.

## 2026-09-20 — a TestFlight upload needs no issuer id, only a signed-in Xcode

An afternoon went into looking for the App Store Connect **issuer id** so that
`xcrun altool --upload-app` could authenticate. It was nowhere: not in the
shell, not in the keychain, not in `~/.appstoreconnect`, and not in the
TwoBreath repository either, where `scripts/upload.sh` and the Fastfile both
take it as an argument. Nor is it in the App Store Connect app on iPhone,
which does not show API keys at all. It lives only on the website, under Users
and Access → Integrations → App Store Connect API.

None of that is needed. `ExportOptions.plist` with

```xml
<key>destination</key><string>upload</string>
```

makes `xcodebuild -exportArchive` send the build itself, using the Apple ID
signed into Xcode. No key, no issuer id.

The prerequisite is that Apple ID: Xcode → Settings → Accounts. With none, the
first failure is not a login error but

```
error: exportArchive No profiles for 'red.mabu.meinbefund' were found
```

which reads like a signing problem and is really a sign-in problem, because
automatic signing can only fetch a distribution profile by asking App Store
Connect. The certificates and profiles being present on the machine does not
help; they were installed by an earlier session that has since gone.

[`apps/ios/Scripts/archive-and-upload.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/archive-and-upload.sh) now takes this path whenever no
API key is in the environment, instead of stopping with the .ipa and telling
you to find Transporter.

## 2026-09-20 — an accessibilityIdentifier on a chart renames everything inside it

`.accessibilityIdentifier("trend-chart-ferritin")` on a SwiftUI `Chart` gave
that identifier, and that label, to every element inside it. Each point button
came back as `trend-chart-ferritin` labelled "Ferritin, 2 measurements", so no
two points could be told apart and a UI test could not tap one.

`.accessibilityElement(children: .contain)` before the identifier makes the
chart a container instead of an element: it keeps its own name and the
children keep theirs.

Two more from the same afternoon:

- A `Button` whose label is `Color.clear` is dropped from the accessibility
  tree. It exists for a finger and for nothing else. `Circle().fill(
Color.primary.opacity(0.001))` draws something, so it is exposed.
- Swift Charts' `chartXSelection` responds to a finger and not to a
  synthesised tap, so neither XCUITest nor a `CGEvent` click can reach it.
  That is a testing problem and an accessibility problem at once: VoiceOver
  cannot reach it either. Real buttons over the points fix both.

## 2026-09-20 — walking XCUITest elements one at a time races a recycling list

`app.descendants(matching: .any).allElementsBoundByIndex` asks the app for
each element in turn. A `List` that recycles a row between two of those asks
fails the test with

```
Failed to get matching snapshot: No matches found for Element at index 150
```

which says nothing about what the test was checking. `app.debugDescription`
takes one snapshot and contains every label, and the suite got faster for it:
387 seconds to 210.

## 2026-09-20 — a PDF's text layer hands over an embedded font's own icons

A home aminogram read as eight values coded and eight lines the app could not
read. The unread eight were the same eight values, printed a second time
beside a gauge, and what stopped them parsing was one invisible character:
`U+E607`, in Unicode's private use area, where the embedded font keeps its
pictures.

No alphabet, no unit and no number lives in that range, so
`LabLineParser.withoutPrivateGlyphs` takes those code points out before any
line is parsed. The eight went from unread to recognised as repeats of values
already extracted.

Worth remembering when a line looks perfectly ordinary in a diagnostics dump
and still refuses to parse: print the scalars, not the string.

## 2026-09-21 — `State(initialValue:)` in an initialiser undoes what a person typed

A weight typed into the profile reverted to the one read from the reports a
moment later. The fields were seeded with `State(initialValue:)` inside
`ProfileView.init`, and a sheet's content closure is rebuilt more than once:
each rebuild re-ran the initialiser and put the stored value back over the
edit.

Seed once, in `.onAppear`, guarded by a flag. The initialiser stores the
`let`s and nothing else.

The symptom is easy to misread as a binding problem, because the field accepts
the keystrokes and shows them until the next redraw.

## 2026-09-25: two traps in verifying a deploy with the journeys

- `gh pr checks <n>` prints "No checks reported" for a minute or so after a
  push, before the workflows register. A script that treats an empty list as
  "all green" merges before CI ran (it happened to PR #298; the suite passed
  afterwards). Wait until at least one check is listed, then until none is
  pending.
- `KEYCLOAK_PUBLIC_URL` for a live journey run is the host,
  `https://auth.ehds.mabu.red`; the helper appends `/realms/edcv` itself. With
  the realm URL the probe 404s and every test skips as "Keycloak unavailable",
  which reads like a clean run.

## 2026-09-26 — gitleaks does not scan `.bru` files at all

A forged NextAuth session cookie sat in
`bruno/MVHDv2/environments/Azure-Dev.bru` from 2026-05-09 (commit `3ae4165`,
"demo env, weekly wipe") until #349 removed it. Every secret scan in the
repository passed the whole time.

Measured with gitleaks 8.30.1, a directory holding one `.bru` file containing a
NextAuth JWE:

```
gitleaks detect --no-git --source <dir>   ->  scanned ~0 bytes (0), no leaks found
cp leaktest.bru leaktest.txt && rerun     ->  scanned ~199 bytes, leaks found: 1
```

Same bytes, same rule, different extension. gitleaks skips the file, so no rule
can catch it, including the `nextauth-session-jwe` rule this repository now
carries in `.gitleaks.toml` (which does work on `.txt`, `.md`, `.json` and the
rest).

**What to do:** the check that reads `.bru` files is
`scripts/check-bruno-coverage.py`, and it now refuses a `.bru` carrying a JWE, a
signed JWT, or a `sessionToken`-looking value of 24 characters or more. It runs
in pre-commit and in the PR Gate. If another tool ever needs to see inside a
`.bru`, assume gitleaks is not doing it.

**The wider lesson:** a scanner's silence is evidence about the scanner, not
about the file. Before trusting that a file type is covered, put a known secret
in one and watch the scan go red (ADR-031, "prove the check discriminates").

## 2026-09-26 — the pinned Neo4j proxy image is six months older than its source

`docker-compose.jad.yml` pins `neo4j-proxy` by digest
(`ghcr.io/ma3u/health-dataspace/neo4j-proxy:latest@sha256:e64e5706…`) next to a
`build:` context. The pinned image was built in March 2026;
`services/neo4j-proxy/src/index.ts` last changed 2026-09-25. Nine routes exist
in the source and answer 404 on the running container: `/fhir/Patient`,
`/omop/cohort`, `/federated/stats`, `/nlq/templates`, `/nlq/backend`, `/tasks`,
`/tck`, `/trust-center/*`, `/debug/phase26`. The hub routes that call them
answer `502 {"error":"Unexpected token '<' … is not valid JSON"}`, which is the
proxy's HTML 404 page being parsed as JSON.

`docker compose build neo4j-proxy` refuses: **"refusing to create a tag with a
digest reference"**. The digest pin and the build context cannot both be used;
one has to go, which is a decision for ADR-029 rather than a local workaround.

Nine of the fourteen failures in the first Bruno run are this one cause.

## 2026-09-27 — a workflow does not re-run when the scripts it runs change

`compliance.yml` triggered on `scripts/run-*.sh` and a few named files. The
suites it runs also depend on every seed script, on `scripts/lib/`, and on most
of `jad/`. So a push to main that fixed a seed script did not re-run the suite:
the last result, red and stale, kept standing, and branch protection kept
reporting it while the fix sat merged underneath.

Measured across every workflow with a paths filter, counting real invocations
and ignoring paths merely named in a comment:

| workflow        | files it runs that did not re-trigger it |
| --------------- | ---------------------------------------- |
| compliance      | 30                                       |
| bruno-smoke     | 3                                        |
| demo-smoke      | 3                                        |
| security-scan   | 2                                        |
| catalog-crawler | 1                                        |

Two things make this hard to spot. A green tick on a stale result is
indistinguishable from a green tick on a fresh one. And the dependency is
transitive: `compliance.yml` runs `seed-identity-layer.sh`, which runs
`repair-cp-sts-secrets.sh` through `"${SCRIPT_DIR}/..."`, which no glob named
and no plain grep for `scripts/` would have found.

`scripts/check-workflow-paths.py` derives the set rather than listing it, and
runs in pre-commit. When a workflow starts running something new, add the glob
the checker asks for instead of assuming the filter is still complete (#364).

## 2026-09-28 — every custom image is arm64-only, so CFM has never run in CI

`/api/participants/<tenant>/credentials` answered 200 locally and 502 in CI
for as long as anyone had looked. The cause is not the route.

Every image in `ghcr.io/ma3u/health-dataspace/` is a **single-arch linux/arm64
manifest**, built on an Apple Silicon machine and pushed without a second
platform:

```
cfm-tmanager  cfm-pmanager  cfm-edcvagent  cfm-kcagent  cfm-obagent
cfm-regagent  jad-controlplane  jad-dataplane  jad-identity-hub
jad-issuerservice  neo4j-proxy        all linux/arm64
```

GitHub runners are amd64. Compose says so and carries on:

```
tenant-manager The requested image's platform (linux/arm64) does not match
the detected host platform (linux/amd64/v4) and no specific platform was
requested
Container health-dataspace-tenant-manager  Started
```

"Started" is not "running": the Tenant Manager never serves, and calls to it
fail with `TypeError: fetch failed` after a five-second timeout.

Two things then hid it. `/api/admin/tenants` backfills from Neo4j when CFM is
unreachable, so it answered 9 tenants and looked healthy; those rows carry
graph-layer `did:web` ids rather than CFM tenant UUIDs. And nothing asserted
the `source` field that says which backend replied. A whole subsystem was
absent from every CI run and the suite reported green.

An amd64 build does exist: `docs/azure-deployment-plan.md` records
`GOARCH=amd64 go build` from `Metaform/cfm-fulcrum`, pushed to ACR for the
Azure deployment. It was never pushed to GHCR, which is where compose pulls
from. Publishing multi-arch tags there is what would actually fix it.

Until then: the collection asserts `source` and captures a CFM tenant id only
when CFM itself answered (#380), so a run states the absence instead of
implying the opposite. When a service behaves differently in CI than on a
laptop, check `docker image inspect --format '{{.Architecture}}'` before
anything else.
