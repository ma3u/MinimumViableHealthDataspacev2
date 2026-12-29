/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

package eu.mvhd.edc.controlplane.tck;

import org.eclipse.edc.spi.EdcException;
import org.eclipse.edc.spi.entity.PendingGuard;
import org.eclipse.edc.spi.entity.StatefulEntity;
import org.eclipse.edc.spi.monitor.Monitor;
import org.eclipse.edc.spi.persistence.StateEntityStore;
import org.eclipse.edc.tasks.tck.dsp.recorder.Step;
import org.eclipse.edc.transaction.spi.TransactionContext;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.function.Function;

import static java.util.concurrent.TimeUnit.MILLISECONDS;

/**
 * Holds a negotiation or transfer back and takes the step the DSP TCK expects
 * next, half a second later, as EDC's DelayedActionGuard does.
 * <p>
 * The difference: the step's task and the new state are saved in one
 * transaction. EDC's guard uses two. A subscriber that read the task between
 * them found the old state, dropped the task ("is in state 'REQUESTED',
 * expected 'OFFERING'"), and that test timed out (#1578).
 */
class StepGuard<T extends StatefulEntity<T>> implements PendingGuard<T> {

    private static final long DELAY_MILLIS = 500;

    private final Function<T, Step<T>> nextStep;
    private final StateEntityStore<T> store;
    private final TransactionContext transactionContext;
    private final Monitor monitor;
    private final ScheduledExecutorService executor = Executors.newSingleThreadScheduledExecutor();

    StepGuard(Function<T, Step<T>> nextStep, StateEntityStore<T> store, TransactionContext transactionContext, Monitor monitor) {
        this.nextStep = nextStep;
        this.store = store;
        this.transactionContext = transactionContext;
        this.monitor = monitor;
    }

    @Override
    public boolean test(T entity) {
        var step = nextStep.apply(entity);
        if (step instanceof Step.InterceptStep<T> intercept) {
            executor.schedule(() -> take(intercept, entity), DELAY_MILLIS, MILLISECONDS);
            return true;
        }
        return step instanceof Step.SkipStep;
    }

    void take(Step.InterceptStep<T> step, T entity) {
        try {
            transactionContext.execute(() -> {
                step.accept(entity);
                entity.setPending(false);
                store.save(entity).orElseThrow(f -> new EdcException("not saved: " + f.getFailureDetail()));
            });
        } catch (Exception e) {
            monitor.severe("The TCK's next step for %s failed".formatted(entity.getId()), e);
        }
    }

    void stop() {
        executor.shutdownNow();
    }
}
