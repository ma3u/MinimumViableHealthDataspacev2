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

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

function Redirector() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tenantId = searchParams.get("tenantId");

  useEffect(() => {
    // Status is now shown inline on the onboarding page.
    // Redirect there, preserving tenantId for scroll/expand context.
    router.replace("/onboarding" + (tenantId ? "?tenantId=" + tenantId : ""));
  }, [router, tenantId]);

  return null;
}

export default function OnboardingStatusRedirect() {
  return (
    <Suspense fallback={null}>
      <Redirector />
    </Suspense>
  );
}
