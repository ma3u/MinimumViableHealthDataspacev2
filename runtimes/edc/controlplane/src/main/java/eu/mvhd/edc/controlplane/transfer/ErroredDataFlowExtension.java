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
import org.eclipse.edc.runtime.metamodel.annotation.Extension;
import org.eclipse.edc.runtime.metamodel.annotation.Inject;
import org.eclipse.edc.spi.event.EventRouter;
import org.eclipse.edc.spi.system.ServiceExtension;
import org.eclipse.edc.spi.system.ServiceExtensionContext;

/**
 * Ends a transfer whose data plane reported a non-recoverable error, with the
 * data plane's reason (ADR-095 decisions 4 and 5).
 * <p>
 * EDC does not: an errored data flow raises an event and changes no state,
 * because the Data Plane Signaling specification leaves the recovery to the
 * operator (eclipse-edc/Connector#6198). A push the holder refused, for
 * example without a data permit, stayed STARTED on both sides for good
 * (docs/gotchas.md, 2026-12-27).
 */
@Extension(ErroredDataFlowExtension.NAME)
public class ErroredDataFlowExtension implements ServiceExtension {

    public static final String NAME = "Errored Data Flow Terminates Transfer";

    @Inject
    private EventRouter eventRouter;

    @Inject
    private TransferProcessService transferProcessService;

    @Override
    public String name() {
        return NAME;
    }

    @Override
    public void initialize(ServiceExtensionContext context) {
        // asynchronous: the data plane's callback is answered first, and the
        // termination has a transaction of its own
        eventRouter.register(TransferProcessDataFlowErrored.class,
                new TerminateOnError(transferProcessService, context.getMonitor().withPrefix(NAME)));
    }
}
