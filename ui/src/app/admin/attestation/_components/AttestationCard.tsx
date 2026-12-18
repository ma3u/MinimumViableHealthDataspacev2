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
import {
  ArrowDown,
  CheckCircle2,
  CircleSlash,
  KeyRound,
  XCircle,
} from "lucide-react";
import { InfoTip } from "@/components/ui/InfoTip";
import {
  attestationChecks,
  attestationInShort,
  attestationLight,
  LIGHT_MEANING,
  type CheckState,
  type Light,
  EVIDENCE_INTRO,
  EVIDENCE_SUMMARY,
  FIELD_INFO,
  HOST_DATA_MATCH,
  HOST_DATA_MISMATCH,
  hostDataMatchesPolicy,
  keyCustody,
} from "@/lib/attestation-explained";
import { PolicyHash, SpeLabelBadge } from "@/components/spe/SpeBadges";
import { SpePowerControls } from "@/components/spe/SpePowerControls";
import {
  attestationAnchor,
  attestationVerdict,
  formatSpeTime,
  speEventLabel,
  trusteeResource,
  type AttestationVerdict,
  type SpeAuditEvent,
  type SpeEntry,
  type SpeStatusResponse,
  type SpeTrustee,
} from "@/lib/spe";
import { useT } from "@/lib/i18n/translate";
import { useOptOutText } from "@/app/admin/audit/_components/SpeAuditSection";

const VERDICT_STYLES: Record<AttestationVerdict, string> = {
  pass: "text-(--success-text) border-(--success)/40 bg-(--success)/10",
  fail: "text-(--danger-text) border-(--danger)/40 bg-(--danger)/10",
  refused: "text-(--danger-text) border-(--danger)/40 bg-(--danger)/10",
  none: "text-(--text-secondary) border-(--border) bg-(--surface-2)",
};

const SIMULATED_PASS_STYLE =
  "text-(--warning-text) border-(--warning)/40 bg-(--warning)/10";

const VERDICT_ICONS = {
  pass: CheckCircle2,
  fail: XCircle,
  refused: XCircle,
  none: CircleSlash,
} as const;

const LAMP_ON: Record<Light, string> = {
  red: "bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.8)]",
  amber: "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]",
  green: "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]",
};

/** A traffic light: three lamps, the one that applies lit. */
function TrafficLight({ light }: { light: Light }) {
  const t = useT("admin");
  return (
    <div
      role="img"
      aria-label={t("Attestation light: {meaning}", {
        meaning: t(LIGHT_MEANING[light]),
      })}
      data-testid="attestation-light"
      data-light={light}
      className="flex flex-col gap-1 rounded-lg bg-gray-900 p-1.5 shrink-0"
    >
      {(["red", "amber", "green"] as const).map((l) => (
        <span
          key={l}
          className={`block h-4 w-4 rounded-full ${
            l === light ? LAMP_ON[l] : "bg-gray-700"
          }`}
        />
      ))}
    </div>
  );
}

const CHECK_DOT: Record<CheckState, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-400",
  fail: "bg-red-500",
};

/** The English labels of the chain steps, in order, for their explanations. */
const CHAIN_KEYS = [
  "Data permit",
  "Policy hash",
  "Trustee resource",
  "Key released",
  "Workspace loaded",
];

const SCOPE_TEXT: Record<string, string> = {
  node: "Node level: the confidential VM's encrypted memory and measured boot, not which container ran",
  workload:
    "Workload level: this container group's own evidence, whose HOST_DATA is the hash of its policy, the permit's policy hash",
  none: "Nothing in hardware: the evidence comes from the sample attester",
};

function Field({
  label,
  info,
  children,
}: {
  label: string;
  /** The English key of FIELD_INFO, explained behind an "i". */
  info?: string;
  children: React.ReactNode;
}) {
  const t = useT("admin");
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[10px] uppercase tracking-wide text-(--text-secondary)">
        {label}
        {info && FIELD_INFO[info] && (
          <InfoTip label={label} text={t(FIELD_INFO[info])} />
        )}
      </dt>
      <dd className="text-xs text-(--text-primary) break-words">{children}</dd>
    </div>
  );
}

/** A hex value in full, wrapped, or "not reported". */
function Hex({ value }: { value: string | null | undefined }) {
  const t = useT("admin");
  if (!value) {
    return <span className="text-(--text-secondary)">{t("not reported")}</span>;
  }
  return <code className="font-mono text-[11px] break-all">{value}</code>;
}

