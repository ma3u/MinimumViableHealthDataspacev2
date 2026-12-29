// MAVEN_MIRROR: a copy of Maven Central to ask first. build-launcher.sh sets it
// when Maven Central refuses the builder's address (429, #1578); unset, nothing
// changes. The plugin portal redirects to Maven Central for what a plugin
// needs, so the plugins need the mirror as much as the runtimes do.
pluginManagement {
    repositories {
        System.getenv("MAVEN_MIRROR")?.let { maven(it) }
        gradlePluginPortal()
    }
}

rootProject.name = "mvhd-edc-runtimes"

dependencyResolutionManagement {
    repositories {
        System.getenv("MAVEN_MIRROR")?.let { maven(it) }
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
