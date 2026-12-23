#!/bin/sh
# Collecte puis mesure des saisons entières, sur le PC fixe. Relancé, il reprend où il en était : ce qui est déjà
# collecté ou mesuré n'est pas refait.
#   calcul autoskip-saisons -- sh tests/banc/saisons.sh liens.json 4:38408 5:41587 …      (saison:numéro MyAnimeList)
# Résultats : ~/banc-autoskip/mesures/<numéro>.json, et une planche d'images par saison à côté.
d=$HOME/banc-autoskip
liens=$1
shift
mkdir -p "$d/mesures"
n=0
dire() { [ -z "$CALCUL_AVANCEMENT" ] || echo "$1 $2 ? $3" > "$CALCUL_AVANCEMENT"; }
for x in "$@"; do
  s=${x%:*}
  mal=${x#*:}
  dire $n $# "saison $s"
  if [ ! -s "$d/mesures/$mal.json" ]; then
    node tests/banc/collecte.mjs "$liens" "$d/donnees" "saison$s/" 2
    # Une liste faite quand il n'y avait que quelques épisodes ignore les génériques des autres
    rm -f "$d/donnees/my-hero-academia/saison$s/vostfr/themes.json"
    node tests/banc/themes.mjs "$d/donnees" "academia/saison$s"
    rm -f "src/data/$mal.json"
    node tests/banc/mesurer.mjs "$d/donnees" "$liens" "my-hero-academia/saison$s/vostfr" "$mal" "--planches=$d/planches-$mal" > "$d/mesures/$mal.txt" &&
      mv "src/data/$mal.json" "$d/mesures/$mal.json"
    ls "$d/planches-$mal"/*.png > /dev/null 2>&1 &&
      magick montage "$d/planches-$mal"/*.png -tile 1x -geometry +2+1 -background '#111' "$d/mesures/$mal.png"
  fi
  n=$((n + 1))
done
dire $n $# fini
