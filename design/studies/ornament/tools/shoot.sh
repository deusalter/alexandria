#!/bin/sh
# dev helper: tools/shoot.sh <dir> <id>[:query] ...   e.g. tools/shoot.sh _now vine sigil:ground=dark
# run from anywhere; shoots ?solo=<id> plates at scale 2 into shots/<dir>/<id>[-suffix].png, in parallel
cd "$(dirname "$0")/../../../.." || exit 1
dir=$1; shift; mkdir -p design/studies/ornament/shots/$dir
for spec in "$@"; do
  id=${spec%%:*}; qs=""; name=$id
  case "$spec" in *:*) qs="&${spec#*:}"; name="$id-$(echo "${spec#*:}" | tr '&=,/' '----')";; esac
  ( node design/tools/shot.mjs "design/studies/ornament/index.html?solo=$id$qs" "design/studies/ornament/shots/$dir/$name.png" --scale ${SCALE:-2} --quiet 2>&1 | grep -v '^\[shot\]' | head -8 ) &
done
wait
