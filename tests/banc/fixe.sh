#!/bin/sh
# Lance les travaux lourds du banc sur le PC fixe (dossier ~/banc-autoskip, projet recopié à chaque appel).
#   fixe.sh COMMANDE…                    attend le résultat (45 s au plus)
#   fixe.sh --fond NOM COMMANDE…         travail long, détaché ; journal dans journaux/NOM.log
#   fixe.sh --essai NOM COMMANDE…        essai en navigateur, détaché, depuis le même chemin qu'ici (l'identifiant de
#                                        l'extension en dépend) ; journal pareil
#   fixe.sh --journal NOM                fin du journal, et si le travail tourne encore
#   fixe.sh --arreter NOM                arrête ce travail-là et ce qu'il a lancé
#   fixe.sh --prendre CHEMIN DESTINATION rapporte un fichier ou un dossier
# ~/.config/autoskip/fixe donne l'autre PC : hote=nom@adresse et cle=chemin de la clé ssh
[ ! -e "$HOME/.local/state/fixe/rien-envoyer" ] || { echo "PC fixe en pause, à sa demande" >&2; exit 1; }
. "${XDG_CONFIG_HOME:-$HOME/.config}/autoskip/fixe" || { echo "pas de ~/.config/autoskip/fixe" >&2; exit 1; }
ssh="ssh -o BatchMode=yes -o ConnectTimeout=5 -o ControlMaster=auto -o ControlPath=$HOME/.ssh/sockets/banc-%C -o ControlPersist=120 -i $cle"
la_bas() { printf 'cd ~/banc-autoskip/projet && %s\n' "$1" | $ssh "$hote" sh; }
envoyer() {
  projet=$(cd "$(dirname "$0")/../.." && pwd)
  rsync -a --delete --exclude .git --exclude dist -e "$ssh" "$projet/" "$hote:banc-autoskip/projet/"
}

case $1 in
  --essai)
    nom=$2; shift 2
    projet=$(cd "$(dirname "$0")/../.." && pwd)
    printf 'mkdir -p "%s" ~/banc-autoskip/journaux\n' "$projet" | $ssh "$hote" sh
    rsync -a --delete --exclude .git --exclude dist -e "$ssh" "$projet/" "$hote:$projet/"
    la_bas "systemd-run --user --quiet --collect --unit=autoskip-$nom -p Nice=15 -p RuntimeMaxSec=900 --working-directory=$projet sh -c '{ $*; } > ~/banc-autoskip/journaux/$nom.log 2>&1' && echo lancé : $nom" ;;
  --prendre) exec rsync -a -e "$ssh" "$hote:banc-autoskip/$2" "$3" ;;
  --journal) la_bas "tail -n ${3:-8} ../journaux/$2.log; systemctl --user is-active autoskip-$2" ;;
  --arreter) la_bas "systemctl --user stop autoskip-$2" ;;
  --fond)
    nom=$2; shift 2
    envoyer && la_bas "mkdir -p ../journaux && systemd-run --user --quiet --collect --unit=autoskip-$nom -p Nice=15 -p RuntimeMaxSec=7200 --working-directory=\$HOME/banc-autoskip/projet sh -c '{ $*; } > ../journaux/$nom.log 2>&1' && echo lancé : $nom" ;;
  *) envoyer && la_bas "timeout 45 sh -c '$*'" ;;
esac
