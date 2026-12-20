/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

package eu.mvhd.edc.identityhub.tck;

import org.eclipse.edc.iam.did.spi.document.Service;
import org.eclipse.edc.identityhub.spi.credential.request.model.HolderCredentialRequest;
import org.eclipse.edc.identityhub.spi.credential.request.model.HolderRequestState;
import org.eclipse.edc.identityhub.spi.credential.request.store.HolderCredentialRequestStore;
import org.eclipse.edc.identityhub.spi.participantcontext.IdentityHubParticipantContextService;
import org.eclipse.edc.identityhub.spi.participantcontext.model.KeyDescriptor;
import org.eclipse.edc.identityhub.spi.participantcontext.model.KeyPairUsage;
import org.eclipse.edc.identityhub.spi.participantcontext.model.ParticipantManifest;
import org.eclipse.edc.identityhub.spi.transformation.ScopeToCriterionTransformer;
import org.eclipse.edc.runtime.metamodel.annotation.Extension;
import org.eclipse.edc.runtime.metamodel.annotation.Inject;
import org.eclipse.edc.runtime.metamodel.annotation.Provider;
import org.eclipse.edc.runtime.metamodel.annotation.Setting;
import org.eclipse.edc.spi.system.ServiceExtension;
import org.eclipse.edc.spi.monitor.Monitor;
import org.eclipse.edc.spi.system.ServiceExtensionContext;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.Set;

/**
 * What the DCP TCK needs from a Credential Service besides its APIs (#971).
 *
 * <p>IdentityHub's own TCK tests (e2e-tests/tck-tests at v1.0.0-RC8) install
 * the same two things in their test runtime:
 *
 * <ol>
 *   <li>The TCK asks for credentials with the DCP scope alias
 *       {@code org.eclipse.dspace.dcp.vc.type}; IdentityHub's default
 *       transformer reads EDC's alias, so {@link DcpScopeTransformer} reads the
 *       TCK's.</li>
 *   <li>The TCK loads its test credentials through the Storage API, which
 *       accepts them only as the answer to a credential request the holder
 *       made. This saves that request, with the TCK's issuer DID and
 *       correlation id, when the runtime starts.</li>
 *   <li>The holder's participant context, with a generated key and an STS
 *       account. IdentityHub's test creates it through the same service; the
 *       Identity API would need a super-user this runtime does not have. The
 *       STS client id and secret, which the TCK needs to ask for ID tokens,
 *       are written to {@code tck.sts.file} inside the container, where
 *       scripts/run-eclipse-dcp-tck.sh reads them. They belong to this
 *       in-memory runtime and die with it.</li>
 * </ol>
 *
 * <p>Only in the identity-hub-tck runtime, never in a deployed one.
 */
@Extension(DcpTckHooksExtension.NAME)
public class DcpTckHooksExtension implements ServiceExtension {

    public static final String NAME = "DCP TCK hooks";

    @Setting(key = "tck.holder.participant", description = "The participant context the TCK tests", defaultValue = "holder")
    private String participantContextId;

    @Setting(key = "tck.holder.did", description = "The holder's DID, served by this runtime's DID endpoint")
    private String holderDid;

    @Setting(key = "tck.holder.credential.service", description = "The holder's CredentialService endpoint in its DID document")
    private String credentialServiceUrl;

    @Setting(key = "tck.sts.file", description = "Where the holder's STS client id and secret are written", defaultValue = "/tmp/dcp-tck-sts.properties")
    private String stsFile;

    @Setting(key = "tck.issuer.did", description = "The DID the TCK issues its test credentials under")
    private String issuerDid;

    @Setting(key = "tck.correlation.id", description = "The correlation id the TCK sends with its test credentials")
    private String correlationId;

    @Inject
    private HolderCredentialRequestStore requestStore;

    @Inject
    private IdentityHubParticipantContextService participantContextService;

    private Monitor monitor;

    @Override
    public String name() {
        return NAME;
    }

    @Provider
    public ScopeToCriterionTransformer dcpScopeTransformer() {
        return new DcpScopeTransformer();
    }

    @Override
    public void start() {
        var created = participantContextService.createParticipantContext(ParticipantManifest.Builder.newInstance()
                        .participantContextId(participantContextId)
                        .did(holderDid)
                        .active(true)
                        .provisionStsAccount(true)
                        .serviceEndpoint(new Service(holderDid + "#credential-service", "CredentialService", credentialServiceUrl))
                        .key(KeyDescriptor.Builder.newInstance()
                                .keyId(holderDid + "#key1")
                                .privateKeyAlias(participantContextId + "-privatekey-alias")
                                .keyGeneratorParams(Map.of("algorithm", "EC", "curve", "secp256r1"))
                                .usage(Set.of(KeyPairUsage.PRESENTATION_SIGNING, KeyPairUsage.TOKEN_SIGNING))
                                .active(true)
                                .build())
                        .build())
                .orElseThrow(f -> new IllegalStateException("holder context: " + f.getFailureDetail()));
        try {
            Files.writeString(Path.of(stsFile), "DCP_TCK_STS_CLIENT_ID=%s%nDCP_TCK_STS_CLIENT_SECRET=%s%n"
                    .formatted(created.clientId(), created.clientSecret()));
        } catch (IOException e) {
            throw new IllegalStateException("cannot write " + stsFile, e);
        }
        monitor.info("DCP TCK: holder %s created, STS client written to %s".formatted(holderDid, stsFile));

        requestStore.save(HolderCredentialRequest.Builder.newInstance()
                .issuerDid(issuerDid)
                .participantContextId(participantContextId)
                .requestId(correlationId)
                .state(HolderRequestState.REQUESTED.code())
                // the TCK delivers VC 1.1 JWT or VC 2.0 JOSE credentials depending on
                // dataspacetck.credential.profile (default since DCP TCK 1.3.0: vc20-bssl/jwt),
                // and IdentityHub stores only a requested format, so both are requested
                .requestedCredential("membershipCredential-id", "MembershipCredential", "VC1_0_JWT")
                .requestedCredential("sensitiveDataCredential-id", "SensitiveDataCredential", "VC1_0_JWT")
                .requestedCredential("membershipCredential-vc20-id", "MembershipCredential", "VC2_0_JOSE")
                .requestedCredential("sensitiveDataCredential-vc20-id", "SensitiveDataCredential", "VC2_0_JOSE")
                .build());
    }

    @Override
    public void initialize(ServiceExtensionContext context) {
        monitor = context.getMonitor();
        monitor.warning("DCP TCK hooks are on: this runtime is for the TCK only");
    }
}
