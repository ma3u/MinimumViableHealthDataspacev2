/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Metadata } from "next";
import OfflineNotice from "@/components/OfflineNotice";

export const metadata: Metadata = {
  title: { absolute: "Live demo offline | European Health Data Space" },
  robots: { index: false },
};

/**
 * Shown for every page while the live stack is stopped (ADR-053). The
 * middleware rewrites to this route and keeps the visitor's URL, so the
 * notice can link the very page they asked for on the static site.
 */
export default function OfflinePage() {
  return <OfflineNotice />;
}
