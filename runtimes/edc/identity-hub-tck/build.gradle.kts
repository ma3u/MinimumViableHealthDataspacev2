// IdentityHub as the official DCP TCK sees it (#971): the same IdentityHub
// modules as :identity-hub, in memory, with the TCK hooks IdentityHub's own
// TCK tests install (e2e-tests/tck-tests at v1.0.0-RC8): the TCK's scope
// format, and the credential request the TCK's credentials answer, so the
// Storage API accepts them. Never deployed; docker-compose.tck.yml only.
dependencies {
    implementation(libs.edc.ih.spi)
    implementation(libs.edc.ih.holder.request.spi)
    implementation(libs.edc.ih.participantcontext.spi)
    // the bom on the compile path too: the DID document's Service type
    implementation(libs.edc.bom.identityhub.plain)
    runtimeOnly(libs.edc.monitor.console)
    runtimeOnly(libs.bouncyCastle.bcprov)
}
