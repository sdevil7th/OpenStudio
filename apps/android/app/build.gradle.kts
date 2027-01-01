import java.nio.file.Files

plugins {
    id("com.android.application") version "8.13.2"
}

// Opt-in at build time. Offline/local builds have no Play Services dependency.
val driveClient = providers.gradleProperty("studioDriveServerClient").orNull.orEmpty()
require(driveClient.isEmpty() || Regex("[A-Za-z0-9._-]+[.]apps[.]googleusercontent[.]com").matches(driveClient))

android {
    namespace = "org.openstudio.recorder"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    ndkVersion = "28.2.13676358"

    defaultConfig {
        applicationId = "org.openstudio.recorder.prototype"
        minSdk = 27
        targetSdk = 36
        versionCode = 1
        versionName = "0.1-dev"
        if (driveClient.isNotEmpty()) resValue("string", "drive_server_client", driveClient)
        externalNativeBuild {
            cmake { arguments += "-DANDROID_STL=c++_shared" }
        }
    }

    // Package the optional pinned CLI as a read-only installed executable.
    // Never launch code from writable model storage or a user-selected file.
    providers.gradleProperty("studioAcePack").orNull?.let { path ->
        val pack = file(path)
        val engines = listOf("libstudio_ace.so", "libstudio_acedot.so")
        val notice = "ACE-NOTICES.txt"
        // Never expose the whole pack as an asset or native source root.
        // Only three ordinary files from the engine builder may be staged.
        val contents = mapOf(
            "" to listOf("jni", "assets"),
            "jni" to listOf("arm64-v8a"),
            "jni/arm64-v8a" to engines,
            "assets" to listOf(notice)
        )
        for ((relative, names) in contents) {
            val dir = pack.resolve(relative)
            require(!Files.isSymbolicLink(dir.toPath()) && dir.list()?.toSet() == names.toSet()) {
                "Unexpected or missing Android ACE-Step pack entries in $dir"
            }
            for (name in names) {
                val item = dir.resolve(name)
                require(!Files.isSymbolicLink(item.toPath()) &&
                    (item.isDirectory && item.relativeTo(pack).invariantSeparatorsPath in contents ||
                     item.isFile && item.length() > 0)) { "Invalid Android ACE-Step pack entry $item" }
            }
        }
        val stageAceJni = tasks.register<Sync>("stageAceJni") {
            from(pack.resolve("jni/arm64-v8a")) { include(engines); into("arm64-v8a") }
            into(layout.buildDirectory.dir("generated/aceJni"))
        }
        val stageAceNotice = tasks.register<Sync>("stageAceNotice") {
            from(pack.resolve("assets")) { include(notice) }
            into(layout.buildDirectory.dir("generated/aceNotice"))
        }
        sourceSets["main"].jniLibs.srcDir(stageAceJni)
        sourceSets["main"].assets.srcDir(stageAceNotice)
        // Android merges source directories by path. Ensure both producers
        // run even on the very first build with this optional pack enabled.
        tasks.named("preBuild").configure { dependsOn(stageAceJni, stageAceNotice) }
        packaging.jniLibs.useLegacyPackaging = true
    }
    buildFeatures { prefab = true }
    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }
}

// The application is self-contained. Never package a dev URL, a service worker,
// or the desktop WebView distribution in place of the local web editor.
val frontend = rootProject.file("../../frontend")
val buildStudio by tasks.registering(Exec::class) {
    workingDir(frontend)
    commandLine(if (System.getProperty("os.name").startsWith("Windows")) "npm.cmd" else "npm", "run", "build:web")
}
val stageStudio by tasks.registering(Sync::class) {
    dependsOn(buildStudio)
    from(frontend.resolve("dist-web")) { exclude("sw.js", "_headers") }
    from(rootProject.file("../../LICENSE")) { rename { "OPENSTUDIO-LICENSE.txt" } }
    from(androidComponents.sdkComponents.ndkDirectory.map { it.file("NOTICE") }) {
        rename { "NDK-NOTICE.txt" }
    }
    into(layout.buildDirectory.dir("generated/studioAssets"))
}
android.sourceSets["main"].assets.srcDir(stageStudio)
android.sourceSets["main"].java.srcDir(if (driveClient.isEmpty()) "src/local/java" else "src/drive/java")
val stageIcon by tasks.registering(Sync::class) {
    from(frontend.resolve("public/android-chrome-192x192.png")) {
        into("drawable-nodpi")
        rename { "openstudio.png" }
    }
    into(layout.buildDirectory.dir("generated/studioIcon"))
}
android.sourceSets["main"].res.srcDir(stageIcon)
tasks.named("preBuild").configure { dependsOn(stageStudio, stageIcon) }

dependencies {
    if (driveClient.isNotEmpty()) implementation("com.google.android.gms:play-services-auth:22.0.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("com.google.oboe:oboe:1.11.2")
}
