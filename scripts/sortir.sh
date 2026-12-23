#!/bin/sh
# Sort une version : les fichiers de la branche de travail arrivent d'un coup sur main, dans le dossier que le
# navigateur charge (il se recharge seul quand le numéro change). Seulement après un essai réel réussi.
#   scripts/sortir.sh "message du commit" "nom de la version" [--pousser]
set -e
message=$1
nom=$2
ici=$(cd "$(dirname "$0")/.." && pwd)
main=$(git -C "$ici" worktree list --porcelain | awk '/^worktree /{w=$2} /^branch refs\/heads\/main$/{print w}')
branche=$(git -C "$ici" branch --show-current)
v=$(jq -r .version "$ici/manifest.json")
non() { echo "pas sorti : $1" >&2; exit 1; }

[ -n "$message" ] && [ -n "$nom" ] || non "il faut un message et un nom"
[ "$branche" != main ] || non "à lancer depuis la branche de travail"
[ -z "$(git -C "$ici" status --porcelain)" ] || non "la branche de travail n'est pas rangée"
[ -z "$(git -C "$main" status --porcelain)" ] || non "$main a des modifications"
! git -C "$ici" rev-parse -q --verify "refs/tags/v$v" > /dev/null || non "v$v existe déjà"
grep -q "^## $v " "$ici/CHANGELOG.md" || non "CHANGELOG sans $v"
# Sur l'autre PC s'il répond : le portable est souvent sur des genoux
if [ -f "${XDG_CONFIG_HOME:-$HOME/.config}/autoskip/fixe" ]; then
  "$ici/tests/banc/fixe.sh" 'node --test tests/unit/*.test.mjs > /dev/null 2>&1 && echo tout-passe' 2> /dev/null | grep -q tout-passe || non "des essais échouent, ou le PC fixe ne répond pas"
else
  (cd "$ici" && node --test tests/unit/*.test.mjs > /dev/null 2>&1) || non "des essais échouent"
fi

# Rien de personnel (une chaîne interdite par ligne). Le nom du site est dans celui du dépôt : permis ici.
liste="${XDG_CONFIG_HOME:-$HOME/.config}/publier/motifs"
if [ -f "$liste" ]; then
  while IFS= read -r m; do
    [ -n "$m" ] || continue
    case $(basename "$main") in *"$m"*) continue ;; esac
    ! git -C "$ici" grep -qIi -e "$m" || non "chaîne interdite"
  done < "$liste"
fi

git -C "$main" pull -q --ff-only
git -C "$main" read-tree -m -u HEAD "$branche"
git -C "$main" checkout -q HEAD -- update.xml
git -C "$main" commit -q -m "v$v : $message"
git -C "$main" tag -a "v$v" -m "v$v · $nom"
echo "v$v est dans $main"
[ "$3" = --pousser ] && git -C "$main" push -q origin main "v$v" && echo "poussée"
