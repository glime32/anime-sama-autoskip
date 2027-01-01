#!/bin/sh
# Un essai réel par bug déjà vu, sans fenêtre et muet. À passer avant chaque sortie, sur l'autre PC. Sept lots, l'un après
# l'autre : lancés ensemble, le PC est trop chargé et des essais ratent à tort (24/12). Le lot f se passe de réseau.
#   tests/banc/fixe.sh --essai tout-a "sh tests/e2e/tout.sh a", attendre la fin (--journal tout-a), puis b, c, d, e, g
export MODELE="${MODELE:-$HOME/banc-autoskip/profils/profil-modele}"
export HELIUM="${HELIUM:-$HOME/helium-maison/sorties/v3-0.23.4.1-7/helium}"
cd "$(dirname "$0")/../.." || exit 1
S=my-hero-academia
rates=0
n=0
# QUI=2 : seulement le deuxième essai du lot. BRIDE=http://127.0.0.1:PORT : tout le réseau par ce relais
essai() {
  nom=$1; shift
  n=$((n + 1)); [ -z "${QUI:-}" ] || [ "$QUI" = $n ] || return 0
  if sortie=$(timeout 380 node "$@" 2>&1); then echo "bon   $nom"; else echo "RATÉ  $nom"; rates=$((rates + 1)); fi
  printf '%s\n' "$sortie" | tail -n "${LIGNES:-3}" | cut -c1-260 | sed 's/^/        /'
}
case $1 in
  a)
    essai "résumés : le prouvé sauté, le neuf gardé" tests/e2e/resumes.mjs $S/saison4 38408 16 12 22
    essai "résumés après l'opening" tests/e2e/resumes.mjs $S/saison5 41587 6:apres 15:apres
    essai "touche S, et flèche droite dans un opening" tests/e2e/resumes.mjs $S/saison4 38408 16:s:3 5:fleche ;;
  b)
    essai "plein écran : F et le bouton mêlés" tests/e2e/plein.mjs $S/saison3 4 --suite --limite 300
    essai "saison 6 : résumés sautés, souvenirs gardés" tests/e2e/resumes.mjs $S/saison6 49918 13 12 6:apres
    essai "saisons 7 et 8" tests/e2e/resumes.mjs $S/saison7 54789 21 13:apres ;;
  c)
    essai "clavier après l'épisode suivant, plein écran" tests/e2e/touches.mjs $S/saison3 1 1392 --plein
    essai "saison suivante, sans rien toucher" tests/e2e/saison.mjs $S/saison3 25 1392 --plein
    essai "barre et « Raté », trois lecteurs" tests/e2e/barre.mjs $S/saison4 3 "$HOME/banc-autoskip/barre" --lecteurs Vidmoly,Uqload,VOE --limite 140 ;;
  d)
    essai "lecteur suivant mort" tests/e2e/panne.mjs $S/saison3 17 1290 --panne mort --limite 240
    essai "lien perdu au milieu" tests/e2e/panne.mjs $S/saison3 17 300 --panne coupe --limite 120
    essai "serveur en panne, réserve qui joue encore" tests/e2e/panne.mjs $S/saison3 17 300 --panne refus --limite 120 ;;
  e)
    essai "que du SD : proposé, jamais pris" tests/e2e/panne.mjs $S/saison3 17 300 --panne sd --limite 160
    essai "Vidmoly et Uqload dans leur version HD" tests/e2e/hauteurs.mjs $S/saison6 6 --lecteurs Vidmoly,Uqload
    essai "mise à jour, page ouverte" tests/e2e/maj.mjs "$HOME/extensions/anime-sama-autoskip" ;;
  g)
    for l in Vidmoly Uqload VOE; do essai "tout caché en plein écran, $l" tests/e2e/cacher.mjs $S/saison3 4 "$HOME/banc-autoskip/cacher" --lecteur $l --limite 120
      for c in discret relance lecteur maj chasse retour; do essai "tout caché, $l, $c" tests/e2e/cacher.mjs $S/saison3 4 "$HOME/banc-autoskip/cacher" --lecteur $l --cas $c --limite 170; done; done
    for o in "Vidmoly" "Vidmoly --tot" "Vidmoly --laisser" "Uqload"; do essai "« Reprendre la lecture ? », $o" tests/e2e/reprendre.mjs $S/saison3 4 "$HOME/banc-autoskip/cacher" --lecteur $o; done ;;
  # Faux site et petite vidéo servis ici. AVANT : la version déjà dans la page (c'est elle qui se recharge) ; APRES : celle
  # qui arrive. Le défaut du 25/12 ne vient qu'une fois de temps en temps : FOIS passages, ENSEMBLE à la fois, ~70 s chacun,
  # et surtout sa cause, présente à chaque fois : l'ancien épisode redemandé au serveur.
  f)
    d=$(mktemp -d)
    seq "${FOIS:-9}" | xargs -P "${ENSEMBLE:-3}" -I{} sh -c 'timeout 140 node tests/e2e/local.mjs refus "$0" "$1" > "$2/{}" 2>&1 || mv "$2/{}" "$2/{}.rate"' "${AVANT:-.}" "${APRES:-.}" "$d"
    n=$(find "$d" -name '*.rate' | wc -l)
    echo "page rechargée seule sur l'épisode suivant : $((${FOIS:-9} - n)) bons sur ${FOIS:-9}"
    encore=$(grep -c 'serveur :.*/e/8$' "$d"/* | grep -vc ':1$')
    echo "ancien épisode redemandé après le rechargement : $encore fois sur ${FOIS:-9}"
    [ "$n" = 0 ] || { rates=$((rates + 1)); grep -h "RATÉ\|échec" "$d"/*.rate | cut -c1-200 | sort | uniq -c; }
    [ -n "${SEUL:-}" ] || {
      essai "mise à jour, onglet vivant" tests/e2e/local.mjs ouverte "${AVANT:-.}" "${APRES:-.}"
      essai "mise à jour, onglet gelé" tests/e2e/local.mjs gelee "${AVANT:-.}" "${APRES:-.}"
    } ;;
esac
[ $rates = 0 ] && echo "tout est bon" || echo "$rates raté(s)"
