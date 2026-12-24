#!/bin/sh
# Un essai réel par bug déjà vu, l'un après l'autre, sans fenêtre et muet. À passer avant chaque sortie, sur l'autre PC :
#   tests/banc/fixe.sh --essai tout-a 'sh tests/e2e/tout.sh a' ; pareil avec b ; puis --journal tout-a et tout-b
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
    essai "touche S, et flèche droite dans un opening" tests/e2e/resumes.mjs $S/saison4 38408 16:s:3 5:fleche
    essai "plein écran : F et le bouton mêlés" tests/e2e/plein.mjs $S/saison3 4 --suite --limite 300
    essai "barre et « Raté », trois lecteurs" tests/e2e/barre.mjs $S/saison4 3 "$HOME/banc-autoskip/barre" --lecteurs Vidmoly,Uqload,VOE --limite 140 ;;
  b)
    essai "clavier après l'épisode suivant, plein écran" tests/e2e/touches.mjs $S/saison3 1 1392 --plein
    essai "saison suivante, sans rien toucher" tests/e2e/saison.mjs $S/saison3 25 1392 --plein
    essai "lecteur suivant mort" tests/e2e/panne.mjs $S/saison3 17 1290 --panne mort
    essai "lien perdu au milieu" tests/e2e/panne.mjs $S/saison3 17 300 --panne coupe
    essai "serveur en panne, réserve qui joue encore" tests/e2e/panne.mjs $S/saison3 17 300 --panne refus ;;
esac
[ $rates = 0 ] && echo "tout est bon" || echo "$rates raté(s)"
