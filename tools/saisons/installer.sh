#!/bin/sh
# Les sauts des autres animes, calculés par un autre PC.
#   installer.sh DOSSIER           sur le PC où il regarde : l'extension note ses demandes dans ce dossier, partagé entre les
#                                  deux PC, et y lit les résultats
#   installer.sh DOSSIER --mesure  sur le PC qui calcule : pareil, plus un minuteur toutes les vingt minutes
#   installer.sh --retirer
set -e
ici=$(dirname "$(readlink -f "$0")")
config=${XDG_CONFIG_HOME:-$HOME/.config}
unites=$config/systemd/user
if [ "$1" = --retirer ]; then
	systemctl --user disable --now autoskip-saisons.timer 2> /dev/null || true
	for f in "$config/autoskip/saisons" "$unites/autoskip-saisons.timer" "$unites/autoskip-saisons.service"; do [ ! -e "$f" ] || rm "$f"; done
	systemctl --user daemon-reload
	echo "retiré ; les mesures déjà faites restent"
	exit
fi
case $1 in /*) ;; *) echo "il faut le chemin complet du dossier partagé" >&2; exit 2 ;; esac
mkdir -p "$1/demandes" "$1/pretes" "$config/autoskip"
printf '%s\n' "$1" > "$config/autoskip/saisons"
sh "$ici/../reseau/installer.sh"
[ "$2" = --mesure ] || exit 0
mkdir -p "$unites"
cat > "$unites/autoskip-saisons.service" <<FIN
[Unit]
Description=AutoSkip : demandes de saisons à mesurer

[Service]
Type=oneshot
Nice=19
ExecStart=/bin/sh "$ici/lancer.sh"
FIN
cat > "$unites/autoskip-saisons.timer" <<FIN
[Unit]
Description=AutoSkip : demandes de saisons, toutes les vingt minutes

[Timer]
OnBootSec=10min
OnCalendar=*-*-* 8..23:00/20
RandomizedDelaySec=60

[Install]
WantedBy=timers.target
FIN
systemctl --user daemon-reload
systemctl --user enable --now autoskip-saisons.timer
echo "minuteur posé"
