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
import org.eclipse.edc.connector.controlplane.transfer.spi.types.command.TerminateTransferCommand;
import org.eclipse.edc.spi.event.Event;
import org.eclipse.edc.spi.event.EventEnvelope;
import org.eclipse.edc.spi.event.EventSubscriber;
import org.eclipse.edc.spi.monitor.Monitor;

/** Terminates the transfer an errored data flow belongs to, with the data plane's reason. */
class TerminateOnError implements EventSubscriber {

    private final TransferProcessService transferProcessService;
    private final Monitor monitor;

    TerminateOnError(TransferProcessService transferProcessService, Monitor monitor) {
        this.transferProcessService = transferProcessService;
        this.monitor = monitor;
    }

    @Override
    public <E extends Event> void on(EventEnvelope<E> envelope) {
        if (!(envelope.getPayload() instanceof TransferProcessDataFlowErrored errored)) {
            return;
        }
        var id = errored.getTransferProcessId();
        var error = errored.getError();
        var reason = error == null || error.isBlank() ? "the data plane reported an error" : error;
        // both sides' data planes can report the same failure: the second
        // finds the transfer terminated already, which is logged and no more
        transferProcessService.terminate(new TerminateTransferCommand(id, reason))
                .onSuccess(v -> monitor.info("transfer %s is terminated: %s".formatted(id, reason)))
                .onFailure(f -> monitor.warning("transfer %s was not terminated after '%s': %s"
                        .formatted(id, reason, f.getFailureDetail())));
    }
}
