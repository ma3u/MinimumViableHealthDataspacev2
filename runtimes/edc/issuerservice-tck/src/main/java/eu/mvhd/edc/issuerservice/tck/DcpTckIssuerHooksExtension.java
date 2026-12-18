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

import org.eclipse.edc.iam.did.spi.document.Service;
import org.eclipse.edc.iam.verifiablecredentials.spi.model.CredentialFormat;
import org.eclipse.edc.identityhub.spi.participantcontext.IdentityHubParticipantContextService;
import org.eclipse.edc.identityhub.spi.participantcontext.model.KeyDescriptor;
import org.eclipse.edc.identityhub.spi.participantcontext.model.KeyPairUsage;
import org.eclipse.edc.identityhub.spi.participantcontext.model.ParticipantManifest;
import org.eclipse.edc.issuerservice.spi.holder.model.Holder;
import org.eclipse.edc.issuerservice.spi.holder.store.HolderStore;
import org.eclipse.edc.issuerservice.spi.issuance.attestation.AttestationDefinitionService;
import org.eclipse.edc.issuerservice.spi.issuance.attestation.AttestationDefinitionValidatorRegistry;
import org.eclipse.edc.issuerservice.spi.issuance.attestation.AttestationSourceFactoryRegistry;
import org.eclipse.edc.issuerservice.spi.issuance.credentialdefinition.CredentialDefinitionService;
import org.eclipse.edc.issuerservice.spi.issuance.events.IssuanceReceived;
import org.eclipse.edc.issuerservice.spi.issuance.model.AttestationDefinition;
import org.eclipse.edc.issuerservice.spi.issuance.model.CredentialDefinition;
import org.eclipse.edc.issuerservice.spi.issuance.model.MappingDefinition;
import org.eclipse.edc.issuerservice.spi.issuance.process.store.IssuanceProcessStore;
import org.eclipse.edc.runtime.metamodel.annotation.Provider;
import org.eclipse.edc.runtime.metamodel.annotation.Extension;
import org.eclipse.edc.runtime.metamodel.annotation.Inject;
import org.eclipse.edc.runtime.metamodel.annotation.Setting;
import org.eclipse.edc.spi.event.Event;
import org.eclipse.edc.spi.event.EventEnvelope;
import org.eclipse.edc.spi.event.EventRouter;
import org.eclipse.edc.spi.event.EventSubscriber;
import org.eclipse.edc.spi.monitor.Monitor;
import org.eclipse.edc.spi.query.CriterionOperatorRegistry;
import org.eclipse.edc.spi.system.ServiceExtension;
import org.eclipse.edc.spi.system.ServiceExtensionContext;
import org.eclipse.edc.validator.spi.ValidationResult;

import java.io.IOException;
import java.time.Clock;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * What the DCP TCK needs from an Issuer Service besides its APIs (#971).
 *
 * <p>IdentityHub's own issuer TCK test (DcpIssuerIssuanceFlowWithDockerTest at
 * v1.0.0-RC8) prepares the same before it starts the TCK:
 *
 * <ol>
 *   <li>The attestation type {@code tck-test}, which always answers.</li>
 *   <li>The issuer's participant context, with a generated key for signing
 *       credentials and tokens, an STS account and its IssuerService endpoint.
 *       Its STS client id and secret are written to {@code tck.sts.file}
 *       inside the container for scripts/run-eclipse-dcp-tck.sh. They belong
 *       to this in-memory runtime and die with it.</li>
 *   <li>The TCK's holder, and the MembershipCredential and
 *       SensitiveDataCredential definitions the TCK requests.</li>
 *   <li>One holderPid for the whole run: the TCK takes it from its
 *       correlation id, or makes one per run, and sends it in every test. An
 *       earlier issuance for that holderPid is retired when a request arrives,
 *       as the upstream test does, through {@link TckIssuanceProcessStore},
 *       which keeps a retired issuance from coming back.</li>
 * </ol>
 *
 * <p>Only in the issuerservice-tck runtime, never in a deployed one.
 */
@Extension(DcpTckIssuerHooksExtension.NAME)
public class DcpTckIssuerHooksExtension implements ServiceExtension {

    public static final String NAME = "DCP TCK issuer hooks";

    @Setting(key = "tck.issuer.participant", description = "The issuer's participant context", defaultValue = "issuer")
    private String participantContextId;

    @Setting(key = "tck.issuer.did", description = "The issuer's DID, served by this runtime's DID endpoint")
    private String issuerDid;

    @Setting(key = "tck.issuer.service", description = "The issuer's IssuerService endpoint in its DID document")
    private String issuerServiceUrl;

    @Setting(key = "tck.holder.did", description = "The DID of the holder the TCK plays")
    private String holderDid;

