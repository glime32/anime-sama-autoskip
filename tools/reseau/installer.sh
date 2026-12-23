#!/bin/sh
# Pose l'hôte natif « com.glime.autoskip » : sans lui, l'extension ne sait pas reconnaître un partage de connexion,
# et n'écoute donc pas les épisodes à l'avance d'elle-même.
#   installer.sh             pour Helium et Chromium, s'ils sont là
#   installer.sh --retirer   enlève tout
set -e
cd "$(dirname "$(readlink -f "$0")")"
programme=$HOME/.local/bin/autoskip-reseau
config=${XDG_CONFIG_HOME:-$HOME/.config}

for navigateur in net.imput.helium chromium; do
	[ -d "$config/$navigateur" ] || continue
	fiche=$config/$navigateur/NativeMessagingHosts/com.glime.autoskip.json
	if [ "$1" = --retirer ]; then
		[ ! -e "$fiche" ] || rm "$fiche"
		continue
	fi
	mkdir -p "$(dirname "$fiche")"
	cat > "$fiche" <<FIN
{
  "name": "com.glime.autoskip",
  "description": "AutoSkip : la connexion est-elle un partage de téléphone ?",
  "path": "$programme",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://ioappboflhehapjnmelbjjnefpglopec/", "chrome-extension://akibabdjdklomogmifkejgpjlgallglc/"]
}
FIN
	echo "fiche posée : $fiche"
done
if [ "$1" = --retirer ]; then
	[ ! -e "$programme" ] || rm "$programme"
	echo retiré
else
	install -Dm755 autoskip-reseau "$programme"
fi
