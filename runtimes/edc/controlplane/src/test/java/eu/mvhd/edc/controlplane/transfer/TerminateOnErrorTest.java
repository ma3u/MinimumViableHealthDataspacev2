/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

package eu.mvhd.edc.controlplane.transfer;

import org.eclipse.edc.connector.controlplane.services.spi.transferprocess.TransferProcessService;
import org.eclipse.edc.connector.controlplane.transfer.spi.event.TransferProcessDataFlowErrored;
import org.eclipse.edc.connector.controlplane.transfer.spi.event.TransferProcessEvent;
import org.eclipse.edc.connector.controlplane.transfer.spi.event.TransferProcessTerminated;
import org.eclipse.edc.connector.controlplane.transfer.spi.types.command.TerminateTransferCommand;
import org.eclipse.edc.spi.event.EventEnvelope;
import org.eclipse.edc.spi.monitor.Monitor;
import org.eclipse.edc.spi.result.ServiceResult;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** A push the holder refused ends TERMINATED with the reason (ADR-095), not STARTED for good. */
class TerminateOnErrorTest {

    private final List<TerminateTransferCommand> terminated = new ArrayList<>();
    private final List<String> warnings = new ArrayList<>();
    private ServiceResult<Void> answer = ServiceResult.success();

    private final Monitor monitor = new Monitor() {
        @Override
        public void warning(Supplier<String> supplier, Throwable... errors) {
            warnings.add(supplier.get());
        }

        @Override
        public void warning(String message, Throwable... errors) {
            warnings.add(message);
        }
    };

    /** Only terminate() is called; anything else fails the test. */
    private final TransferProcessService service = (TransferProcessService) Proxy.newProxyInstance(
            getClass().getClassLoader(), new Class<?>[]{TransferProcessService.class}, (proxy, method, args) -> {
                if (!"terminate".equals(method.getName())) {
                    throw new AssertionError("unexpected call: " + method.getName());
                }
                terminated.add((TerminateTransferCommand) args[0]);
                return answer;
            });

    private final TerminateOnError subscriber = new TerminateOnError(service, monitor);

    private static <E extends TransferProcessEvent, B extends TransferProcessEvent.Builder<E, B>> EventEnvelope<E> envelope(B builder) {
        var event = builder.transferProcessId("tp-1").assetId("dataset:1").contractId("agreement-1").type("PROVIDER").build();
        return EventEnvelope.Builder.<E>newInstance().at(1).payload(event).build();
    }

    @Test
    void anErroredDataFlowTerminatesItsTransferWithTheReason() {
        subscriber.on(envelope(TransferProcessDataFlowErrored.Builder.newInstance().error("no data permit in force")));

        assertEquals(1, terminated.size());
        assertEquals("tp-1", terminated.get(0).getEntityId());
        assertEquals("no data permit in force", terminated.get(0).getReason());
        assertEquals(List.of(), warnings);
    }

    @Test
    void anErrorWithoutAReasonStillTerminates() {
        subscriber.on(envelope(TransferProcessDataFlowErrored.Builder.newInstance()));

        assertEquals("the data plane reported an error", terminated.get(0).getReason());
    }

    @Test
    void aTransferThatCannotBeTerminatedIsLogged() {
        answer = ServiceResult.conflict("already terminated");

        subscriber.on(envelope(TransferProcessDataFlowErrored.Builder.newInstance().error("late")));

        assertEquals(1, warnings.size());
        assertTrue(warnings.get(0).contains("tp-1") && warnings.get(0).contains("already terminated"));
    }

    @Test
    void anotherEventTerminatesNothing() {
        subscriber.on(envelope(TransferProcessTerminated.Builder.newInstance()));

        assertEquals(List.of(), terminated);
    }
}
