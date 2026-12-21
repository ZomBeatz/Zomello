#!/usr/bin/env bash
# The notes for a GitHub release: which file to pick, then this version's section of CHANGELOG.md.
# ./scripts/release-notes.sh 0.7.13   (a pre-release like 0.7.13-beta.1 can use the section for 0.7.13)
set -euo pipefail
cd "$(dirname "$0")/.."
v="${1#v}"
section() { awk -v h="## $1" '$0 == h {on=1; next} on && /^## / {exit} on' CHANGELOG.md; }
notes="$(section "$v")"
[ -n "$notes" ] || notes="$(section "${v%%-*}")"
if [ "${2:-}" = "--changelog-only" ]; then printf '%s\n' "$notes" | sed '/./,$!d'; exit 0; fi
cat <<'TOP'
**Which file do I need?** The table in the [README](https://github.com/ZomBeatz/Zomello#quick-start) says which one fits your device. The `zomello-server` files are only for running your own server.

TOP
printf '%s\n' "$notes" | sed '/./,$!d'
