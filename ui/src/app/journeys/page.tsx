/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { JourneysFullscreen } from "@/components/JourneysFullscreen";

export const metadata = {
  title: "The two journeys",
  description:
    "The person's journey with Klarbefund and the researcher's journey through the EHDS, full screen and step by step: what each step does, its status, the articles of Regulation (EU) 2025/327, the demo user to sign in as, and the step on the static demo and the live app.",
};

export default function JourneysPage() {
  return <JourneysFullscreen />;
}
