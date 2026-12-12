buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        classpath("com.android.tools.build:gradle:9.3.1")
        classpath("org.jetbrains.kotlin:kotlin-gradle-plugin:2.2.10")
        // Firebase setup for notifications while Zomello is closed (only used with app/google-services.json).
        // Not in the F-Droid build (ZOMELLO_FOSS=1 or -Pfoss).
        val foss = (System.getenv("ZOMELLO_FOSS") ?: (project.findProperty("foss") as String?))?.let { it != "0" && it != "false" } ?: false
        if (!foss) classpath("com.google.gms:google-services:4.6.0")
    }
}

allprojects {
    repositories {
        google()
        mavenCentral()
    }
}

tasks.register("clean").configure {
    delete("build")
}

