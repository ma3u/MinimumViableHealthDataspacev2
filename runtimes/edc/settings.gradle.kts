rootProject.name = "mvhd-edc-runtimes"

dependencyResolutionManagement {
    repositories {
        mavenCentral()
    }
}

include(":controlplane")
include(":controlplane-tck")
include(":controlplane-dcp-tck")
include(":identity-hub")
include(":identity-hub-tck")
include(":issuerservice")
include(":issuerservice-tck")
// not an EDC runtime: the push data plane on the Eclipse DataPlane SDK (ADR-095)
include(":dataplane")
