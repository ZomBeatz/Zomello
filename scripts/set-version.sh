#!/usr/bin/env bash
# Sets Zomello's version everywhere it's written: ./scripts/set-version.sh 0.6.2
# Then write the release notes (CHANGELOG.md, What's New, the guide), commit, tag v<version> and push.
set -euo pipefail
cd "$(dirname "$0")/.."

new="${1:-}"
if ! [[ "$new" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-z]+\.[0-9]+)?$ ]]; then
  echo "Usage: $0 <major.minor.patch>, for example $0 0.6.2 (or a pre-release: 0.6.2-beta.1)" >&2
  exit 1
fi
old="$(node -p 'require("./package.json").version')"
if [ "$old" = "$new" ]; then
  echo "Already $new."
  exit 0
fi

# package.json and package-lock.json (the lock's first two "version" lines are Zomello's own)
npm version "$new" --no-git-tag-version --allow-same-version >/dev/null
# Desktop, Android and Windows read this one
sed -i.bak "s/\"version\": \"$old\"/\"version\": \"$new\"/" src-tauri/tauri.conf.json
# Android's version code (major × 1000000 + minor × 1000 + patch), written out so F-Droid can read it
IFS=. read -r ma mi pa <<<"${new%%-*}"
sed -i.bak -E "s/\"versionCode\": [0-9]+/\"versionCode\": $((ma * 1000000 + mi * 1000 + pa))/" src-tauri/tauri.conf.json
# Rust app and server (and their lock entries)
sed -i.bak "0,/^version = \"$old\"/s//version = \"$new\"/" src-tauri/Cargo.toml server/Cargo.toml
sed -i.bak "/^name = \"zomello\"$/{n;s/\"$old\"/\"$new\"/;}" src-tauri/Cargo.lock
sed -i.bak "/^name = \"zomello-server\"$/{n;s/\"$old\"/\"$new\"/;}" server/Cargo.lock
# iPhone and Mac App Store
# (numbers only there: a pre-release uses the version it leads to)
sed -i.bak "s/${old%%-*}/${new%%-*}/g" src-tauri/gen/apple/project.yml src-tauri/gen/apple/zomello_iOS/Info.plist src-tauri/gen/apple/NotificationService/Info.plist
find . -name '*.bak' -not -path './node_modules/*' -not -path '*/target/*' -delete

echo "Zomello $old -> $new"
echo "Still by hand:"
echo "  - CHANGELOG.md: a '## $new' section"
echo "  - src/whatsNewVersion.ts and the items in src/components/WhatsNew.tsx, if this release gets a New in Zomello note"
echo "  - zombeatz-docs/site/zomello/whats-new.md (and 'New in version' lines)"
echo "  - fastlane/metadata/android/en-US/changelogs/$((ma * 1000000 + mi * 1000 + pa)).txt (F-Droid's What's new, under 500 characters)"
echo "Then: ./scripts/check-release.sh v$new"
echo "Then: git add -A && git commit -m \"Zomello $new\" && git tag v$new && git push origin main v$new"
