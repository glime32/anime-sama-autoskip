#!/bin/sh
# Ce qui est vraiment répété, sur tout le corpus, cinq épisodes à la fois. Résultats dans ~/banc-autoskip/repetes.
#   calcul autoskip-repetes --estime 12m -- sh tests/banc/repetes.sh
d=$HOME/banc-autoskip
r=$d/repetes
mkdir -p "$r"
for x in "$d"/donnees/*/*/vostfr; do
  [ "$(ls "$x" | grep -c '^[0-9]*\.pcm$')" -gt 1 ] || continue
  nom=$(echo "${x#"$d/donnees/"}" | sed 's,/vostfr,,; s,/,_,')
  for p in 0 1 2 3 4; do echo "$x $nom $p"; done
done > "$r/liste"
n=$(wc -l < "$r/liste")
xargs -P 5 -L 1 sh -c '[ -s "$0/$2-$3.txt" ] || { node tests/banc/repetes.mjs "$1" --part "$3" --parts 5 --json "$0/$2-$3.json" > "$0/tmp-$2-$3" 2>&1 && mv "$0/tmp-$2-$3" "$0/$2-$3.txt"; }; [ -z "$CALCUL_AVANCEMENT" ] || echo "$(ls "$0" | grep -c "txt$") '"$n"' ? épisodes comparés" > "$CALCUL_AVANCEMENT"' "$r" < "$r/liste"
