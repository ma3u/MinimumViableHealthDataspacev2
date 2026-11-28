// IssuerService as the official DCP TCK sees it (#971): the IssuerService
// modules, in memory, with what IdentityHub's own issuer TCK test sets up
// (DcpIssuerIssuanceFlowWithDockerTest and e2e-tests/tck-tests/test-attestations
// at v1.0.0-RC8): the issuer's participant context, the TCK's holder, an
// attestation that always answers, and the two credential definitions the TCK
// asks for. Never deployed; docker-compose.dcp-tck.yml only.
dependencies {
    implementation(libs.edc.issuance.spi)
    implementation(libs.edc.ih.participantcontext.spi)
    // the bom on the compile path too: holder store, definition services,
    // issuance events and the in-memory store
    implementation(libs.edc.bom.issuerservice.plain)
    // InMemoryIssuanceProcessStore, which TckIssuanceProcessStore extends
    compileOnly(libs.edc.issuerservice.core)
    compileOnly(libs.edc.control.plane.lib)

    runtimeOnly(libs.edc.monitor.console)
    runtimeOnly(libs.bouncyCastle.bcprov)
}
