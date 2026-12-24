#!/bin/sh
# Relevé, règle, planche des instants douteux et planches de toutes les phrases sautées, pour des saisons entières de My Hero Academia. Sur l'autre PC, par la file :
#   calcul autoskip-68 --estime 55m -- sh tests/banc/repetes-saisons.sh 6:49918:25 7:54789:21 8:60098:10
# Coupé, il repart où il en était avec la même commande. Résultat : ~/banc-autoskip/repetes-68/
cd "$(dirname "$0")/../.." || exit 1
banc="$HOME/banc-autoskip"
sortie="$banc/repetes-68"
mkdir -p "$sortie"
set_releve=""
for x in "$@"; do
  s=${x%%:*}; n=${x##*:}
  set_releve="$set_releve my-hero-academia/saison$s $banc/releve/s$s 1-$n"
done
# shellcheck disable=SC2086
node --max-old-space-size=600 tests/banc/releve.mjs $set_releve || echo "des épisodes manquent" > "$sortie/manque.txt"
for x in "$@"; do
  s=${x%%:*}; n=${x##*:}; mal=${x#*:}; mal=${mal%%:*}
  (
    nice -n 15 node --max-old-space-size=600 tests/banc/prouver.mjs "$banc/releve/s$s" "src/data/$mal.json" "2-$n" --json "$sortie/p$s.json" --detail > "$sortie/p$s.txt" 2>&1
    nice -n 15 node --max-old-space-size=600 tests/banc/douteux.mjs "$banc/releve/s$s" "src/data/$mal.json" "2-$n" "$sortie/douteux$s.png" > "$sortie/douteux$s.txt" 2>&1
    nice -n 15 node --max-old-space-size=600 tests/banc/phrases.mjs "$banc/releve/s$s" "src/data/$mal.json" "2-$n" "$sortie/phrases$s" > "$sortie/phrases$s.txt" 2>&1
  ) &
done
wait
date > "$sortie/fini.txt"
