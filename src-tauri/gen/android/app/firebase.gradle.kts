// Firebase, for notifications from a Zomello Server while Zomello is closed (Push.kt, src/gms). Only in the Google
// Play and GitHub builds: build.gradle.kts applies this file unless it's the F-Droid build (ZOMELLO_FOSS=1).

dependencies {
    "implementation"("com.google.firebase:firebase-messaging:26.0.3")
}

// Needs this app's google-services.json from the Firebase console, next to this file. It isn't in the repository:
// without it the app builds and runs, it just can't get those notifications (Push.available).
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}
