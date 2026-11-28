/*
 *  Adapted from TckAttestationSource, TckAttestationSourceFactory and
 *  TckAttestationSourceValidator in eclipse-edc/IdentityHub
 *  (e2e-tests/tck-tests/test-attestations, v1.0.0-RC8), Apache License 2.0,
 *  Copyright (c) 2025 Cofinity-X.
 */
package eu.mvhd.edc.issuerservice.tck;

import org.eclipse.edc.issuerservice.spi.issuance.attestation.AttestationSource;
import org.eclipse.edc.issuerservice.spi.issuance.attestation.AttestationSourceFactory;
import org.eclipse.edc.issuerservice.spi.issuance.model.AttestationDefinition;
import org.eclipse.edc.spi.result.Result;

import java.util.Map;

/**
 * The attestation type {@code tck-test}: every holder has signed its
 * onboarding documents and is called Alice. Only for the TCK's credentials.
 */
public class TckAttestationSourceFactory implements AttestationSourceFactory {

    static final String TYPE = "tck-test";

    @Override
    public AttestationSource createSource(AttestationDefinition definition) {
        return context -> Result.success(Map.of(
                "onboarding", Map.of("signedDocuments", true),
                "participant", Map.of("name", "Alice")));
    }
}
