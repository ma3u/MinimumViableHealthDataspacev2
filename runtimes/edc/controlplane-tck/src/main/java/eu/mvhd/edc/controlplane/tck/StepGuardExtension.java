/*
 *  Adapted from TckGuardExtension in eclipse-edc/Connector
 *  (system-tests/tck/tasks-tck-extension, v1.0.0), Apache License 2.0,
 *  Copyright (c) 2026 Metaform Systems, Inc.
 */
package eu.mvhd.edc.controlplane.tck;

import org.eclipse.edc.connector.controlplane.contract.spi.event.contractnegotiation.ContractNegotiationEvent;
import org.eclipse.edc.connector.controlplane.contract.spi.negotiation.ContractNegotiationPendingGuard;
import org.eclipse.edc.connector.controlplane.contract.spi.negotiation.store.ContractNegotiationStore;
import org.eclipse.edc.connector.controlplane.contract.spi.types.negotiation.ContractNegotiation;
import org.eclipse.edc.connector.controlplane.transfer.spi.TransferProcessPendingGuard;
import org.eclipse.edc.connector.controlplane.transfer.spi.event.TransferProcessEvent;
import org.eclipse.edc.connector.controlplane.transfer.spi.store.TransferProcessStore;
import org.eclipse.edc.connector.controlplane.transfer.spi.types.TransferProcess;
import org.eclipse.edc.controlplane.tasks.TaskService;
import org.eclipse.edc.runtime.metamodel.annotation.Inject;
import org.eclipse.edc.runtime.metamodel.annotation.Provider;
import org.eclipse.edc.spi.event.EventRouter;
import org.eclipse.edc.spi.monitor.Monitor;
import org.eclipse.edc.spi.system.ServiceExtension;
import org.eclipse.edc.tasks.tck.dsp.guard.ContractNegotiationGuardTask;
import org.eclipse.edc.tasks.tck.dsp.guard.GuardAssembly;
import org.eclipse.edc.tasks.tck.dsp.guard.StatefulEntityTriggerSubscriber;
import org.eclipse.edc.tasks.tck.dsp.guard.TransferProcessGuardTask;
import org.eclipse.edc.transaction.spi.TransactionContext;

import java.time.Clock;

/**
 * EDC's TckGuardExtension with {@link StepGuard} in place of its
 * DelayedActionGuard. The steps and triggers per test are EDC's own.
 * build.gradle.kts leaves EDC's extension out of the launcher.
 */
public class StepGuardExtension implements ServiceExtension {

    private static final int TRIGGER_DELAY_MILLIS = 100;

    @Inject
    private ContractNegotiationStore contractNegotiationStore;
    @Inject
    private TransferProcessStore transferProcessStore;
    @Inject
    private TransactionContext transactionContext;
    @Inject
    private EventRouter router;
    @Inject
    private Monitor monitor;
    @Inject
    private TaskService taskService;
    @Inject
    private Clock clock;

    private StepGuard<ContractNegotiation> negotiationGuard;
    private StepGuard<TransferProcess> transferGuard;

    @Override
    public String name() {
        return "DSP TCK Step Guard";
    }

    @Provider
    public ContractNegotiationPendingGuard negotiationGuard() {
        var tasks = new ContractNegotiationGuardTask(taskService, clock);
        var triggers = new StatefulEntityTriggerSubscriber<>(monitor.withPrefix("TckContractNegotiationTrigger"),
                contractNegotiationStore, transactionContext, ContractNegotiationEvent.class,
                ContractNegotiationEvent::getContractNegotiationId, TRIGGER_DELAY_MILLIS);
        GuardAssembly.createNegotiationTriggers(tasks).forEach(triggers::register);
        router.register(ContractNegotiationEvent.class, triggers);

        var recorder = GuardAssembly.createNegotiationRecorder(tasks);
        negotiationGuard = new StepGuard<>(cn -> recorder.nextStep(cn.getContractOffers().get(0).getAssetId()),
                contractNegotiationStore, transactionContext, monitor);
        return negotiationGuard::test;
    }

    @Provider
    public TransferProcessPendingGuard transferProcessPendingGuard() {
        var tasks = new TransferProcessGuardTask(taskService, clock);
        var triggers = new StatefulEntityTriggerSubscriber<>(monitor.withPrefix("TckTransferProcessTrigger"),
                transferProcessStore, transactionContext, TransferProcessEvent.class,
                TransferProcessEvent::getTransferProcessId, TRIGGER_DELAY_MILLIS);
        GuardAssembly.createTransferProcessTriggers(tasks).forEach(triggers::register);
        router.register(TransferProcessEvent.class, triggers);

        var recorder = GuardAssembly.createTransferProcessRecorder(tasks);
        transferGuard = new StepGuard<>(tp -> recorder.nextStep(tp.getContractId()),
                transferProcessStore, transactionContext, monitor);
        return transferGuard::test;
    }

    @Override
    public void shutdown() {
        if (negotiationGuard != null) {
            negotiationGuard.stop();
        }
        if (transferGuard != null) {
            transferGuard.stop();
        }
    }
}
