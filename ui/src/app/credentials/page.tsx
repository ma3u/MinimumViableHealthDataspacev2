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

import { fetchApi } from "@/lib/api";
import { useEffect, useState } from "react";
import PageIntro from "@/components/PageIntro";
import { useT } from "@/lib/i18n/translate";
import { actableContexts } from "@/lib/actable-contexts";
import { SELF_REQUESTED } from "@/lib/credential-actions";
import { IS_STATIC } from "@/lib/static-export";
import { useDemoPersona } from "@/lib/use-demo-persona";
import { useTabSession } from "@/lib/use-tab-session";
import {
  Ban,
  ChevronDown,
  ChevronUp,
  Loader2,
  ShieldCheck,
  FileKey2,
  Send,
} from "lucide-react";

interface VC {
  id: string;
  type: string;
  issuer: string;
  subject: string;
  issuanceDate: string;
  expirationDate?: string;
  status: string;
  claims: Record<string, string>;
}

interface ParticipantCtx {
  "@id": string;
  identity: string;
  state: string;
  /** Whether this session may act as the context (ADR-129). */
  mayActAs?: boolean;
}

interface CredentialDef {
  id: string;
  credentialType: string;
  format: string;
  attestations: string[];
  validity: number;
}

type RequestResult = { ok: true } | { ok: false; detail: string };

