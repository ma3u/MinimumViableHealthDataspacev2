# Notices for Eclipse Sanagora

This content is produced and maintained by the Eclipse Sanagora project, proposed
at <https://projects.eclipse.org/proposals/eclipse-sanagora>.

## Trademarks

Eclipse Sanagora and Sanagora are trademarks of the Eclipse Foundation (on
provisioning of the project).

## Copyright

All content is the property of the respective authors or their employers. The
initial contribution is made by Sopra Steria SE, which holds the copyright of
the content it contributes; files carry the header
`Copyright (c) {year} Sopra Steria SE and others`. For authorship of individual
changes, see the source code repository logs.

## Declared Project Licenses

This program and the accompanying materials are made available under the terms
of the Apache License, Version 2.0 which is available at
<https://www.apache.org/licenses/LICENSE-2.0>.

SPDX-License-Identifier: Apache-2.0

## Source Code

The project maintains the following source code repositories:

- <https://github.com/ma3u/MinimumViableHealthDataspacev2> (EHDS Integration Hub)
- Klarbefund, the patient-held health graph (repository to follow)

## Use of generative AI

A large part of this content was written with the assistance of generative AI,
mainly Anthropic Claude, used through Claude Code. Every change was reviewed,
tested and committed by a human contributor, who is responsible for it. This
follows the Eclipse Foundation's
[Generative Artificial Intelligence Usage Guidelines](https://www.eclipse.org/projects/handbook/#genai).

Content that is created solely by an AI may not be subject to copyright. Where
a file is largely AI-generated, the license above still applies to the human
contributions in it, to the selection and arrangement of the content, and to
the project as a whole.

New commits that were made with AI assistance carry a trailer that names the
assistant, for example:

```
Assisted-by: Anthropic Claude (claude-opus-5-5)
```

## Third-party Content

Third-party content keeps its own notices and is not covered by the Sopra
Steria header:

- reveal.js (MIT), under `ui/public/presentations/hl7-showcase-2026/reveal/`.
- Classes adapted from the Eclipse Dataspace Components TCKs (Apache-2.0),
  `runtimes/edc/identity-hub-tck/.../DcpScopeTransformer.java` (Copyright (c)
  2025 Contributors to the Eclipse Foundation) and
  `runtimes/edc/issuerservice-tck/.../TckAttestationSourceFactory.java`
  (Copyright (c) 2025 Cofinity-X).
- A class adapted from the Eclipse Dataspace Components Connector
  (Apache-2.0), `runtimes/edc/controlplane-tck/.../StepGuardExtension.java`
  (Copyright (c) 2026 Metaform Systems, Inc.).
- A subset of the NeDRex 2.2.13 open dump (CC BY 4.0,
  doi:10.5281/zenodo.23940639), in `neo4j/seed-nedrex.cypher`.
- Code systems (SNOMED CT, LOINC, ICD-10, ICD-11) are referenced by code only,
  under their own licences.
- Build and runtime dependencies are pulled in by the package managers and are
  listed in `sbom/`; Neo4j Community Edition (GPL-3.0) runs as a separate
  service and is not linked.

## Cryptography

Content may contain encryption software. The country in which you are currently
may have restrictions on the import, possession, and use, and/or re-export to
another country, of encryption software. BEFORE using any encryption software,
please check the country's laws, regulations and policies concerning the import,
possession, or use, and re-export of encryption software, to see if this is
permitted.
