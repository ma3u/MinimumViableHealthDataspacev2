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
import { IS_STATIC } from "@/lib/static-export";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  ExternalLink,
  FileText,
  Loader2,
  Mail,
  MapPin,
  ShieldCheck,
  Trash2,
  UserPlus,
} from "lucide-react";
import PageIntro from "@/components/PageIntro";
import type { VpaSummary } from "@/lib/provisioning";
import { useT } from "@/lib/i18n/translate";
import { useDemoPersona } from "@/lib/use-demo-persona";
import { useTabSession } from "@/lib/use-tab-session";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface ParticipantProfile {
  dataspaceProfileId?: string;
  participantContextId: string;
  tenantId?: string;
  identifier?: string;
  did?: string;
  state?: string;
}

interface Tenant {
  id: string;
  version: number;
  properties: {
    displayName?: string;
    role?: string;
    ehdsParticipantType?: string;
    organization?: string;
    /** Set on a context registered through this page; only those can be removed. */
    registeredAt?: string;
  };
  participantProfiles: ParticipantProfile[];
  /** false for a registration nothing could provision (issue #203). */
  provisioned?: boolean;
  demoReason?: string;
  /** Every provisioning activity still pending long past creation (#203). */
  provisioningStalled?: boolean;
  stalledReason?: string;
  /** An agent reported an error and the profile was rolled back. */
  provisioningFailed?: boolean;
  failedReason?: string;
  /** Every provisioning activity completed. */
  provisioningComplete?: boolean;
  vpaSummary?: VpaSummary;
}

type RegistrationStep = "form" | "submitting" | "done";

/** How often the list is re-read while a registration is provisioning. */
const POLL_MS = 5_000;

type TenantStatus =
  | "active"
  | "provisioning"
  | "stalled"
  | "failed"
  | "pending"
  | "not-provisioned";

// ---------------------------------------------------------------------------
// Fictive contact database for demo participants
// ---------------------------------------------------------------------------
const CONTACT_DB: Record<
  string,
  {
    address: string;
    email: string;
    website: string;
    dpoName: string;
    dpoEmail: string;
  }
> = {
  "AlphaKlinik Berlin": {
    address: "Gesundheitsplatz 1, 10117 Berlin, Germany",
    email: "forschung@alpha-klinik.de",
    website: "https://www.alpha-klinik.de",
    dpoName: "Prof. Dr. Klaus Weber",
    dpoEmail: "datenschutz@alpha-klinik.de",
  },
  "PharmaCo Research AG": {
    address: "Industriestraße 42, 51373 Leverkusen, Germany",
    email: "clinical-research@pharmaco.de",
    website: "https://www.pharmaco.de/research",
    dpoName: "Dr. Sandra Koch",
    dpoEmail: "data-protection@pharmaco.de",
  },
  "MedReg DE": {
    address: "Regulierungsallee 3, 53175 Bonn, Germany",
    email: "info@medreg.de",
    website: "https://www.medreg.de",
    dpoName: "Dr. Frank Bauer",
    dpoEmail: "datenschutz@medreg.de",
  },
  "Limburg Medical Centre": {
    address: "Postbus 5500, 6202 AZ Maastricht, Netherlands",
    email: "research@lmc.nl",
    website: "https://www.lmc.nl",
    dpoName: "Dr. Jan de Vries",
    dpoEmail: "privacy@lmc.nl",
  },
  "Institut de Recherche Santé": {
    address: "12 Rue de la Santé, 75014 Paris, France",
    email: "contact@irs.fr",
    website: "https://www.irs.fr",
    dpoName: "Dr. Marie Dupont",
    dpoEmail: "dpo@irs.fr",
  },
};

