/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { signIn } from "next-auth/react";

/**
 * Sign in to the hub as a user the person has picked.
 *
 * login_hint alone is not enough: while Keycloak's own session is alive it
 * ignores the hint and signs that session's user in again. prompt=login makes
 * it show who is signing in, with "Change user" beside the name.
 */
export function signInAs(username: string, callbackUrl: string) {
  return signIn(
    "keycloak",
    { callbackUrl },
    { login_hint: username, prompt: "login" },
  );
}
