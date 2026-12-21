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

import { useCallback, useEffect, useState } from "react";
import { Smartphone, QrCode, ShieldCheck, Unplug } from "lucide-react";
import { fetchApi } from "@/lib/api";
import { IS_STATIC } from "@/lib/static-export";
import { T, useT } from "@/lib/i18n/translate";
import { useLanguage } from "@/lib/use-language";
import type { CatalogLanguage } from "@/lib/metadata-language";

/**
 * "Connect the Klarbefund app": the patient screen's half of #473 (ADR-049).
 *
 * The patient asks for a QR code, scans it with Klarbefund, and approves on
 * Keycloak's own consent page in this browser. The phone fetches its token
 * from Keycloak directly; this card only learns that it worked when the phone
 * registers, and then lists it with Disconnect.
 *
 * On a phone the QR code is useless, so the same link is offered as "Open in
 * Klarbefund". In the static GitHub Pages build there is no Keycloak to ask,
 * so the card says where connecting works instead.
 *
 * `#connect-app` is where a new wallet account lands when its owner chose to
 * connect the app next (`CONNECT_APP_PATH`, ADR-067).
 */

interface Device {
  deviceId: string;
  deviceName: string;
  connectedAt: string;
  lastSeenAt: string | null;
}

interface PairingStart {
  pairingId: string;
  appLink: string;
  qrDataUri: string;
  userCode: string;
  verificationUri: string;
  expiresAt: string;
}

type Phase =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "showing"; pairing: PairingStart }
  | { kind: "connected"; deviceName: string }
  | { kind: "expired" }
  | { kind: "error"; message: string };