// ---------------------------------------------------------------------------
// EHDS + contractual requirements content
// ---------------------------------------------------------------------------
const REQUIREMENTS = [
  {
    category: "EHDS Regulation (EU 2025/327): secondary use",
    items: [
      "Art. 60(1): Data holders make health data available for approved secondary-use purposes on request of the HDAB.",
      "Purpose limitation: only approved uses (research, policy analysis, education, statistics).",
      "Pseudonymisation required before transfer (Art. 66); re-identification is prohibited (Art. 61(3)).",
      "Data must be provided via an accredited Secure Processing Environment (SPE) listed in the HealthDCAT-AP catalogue.",
      "Interoperability: FHIR R4 and OMOP CDM formats required for clinical data exchange.",
      "Audit log retention for 10 years (Art. 34 accountability).",
    ],
  },
  {
    category: "Contractual / NDA Requirements",
    items: [
      "Data Access Agreement (DAA) signed between data user and HDAB before any transfer.",
      "Data Processing Agreement (DPA): GDPR Art. 28 compliant, listing all sub-processors.",
      "Mutual Non-Disclosure Agreement (NDA) covering proprietary algorithms, intermediate results, and derived datasets.",
      "Sub-processor disclosure if third-party cloud infrastructure is involved in processing.",
      "Breach notification procedure within 72 hours per GDPR Art. 33.",
    ],
  },
  {
    category: "Technical Dataspace Prerequisites (EDC-V / DCP)",
    items: [
      "Valid did:web DID registered with IdentityHub and endorsed by HDAB VC credential.",
      "Signed EDC-V connector policies: dataspace membership, EHDS-purpose, data-usage constraints.",
      "Encrypted transfer channel (AES-256-GCM) via EDC Dataspace Protocol (DCP).",
      "NATS event subscription for real-time audit events and contract negotiation callbacks.",
      "Health Dataspace profile registered in CFM with correct EHDS participant type.",
    ],
  },
];

