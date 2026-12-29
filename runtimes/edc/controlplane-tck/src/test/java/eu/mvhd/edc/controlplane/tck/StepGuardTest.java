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

import org.eclipse.edc.spi.entity.StatefulEntity;
import org.eclipse.edc.spi.monitor.Monitor;
import org.eclipse.edc.spi.persistence.StateEntityStore;
import org.eclipse.edc.spi.result.StoreResult;
import org.eclipse.edc.tasks.tck.dsp.recorder.Step;
import org.eclipse.edc.transaction.spi.NoopTransactionContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** The step and the state it leads to are saved together, or not at all. */
class StepGuardTest {

    private final List<String> log = new ArrayList<>();
    private final Monitor monitor = new Monitor() {
        @Override
        public void severe(Supplier<String> supplier, Throwable... errors) {
            log.add("severe");
        }

        @Override
        public void severe(String message, Throwable... errors) {
            log.add("severe");
        }
    };
    private StoreResult<Void> saved = StoreResult.success();
    private Step<Entity> next = new Step.ContinueStep<>();
    private final StepGuard<Entity> guard = new StepGuard<>(e -> next, store(), new Transactions(), monitor);

    @AfterEach
    void stop() {
        guard.stop();
    }

    @Test
    void takesTheStepAndSavesTheStateInOneTransaction() {
        guard.take(step(), entity());

        assertEquals(List.of("begin", "step", "save pending=false", "commit"), log);
    }

    @Test
    void rollsTheStepBackWhenTheStateIsNotSaved() {
        saved = StoreResult.alreadyLeased("held by another");

        guard.take(step(), entity());

        assertEquals(List.of("begin", "step", "save pending=false", "rollback", "severe"), log);
    }

    @Test
    void holdsBackOnlyWhatTheTestAsksFor() {
        assertFalse(guard.test(entity()));
        next = new Step.SkipStep<>();
        assertTrue(guard.test(entity()));
        next = step();
        assertTrue(guard.test(entity()));
    }

    private Step.InterceptStep<Entity> step() {
        return new Step.InterceptStep<>(e -> log.add("step"));
    }

    private static Entity entity() {
        var entity = new Entity();
        entity.setPending(true);
        return entity;
    }

    @SuppressWarnings("unchecked")
    private StateEntityStore<Entity> store() {
        return (StateEntityStore<Entity>) Proxy.newProxyInstance(getClass().getClassLoader(),
                new Class<?>[]{StateEntityStore.class}, (proxy, method, args) -> {
                    log.add(method.getName() + " pending=" + ((Entity) args[0]).isPending());
                    return saved;
                });
    }

    private class Transactions extends NoopTransactionContext {
        @Override
        public void execute(TransactionBlock block) {
            log.add("begin");
            try {
                block.execute();
                log.add("commit");
            } catch (RuntimeException e) {
                log.add("rollback");
                throw e;
            }
        }
    }

    private static class Entity extends StatefulEntity<Entity> {
        @Override
        public Entity copy() {
            return this;
        }

        @Override
        public String stateAsString() {
            return "";
        }
    }
}
