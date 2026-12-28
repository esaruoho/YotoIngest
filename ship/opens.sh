#!/bin/bash
# REPORT-CARD >> features/shippable-app.feature
# opens.sh <app>: opens it in the background on a pretend account, stops its engine by force, and checks that it starts again by itself.
set -euo pipefail
cd "$(dirname "$0")/.."; APP="$1"; NAME="$(basename "$APP" .app)"; W="$(mktemp -d)"; T=""
node test/fake-yoto.mjs > "$W/env" & F=$!
trap 'kill $F $T 2>/dev/null || true; rm -rf "$W"' EXIT
for _ in $(seq 40); do [ -s "$W/env" ] && break; sleep 0.5; done
E=(); while IFS= read -r l; do E+=(--env "$l"); done < <(tr ' ' '\n' < "$W/env" | tr -d "'")
OLD="$(pgrep -x "$NAME" || true)"
open -n -g "${E[@]}" "$APP"
for _ in $(seq 40); do T="$(pgrep -x "$NAME" | grep -vxF -e "${OLD:-none}" | head -1 || true)"; [ -n "$T" ] && break; sleep 0.5; done
engine() { for _ in $(seq 40); do N="$(pgrep -P "$T" -x node || true)"; [ -n "$N" ] && [ "$N" != "${1:-}" ] && { echo "$N"; return; }; sleep 0.5; done; return 1; }
A="$(engine)" || { echo "The engine did not start"; exit 1; }; sleep 4; kill -9 "$A"
B="$(engine "$A")" || { echo "The engine did not start again"; exit 1; }; sleep 4
kill -0 "$B" && kill -0 "$T" && echo "Opened, and the engine started again by itself ($A -> $B)"
