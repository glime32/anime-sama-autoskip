#!/bin/sh
# Plusieurs planches de paires.mjs d'un coup, sur l'autre PC :
#   tests/banc/fixe.sh --essai planches5 'sh tests/banc/planches.sh s5 41587 3:start:0:128:5 6:afterOp:188:248:3'
# Résultat : ~/banc-autoskip/planches-s5/ÉPISODE-ZONE.png
saison=$1; mal=$2; shift 2
cd "$(dirname "$0")/../.." || exit 1
sortie="$HOME/banc-autoskip/planches-$saison"
mkdir -p "$sortie"
for p in "$@"; do
  ep=${p%%:*}; reste=${p#*:}; zone=${reste%%:*}
  nice -n 15 node tests/banc/paires.mjs "$HOME/banc-autoskip/releve/$saison" "src/data/$mal.json" "$ep" "$zone" "${reste#*:}" "$sortie/$ep-$zone.png"
done
