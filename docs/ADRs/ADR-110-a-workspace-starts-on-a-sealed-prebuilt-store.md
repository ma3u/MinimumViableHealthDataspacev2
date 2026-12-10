# ADR-110: A workspace starts on a sealed, prebuilt Neo4j store

Date: 2026-12-10

**Status:** Accepted (2026-12-10). The code is in; the Azure workspaces still run the images from before it until the rollout in `scripts/azure/21-aci-confidential-spe.sh` (header, "Rollout of ADR-110") has been run.
**Amends:** [ADR-068](ADR-068-a-sovereign-confidential-spe-on-confidential-containers-and-trustee.md) decisions 2 and 3 (no key means no data; a workspace is made per permit, not kept): the data can reach the workspace in a second form. Both rules stand. ADR-068 is not edited.
**Relates to:** [ADR-069](ADR-069-two-spe-workspaces-as-aci-confidential-containers.md), [ADR-072](ADR-072-spe-workspaces-start-on-demand.md), [ADR-105](ADR-105-the-workspace-tls-key-is-made-in-trustee-and-a-refusal-is-the-proxys-record.md), [ADR-108](ADR-108-spe-workspaces-start-at-sign-in.md)

## Context

A workspace takes about three minutes from the start command until the hub can ask it. ADR-072 and ADR-108 worked around the wait (start on demand, start at sign-in); neither made it shorter. On 2026-12-10, the day of a live demo, the start of SPE-1 was measured from the container group's events, Neo4j's log, the proxy's log and the hub's audit chain:

| Step                                            | UTC      | Seconds   |
| ----------------------------------------------- | -------- | --------- |
| Start command, images pulled                    | 05:48:54 | 24        |
| Confidential group up, `spe-unlock` starts      | 05:49:44 | 26        |
| Attested, key released, extract decrypted       | 05:49:49 | 5         |
| Neo4j answers Bolt                              | 05:50:12 | 23        |
| The proxy connects (attempt 4)                  | 05:51:03 | 51        |
| `spe.workspace_loaded` on the hub's audit chain | 05:52:08 | 59 to 116 |

Two waits are ours. The proxy sat out a 60 s back-off while Neo4j already answered; that is fixed in the proxy (a status read ends the wait) and needs no decision. The other is the load: `spe-ingest` writes the decrypted extract into an empty Neo4j with `MERGE` in batches of 500 and then applies `init-schema.cypher`, 158 statements whose indexes and constraints are then built over the data just written. The same code takes 17 s on a laptop and about 60 s in a container held to 1.5 CPUs; on 1.5 confidential vCPUs with a cold JVM it took between 59 and 116 s. The loader's log had no timestamps, so the hub's one-minute audit sync is all that bounds it.

"Persistent storage" was the first idea: keep Neo4j's data on a volume across stops. It was not taken. The volume would have to be encrypted with a key only an attested workspace gets, a second key path beside the extract's; an old volume could be put back under a workspace (the data is authenticated, its freshness is not); and a workspace would no longer be made from the permit's extract at every start, which is what `spe.workspace_destroyed` and `spe.workspace_loaded` record.

## Decision

1. **The extract is also sealed as a Neo4j store.** Where the extract is made, a Neo4j of the workspaces' own image loads it with the loader's own code (`writeExtract`, `init-schema.cypher`, the SPE's registration file), is stopped cleanly, and its `databases/neo4j` and `transactions/neo4j` directories are packed and sealed (`buildStore` in `services/spe-loader/src/store.ts`). Nothing is packed from a Neo4j that did not report "Stopped.", and the builder's data directory is emptied afterwards.
2. **The same key, and bound to its extract.** The store is sealed with the extract's key, in the same envelope format. Its header, which GCM authenticates, carries the SHA-256 of the sealed extract, the Neo4j image that wrote it, and what it holds (patients, nodes, relationships). No new Trustee resource, no new policy rule.
3. **No key, no data, in either form.** `spe-unlock` opens the store only after the released key has opened the extract, and only when the header names this extract and the Neo4j image this workspace runs (`SPE_STORE_NEO4J_IMAGE`, the template's `neo4jImage` parameter on both sides). A workspace that gets no Bolt key gets no store either (ADR-105 decision 3). The files go into the `neo4j-data` volume before Neo4j starts.
4. **Checked before it counts.** `spe-ingest` takes the store for the load only when Neo4j holds as many extract nodes and patients as the sealed header says and the header names this extract. Then it records the same `SpeAttestation` and the same `spe.workspace_loaded` event as before, with `from: "store"` in the detail. In every other case (no store in the image, another extract, another Neo4j image, a store that could not be laid down, a Neo4j that holds something else) it writes the extract as it always did, and the event says `from: "extract"`.
5. **Built by its own image, in the access body's job.** `services/spe-loader/store-builder.Dockerfile` is the workspaces' Neo4j image with the loader in it. `extract-all.sh --store` runs in it in the admin job that already makes the extracts; the store is built before the new key exists, so a build that fails leaves the key in Trustee, and the running workspaces, alone.
6. **Compose and AKS are unchanged.** No store is built for them and their unlock step is not given one, so they load the extract.

## Consequences

- Measured locally with the real images and a graph of the workspaces' size (107 patients, 96,374 nodes, 205,547 relationships; Neo4j held to 1.5 CPUs): `spe-unlock` attests, opens the store and lays down its 221 files (38 MB) in 0.4 s, Neo4j starts on it with all 167 indexes online, and `spe-ingest` reports ready 4 s after Neo4j answers. The same workspace told that its Neo4j is another image lays nothing down and loads the extract in 33 s. On Azure this is not measured yet.
- Expected on Azure: the load's 59 to 116 s become a few seconds, and with the proxy's fix a workspace is usable about 90 s after the start command instead of about 195 s. The pull, the confidential group's start and Neo4j's own start are unchanged.
- The per-SPE loader image grows by the sealed store, 7 MB beside a 2.2 MB extract in the local run. It is ciphertext, as the extract is. The builder's Neo4j keeps no transaction log but the last (`keep_none`, 4 MB files); without that the store was 129 MB, 89 MB of it the log of the load.
- A workspace is still made from the permit's extract at every start, and still holds nothing when the key is refused. What changed is where the graph is written: once, by the access body's job, outside a TEE. The hub's graph it is built from is not in a TEE either; the builder adds no reader of the data that `extract` did not already have.
- The store ties the per-SPE images to a Neo4j image. Changing `NEO4J_VERSION` without making the extracts again costs nothing but the speed: the image names differ and the workspace loads the extract. A name that stays while its content changes is not caught by the comparison, so `NEO4J_VERSION` is changed by its tag, never re-imported under the same one.
- The rollout changes `spe-unlock`'s command, environment and mounts and both images, so every permit's policy hash changes once: `--trustee`, `--extracts --rekey`, `--tls-keys`, `--policy`, `--workspaces`, `--check`. `SPE_PREBUILT_STORE=0` on `--extracts` makes images without a store for the same template.
- `spe-loader` now logs the time on every line, so the next measurement does not depend on the audit sync.

## Not decided here

- The 24 s pull and the 26 s the confidential group takes to boot are ACI's. A smaller Neo4j image or a warm standby group would shorten them at a cost of their own.
- Keeping the workspaces running through office hours (about €0.13 an hour per group, ADR-072) removes the wait and is set per demo day with the hold tag (`docs/knowledge/runbooks/live-demo-off-hours.md`).
