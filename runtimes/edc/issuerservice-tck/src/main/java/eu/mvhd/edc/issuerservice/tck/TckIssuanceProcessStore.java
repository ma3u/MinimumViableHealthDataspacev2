/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

package eu.mvhd.edc.issuerservice.tck;

import org.eclipse.edc.issuerservice.defaults.store.InMemoryIssuanceProcessStore;
import org.eclipse.edc.issuerservice.spi.issuance.model.IssuanceProcess;
import org.eclipse.edc.spi.query.Criterion;
import org.eclipse.edc.spi.query.CriterionOperatorRegistry;
import org.eclipse.edc.spi.query.QuerySpec;
import org.eclipse.edc.spi.result.StoreResult;

import java.time.Clock;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * IssuerService's in-memory issuance store, for a TCK that sends the same
 * holderPid in every test of a run (#971).
 *
 * <p>The store refuses a new process whose holderPid another process holds.
 * IdentityHub's own issuer TCK test therefore deletes the earlier processes
 * when a request arrives. But the store does not delete a process the state
 * machine has leased at that moment ({@code alreadyLeased}), so the earlier
 * process stays and the request is answered 409: on CI in one of 41 tests
 * (run 46183013919), locally once in three runs in 14. Here the lease is
 * broken first, so the delete happens, and a retired process stays retired:
 * the state machine's later save of it is dropped.
 */
public class TckIssuanceProcessStore extends InMemoryIssuanceProcessStore {

    private final Set<String> retired = ConcurrentHashMap.newKeySet();

    public TckIssuanceProcessStore(Clock clock, CriterionOperatorRegistry criterionOperatorRegistry) {
        super(clock, criterionOperatorRegistry);
    }

    /** Deletes every process of the participant context that holds this holderPid. */
    public synchronized void retireHolderPid(String participantContextId, String holderPid) {
        var query = QuerySpec.Builder.newInstance()
                .filter(new Criterion("participantContextId", "=", participantContextId))
                .filter(new Criterion("holderPid", "=", holderPid))
                .build();
        query(query).toList().forEach(process -> {
            retired.add(process.getId());
            breakLease(process);
            delete(process.getId());
        });
    }

    @Override
    public synchronized StoreResult<Void> save(IssuanceProcess process) {
        if (retired.contains(process.getId())) {
            return StoreResult.success();
        }
        return super.save(process);
    }
}
