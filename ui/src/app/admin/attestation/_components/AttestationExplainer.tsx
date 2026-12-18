/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

"use client";

import Link from "next/link";
import { Info } from "lucide-react";
import { T, useT } from "@/lib/i18n/translate";
import { ADR_068_URL } from "@/lib/spe";

/**
 * What attestation is and what each label proves, in plain words (#774).
 * The sources are ADR-068 (decisions 4, 5 and 7) and ADR-069, which puts both
 * SPE workspaces on ACI confidential containers.
 */
export function AttestationExplainer() {
  const t = useT("admin");
  return (
    <aside
      aria-labelledby="attestation-explainer-title"
      className="bg-(--surface) border border-(--border) rounded-xl p-5 text-sm text-(--text-secondary) space-y-3"
    >
      <h2
        id="attestation-explainer-title"
        className="font-semibold text-(--text-primary) flex items-center gap-2"
      >
        <Info size={16} className="text-(--accent)" aria-hidden="true" />
        {t("What attestation is")}
      </h2>
      <p>
        {t(
          "Before a workspace gets the key to its encrypted extract, it sends evidence: a report, signed inside the processor, of what was booted and measured. The access body's Trustee checks the signature back to the processor vendor, compares the measurements with its reference values and the permit's policy, and only then releases the key. No key, no data; every attestation and key release goes on the audit chain.",
        )}
      </p>
      <details>
        <summary className="cursor-pointer text-xs font-semibold text-(--accent)">
          {t("More about attestation")}
        </summary>
        <div className="mt-3 space-y-3">
          <div>
            <h3 className="font-semibold text-(--text-primary)">
              {t("Two scopes of evidence")}
            </h3>
            <p>
              {t(
                "Node level (A1, “Attested: SEV-SNP node”) proves a confidential VM with encrypted memory and a measured boot, but not which container runs on it. Workload level (A2, “Attested: confidential workload”) proves the workload itself: its own evidence carries the hash of its policy, so hardware checks the permit's policy hash.",
              )}
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-(--text-primary)">
              {t("On Azure: per workload (A2)")}
            </h3>
            <p>
              {t(
                "Both SPE workspaces run as ACI confidential container groups. The evidence proves that this exact container group, with the policy whose SHA-256 is the permit's policy hash (the report's HOST_DATA), runs on genuine AMD SEV-SNP hardware, inside Microsoft's utility VM. It does not prove what that utility VM image does: it is trusted because Microsoft endorses its measurement. And the Trustee runs in the hub's own subscription, operated as if by MedReg DE; for the claim to hold fully, the access body runs it in a subscription of its own.",
              )}
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-(--text-primary)">
              &quot;{t("Simulated attestation")}&quot;
            </h3>
            <p>
              {t(
                "The evidence comes from the Trustee's sample attester, not from hardware. The flow is real: the Trustee, its policy, the key release, the encrypted extract and the audit record. The proof is not.",
              )}
            </p>
          </div>
          <p>
            <T
              area="admin"
              tags={{
                a: (
                  <a
                    href={ADR_068_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-(--accent) hover:underline"
                  />
                ),
              }}
            >
              {
                "<a>ADR-068: a sovereign confidential SPE</a> · ADR-069: two SPE workspaces as ACI confidential containers (#774)"
              }
            </T>
          </p>
          <p>
            <T
              area="admin"
              tags={{
                s: (
                  <Link
                    href="/docs/developer/secure-processing-environment"
                    className="text-(--accent) hover:underline"
                  />
                ),
              }}
            >
              {
                "How it works, from the permit's policy hash to the released key: <s>the secure processing environment</s> in the developer guide."
              }
            </T>
          </p>
        </div>
      </details>
    </aside>
  );
}
