# Journal

## 2.3.0 · Relu · 23/12/2026

### Corrigé
- « Ending passé » pouvait s'afficher sans que la vidéo ait bougé. Un saut n'est annoncé qu'une fois la position relue ; sinon il est retenté, puis un bouton reste.
- Une autre extension, qui reprend les vidéos où on s'était arrêté, ramenait la vidéo en arrière juste après un saut et plaçait l'épisode préchargé à la position de l'épisode en cours. C'est repéré, et remis en place.
- Reculer ou avancer soi-même dans un passage le laisse jouer, même si ses horaires changent ensuite.
- Les boutons du lecteur restaient affichés sur l'épisode suivant.
- L'arrivée après l'opening n'était pas toujours chargée d'avance : le morceau à charger est choisi d'après l'horodatage du flux.
- L'épisode préchargé perdait ses 2 à 3 premières secondes.
- Anime-Skip : la fiche d'un autre épisode n'est plus prise pour la bonne.

### Changé
- Une base seule que rien ne confirme propose un bouton « Passer » au lieu de sauter. Pareil quand le générique défile sur une vraie scène.
- Tant qu'une base lente n'a pas répondu (45 s au plus), l'opening n'est pas sauté sur la foi des deux autres.

### Nouveau
- Journal de chaque épisode : horaires et leur source, sauts, gestes, attentes, erreurs. Bouton « Journal ».
- Écoute d'avance des épisodes (son et images), éteinte : elle n'est pas encore validée.

## 2.1.0 · Oreille · 22/12/2026

### Nouveau
- Empreinte audio refaite (32 bits par trame, trames recouvertes) : un passage est reconnu quel que soit son décalage. Vérifiée sur My Hero Academia, Jujutsu Kaisen, Frieren et Dan Da Dan.
- L'eyecatch absent des bases est retrouvé grâce aux épisodes déjà vus de la saison. Sans aucune base, l'opening est trouvé dès le 2e épisode et l'eyecatch au 3e.
- L'extension se recharge seule quand sa version change, et reprend dans l'épisode ouvert, sans actualiser la page.

### Corrigé
- Openings mal placés quand les bases se contredisent (S2E16 : 1:33 au lieu de 0:27) : la musique tranche.
- Les positions audio suivent l'horodatage du flux ; la playlist s'en écarte de 0 à 4 s.
- Anime-Skip met parfois 20 s à répondre : la réponse vide n'est plus gardée 30 jours, et la série est stockée sur le disque.
- Eyecatchs des bases décalés de 2 à 4 s quand le début d'opening était mal saisi.
- Le lecteur pouvait démarrer sans les réglages, et ne rien passer.
- Le bouton « Vider le cache » échouait.

### Changé
- Plus aucun téléchargement en double : l'audio vient des segments que le lecteur charge déjà.
