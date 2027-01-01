#!/bin/bash
# Runs each iPhone flow on its own, so one failure doesn't hide the rest.
#   ios-flows.sh <simulator id> <output folder> flow1 flow2 …
cd "$(dirname "$0")/../.." || exit 1
set -a; . ./.env.qa; . scripts/qa/ios-env.sh; set +a
export JAVA_HOME=$(ls -d "$HOME"/.local/jdk/*/Contents/Home | head -1); export PATH="$JAVA_HOME/bin:$HOME/.maestro/bin:$PATH"
udid=$1 out=$2; shift 2
envs=(); for v in $(compgen -v | grep '^QA_'); do envs+=(-e "$v=${!v}"); done
for f in "$@"; do
  if maestro --device "$udid" test "${envs[@]}" --test-output-dir "$out/mo-$f" ".maestro/$f.yaml" > "$out/ios-$f.txt" 2>&1; then echo "PASS $f"; else echo "FAIL $f: $(grep -m1 FAILED "$out/ios-$f.txt")"; fi
done
