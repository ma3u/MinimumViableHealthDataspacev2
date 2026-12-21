/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

package eu.mvhd.dataplane;

/** Decides whether a signaling request comes from the control plane. */
public interface SignalingAuth {

    void check(String authorizationHeader) throws Refused;

    /** The request is not let in; the message says why, without the token. */
    final class Refused extends Exception {
        public Refused(String message) {
            super(message);
        }
    }
}
