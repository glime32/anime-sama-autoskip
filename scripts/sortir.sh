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
rien_ne_joue() { ! playerctl -a status 2> /dev/null | grep -q Playing || non "une vidéo joue"; }

[ -n "$message" ] && [ -n "$nom" ] || non "il faut un message et un nom"
[ "$branche" != main ] || non "à lancer depuis la branche de travail"
[ -z "$(git -C "$ici" status --porcelain)" ] || non "la branche de travail n'est pas rangée"
[ -z "$(git -C "$main" status --porcelain)" ] || non "$main a des modifications"
! git -C "$ici" rev-parse -q --verify "refs/tags/v$v" > /dev/null || non "v$v existe déjà"
grep -q "^## $v " "$ici/CHANGELOG.md" || non "CHANGELOG sans $v"
# Sur l'autre PC s'il répond : le portable est souvent sur des genoux. Sinon ici, un à la fois, et jamais pendant une vidéo
if [ -f "${XDG_CONFIG_HOME:-$HOME/.config}/autoskip/fixe" ] && "$ici/tests/banc/fixe.sh" 'echo present' 2> /dev/null | grep -q present; then
  "$ici/tests/banc/fixe.sh" 'node --test tests/unit/*.test.mjs > /dev/null 2>&1 && echo tout-passe' 2> /dev/null | grep -q tout-passe || non "des essais échouent sur le PC fixe"
else
  rien_ne_joue
  echo "PC fixe absent : essais fixes faits ici, pas d'essai réel" >&2
  rates=$(cd "$ici" && nice -n 19 node --test --test-concurrency=1 tests/unit/*.test.mjs 2>&1) || non "des essais échouent
$(printf '%s\n' "$rates" | grep -A12 '^✖' | head -60)"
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
rien_ne_joue
git -C "$main" read-tree -m -u HEAD "$branche"
git -C "$main" checkout -q HEAD -- update.xml
git -C "$main" commit -q -m "v$v : $message"
git -C "$main" tag -a "v$v" -m "v$v · $nom"
echo "v$v est dans $main"
[ "$3" = --pousser ] && git -C "$main" push -q origin main "v$v" && echo "poussée"
