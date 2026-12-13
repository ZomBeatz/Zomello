import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

// The F-Droid build (ZOMELLO_FOSS=1 or -Pfoss): no Firebase, the only part that isn't free software. It can't get
// notifications while Zomello is closed; everything else is the same. See docs/fdroid.md.
val foss = (System.getenv("ZOMELLO_FOSS") ?: (project.findProperty("foss") as String?))?.let { it != "0" && it != "false" } ?: false

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// Release signing (Google Play upload key). The details live in keystore.properties next to this
// project's settings.gradle (never committed): storeFile, storePassword, keyAlias, keyPassword.
// scripts/android-release.sh makes the key and the file the first time.
val keystore = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    compileSdk = 37
    // The NDK the Rust build used (scripts/android-env.sh, or GitHub's). Gradle needs it to strip the
    // app's native code and to save its debug symbols for Play Console.
    // (Not when local.properties already names one, as F-Droid's build server does: Gradle won't take both, and
    // then skips stripping.)
    val ndkInLocalProperties = rootProject.file("local.properties").let { it.exists() && it.readText().contains("ndk.dir") }
    System.getenv("NDK_HOME")?.let { home ->
        if (!ndkInLocalProperties) ndkPath = home
        val props = file("$home/source.properties")
        if (props.exists()) {
            ndkVersion = Properties().apply { props.inputStream().use { load(it) } }.getProperty("Pkg.Revision")
        }
    }
    signingConfigs {
        if (keystore.getProperty("storeFile") != null) {
            create("release") {
                storeFile = rootProject.file(keystore.getProperty("storeFile"))
                storePassword = keystore.getProperty("storePassword")
                keyAlias = keystore.getProperty("keyAlias")
                keyPassword = keystore.getProperty("keyPassword")
            }
        }
    }
    namespace = "com.zombeatz.zomello"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "com.zombeatz.zomello"
        minSdk = 26
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            // `packaging` applies to every build type, so only keep the symbols when building a debug
            // app; a release must be stripped (its symbols go to Play Console instead, see below).
            if (gradle.startParameter.taskNames.any { it.contains("Debug", ignoreCase = true) }) {
                packaging {
                    jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                    jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                    jniLibs.keepDebugSymbols.add("*/x86/*.so")
                    jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
                }
            }
        }
        getByName("release") {
            signingConfigs.findByName("release")?.let { signingConfig = it }
            // No git details in the APK: they depend on where it's built, and F-Droid's build must match ours.
            vcsInfo.include = false
            // Puts the Rust code's symbols in the .aab (BUNDLE-METADATA/.../native-debug-symbols), so
            // Play Console can show readable crash reports. The app itself still ships stripped.
            ndk.debugSymbolLevel = "FULL"
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
    // No Google-only "dependency info" block in the APK: F-Droid rejects it and it isn't needed outside Play.
    dependenciesInfo {
        includeInApk = false
    }
    sourceSets.getByName("main") {
        java.srcDir(if (foss) "src/foss/java" else "src/gms/java")
        if (foss) {
            // The same manifest without the Firebase service (between the gms markers).
            val main = file("src/main/AndroidManifest.xml").readText()
            val out = layout.buildDirectory.file("foss/AndroidManifest.xml").get().asFile
            out.parentFile.mkdirs()
            out.writeText(main.replace(Regex("""\s*<!-- gms -->[\s\S]*?<!-- /gms -->"""), ""))
            manifest.srcFile(out)
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))

// Notifications from a Zomello Server while Zomello is closed: everything Firebase is in firebase.gradle.kts,
// which the F-Droid build leaves out (and F-Droid's recipe deletes).
if (!foss && file("firebase.gradle.kts").exists()) {
    apply(from = file("firebase.gradle.kts"))
}