export default function CredentialsPage() {
  const t = useT("holder");
  const tn = useT("nav");
  // Only the operator revokes a credential (ADR-137); the API refuses anyone
  // else, so the button is not offered to them.
  const demoPersona = useDemoPersona();
  const { session: tabSession } = useTabSession();
  const roles: string[] = IS_STATIC
    ? demoPersona
      ? [...demoPersona.roles]
      : []
    : tabSession?.roles ?? [];
  const mayRevoke = roles.includes("EDC_ADMIN");
  // The status is the graph's; the ones it holds are shown translated.
  const statusText = (s: string) =>
    s === "Active"
      ? t("Active")
      : s === "Expired"
        ? t("Expired")
        : s === "Revoked"
          ? t("Revoked")
          : s;
  const [credentials, setCredentials] = useState<VC[]>([]);
  const [participants, setParticipants] = useState<ParticipantCtx[]>([]);
  const [credentialDefs, setCredentialDefs] = useState<CredentialDef[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [requestResult, setRequestResult] = useState<RequestResult | null>(
    null,
  );
  const [revokingId, setRevokingId] = useState<string | null>(null);

  // Request form
  const [reqParticipant, setReqParticipant] = useState("");
  const [reqType, setReqType] = useState("");

  useEffect(() => {
    Promise.all([
      fetchApi("/api/credentials").then((r) =>
        r.ok ? r.json() : { credentials: [] },
      ),
      fetchApi("/api/participants").then((r) => (r.ok ? r.json() : [])),
      fetchApi("/api/credentials/definitions").then((r) =>
        r.ok ? r.json() : { definitions: [] },
      ),
    ])
      .then(([creds, ctx, defs]) => {
        // API returns { credentials: [...] } with Neo4j field names — map to UI shape
        const raw: any[] = Array.isArray(creds)
          ? creds
          : creds.credentials || [];
        setCredentials(
          raw.map((c: any) => ({
            id: c.credentialId ?? c.id ?? "",
            type: c.credentialType ?? c.type ?? "",
            issuer: c.issuerDid ?? c.issuer ?? "",
            subject: c.subjectDid ?? c.subject ?? "",
            issuanceDate: c.issuedAt ?? c.issuanceDate ?? "",
            expirationDate: c.expiresAt ?? c.expirationDate,
            status: (c.status ?? "unknown").replace(/^\w/, (ch: string) =>
              ch.toUpperCase(),
            ),
            claims: {
              ...(c.holderName ? { holder: c.holderName } : {}),
              ...(c.holderType ? { type: c.holderType } : {}),
              ...(c.participantRole ? { role: c.participantRole } : {}),
              ...(c.membership ? { membership: c.membership } : {}),
              ...(c.membershipType ? { membershipType: c.membershipType } : {}),
              ...(c.jurisdiction ? { jurisdiction: c.jurisdiction } : {}),
              ...(c.ehdsArticle ? { ehdsArticle: c.ehdsArticle } : {}),
              ...(c.purpose ? { purpose: c.purpose } : {}),
              ...(c.datasetId ? { dataset: c.datasetId } : {}),
              ...(c.completeness != null
                ? { completeness: String(c.completeness) }
                : {}),
              ...(c.conformance != null
                ? { conformance: String(c.conformance) }
                : {}),
              ...(c.timeliness != null
                ? { timeliness: String(c.timeliness) }
                : {}),
            },
          })),
        );
        // API returns flat array [...]: handle both array and { participants: [...] }.
        // A credential is requested for a context the session acts as (ADR-129).
        const list: ParticipantCtx[] = actableContexts(
          Array.isArray(ctx) ? ctx : ctx.participants || [],
        );
        setParticipants(list);
        if (list.length > 0) setReqParticipant(list[0]["@id"]);
        // Load credential definitions from IssuerService: the ones a
        // participant requests itself (ADR-137).
        const defList: CredentialDef[] = (
          Array.isArray(defs) ? defs : defs.definitions || []
        ).filter((d: CredentialDef) =>
          SELF_REQUESTED.includes(d.credentialType),
        );
        setCredentialDefs(defList);
        setReqType(defList[0]?.credentialType ?? SELF_REQUESTED[0]);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const handleRequest = async () => {
    if (!reqParticipant) return;
    setRequesting(true);
    setRequestResult(null);

    try {
      const res = await fetchApi("/api/credentials/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantContextId: reqParticipant,
          credentialType: reqType,
        }),
      });

      if (res.ok) {
        setRequestResult({ ok: true });
        // Refresh credentials list
        const updated = await fetchApi("/api/credentials");
        const data = await updated.json();
        const raw: any[] = Array.isArray(data) ? data : data.credentials || [];
        setCredentials(
          raw.map((c: any) => ({
            id: c.credentialId ?? c.id ?? "",
            type: c.credentialType ?? c.type ?? "",
            issuer: c.issuerDid ?? c.issuer ?? "",
            subject: c.subjectDid ?? c.subject ?? "",
            issuanceDate: c.issuedAt ?? c.issuanceDate ?? "",
            expirationDate: c.expiresAt ?? c.expirationDate,
            status: (c.status ?? "unknown").replace(/^\w/, (ch: string) =>
              ch.toUpperCase(),
            ),
            claims: {
              ...(c.holderName ? { holder: c.holderName } : {}),
              ...(c.holderType ? { type: c.holderType } : {}),
              ...(c.participantRole ? { role: c.participantRole } : {}),
              ...(c.membership ? { membership: c.membership } : {}),
              ...(c.membershipType ? { membershipType: c.membershipType } : {}),
              ...(c.jurisdiction ? { jurisdiction: c.jurisdiction } : {}),
              ...(c.ehdsArticle ? { ehdsArticle: c.ehdsArticle } : {}),
              ...(c.purpose ? { purpose: c.purpose } : {}),
              ...(c.datasetId ? { dataset: c.datasetId } : {}),
              ...(c.completeness != null
                ? { completeness: String(c.completeness) }
                : {}),
              ...(c.conformance != null
                ? { conformance: String(c.conformance) }
                : {}),
              ...(c.timeliness != null
                ? { timeliness: String(c.timeliness) }
                : {}),
            },
          })),
        );
      } else {
        const err = await res.json();
        // The API's error stays as it is; only the fallback is ours.
        setRequestResult({
          ok: false,
          detail: err.error || t("Request failed"),
        });
      }
    } catch {
      setRequestResult({ ok: false, detail: t("Failed to submit request") });
    } finally {
      setRequesting(false);
    }
  };

  // A revoked credential stays in the register with its status (ADR-137).
  const handleRevoke = async (credentialId: string) => {
    if (
      !confirm(
        t(
          "Revoke this credential? It stays in the register, marked as revoked.",
        ),
      )
    ) {
      return;
    }
    setRevokingId(credentialId);
    try {
      const res = await fetchApi(
        `/api/credentials/${encodeURIComponent(credentialId)}`,
        { method: "DELETE" },
      );
      if (res.ok) {
        setCredentials((prev) =>
          prev.map((c) =>
            c.id === credentialId ? { ...c, status: "Revoked" } : c,
          ),
        );
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || t("Failed to revoke credential"));
      }
    } catch {
      alert(t("Failed to revoke credential"));
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-(--bg)">
      <div className="max-w-5xl mx-auto px-6 py-10">
        <PageIntro
          title={t("Verifiable Credentials")}
          icon={FileKey2}
          description={t(
            "Request and manage EHDS participant credentials issued via the IssuerService and stored in the IdentityHub. Verifiable Credentials prove identity, compliance status, and data-access authorisation within the dataspace.",
          )}
          prevStep={{ href: "/compliance/tck", label: tn("Protocol TCK") }}
          nextStep={{ href: "/data/share", label: tn("Share Data") }}
          infoText={t(
            "VCs follow the W3C Verifiable Credentials standard. They are cryptographically signed by the IssuerService and can be verified by any participant using the holder's DID:web identity.",
          )}
          docLink={{
            href: "/docs/architecture",
            label: t("Architecture Docs"),
          }}
        />

        {/* Request new credential */}
        <div className="border border-(--border) rounded-xl p-5 mb-8">
          <div className="flex items-center gap-2 mb-2">
            <Send size={18} className="text-teal-800 dark:text-teal-300" />
            <h2 className="font-semibold text-sm">{t("Request Credential")}</h2>
          </div>
          <p className="text-xs text-(--text-secondary) mb-4">
            {t(
              "Request a Verifiable Credential (VC) from the IssuerService for a participant. VCs prove identity, compliance, and data-access authorization in the EHDS dataspace. They are stored in the participant's IdentityHub and presented during connector-to-connector negotiations.",
            )}
          </p>
          <div className="grid sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className="text-xs text-(--text-secondary) mb-1 block">
                {t("Participant Context")}
              </label>
              <select
                aria-label={t("Participant Context")}
                value={reqParticipant}
                onChange={(e) => setReqParticipant(e.target.value)}
                className="w-full px-3 py-2 bg-(--surface-2) border border-(--border-ui) rounded-sm text-sm"
              >
                {participants.map((p) => (
                  <option key={p["@id"]} value={p["@id"]}>
                    {p.identity?.replace("did:web:", "").replace(/%3A/g, ":") ||
                      p["@id"].slice(0, 16)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs text-(--text-secondary) mb-1 block">
                {t("Credential Type")}
              </label>
              <select
                aria-label={t("Credential Type")}
                value={reqType}
                onChange={(e) => setReqType(e.target.value)}
                className="w-full px-3 py-2 bg-(--surface-2) border border-(--border-ui) rounded-sm text-sm"
              >
                {credentialDefs.length > 0 ? (
                  credentialDefs.map((d) => (
                    <option key={d.id} value={d.credentialType}>
                      {d.credentialType.replace(/([A-Z])/g, " $1").trim()}
                    </option>
                  ))
                ) : (
                  <>
                    <option value="MembershipCredential">
                      Membership Credential
                    </option>
                    <option value="EHDSParticipantCredential">
                      EHDS Participant Credential
                    </option>
                  </>
                )}
              </select>
            </div>

            <button
              onClick={handleRequest}
              disabled={requesting || !reqParticipant}
              className="flex items-center justify-center gap-2 px-4 py-2 bg-(--accent) text-white dark:text-gray-900 rounded-sm text-sm font-medium hover:bg-(--accent-hover) disabled:opacity-50"
            >
              {requesting ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <FileKey2 size={14} />
              )}
              {t("Request")}
            </button>
          </div>

          {requestResult && (
            <p
              className={`mt-3 text-xs ${
                requestResult.ok
                  ? "text-(--role-user-text)"
                  : "text-(--role-admin-text)"
              }`}
            >
              {requestResult.ok
                ? t("Credential request submitted successfully")
                : t("Error: {detail}", { detail: requestResult.detail })}
            </p>
          )}
        </div>

        {/* Credential list */}
        {loading ? (
          <div className="flex items-center gap-2 text-(--text-secondary)">
            <Loader2 size={16} className="animate-spin" />
            {t("Loading credentials…")}
          </div>
        ) : credentials.length === 0 ? (
          <div className="text-center py-12">
            <ShieldCheck
              size={40}
              className="text-(--text-secondary) mx-auto mb-4"
            />
            <p className="text-(--text-secondary)">
              {t("No credentials found in Neo4j")}
            </p>
            <p className="text-(--text-secondary) text-xs mt-1">
              {t("Register a participant and request credentials above")}
            </p>
          </div>
        ) : (
          <div className="grid gap-3">
            {credentials.map((vc) => {
              const isOpen = expanded === vc.id;
              return (
                <div
                  key={vc.id}
                  className={`border rounded-xl transition-colors ${
                    isOpen
                      ? "border-layer2 bg-(--surface)/60"
                      : "border-(--border) hover:border-layer2"
                  }`}
                >
                  <button
                    className="w-full text-left p-4"
                    aria-expanded={isOpen}
                    onClick={() => setExpanded(isOpen ? null : vc.id)}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <ShieldCheck
                          size={18}
                          className={
                            vc.status === "Active"
                              ? "text-(--role-user-text)"
                              : "text-(--text-secondary)"
                          }
                        />
                        <div>
                          <p className="font-medium text-sm text-(--text-primary)">
                            {vc.type}
                          </p>
                          <p className="text-xs text-(--text-secondary)">
                            {vc.subject?.slice(0, 40)}… · {t("Issued:")}{" "}
                            {vc.issuanceDate?.split("T")[0]}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-xs px-2 py-0.5 rounded-full ${
                            vc.status === "Active"
                              ? "bg-(--role-user-bg) text-(--role-user-text) border border-(--role-user-border)"
                              : "bg-(--surface-2) text-(--text-secondary)"
                          }`}
                        >
                          {statusText(vc.status)}
                        </span>
                        {isOpen ? (
                          <ChevronUp
                            size={16}
                            className="text-(--text-secondary)"
                          />
                        ) : (
                          <ChevronDown
                            size={16}
                            className="text-(--text-secondary)"
                          />
                        )}
                      </div>
                    </div>
                  </button>

                  {isOpen && (
                    <div className="px-4 pb-4 space-y-1.5 border-t border-(--border) pt-3">
                      <div className="flex gap-3 text-xs">
                        <span className="text-(--text-secondary) w-28">ID</span>
                        <span className="text-(--text-primary) font-mono break-all">
                          {vc.id}
                        </span>
                      </div>
                      <div className="flex gap-3 text-xs">
                        <span className="text-(--text-secondary) w-28">
                          {t("Issuer")}
                        </span>
                        <span className="text-(--text-primary) font-mono break-all">
                          {vc.issuer}
                        </span>
                      </div>
                      <div className="flex gap-3 text-xs">
                        <span className="text-(--text-secondary) w-28">
                          {t("Subject")}
                        </span>
                        <span className="text-(--text-primary) font-mono break-all">
                          {vc.subject}
                        </span>
                      </div>
                      {vc.expirationDate && (
                        <div className="flex gap-3 text-xs">
                          <span className="text-(--text-secondary) w-28">
                            {t("Expires")}
                          </span>
                          <span className="text-(--text-primary)">
                            {vc.expirationDate}
                          </span>
                        </div>
                      )}
                      {vc.claims &&
                        Object.entries(vc.claims).map(([k, v]) => (
                          <div key={k} className="flex gap-3 text-xs">
                            <span className="text-(--text-secondary) w-28">
                              {k}
                            </span>
                            <span className="text-(--text-primary)">
                              {String(v)}
                            </span>
                          </div>
                        ))}
                      {mayRevoke && vc.status !== "Revoked" && (
                        <div className="pt-3 mt-2 border-t border-(--border) flex justify-end">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRevoke(vc.id);
                            }}
                            disabled={revokingId === vc.id}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-(--role-admin-text) border border-(--role-admin-border) rounded-sm hover:bg-(--role-admin-bg) disabled:opacity-50 transition-colors"
                          >
                            {revokingId === vc.id ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <Ban size={12} />
                            )}
                            {t("Revoke")}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
