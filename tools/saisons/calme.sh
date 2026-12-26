#!/bin/sh
# Sort en 0 si personne ne joue ni ne regarde rien sur ce PC, et qu'il n'est pas entre 0 h 40 et 8 h. Sinon, dit pourquoi en
# un mot, jamais ce qui est regardé.
non() { echo "$1"; exit 1; }
h=$(date +%H%M)
[ "$h" -ge 0800 ] || [ "$h" -lt 0040 ] || non heure
LC_ALL=C pactl list sink-inputs 2> /dev/null | grep -q 'Corked: no' && non son
playerctl -a status 2> /dev/null | grep -q Playing && non lecture
gamemoded -s 2> /dev/null | grep -q 'is active' && non gamemode
pgrep -x 'gamescope.*|wineserver|sober|cs2' > /dev/null && non jeu
pgrep -f '^[^ ]*java .*(net\.minecraft\.client|KnotClient)' > /dev/null && non minecraft
# Un autre essai télécharge déjà, avec sa propre bride : jamais les deux à la fois
pgrep -f '^[^ ]*node .*/bride\.mjs ' > /dev/null && non essai
exit 0
