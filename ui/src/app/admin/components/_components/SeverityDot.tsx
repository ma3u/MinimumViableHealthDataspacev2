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

import { SEVERITY_STYLES } from "./constants";
import type { Severity } from "./types";
import { useT } from "@/lib/i18n/translate";

export function SeverityDot({ severity }: { severity: Severity }) {
  const t = useT("admin");
  return (
    <span
      className={`w-2.5 h-2.5 rounded-full inline-block ${SEVERITY_STYLES[severity].dot}`}
      title={t(severity)}
    />
  );
}
