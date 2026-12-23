#!/bin/sh
# Validation sur tout le corpus : empreintes des musiques officielles, l'oreille seule face aux fiches découpées à la
# main, puis la note de la version (bases + oreille) et celle de l'analyse d'avance (son + images).
# Se relance sans rien refaire : les empreintes déjà faites sont gardées.
#   sh tests/banc/valider.sh [données]
d=$1
for x in ../donnees ../corpus ../data; do [ -z "$d" ] && [ -d "$x" ] && d=$x; done
[ -d "$d" ] || { echo "dossier de données introuvable"; exit 1; }
echo "== musiques officielles"; node tests/banc/themes.mjs "$d"
echo "== oreille seule"; node tests/banc/oreille.mjs "$d" --detail
echo "== bases + oreille"; node tests/banc/noter.mjs "$d" . "" --sans-avance --detail
echo "== sans Anime-Skip"; node tests/banc/noter.mjs "$d" . "" --sans-avance --sans-anime-skip
echo "== analyse d'avance"; node tests/banc/noter.mjs "$d" . "" --detail
echo "== fini"