function formatDate(iso: string | null, lang: CatalogLanguage): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(lang === "en" ? "en-GB" : lang, {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

/** The app's own menu path, as Klarbefund labels it. */
const APP_MENU = "More, Connect to EHDS";

/** The card's anchor, `CONNECT_APP_PATH` in `lib/use-wallet-sign-in.ts`. */
const CARD_ID = "connect-app";

export default function ConnectAppCard() {
  const t = useT("patient");
  const lang = useLanguage();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [devices, setDevices] = useState<Device[]>([]);
  const [secondsLeft, setSecondsLeft] = useState(0);

  const loadDevices = useCallback(() => {
    fetchApi("/api/patient/app-devices")
      .then((r) => (r.ok ? r.json() : { devices: [] }))
      .then((d) => setDevices(d.devices ?? []))
      .catch(() => setDevices([]));
  }, []);

  useEffect(loadDevices, [loadDevices]);

  // Arriving at #connect-app, from the register dialog: show the card.
  useEffect(() => {
    if (window.location.hash !== `#${CARD_ID}`) return;
    document.getElementById(CARD_ID)?.scrollIntoView({ block: "start" });
  }, []);

  // While the QR code shows: count down, and ask whether the phone arrived.
  useEffect(() => {
    if (phase.kind !== "showing") return;
    const { pairing } = phase;
    const expires = new Date(pairing.expiresAt).getTime();
    const tick = setInterval(() => {
      setSecondsLeft(Math.max(0, Math.round((expires - Date.now()) / 1000)));
    }, 1000);
    const poll = setInterval(async () => {
      try {
        const r = await fetch(`/api/patient/app-pairing/${pairing.pairingId}`);
        if (!r.ok) return;
        const s = (await r.json()) as { status: string; deviceName?: string };
        if (s.status === "connected") {
          setPhase({ kind: "connected", deviceName: s.deviceName ?? "iPhone" });
          loadDevices();
        } else if (s.status === "expired") {
          setPhase({ kind: "expired" });
        }
      } catch {
        // a missed poll is retried on the next tick
      }
    }, 3000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [phase, loadDevices]);

  async function start() {
    setPhase({ kind: "starting" });
    try {
      const r = await fetch("/api/patient/app-pairing", { method: "POST" });
      const body = await r.json();
      if (!r.ok) {
        setPhase({ kind: "error", message: body.error ?? `HTTP ${r.status}` });
        return;
      }
      const pairing = body as PairingStart;
      setSecondsLeft(
        Math.round((new Date(pairing.expiresAt).getTime() - Date.now()) / 1000),
      );
      setPhase({ kind: "showing", pairing });
    } catch {
      setPhase({ kind: "error", message: t("The hub could not be reached") });
    }
  }

  async function disconnect(deviceId: string) {
    const r = await fetch(`/api/patient/app-devices/${deviceId}`, {
      method: "DELETE",
    });
    if (r.ok || r.status === 404) loadDevices();
  }

  // A connected patient sees their phones first, and the QR code only on
  // request: it pairs a further phone, not the one already connected.
  const connected = devices.length > 0;

  return (
    <section
      id={CARD_ID}
      className="mb-6 rounded-lg border border-(--border) bg-(--surface) p-4 scroll-mt-24"
      data-testid="connect-app-card"
      aria-labelledby="connect-app-heading"
    >
      <h2
        id="connect-app-heading"
        className="text-lg font-semibold flex items-center gap-2 mb-1"
      >
        <Smartphone size={18} className="text-(--accent)" aria-hidden />
        {connected
          ? t("Klarbefund is connected")
          : t("Connect the Klarbefund app")}
      </h2>
      {connected ? (
        <p className="text-sm text-(--text-secondary) mb-3">
          {t(
            "Your iPhone reads your record here and sends the values you allowed in the app. Nothing to scan: a QR code is needed only to connect another phone.",
          )}
        </p>
      ) : (
        <p className="text-sm text-(--text-secondary) mb-3">
          <T area="patient" vars={{ menu: APP_MENU }} tags={{ b: <strong /> }}>
            {
              "Klarbefund turns your paper lab reports into structured values on your iPhone. Connected, it can read your record here. In the app, choose <b>{menu}</b> and scan the code."
            }
          </T>
        </p>
      )}

      {devices.length > 0 && (
        <div className="mb-3" data-testid="connected-devices">
          <h3 className="text-sm font-semibold mb-2">
            {t("Connected phones")}
          </h3>
          <ul className="space-y-2">
            {devices.map((d) => (
              <li
                key={d.deviceId}
                className="flex items-center justify-between gap-3 rounded border border-(--border) px-3 py-2 text-sm"
              >
                <span>
                  <strong>{d.deviceName}</strong>
                  <span className="block text-xs text-(--text-secondary)">
                    {d.lastSeenAt
                      ? t("Connected {date}, last seen {seen}", {
                          date: formatDate(d.connectedAt, lang),
                          seen: formatDate(d.lastSeenAt, lang),
                        })
                      : t("Connected {date}", {
                          date: formatDate(d.connectedAt, lang),
                        })}
                  </span>
                </span>
                {!IS_STATIC && (
                  <button
                    type="button"
                    onClick={() => disconnect(d.deviceId)}
                    className="inline-flex items-center gap-1 rounded border border-(--border) px-2 py-1 text-xs hover:bg-(--surface-2)"
                    aria-label={t("Disconnect {device}", {
                      device: d.deviceName,
                    })}
                  >
                    <Unplug size={14} aria-hidden /> {t("Disconnect")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {IS_STATIC ? (
        <p className="text-sm" data-testid="connect-app-static">
          {t("Connecting needs the live demo, where you sign in as a patient:")}{" "}
          <a
            className="underline text-(--accent)"
            href="https://ehds.mabu.red/patient/profile"
          >
            ehds.mabu.red/patient/profile
          </a>
          .
        </p>
      ) : (
        <PairingPanel
          phase={phase}
          secondsLeft={secondsLeft}
          onStart={start}
          onReset={() => setPhase({ kind: "idle" })}
          another={connected}
        />
      )}
    </section>
  );
}

function PairingPanel({
  phase,
  secondsLeft,
  onStart,
  onReset,
  another = false,
}: {
  phase: Phase;
  secondsLeft: number;
  onStart: () => void;
  onReset: () => void;
  /** A phone is connected already: offer the code for another one, quietly. */
  another?: boolean;
}) {
  const t = useT("patient");
  switch (phase.kind) {
    case "idle":
    case "starting":
      return (
        <button
          type="button"
          onClick={onStart}
          disabled={phase.kind === "starting"}
          className={
            another
              ? "inline-flex items-center gap-2 rounded border border-(--border) px-3 py-1.5 text-sm hover:bg-(--surface-2) disabled:opacity-60"
              : "inline-flex items-center gap-2 rounded bg-(--accent) px-3 py-2 text-sm font-medium text-white dark:text-gray-900 disabled:opacity-60"
          }
          data-testid="connect-app-start"
        >
          <QrCode size={16} aria-hidden />
          {phase.kind === "starting"
            ? t("Preparing...")
            : another
              ? t("Connect another phone")
              : t("Show QR code")}
        </button>
      );
    case "showing": {
      const { pairing } = phase;
      return (
        <div className="grid gap-4 sm:grid-cols-[auto_1fr] items-start">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={pairing.qrDataUri}
            alt={t("QR code that connects the Klarbefund app to your record")}
            width={220}
            height={220}
            className="rounded bg-white p-2"
            data-testid="connect-app-qr"
          />
          <div className="text-sm space-y-2">
            <ol className="list-decimal pl-5 space-y-1">
              <li>{t("Scan the code with Klarbefund.")}</li>
              <li>
                <T
                  area="patient"
                  vars={{ code: pairing.userCode }}
                  tags={{
                    a: (
                      <a
                        href={pairing.verificationUri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline text-(--accent)"
                        data-testid="connect-app-approve"
                      />
                    ),
                    b: <strong />,
                  }}
                >
                  {
                    "<a>Approve on this computer</a>, and check the code reads <b>{code}</b>."
                  }
                </T>
              </li>
            </ol>
            <p>
              {t("On this phone instead?")}{" "}
              <a
                href={pairing.appLink}
                className="underline text-(--accent)"
                data-testid="connect-app-open"
              >
                {t("Open in Klarbefund")}
              </a>
            </p>
            <p className="text-xs text-(--text-secondary)" aria-live="polite">
              {t(
                "The code works for {n} more seconds, once. Scan it only with your own phone: whoever holds it when you approve gets read access to your record.",
                { n: secondsLeft },
              )}
            </p>
          </div>
        </div>
      );
    }
    case "connected":
      return (
        <p
          className="text-sm flex items-center gap-2"
          data-testid="connect-app-connected"
        >
          <ShieldCheck size={16} className="text-(--accent)" aria-hidden />
          {t("{device} is connected.", { device: phase.deviceName })}
        </p>
      );
    case "expired":
      return (
        <p className="text-sm">
          {t("The code expired before a phone connected.")}{" "}
          <button type="button" className="underline" onClick={onReset}>
            {t("Show a new one")}
          </button>
        </p>
      );
    case "error":
      return (
        <p className="text-sm" role="alert">
          {t("Connecting failed: {message}.", { message: phase.message })}{" "}
          <button type="button" className="underline" onClick={onReset}>
            {t("Try again")}
          </button>
        </p>
      );
  }
}
