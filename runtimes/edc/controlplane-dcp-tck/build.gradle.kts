// The control plane as the official DCP TCK's verifier tests see it (#971):
// the same virtual control plane, DCP feature and EHDS extension as
// :controlplane, with one hook in place of the IdentityHub's STS. EDC's own
// verifier TCK test (system-tests/tck/dcp-tck-tests,
// DcpPresentationFlowWithDockerTest at v1.0.0-RC8) mocks the STS and serves
// the verifier's DID document the same way, on a classic connector; this is
// the virtual one the hub runs. Never deployed; docker-compose.dcp-tck.yml only.
dependencies {
    // the hub's own extension, without :controlplane's Vault and telemetry
    implementation(project(":controlplane")) { isTransitive = false }
    implementation(libs.edc.spi.controlplane)
    implementation(libs.edc.spi.dcp)
    // signs the verifier's Self-Issued ID tokens
    implementation(libs.nimbus.jose.jwt)

    // whole, as :controlplane: the catalogue the TCK asks for needs the
    // data flow controller data plane signalling provides
    runtimeOnly(libs.edc.bom.controlplane.virtual)
    runtimeOnly(libs.edc.bom.controlplane.virtual.dcp)
    runtimeOnly(libs.edc.monitor.console)
    runtimeOnly(libs.bouncyCastle.bcprov)
}