    @Setting(key = "tck.sts.file", description = "Where the issuer's STS client id and secret are written", defaultValue = "/tmp/dcp-tck-sts.properties")
    private String stsFile;

    @Inject
    private AttestationSourceFactoryRegistry attestationSources;

    @Inject
    private AttestationDefinitionValidatorRegistry attestationValidators;

    @Inject
    private IdentityHubParticipantContextService participantContextService;

    @Inject
    private HolderStore holderStore;

    @Inject
    private AttestationDefinitionService attestationDefinitionService;

    @Inject
    private CredentialDefinitionService credentialDefinitionService;

    @Inject
    private Clock clock;

    @Inject
    private CriterionOperatorRegistry criterionOperatorRegistry;

    private TckIssuanceProcessStore issuanceProcessStore;

    @Inject
    private EventRouter eventRouter;

    private Monitor monitor;

    @Override
    public String name() {
        return NAME;
    }

    @Override
    public void initialize(ServiceExtensionContext context) {
        monitor = context.getMonitor();
        monitor.warning("DCP TCK issuer hooks are on: this runtime is for the TCK only");
        attestationSources.registerFactory(TckAttestationSourceFactory.TYPE, new TckAttestationSourceFactory());
        attestationValidators.registerValidator(TckAttestationSourceFactory.TYPE, definition -> ValidationResult.success());
    }

    @Provider
    public IssuanceProcessStore issuanceProcessStore() {
        if (issuanceProcessStore == null) {
            issuanceProcessStore = new TckIssuanceProcessStore(clock, criterionOperatorRegistry);
        }
        return issuanceProcessStore;
    }

    @Override
    public void start() {
        var created = participantContextService.createParticipantContext(ParticipantManifest.Builder.newInstance()
                        .participantContextId(participantContextId)
                        .did(issuerDid)
                        .active(true)
                        .provisionStsAccount(true)
                        .scopes(List.of("identity-api:admin", "issuer-admin-api:admin"))
                        .serviceEndpoint(new Service(participantContextId + "-issuer", "IssuerService", issuerServiceUrl))
                        .key(KeyDescriptor.Builder.newInstance()
                                .keyId(issuerDid + "#key1")
                                .privateKeyAlias(participantContextId + "-privatekey-alias")
                                .keyGeneratorParams(Map.of("algorithm", "EC", "curve", "secp256r1"))
                                .usage(Set.of(KeyPairUsage.CREDENTIAL_SIGNING, KeyPairUsage.TOKEN_SIGNING))
                                .active(true)
                                .build())
                        .build())
                .orElseThrow(f -> new IllegalStateException("issuer context: " + f.getFailureDetail()));
        try {
            Files.writeString(Path.of(stsFile), "DCP_TCK_STS_CLIENT_ID=%s%nDCP_TCK_STS_CLIENT_SECRET=%s%n"
                    .formatted(created.clientId(), created.clientSecret()));
        } catch (IOException e) {
            throw new IllegalStateException("cannot write " + stsFile, e);
        }

        holderStore.create(Holder.Builder.newInstance()
                .holderId(holderDid)
                .participantContextId(participantContextId)
                .did(holderDid)
                .holderName("TCK Holder")
                .build());

        attestationDefinitionService.createAttestation(AttestationDefinition.Builder.newInstance()
                        .id("tck-test-attestation")
                        .participantContextId(participantContextId)
                        .attestationType(TckAttestationSourceFactory.TYPE)
                        .build())
                .orElseThrow(f -> new IllegalStateException("attestation: " + f.getFailureDetail()));
        var n = 1;
        for (var type : List.of("MembershipCredential", "SensitiveDataCredential")) {
            var id = "credential-object-id" + n++;
            credentialDefinitionService.createCredentialDefinition(CredentialDefinition.Builder.newInstance()
                            .credentialType(type)
                            .id(id)
                            .attestation("tck-test-attestation")
                            .formatFrom(CredentialFormat.VC1_0_JWT)
                            .participantContextId(participantContextId)
                            .jsonSchemaUrl("https://example.com/schema/%s-schema.json".formatted(type.toLowerCase()))
                            .jsonSchema("{}")
                            .mapping(new MappingDefinition("participant.name", "credentialSubject.participant_name", true))
                            .build())
                    .orElseThrow(f -> new IllegalStateException(type + ": " + f.getFailureDetail()));
        }

        eventRouter.registerSync(IssuanceReceived.class, new EventSubscriber() {
            @Override
            public <E extends Event> void on(EventEnvelope<E> event) {
                var received = (IssuanceReceived) event.getPayload();
                issuanceProcessStore.retireHolderPid(participantContextId, received.getHolderProcessId());
            }
        });
        monitor.info("DCP TCK: issuer %s ready for holder %s".formatted(issuerDid, holderDid));
    }
}
