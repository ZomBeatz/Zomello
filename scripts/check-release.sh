#!/usr/bin/env bash
# Is this version ready to release? ./scripts/check-release.sh v0.7.13
# Every place that holds the version must agree with the tag, and the changelog and F-Droid note must be there.
# The Release workflow runs this before it builds anything; run it yourself before tagging.
set -euo pipefail
cd "$(dirname "$0")/.."

v="${1:?Usage: $0 v<version>}"; v="${v#v}"
base="${v%%-*}"   # 0.7.13-beta.1 -> 0.7.13 (Apple and Android take numbers only)
bad=0
same() { if [ "$2" != "$3" ]; then echo "::error::$1 says '$2', expected '$3'"; bad=1; fi; }
json() { node -p "require('./$1')$2"; }
lock() { awk -v n="name = \"$2\"" '$0 == n {getline; gsub(/version = |"/, ""); print; exit}' "$1"; }

same package.json "$(json package.json .version)" "$v"
same package-lock.json "$(json package-lock.json .version)" "$v"
same tauri.conf.json "$(json src-tauri/tauri.conf.json .version)" "$v"
IFS=. read -r ma mi pa <<<"$base"
code=$((ma * 1000000 + mi * 1000 + pa))
same "tauri.conf.json versionCode" "$(json src-tauri/tauri.conf.json .bundle.android.versionCode)" "$code"
for d in src-tauri server; do same "$d/Cargo.toml" "$(sed -n 's/^version = "\(.*\)"/\1/p' "$d/Cargo.toml" | head -1)" "$v"; done
same src-tauri/Cargo.lock "$(lock src-tauri/Cargo.lock zomello)" "$v"
same server/Cargo.lock "$(lock server/Cargo.lock zomello-server)" "$v"
for f in src-tauri/gen/apple/project.yml src-tauri/gen/apple/zomello_iOS/Info.plist src-tauri/gen/apple/NotificationService/Info.plist; do
  # Each names the version twice per app: as the version and as the build.
  other=$(grep -oE '(<string>|(ShortVersionString|BundleVersion): "?)[0-9]+\.[0-9]+\.[0-9]+' "$f" | grep -oE '[0-9]+\.[0-9]+\.[0-9]+$' | sort -u | tr '\n' ' ')
  same "$f" "${other% }" "$base"
done
if [ -z "$(./scripts/release-notes.sh "$v" --changelog-only)" ]; then echo "::error::CHANGELOG.md has no '## $v' section"; bad=1; fi
note="fastlane/metadata/android/en-US/changelogs/$code.txt"
if [ ! -s "$note" ]; then echo "::error::$note is missing (F-Droid's What's new)"; bad=1
elif [ "$(wc -m <"$note")" -gt 500 ]; then echo "::error::$note is over 500 characters"; bad=1; fi
[ "$bad" = 0 ] && echo "Zomello $v is ready to release."
exit "$bad"
