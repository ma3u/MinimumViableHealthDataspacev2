# @health-dataspace/query-rules

The rules a secondary-use query meets, in one place for the two that apply
them
([ADR-100](../../docs/ADRs/ADR-100-the-proxy-coordinates-a-federation-of-attested-workspaces.md)
decision 2):

- the coordinator, [`services/neo4j-proxy`](../../services/neo4j-proxy), on
  every federated and NLQ answer;
- each SPE workspace's gateway,
  [`services/spe-loader/src/gateway.ts`](../../services/spe-loader/src/gateway.ts),
  before an answer leaves the attested group.

| File                                             | What it decides                                                                                                                                                             |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`cypher-guard.ts`](src/cypher-guard.ts)         | writes and reads outside the graph (`LOAD CSV`, `apoc.load.*`, `dbms.*`) are refused (#779)                                                                                 |
| [`answer-shape.ts`](src/answer-shape.ts)         | what the final RETURN of a query about persons hands back: grouping keys, counts, values computed from counts it also returns; a count in any other form is refused (#1236) |
| [`patient-identity.ts`](src/patient-identity.ts) | a query that would show who a patient is (a name, an address, a record id, a birth date or the node returned) is refused (#475, #1236)                                      |
| [`k-anonymity.ts`](src/k-anonymity.ts)           | counts below k become `"<k"`, and the values computed from them with them; a list of records about persons never leaves a federation; totals that give no small count back  |
| [`opt-out.ts`](src/opt-out.ts)                   | the Art. 71 opt-out filter on the query text ([ADR-062](../../docs/ADRs/ADR-062-the-art-71-opt-out-is-a-record-and-a-label.md))                                             |

The gateway is in the workspaces' trusted computing base, so a change here
changes their policy hash
([ADR-073](../../docs/ADRs/ADR-073-the-spe-tcb-is-a-minimum-not-a-list.md)):
keep it small and free of dependencies.

## How the two build from it

Each service depends on it as `file:../../packages/query-rules` and builds it
with its own TypeScript first (`npm run build:rules`, part of `npm run build`);
`dist/` is not committed. The tests of both services read the source through
a Vitest alias, so they need no build. The tests of these rules are in
[`services/neo4j-proxy/__tests__`](../../services/neo4j-proxy/__tests__)
(`cypher-guard`, `*k-anonymity*`, `opt-out*`) and
[`services/spe-loader/__tests__/gateway.test.ts`](../../services/spe-loader/__tests__/gateway.test.ts).

Both Dockerfiles take the repository root as their build context and build in
the repository's layout (`/src/services/<service>` beside
`/src/packages/query-rules`), because the lockfile names the package by that
relative path; the runtime image gets a copy of it inside `node_modules`.
