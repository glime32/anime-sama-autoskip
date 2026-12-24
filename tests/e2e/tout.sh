#!/bin/sh
# Un essai réel par bug déjà vu, sans fenêtre et muet. À passer avant chaque sortie, sur l'autre PC. Quatre lots qui ne
# dépendent pas l'un de l'autre, à lancer ensemble (environ 3 min) :
#   for l in a b c d; do tests/banc/fixe.sh --essai tout-$l "sh tests/e2e/tout.sh $l"; done
#   puis --journal tout-a, tout-b, tout-c, tout-d
export MODELE="${MODELE:-$HOME/banc-autoskip/profils/profil-modele}"
export HELIUM="${HELIUM:-$HOME/helium-maison/sorties/v3-0.23.4.1-7/helium}"
cd "$(dirname "$0")/../.." || exit 1
S=my-hero-academia
rates=0
essai() {
  nom=$1; shift
  if sortie=$(timeout 320 node "$@" 2>&1); then echo "bon   $nom"; else echo "RATÉ  $nom"; rates=$((rates + 1)); fi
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
    essai "lecteur suivant mort" tests/e2e/panne.mjs $S/saison3 17 1290 --panne mort
    essai "lien perdu au milieu" tests/e2e/panne.mjs $S/saison3 17 300 --panne coupe --limite 80
    essai "serveur en panne, réserve qui joue encore" tests/e2e/panne.mjs $S/saison3 17 300 --panne refus --limite 80 ;;
esac
[ $rates = 0 ] && echo "tout est bon" || echo "$rates raté(s)"
