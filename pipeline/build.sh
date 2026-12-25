#!/bin/zsh
# Rebuild every derived layer from data-cache/ (downloads: see fetch.py). Stages run in dependency order.
set -e
cd "$(dirname "$0")/.."
py() { nice .venv/bin/python -I -W ignore "pipeline/$1.py" "${@:2}"; }
from=${1:-osm}
stages=(osm "dem build" "imagery mosaic" hydro "dem finish" "imagery finish" "imagery pyramid" structures buildings mesh decks airport landmarks monument/build models detail places pack match/bowl match/crowd match/build)
on=0
for s in $stages; do
  [[ "$s" == "$from" ]] && on=1
  (( on )) || continue
  [[ -f "pipeline/${s%% *}.py" ]] || { echo "skip $s"; continue }
  echo "== $s"; py ${=s}
done
