#!/usr/bin/env bash
# Builds Zomello-fdroid-arm64.apk (unsigned) the way F-Droid does, so F-Droid's own build of a release comes out
# byte for byte the same and F-Droid can ship it with our signature (reproducible builds). Needs Docker.
#
#   scripts/fdroid-build.sh            -> built/Zomello-fdroid-arm64-unsigned.apk
#
# It runs F-Droid's build-server image with the same steps as F-Droid's recipe (metadata/com.zombeatz.zomello.yml in
# https://gitlab.com/fdroid/fdroiddata), from a clean copy of the current commit. If you change the versions here
# (image, NDK, Rust), change the recipe the same way. See docs/fdroid.md.
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE=registry.gitlab.com/fdroid/fdroidserver:buildserver-trixie
NDK=r30
RUST=1.99.0

rm -rf .fdroid-src && git worktree prune
git worktree add --detach .fdroid-src HEAD >/dev/null
trap 'git worktree remove --force .fdroid-src; git worktree prune' EXIT
mkdir -p built

docker run --rm -i \
  -v "$PWD/.fdroid-src:/src:ro" -v "$PWD/built:/out" \
  -e NDK="$NDK" -e RUST="$RUST" \
  "$IMAGE" bash -euo pipefail <<'IN'
# As on F-Droid's build server: user vagrant, the source at ~/build/<app id>.
source /etc/profile.d/bsenv.sh
apt-get update -qq >/dev/null
apt-get install -y -qq nodejs npm rustup build-essential sudo >/dev/null
B=/home/vagrant/build/com.zombeatz.zomello
mkdir -p "$B" && cp -a /src/. "$B/" && rm -f "$B/.git"
chown -R vagrant /home/vagrant

sudo -u vagrant -i env NDK="$NDK" RUST="$RUST" B="$B" bash -euo pipefail <<'AS_VAGRANT'
export ANDROID_HOME=/opt/android-sdk
# The NDK F-Droid's recipe names, from F-Droid's verified copy of Google's downloads.
sdkmanager "ndk;$NDK" >/dev/null
ndk_dir=$(ls -d $ANDROID_HOME/ndk/* | head -1)
# fdroid build writes these, naming the SDK and NDK
for d in "$B" "$B/src-tauri" "$B/src-tauri/gen" "$B/src-tauri/gen/android"; do
  printf 'sdk.dir=%s\nndk.dir=%s\n' "$ANDROID_HOME" "$ndk_dir" > "$d/local.properties"
done
cd "$B/src-tauri/gen/android"
# The recipe's rm: and prebuild: steps
rm -rf app/firebase.gradle.kts app/src/gms gradle/wrapper/gradle-wrapper.jar
sed -i -e '/google-services/d' build.gradle.kts
# The recipe's build: steps
rustup default "$RUST" >/dev/null
rustup target add aarch64-linux-android >/dev/null
export NDK_HOME="$ndk_dir" ZOMELLO_FOSS=1
export RUSTFLAGS="--remap-path-prefix=$HOME/.cargo=/cargo --remap-path-prefix=$(realpath ../../..)=/build"
printf '#!/bin/sh\nexec gradlew-fdroid "$@"\n' > gradlew
chmod +x gradlew
cd ../../..
npm ci --no-audit --no-fund
npx tauri android build --apk --target aarch64 --ci
AS_VAGRANT
cp "$B/src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk" /out/Zomello-fdroid-arm64-unsigned.apk
chmod 666 /out/Zomello-fdroid-arm64-unsigned.apk
IN
echo "built/Zomello-fdroid-arm64-unsigned.apk"
