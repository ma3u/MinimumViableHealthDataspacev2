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

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.gen.ECKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;
import org.eclipse.edc.iam.decentralizedclaims.spi.SecureTokenService;
import org.eclipse.edc.iam.decentralizedclaims.spi.SecureTokenServiceRegistry;
import org.eclipse.edc.participantcontext.spi.config.model.ParticipantContextConfiguration;
import org.eclipse.edc.participantcontext.spi.config.service.ParticipantContextConfigService;
import org.eclipse.edc.participantcontext.spi.service.ParticipantContextService;
import org.eclipse.edc.participantcontext.spi.types.ParticipantContext;
import org.eclipse.edc.participantcontext.spi.types.ParticipantContextState;
import org.eclipse.edc.runtime.metamodel.annotation.Extension;
import org.eclipse.edc.runtime.metamodel.annotation.Inject;
import org.eclipse.edc.runtime.metamodel.annotation.Setting;
import org.eclipse.edc.spi.iam.TokenRepresentation;
import org.eclipse.edc.spi.monitor.Monitor;
import org.eclipse.edc.spi.result.Result;
import org.eclipse.edc.spi.system.ServiceExtension;
import org.eclipse.edc.spi.system.ServiceExtensionContext;
import org.jetbrains.annotations.Nullable;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.text.ParseException;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * What the DCP TCK's verifier tests need from the control plane besides its
 * DSP endpoint (#971).
 *
 * <p>In the verifier tests the TCK is the holder: it sends a DSP catalogue
 * request with its ID token to the control plane, which must resolve the
 * holder's DID, ask the TCK's Credential Service for a presentation with a
 * Self-Issued ID token of its own, and accept or refuse the request on what
 * comes back. The hub's control plane gets that ID token from the
 * IdentityHub's STS. Here, as in EDC's own verifier TCK test
 * (DcpPresentationFlowWithDockerTest at v1.0.0-RC8), a key generated when the
 * runtime starts signs it:
 *
 * <ol>
 *   <li>an STS type {@code tck} in the virtual control plane's STS registry,
 *       which signs every token with that key;</li>
 *   <li>the verifier's DID document with the key's public half, served on
 *       {@code tck.verifier.did.port}, so the TCK can check those tokens. Its
 *       CredentialService entry is EDC's test's placeholder: the TCK only
 *       checks that a verifier's DID document names one;</li>
 *   <li>the verifier's participant context, with the same configuration
 *       entries scripts/seed-cp-participant-config.sh gives the hub's
 *       participants and {@code edc.iam.sts.type = tck}.</li>
 * </ol>
 *
 * <p>Everything the verifier checks (the holder's ID token, its DID document,
 * the presentation, the credentials, their issuer and status) is the hub's
 * DCP code, unchanged. Only in the controlplane-dcp-tck runtime, never in a
 * deployed one.
 */
@Extension(DcpVerifierTckExtension.NAME)
public class DcpVerifierTckExtension implements ServiceExtension {

    public static final String NAME = "DCP verifier TCK hooks";
    public static final String STS_TYPE = "tck";

    @Setting(key = "tck.verifier.participant", description = "The participant context the TCK tests", defaultValue = "verifier")
    private String participantContextId;

    @Setting(key = "tck.verifier.did", description = "The verifier's DID, served by this runtime on tck.verifier.did.port")
    private String verifierDid;

    @Setting(key = "tck.verifier.did.port", description = "Where the verifier's DID document is served", defaultValue = "7083")
    private int didPort;

    @Inject
    private SecureTokenServiceRegistry stsRegistry;

    @Inject
    private ParticipantContextService participantContextService;

    @Inject
    private ParticipantContextConfigService participantContextConfigService;

    private Monitor monitor;
    private ECKey key;
    private HttpServer didServer;

    @Override
    public String name() {
        return NAME;
    }

    @Override
    public void initialize(ServiceExtensionContext context) {
        monitor = context.getMonitor();
        monitor.warning("DCP verifier TCK hooks are on: this runtime is for the TCK only");
        try {
            key = new ECKeyGenerator(Curve.P_256).keyID(verifierDid + "#key1").generate();
        } catch (JOSEException e) {
            throw new IllegalStateException("cannot generate the verifier's key", e);
        }
        stsRegistry.register(STS_TYPE, new KeySignedTokenService());
    }

    @Override
    public void start() {
        participantContextService.createParticipantContext(ParticipantContext.Builder.newInstance()
                        .participantContextId(participantContextId)
                        .identity(verifierDid)
                        .state(ParticipantContextState.ACTIVATED)
                        .build())
                .orElseThrow(f -> new IllegalStateException("verifier context: " + f.getFailureDetail()));
        participantContextConfigService.save(ParticipantContextConfiguration.Builder.newInstance()
                        .participantContextId(participantContextId)
                        .entries(Map.of(
                                "edc.participant.id", verifierDid,
                                "edc.iam.issuer.id", verifierDid,
                                SecureTokenServiceRegistry.STS_TYPE_CONFIG_KEY, STS_TYPE))
                        .build())
                .orElseThrow(f -> new IllegalStateException("verifier config: " + f.getFailureDetail()));
        serveDidDocument();
        monitor.info("DCP verifier TCK: %s created, its DID document on port %d".formatted(verifierDid, didPort));
    }

    @Override
    public void shutdown() {
        if (didServer != null) {
            didServer.stop(0);
        }
    }

    private void serveDidDocument() {
        var body = didDocument().getBytes(StandardCharsets.UTF_8);
        // did:web:<host>%3A<port>:<path> resolves to http://<host>:<port>/<path>/did.json
        var path = "/" + verifierDid.substring(verifierDid.lastIndexOf(':') + 1) + "/did.json";
        try {
            didServer = HttpServer.create(new InetSocketAddress(didPort), 0);
        } catch (IOException e) {
            throw new IllegalStateException("cannot serve the verifier's DID document", e);
        }
        didServer.createContext(path, exchange -> {
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            try (var out = exchange.getResponseBody()) {
                out.write(body);
            }
        });
        didServer.start();
    }

    private String didDocument() {
        var kid = key.getKeyID();
        var jwk = key.toPublicJWK().toJSONString();
        return """
                {
                  "@context": ["https://www.w3.org/ns/did/v1"],
                  "id": "%1$s",
                  "verificationMethod": [{
                    "id": "%2$s",
                    "type": "JsonWebKey2020",
                    "controller": "%1$s",
                    "publicKeyJwk": %3$s
                  }],
                  "authentication": ["%2$s"],
                  "assertionMethod": ["%2$s"],
                  "capabilityInvocation": ["%2$s"],
                  "service": [{
                    "id": "%4$s-cs",
                    "type": "CredentialService",
                    "serviceEndpoint": "https://example.com/credentialservice"
                  }]
                }
                """.formatted(verifierDid, kid, jwk, participantContextId);
    }

    /**
     * Signs the claims the DCP identity service asks for, as EDC's test's STS
     * mock does: with iat, nbf and exp as numbers (EDC #4991) and a fresh jti.
     */
    private class KeySignedTokenService implements SecureTokenService {
        @Override
        public Result<TokenRepresentation> createToken(String participantContextId, Map<String, Object> claims,
                                                       @Nullable String bearerAccessScope) {
            var now = Instant.now();
            var all = new HashMap<>(claims);
            all.put("iat", now.getEpochSecond());
            all.put("nbf", now.getEpochSecond());
            all.put("exp", now.plusSeconds(300).getEpochSecond());
            try {
                var claimsSet = new JWTClaimsSet.Builder(JWTClaimsSet.parse(all))
                        .jwtID(UUID.randomUUID().toString())
                        .build();
                var jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.ES256).keyID(key.getKeyID()).build(), claimsSet);
                jwt.sign(new ECDSASigner(key));
                return Result.success(TokenRepresentation.Builder.newInstance().token(jwt.serialize()).build());
            } catch (ParseException | JOSEException e) {
                return Result.failure("cannot sign the verifier's token: " + e.getMessage());
            }
        }
    }
}