/**
 * One SPE on /admin/attestation (#774): the verdict, who verified, what was
 * proven, the evidence, the chain from permit to loaded workspace, and the
 * SPE's last audit events.
 */
export function AttestationCard({
  spe,
  trustee,
  residualTrust,
  events,
  power,
  onPowerChange,
}: {
  spe: SpeEntry;
  trustee: SpeTrustee | null;
  residualTrust: string[];
  /** This SPE's spe.* events, newest first. */
  events: SpeAuditEvent[];
  /** Whether this caller may start and stop it (ADR-072). */
  power?: SpeStatusResponse["power"];
  /** Called after a Start or Stop: the page polls until it settles. */
  onPowerChange?: () => void;
}) {
  const t = useT("admin");
  const optOutText = useOptOutText();
  const when = (iso: string | null | undefined) =>
    iso ? formatSpeTime(iso) : t("not yet");
  const notReported = t("not reported");
  const a = spe.attestation ?? null;
  const claims = a?.claims ?? null;
  const verdict = attestationVerdict(spe);
  const VerdictIcon = VERDICT_ICONS[verdict.verdict];
  const titleId = `${attestationAnchor(spe.id)}-title`;
  const loaded = events.find((e) => e.eventType === "spe.workspace_loaded");
  const pcrs = claims?.pcrs ? Object.entries(claims.pcrs) : [];
  const simulated = spe.simulated !== false;
  const inShort = attestationInShort(verdict.verdict, simulated);
  const custody = keyCustody(simulated);
  const hostMatch = hostDataMatchesPolicy(claims?.hostData, spe.policyHash);
  const keyReleased = Boolean(spe.keyReleasedAt);
  const light = attestationLight({
    verdict: verdict.verdict,
    simulated,
    hostMatch,
    keyReleased,
  });
  const checks = attestationChecks({
    verdict: verdict.verdict,
    simulated,
    hostMatch,
    keyReleased,
    audited: events.length > 0,
  });

  const chain: { label: string; value: React.ReactNode }[] = [
    {
      label: t("Data permit"),
      value: (
        <span className="font-mono">
          {spe.permitId ?? t("no permit loaded")}
        </span>
      ),
    },
    { label: t("Policy hash"), value: <PolicyHash hash={spe.policyHash} /> },
    {
      label: t("Trustee resource"),
      value: <span className="font-mono">{trusteeResource(spe.id)}</span>,
    },
    { label: t("Key released"), value: when(spe.keyReleasedAt) },
    {
      label: t("Workspace loaded"),
      value: when(loaded?.recorded ?? null),
    },
  ];

  return (
    <section
      id={attestationAnchor(spe.id)}
      aria-labelledby={titleId}
      className="scroll-mt-24 bg-(--surface) border border-(--border) rounded-xl p-5 space-y-5"
    >
      <header className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 id={titleId} className="text-lg font-bold text-(--text-primary)">
            {spe.id} · {spe.holder}
          </h2>
          <p className="text-xs text-(--text-secondary)">{spe.runsOn}</p>
          {spe.powerState && (
            <div className="mt-2">
              <SpePowerControls
                spe={spe}
                power={power}
                onChange={onPowerChange ?? (() => undefined)}
              />
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span
            aria-label={t("Verdict: {text}", { text: t(verdict.text) })}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
              // A pass on sample evidence proves the flow, not the hardware:
              // amber, like the "Simulated attestation" label.
              verdict.verdict === "pass" && simulated
                ? SIMULATED_PASS_STYLE
                : VERDICT_STYLES[verdict.verdict]
            }`}
          >
            <VerdictIcon size={12} aria-hidden="true" />
            {t(verdict.text)}
          </span>
          <span
            className={`text-[11px] font-semibold ${
              simulated ? "text-(--warning-text)" : "text-(--success-text)"
            }`}
          >
            {simulated ? t("Simulated") : t("Hardware")}
          </span>
          <SpeLabelBadge spe={spe} />
        </div>
      </header>

      {a?.refusalReason && (
        <p
          role="alert"
          className="text-xs text-(--danger-text) bg-(--danger)/10 border border-(--danger)/30 rounded-lg px-3 py-2"
        >
          {t("Refused: {reason}", { reason: a.refusalReason })}
        </p>
      )}

      <div
        data-testid="attestation-in-short"
        className="flex items-start gap-4 rounded-lg border border-(--border) bg-(--surface-2) px-4 py-3"
      >
        <TrafficLight light={light} />
        <div>
          <p className="text-xs font-semibold text-(--text-secondary)">
            {t(LIGHT_MEANING[light])}
          </p>
          <p className="mt-1 text-sm font-semibold text-(--text-primary)">
            {t(inShort.headline)}
          </p>
          <p className="mt-1 text-xs text-(--text-secondary)">
            {t(inShort.detail)}
          </p>
        </div>
      </div>

      <ul
        aria-label={t("{id} checks", { id: spe.id })}
        className="space-y-1.5 text-sm"
      >
        {checks.map((c) => (
          <li
            key={c.text}
            className="flex items-center gap-2"
            data-state={c.state}
          >
            <span
              aria-hidden="true"
              className={`block h-2.5 w-2.5 shrink-0 rounded-full ${
                CHECK_DOT[c.state]
              }`}
            />
            <span className="text-(--text-primary)">{t(c.text)}</span>
            <InfoTip label={t(c.text)} text={t(c.info)} />
          </li>
        ))}
      </ul>

      <details data-testid="attestation-details" className="group">
        <summary className="cursor-pointer text-xs font-semibold text-(--accent)">
          {t(EVIDENCE_SUMMARY)}
        </summary>
        <div className="mt-4 space-y-5">
          <div data-testid="key-custody">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-(--text-primary) mb-2">
              <KeyRound size={14} aria-hidden="true" />
              {t(custody.title)}
            </h3>
            <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-5 gap-y-2">
              {custody.rows.map((r) => (
                <div key={r.label}>
                  <dt className="text-xs font-semibold text-(--text-primary)">
                    {t(r.label)}
                  </dt>
                  <dd className="text-xs text-(--text-secondary)">
                    {t(r.text)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <h3 className="text-sm font-semibold text-(--text-primary) mb-2">
                {t("Who verified")}
              </h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                <Field label={t("Trustee operator")} info="Trustee operator">
                  {trustee?.operator ?? notReported}
                </Field>
                <Field label={t("Verifier")} info="Verifier">
                  <span className="font-mono">
                    {a?.verifier ?? trustee?.verifier ?? notReported}
                  </span>
                </Field>
                <Field
                  label={t("Attestation policy")}
                  info="Attestation policy"
                >
                  <span className="font-mono">
                    {a?.policyId ?? notReported}
                  </span>
                </Field>
                <Field label={t("Token valid")} info="Token valid">
                  {a?.tokenIssuedAt || a?.tokenExpiresAt
                    ? t("{from} to {to}", {
                        from: when(a?.tokenIssuedAt),
                        to: when(a?.tokenExpiresAt),
                      })
                    : notReported}
                </Field>
              </dl>
            </div>
            <div>
              <h3 className="text-sm font-semibold text-(--text-primary) mb-2">
                {t("What was proven")}
              </h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                <Field label={t("Scope")} info="Scope">
                  {spe.attestationScope}
                  <span className="block text-[11px] text-(--text-secondary)">
                    {SCOPE_TEXT[spe.attestationScope]
                      ? t(SCOPE_TEXT[spe.attestationScope])
                      : ""}
                  </span>
                </Field>
                <Field label={t("TEE")} info="TEE">
                  {claims?.tee ?? spe.teeType}
                </Field>
                <Field label={t("Residual trust")} info="Residual trust">
                  {residualTrust.length > 0
                    ? residualTrust.join(", ")
                    : simulated
                      ? t("everything: no hardware proof")
                      : notReported}
                </Field>
                <Field label={t("Last attestation")} info="Last attestation">
                  {when(spe.attestedAt)}
                </Field>
              </dl>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-(--text-primary) mb-2">
              {t("Evidence")}
            </h3>
            {a ? (
              <div data-testid="attestation-evidence">
                <p className="mt-2 mb-2 text-xs text-(--text-secondary)">
                  {t(EVIDENCE_INTRO)}
                </p>
                <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-2">
                  <Field label={t("Measurement")} info="Measurement">
                    <Hex value={claims?.measurement} />
                  </Field>
                  <Field label={t("Reported TCB")} info="Reported TCB">
                    {claims?.reportedTcb ?? (
                      <span className="text-(--text-secondary)">
                        {notReported}
                      </span>
                    )}
                  </Field>
                  <Field label={t("Host data")} info="Host data">
                    <Hex value={claims?.hostData} />
                    {hostMatch !== null && (
                      <span
                        data-testid="host-data-match"
                        className={`block mt-0.5 text-[11px] font-semibold ${
                          hostMatch
                            ? "text-(--success-text)"
                            : "text-(--danger-text)"
                        }`}
                      >
                        {hostMatch ? "✓ " : "✗ "}
                        {t(hostMatch ? HOST_DATA_MATCH : HOST_DATA_MISMATCH)}
                      </span>
                    )}
                  </Field>
                  <Field label={t("Report data")} info="Report data">
                    <Hex value={claims?.reportData} />
                  </Field>
                  <Field label={t("VM id")} info="VM id">
                    {claims?.vmId ?? (
                      <span className="text-(--text-secondary)">
                        {notReported}
                      </span>
                    )}
                  </Field>
                  <Field label={t("Evidence digest")} info="Evidence digest">
                    <PolicyHash hash={a.evidenceDigest} />
                  </Field>
                </dl>
                {pcrs.length > 0 ? (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-xs font-semibold text-(--accent)">
                      {t("PCRs ({n})", { n: pcrs.length })}
                    </summary>
                    <table
                      aria-label={t("{id} PCRs", { id: spe.id })}
                      className="mt-2 w-full text-left text-[11px]"
                    >
                      <thead>
                        <tr className="border-b border-(--border)">
                          <th className="py-1 pr-3 font-medium text-(--text-secondary)">
                            PCR
                          </th>
                          <th className="py-1 font-medium text-(--text-secondary)">
                            {t("Value")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {pcrs.map(([k, v]) => (
                          <tr key={k} className="border-b border-(--border)">
                            <td className="py-1 pr-3 font-mono">{k}</td>
                            <td className="py-1 font-mono break-all">{v}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                ) : (
                  <p className="mt-3 text-xs text-(--text-secondary)">
                    {simulated
                      ? t("No PCRs reported (the sample attester has no vTPM)")
                      : t("No PCRs reported")}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-sm text-(--text-secondary)">
                {t("No attestation recorded")}
              </p>
            )}
          </div>

          <div>
            <h3 className="text-sm font-semibold text-(--text-primary) mb-2">
              {t("From permit to workspace")}
            </h3>
            <ol
              aria-label={t("{id} chain", { id: spe.id })}
              className="space-y-1 text-xs"
            >
              {chain.map((step, i) => (
                <li key={step.label}>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="w-36 shrink-0 text-(--text-secondary)">
                      {step.label}
                      {FIELD_INFO[CHAIN_KEYS[i]] && (
                        <InfoTip
                          label={step.label}
                          text={t(FIELD_INFO[CHAIN_KEYS[i]])}
                        />
                      )}
                    </span>
                    <span className="text-(--text-primary)">{step.value}</span>
                  </div>
                  {i < chain.length - 1 && (
                    <ArrowDown
                      size={11}
                      className="ml-12 my-0.5 text-(--text-secondary)"
                      aria-hidden="true"
                    />
                  )}
                </li>
              ))}
            </ol>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-(--text-primary) mb-2">
              {t("Last audit events")}
            </h3>
            {events.length === 0 ? (
              <p className="text-xs text-(--text-secondary)">
                {t("No secure processing events recorded for {id}", {
                  id: spe.id,
                })}
              </p>
            ) : (
              <ul
                aria-label={t("{id} audit events", { id: spe.id })}
                className="text-xs space-y-1"
              >
                {events.slice(0, 5).map((e) => (
                  <li key={e.id} className="flex gap-3">
                    <span className="w-40 shrink-0 text-(--text-secondary)">
                      {when(e.recorded)}
                    </span>
                    <span className="text-(--text-primary)">
                      {t(speEventLabel(e.eventType))}
                      {e.optOut && (
                        <span className="text-(--text-secondary)">
                          {" "}
                          · {optOutText(e.optOut)}
                        </span>
                      )}
                    </span>
                    {e.outcome && e.outcome !== "success" && (
                      <span className="text-(--danger-text)">{e.outcome}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <Link
              href="/admin/audit"
              className="inline-block mt-2 text-xs text-(--accent) hover:underline"
            >
              {t("All events in Audit & Provenance, tab Secure processing")}
            </Link>
          </div>
        </div>
      </details>
    </section>
  );
}