// ---------------------------------------------------------------------------
// EHDS roles for registration form
// ---------------------------------------------------------------------------
const EHDS_ROLES = [
  {
    value: "data-holder",
    label: "Data Holder",
    desc: "Provides health data (hospitals, registries)",
  },
  {
    value: "data-user",
    label: "Data User",
    desc: "Consumes health data (researchers, pharma)",
  },
  {
    value: "health-data-access-body",
    label: "Health Data Access Body",
    desc: "Governs data access (regulators)",
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function deriveStatus(tenant: Tenant): TenantStatus {
  // Nothing provisioned this one and nothing will, so it is not pending either:
  // saying "pending" would promise a DID and a credential that are not coming.
  if (tenant.provisioned === false) {
    return "not-provisioned";
  }
  const profiles = tenant.participantProfiles || [];
  if (profiles.length === 0) return "pending";
  if (tenant.provisioningFailed) return "failed";
  // The CFM Tenant Manager says when provisioning is done. The identifier
  // does not: the route sends the DID with the profile, so a profile has one
  // from the first second, and one the agents rolled back keeps it
  // (2026-10-03). The identifier rule below is for the static mock data.
  if (tenant.provisioningComplete) return "active";
  // The tenant and the profile are real, the activities were created, and
  // nothing has completed one since. An animated "Provisioning" clock here
  // promises a DID that is not coming (issue #203, lib/provisioning.ts).
  if (tenant.provisioningStalled) return "stalled";
  // Check both live EDC-V format (identifier) and mock format (did + state)
  if (tenant.vpaSummary && tenant.vpaSummary.total > 0) return "provisioning";
  const hasIdentity = profiles.some(
    (p) =>
      (p.identifier && p.identifier !== "null") ||
      (p.did && p.did !== "null") ||
      p.state === "ACTIVATED",
  );
  if (hasIdentity) return "active";
  return "provisioning";
}

function fallbackContact(org: string) {
  const slug = org
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
  return {
    address: `${org}, Germany`,
    email: `contact@${slug}.de`,
    website: `https://www.${slug}.de`,
    dpoName: "Data Protection Officer",
    dpoEmail: `dpo@${slug}.de`,
  };
}

// ---------------------------------------------------------------------------
// Status badge
// ---------------------------------------------------------------------------
function StatusBadge({
  status,
  title,
}: {
  status: TenantStatus;
  title?: string;
}) {
  const t = useT("admin");
  if (status === "not-provisioned") {
    return (
      <span
        title={title}
        className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-(--surface-2) text-(--text-secondary) border border-(--border)"
      >
        <Circle size={10} /> {t("Not provisioned")}
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span
        title={title}
        className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-(--role-admin-bg) text-(--role-admin-text) border border-(--role-admin-border)"
      >
        <AlertTriangle size={10} /> {t("Provisioning failed")}
      </span>
    );
  }
  if (status === "stalled") {
    return (
      <span
        title={title}
        className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-(--surface-2) text-(--text-secondary) border border-(--border)"
      >
        <AlertTriangle size={10} /> {t("Provisioning stalled")}
      </span>
    );
  }
  if (status === "active")
    return (
      <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-(--role-user-bg) text-(--role-user-text) border border-(--role-user-border)">
        <CheckCircle2 size={10} /> {t("Active")}
      </span>
    );
  if (status === "provisioning")
    return (
      <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-(--role-hdab-bg) text-(--role-hdab-text) border border-(--role-hdab-border)">
        <Clock size={10} className="animate-pulse" /> {t("Provisioning")}
      </span>
    );
  return (
    <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-(--surface-2) text-(--text-secondary) border border-(--border)">
      <Circle size={10} /> {t("Pending")}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Inline onboarding steps — derived from tenant data (no EDC-V API call needed)
// ---------------------------------------------------------------------------
function OnboardingSteps({ tenant }: { tenant: Tenant }) {
  const t = useT("admin");
  const profiles = tenant.participantProfiles || [];
  const hasProfile = profiles.length > 0;
  const status = deriveStatus(tenant);
  // The hub provisions a participant in one request and undoes it on failure
  // (ADR-078), so a context that is listed has its DID and keys; what can
  // still be outstanding is the credential, which "active" waits for.
  const hasDid =
    status !== "failed" &&
    profiles.some(
      (p) =>
        (p.identifier && p.identifier !== "null") ||
        (p.did && p.did !== "null"),
    );
  // Nothing is in progress on a registration that failed or stalled; a
  // pulsing clock there promises what is not coming.
  const moving = status !== "failed" && status !== "stalled";

  const steps = [
    {
      label: t("Registered"),
      done: true,
      inProgress: false,
      desc: t("Organisation registered with the hub"),
    },
    {
      label: t("Participant Context"),
      done: hasProfile && status !== "failed",
      inProgress: !hasProfile && moving,
      desc: t("EDC-V participant context provisioned"),
    },
    {
      label: t("DID Provisioned"),
      done: hasDid,
      inProgress: hasProfile && !hasDid && moving,
      desc: t("Decentralised Identifier (did:web) created via IdentityHub"),
    },
    {
      label: t("Credentials Issued"),
      done: status === "active",
      inProgress: hasDid && status !== "active" && moving,
      desc: t("EHDS Verifiable Credentials available"),
    },
    {
      label: t("Active in Dataspace"),
      done: status === "active",
      inProgress: hasDid && status !== "active" && moving,
      desc: t("Ready to negotiate contracts and transfer data"),
    },
  ];

  return (
    <div className="space-y-0">
      {steps.map((s, i) => (
        <div key={s.label} className="flex gap-3">
          <div className="flex flex-col items-center">
            {s.done ? (
              <CheckCircle2
                size={16}
                className="text-(--role-user-text) shrink-0"
              />
            ) : s.inProgress ? (
              <Clock
                size={16}
                className="text-(--role-hdab-text) animate-pulse shrink-0"
              />
            ) : (
              <Circle
                size={16}
                className="text-gray-500 dark:text-gray-400 shrink-0"
              />
            )}
            {i < steps.length - 1 && (
              <div
                className={`w-0.5 h-5 mt-0.5 ${
                  s.done ? "bg-green-700" : "bg-gray-700"
                }`}
              />
            )}
          </div>
          <div className="pb-4">
            <p
              className={`text-xs font-medium ${
                s.done
                  ? "text-(--role-user-text)"
                  : s.inProgress
                    ? "text-(--role-hdab-text)"
                    : "text-(--text-secondary)"
              }`}
            >
              {s.label}
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400">{s.desc}</p>
          </div>
        </div>
      ))}
      {profiles.length > 0 && (
        <div className="mt-1 space-y-1 border-t border-(--border)/50 pt-3">
          {profiles.map((p, i) => (
            <div
              key={i}
              className="text-xs text-(--text-secondary) font-mono truncate"
            >
              {p.identifier || p.did
                ? `DID: ${p.identifier || p.did}`
                : t("Profile: {id}", {
                    id: p.participantContextId || p.dataspaceProfileId || "",
                  })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Expandable participant card
// ---------------------------------------------------------------------------
/**
 * Removing a participant registered through this page (ADR-085 step 3),
 * EDC_ADMIN only: a first click asks, a second removes. The route refuses a
 * seeded participant with 409, so the button is shown only where it can work.
 */
function RemoveParticipant({
  tenant,
  onRemoved,
}: {
  tenant: Tenant;
  onRemoved: () => void;
}) {
  const t = useT("admin");
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setRemoving(true);
    setError(null);
    try {
      const res = await fetchApi(
        `/api/participants/${encodeURIComponent(tenant.id)}`,
        { method: "DELETE" },
      );
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        detail?: string;
      };
      if (!res.ok) {
        throw new Error(body.detail || body.error || t("Removal failed"));
      }
      onRemoved();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Removal failed"));
      setRemoving(false);
      setConfirming(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      {confirming ? (
        <>
          <span className="text-xs text-(--text-secondary)">
            {t(
              "Remove this participant from the dataspace? Its context, DID and credentials are deleted.",
            )}
          </span>
          <button
            type="button"
            data-testid="confirm-remove-participant"
            onClick={remove}
            disabled={removing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-700 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-900/20 disabled:opacity-60"
          >
            {removing ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Trash2 size={12} />
            )}
            {removing ? t("Removing…") : t("Remove")}
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            disabled={removing}
            className="text-xs text-(--text-secondary) hover:underline"
          >
            {t("Cancel")}
          </button>
        </>
      ) : (
        <button
          type="button"
          data-testid="remove-participant"
          onClick={() => setConfirming(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-(--border) px-3 py-1.5 text-xs text-(--text-secondary) hover:border-red-700 hover:text-red-700 dark:hover:text-red-300"
        >
          <Trash2 size={12} />
          {t("Remove participant")}
        </button>
      )}
      {error && (
        <p
          role="alert"
          className="w-full text-xs text-red-700 dark:text-red-300"
        >
          {error}
        </p>
      )}
    </div>
  );
}

function ParticipantCard({
  tenant,
  defaultExpanded = false,
  onRemoved,
}: {
  tenant: Tenant;
  defaultExpanded?: boolean;
  /** Given when the viewer may remove this participant. */
  onRemoved?: () => void;
}) {
  const t = useT("admin");
  const [expanded, setExpanded] = useState(defaultExpanded);

  const name = tenant.properties.displayName || tenant.id;
  const org = tenant.properties.organization || name;
  const role =
    tenant.properties.role ||
    tenant.properties.ehdsParticipantType ||
    "unknown";
  const status = deriveStatus(tenant);
  const contact = CONTACT_DB[name] || fallbackContact(org);

  return (
    <div
      className={`rounded-xl border transition-colors ${
        expanded
          ? "border-layer2/60 bg-(--surface)/80"
          : "border-(--border) bg-(--surface)/50 hover:border-gray-600"
      }`}
    >
      {/* Header */}
      <button
        className="w-full text-left flex items-center gap-4 p-4"
        onClick={() => setExpanded(!expanded)}
      >
        <Building2
          size={20}
          className="text-teal-800 dark:text-teal-300 shrink-0"
        />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-medium text-(--text-primary)">{name}</p>
            <StatusBadge
              status={status}
              title={
                tenant.failedReason ?? tenant.stalledReason ?? tenant.demoReason
              }
            />
          </div>
          <p className="text-xs text-(--text-secondary) mt-0.5">
            {org} · {role} ·{" "}
            {t("{n} profile(s)", {
              n: tenant.participantProfiles?.length || 0,
            })}
          </p>
        </div>
        {expanded ? (
          <ChevronDown size={16} className="text-(--text-secondary) shrink-0" />
        ) : (
          <ChevronRight
            size={16}
            className="text-(--text-secondary) shrink-0"
          />
        )}
      </button>

      {/* Expanded body */}
      {expanded && (
        <div className="px-5 pb-5 border-t border-(--border)/50 pt-4 space-y-5">
          {/* Contact columns */}
          <div className="grid sm:grid-cols-2 gap-5">
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-(--text-secondary) uppercase tracking-wide">
                {t("Organisation")}
              </h4>
              <p className="text-sm font-medium text-(--text-primary)">{org}</p>
              <div className="flex items-start gap-2 text-xs text-(--text-secondary)">
                <MapPin
                  size={12}
                  className="text-(--text-secondary) mt-0.5 shrink-0"
                />
                <span>{contact.address}</span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <Mail size={12} className="text-(--text-secondary) shrink-0" />
                <a
                  href={`mailto:${contact.email}`}
                  className="text-teal-800 dark:text-teal-300 hover:underline"
                >
                  {contact.email}
                </a>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <ExternalLink
                  size={12}
                  className="text-(--text-secondary) shrink-0"
                />
                <a
                  href={contact.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-teal-800 dark:text-teal-300 hover:underline"
                >
                  {contact.website.replace("https://", "")}
                </a>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-(--text-secondary) uppercase tracking-wide">
                {t("Data Compliance Officer")}
              </h4>
              <p className="text-sm font-medium text-(--text-primary)">
                {t(contact.dpoName)}
              </p>
              <div className="flex items-center gap-2 text-xs">
                <Mail size={12} className="text-(--text-secondary) shrink-0" />
                <a
                  href={`mailto:${contact.dpoEmail}`}
                  className="text-teal-800 dark:text-teal-300 hover:underline"
                >
                  {contact.dpoEmail}
                </a>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 italic">
                {t("GDPR Art. 37 / EHDS Art. 34 appointed contact")}
              </p>
            </div>
          </div>

          {/* Tenant ID */}
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {t("Tenant ID:")}{" "}
            <span className="font-mono text-(--text-secondary)">
              {tenant.id}
            </span>
          </p>

          {/* Onboarding progress */}
          <div>
            <h4 className="text-xs font-semibold text-(--text-secondary) uppercase tracking-wide mb-3">
              {t("Onboarding Progress")}
            </h4>
            {(tenant.failedReason ?? tenant.stalledReason) && (
              <p className="mb-3 text-xs text-(--text-secondary)">
                {tenant.failedReason ?? tenant.stalledReason}
              </p>
            )}
            <OnboardingSteps tenant={tenant} />
          </div>

          {onRemoved && (
            <RemoveParticipant tenant={tenant} onRemoved={onRemoved} />
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// EHDS requirements accordion (bottom of page)
// ---------------------------------------------------------------------------
function EhdsRequirements() {
  const t = useT("admin");
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-10 border border-(--border) rounded-xl overflow-hidden">
      <button
        className="w-full flex items-center gap-3 px-5 py-4 text-left hover:bg-(--surface-2)/40 transition-colors"
        onClick={() => setOpen(!open)}
      >
        <FileText
          size={18}
          className="text-teal-800 dark:text-teal-300 shrink-0"
        />
        <div className="flex-1">
          <p className="font-semibold text-sm">
            {t("EHDS & Contractual Requirements for Data Sharing")}
          </p>
          <p className="text-xs text-(--text-secondary)">
            {t(
              "Regulatory, NDA, and technical prerequisites before data exchange",
            )}
          </p>
        </div>
        {open ? (
          <ChevronDown size={16} className="text-(--text-secondary)" />
        ) : (
          <ChevronRight size={16} className="text-(--text-secondary)" />
        )}
      </button>

      {open && (
        <div className="border-t border-(--border) px-5 py-5 space-y-6">
          {REQUIREMENTS.map((section) => (
            <div key={section.category}>
              <h3 className="text-xs font-semibold text-(--text-secondary) uppercase tracking-wide mb-2">
                {t(section.category)}
              </h3>
              <ul className="space-y-1.5">
                {section.items.map((item, i) => (
                  <li
                    key={i}
                    className="flex items-start gap-2 text-xs text-(--text-primary)"
                  >
                    <span className="text-teal-800 dark:text-teal-300 mt-0.5 shrink-0">
                      •
                    </span>
                    <span>{t(item)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className="text-xs text-gray-500 dark:text-gray-400 italic pt-2 border-t border-(--border)">
            {t(
              "Note: In this demo environment all participants are pre-seeded. In production, onboarding triggers automated DID provisioning, credential issuance, and policy activation via the CFM orchestration agents.",
            )}
          </p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main page (inner — uses useSearchParams, must be wrapped in Suspense)
// ---------------------------------------------------------------------------
function OnboardingContent() {
  const t = useT("admin");
  const searchParams = useSearchParams();
  const highlightTenantId = searchParams.get("tenantId");
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<RegistrationStep>("form");
  const [error, setError] = useState<string | null>(null);
  // Set when the registration was recorded without being provisioned, so the
  // success screen can say so instead of promising a DID (issue #203).
  const [notProvisioned, setNotProvisioned] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState("");
  const [organization, setOrganization] = useState("");
  const [role, setRole] = useState("data-holder");

  // Only an EDC_ADMIN removes participants, and only one registered here
  // (registeredAt); the static build has nothing to remove.
  const demoPersona = useDemoPersona();
  const { session: tabSession } = useTabSession();
  const roles: string[] = IS_STATIC
    ? demoPersona
      ? [...demoPersona.roles]
      : []
    : tabSession?.roles ?? [];
  const canRemove = (tenant: Tenant) =>
    !IS_STATIC &&
    roles.includes("EDC_ADMIN") &&
    Boolean(tenant.properties.registeredAt);

  // quiet: refresh in place, without the loading state, for the polling below.
  const loadTenants = (quiet = false) => {
    if (!quiet) setLoading(true);
    fetchApi("/api/participants/me")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        setTenants(Array.isArray(d) ? d : d.tenants || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    loadTenants();
  }, []);

  // Provisioning finishes seconds after the form returns, and the list used to
  // be read only then: a registration that completed showed "Provisioning"
  // until the page was reloaded (2026-10-04). Re-read it while one is still
  // moving. A stalled one stops counting after PROVISIONING_STALL_MS, a failed
  // or active one at once, so this ends by itself.
  const stillProvisioning =
    !IS_STATIC && tenants.some((t) => deriveStatus(t) === "provisioning");
  useEffect(() => {
    if (!stillProvisioning) return;
    const id = setInterval(() => loadTenants(true), POLL_MS);
    return () => clearInterval(id);
  }, [stillProvisioning]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStep("submitting");
    setError(null);
    setNotProvisioned(null);

    try {
      const res = await fetchApi("/api/participants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName,
          organization,
          role,
          ehdsParticipantType: role,
        }),
      });

      if (!res.ok) {
        const err = await res.json();
        // detail first: "Failed to create participant" on its own told the user
        // nothing and read as though their input were at fault (issue #203).
        throw new Error(err.detail || err.error || t("Registration failed"));
      }

      const data = (await res.json()) as Record<string, unknown>;
      if (data.provisioned === false) {
        setNotProvisioned(
          (data.demoReason as string) ||
            t(
              "This deployment cannot provision a participant, so the registration was recorded for the demonstration only.",
            ),
        );
      }

      setStep("done");
      loadTenants();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Registration failed"));
      setStep("form");
    }
  };

  return (
    <div className="min-h-screen bg-(--bg)">
      <div className="max-w-4xl mx-auto px-6 py-10">
        <PageIntro
          title={t("Participant Onboarding")}
          icon={UserPlus}
          description={t(
            "Register your organisation as a participant in the European Health Data Space. Each participant receives a DID identity, Verifiable Credentials, and a dataspace profile to enable trusted data sharing.",
          )}
          nextStep={{ href: "/catalog", label: t("Explore Datasets") }}
          infoText={t(
            "After onboarding, your organisation can share or consume health data under EHDS Regulation (EU) 2025/327. The registration creates a participant context, a DID:web identity with its keys, and a membership credential.",
          )}
          docLink={{
            href: "/docs/user-guide",
            label: t("Read the User Guide"),
          }}
        />

        {/* Registered participants */}
        {loading ? (
          <div className="flex items-center gap-2 text-(--text-secondary) mb-8">
            <Loader2 size={16} className="animate-spin" />
            {t("Loading registered participants…")}
          </div>
        ) : tenants.length > 0 ? (
          <div className="mb-8">
            <h2 className="text-sm font-semibold text-(--text-secondary) uppercase tracking-wide mb-3">
              {t("Registered Participants")}
            </h2>
            <div className="grid gap-3">
              {tenants.map((t) => (
                <ParticipantCard
                  key={t.id}
                  tenant={t}
                  defaultExpanded={t.id === highlightTenantId}
                  onRemoved={canRemove(t) ? () => loadTenants(true) : undefined}
                />
              ))}
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-3">
              {t(
                "Click a participant card to expand contact details and onboarding status.",
              )}
            </p>
          </div>
        ) : null}

        {/* Registration form / success */}
        {step === "done" ? (
          <div className="flex flex-col items-center gap-4 py-12 text-center border border-(--border) rounded-xl">
            {notProvisioned ? (
              <Circle size={48} className="text-(--text-secondary)" />
            ) : (
              <CheckCircle2 size={48} className="text-(--role-user-text)" />
            )}
            <h2 className="text-xl font-semibold">
              {notProvisioned
                ? t("Registration Recorded")
                : t("Registration Submitted")}
            </h2>
            <p className="text-(--text-secondary) text-sm max-w-md">
              {notProvisioned ??
                // Not "is active": the context, DID and keys exist when the
                // request returns, the credential only once the issuer has
                // delivered it, which this page cannot promise (#203, ADR-078).
                t(
                  "The participant context, its DID and keys were created, and its MembershipCredential was requested from the issuer. The card shows the participant as active once the issuer has delivered it; if it does not arrive, the card says so.",
                )}
            </p>
            <button
              onClick={() => {
                setStep("form");
                setNotProvisioned(null);
                setDisplayName("");
                setOrganization("");
                setRole("data-holder");
              }}
              className="mt-2 px-4 py-2 border border-gray-600 text-(--text-primary) rounded-lg text-sm hover:border-gray-400"
            >
              {t("Register another participant")}
            </button>
          </div>
        ) : (
          <div className="border border-(--border) rounded-xl p-6">
            <div className="flex items-center gap-2 mb-6">
              <UserPlus
                size={20}
                className="text-teal-800 dark:text-teal-300"
              />
              <h2 className="font-semibold">
                {t("New Participant Registration")}
              </h2>
            </div>

            {error && (
              <div className="mb-4 p-3 rounded-sm bg-(--role-admin-bg) border border-(--role-admin-border) text-sm text-(--role-admin-text)">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label className="block text-sm text-(--text-secondary) mb-1">
                  {t("Display Name")}
                </label>
                <input
                  aria-label={t("Display Name")}
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder={t("e.g. {example}", {
                    example: "University Hospital Berlin",
                  })}
                  className="w-full px-3 py-2 bg-(--surface-2) border border-gray-600 rounded-sm text-sm outline-hidden focus:border-layer2"
                />
              </div>

              <div>
                <label className="block text-sm text-(--text-secondary) mb-1">
                  {t("Organisation")}
                </label>
                <input
                  aria-label={t("Organisation")}
                  type="text"
                  required
                  value={organization}
                  onChange={(e) => setOrganization(e.target.value)}
                  placeholder={t("e.g. {example}", {
                    example: "AlphaKlinik Berlin University Hospital",
                  })}
                  className="w-full px-3 py-2 bg-(--surface-2) border border-gray-600 rounded-sm text-sm outline-hidden focus:border-layer2"
                />
              </div>

              <div>
                <label className="block text-sm text-(--text-secondary) mb-2">
                  {t("EHDS Role")}
                </label>
                <div className="grid gap-2">
                  {EHDS_ROLES.map((r) => (
                    <label
                      key={r.value}
                      className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                        role === r.value
                          ? "border-layer2 bg-layer2/10"
                          : "border-(--border) hover:border-gray-500"
                      }`}
                    >
                      <input
                        type="radio"
                        name="role"
                        value={r.value}
                        checked={role === r.value}
                        onChange={() => setRole(r.value)}
                        className="mt-1"
                      />
                      <div>
                        <span className="font-medium text-sm">
                          {t(r.label)}
                        </span>
                        <p className="text-xs text-(--text-secondary) mt-0.5">
                          {t(r.desc)}
                        </p>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={step === "submitting"}
                className="flex items-center gap-2 px-5 py-2.5 bg-(--accent) text-white dark:text-gray-900 rounded-lg text-sm font-medium hover:bg-(--accent-hover) disabled:opacity-50"
              >
                {step === "submitting" ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    {t("Registering…")}
                  </>
                ) : (
                  <>
                    <ShieldCheck size={16} />
                    {t("Register Participant")}
                  </>
                )}
              </button>
            </form>
          </div>
        )}

        {/* EHDS + NDA requirements accordion */}
        <EhdsRequirements />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Default export — wraps content in Suspense (required for useSearchParams)
// ---------------------------------------------------------------------------
export default function OnboardingPage() {
  return (
    <Suspense fallback={null}>
      <OnboardingContent />
    </Suspense>
  );
}
