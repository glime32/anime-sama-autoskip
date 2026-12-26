#!/bin/sh
# Appelé toutes les vingt minutes (installer.sh) : met la mesure des saisons demandées dans la file de calculs, s'il y a
# quelque chose à faire et que personne ne se sert du PC.
ici=$(dirname "$(readlink -f "$0")")
sh "$ici/calme.sh" || exit 0
calcul --etat | jq -e '[.calculs[], .attente[]] | any(.id | tostring | contains("autoskip-saisons"))' > /dev/null && exit 0
reste=$(node "$ici/mesurer.mjs" --reste 2> /dev/null)
[ "${reste:-0}" -gt 0 ] || exit 0
# Un relais local qui plafonne tout à 8 Mbit/s et coupe si la box répond lentement
bride=$(command -v doucement || echo "$HOME/claude/tools/dependances/doucement")
[ -x "$bride" ] || exit 1
cd "$ici/../.." || exit 1
exec calcul autoskip-saisons --petit --estime "$((reste * 4 + 3))m" --titre 'AutoSkip : sauts des prochains épisodes' -- "$bride" 1000 node "$ici/mesurer.mjs"
