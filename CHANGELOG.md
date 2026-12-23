# Journal

## 2.5.2 · Deux avis · 23/12/2026

### Corrigé
- Une fiche Anime-Skip peut se tromper toute seule (Mushoku Tensei E3 : 95 s d'histoire prises pour l'opening). Quand la musique officielle est connue, il lui faut l'accord d'une autre base ou de l'oreille ; sinon, un bouton.

## 2.5.1 · VOE · 23/12/2026

### Corrigé
- VOE sert certains épisodes en morceaux MP4, son et image séparés : l'oreille n'y entendait rien et seul le son était chargé d'avance. Les deux marchent maintenant, comme sur Vidmoly et Uqload.
- VOE change aussi les jetons de ses adresses d'une lecture à l'autre : ce qui est chargé d'avance sert vraiment.

## 2.5.0 · Identité · 23/12/2026

### Corrigé
- Le bon anime est trouvé d'après le nombre d'épisodes affiché par le site : Hunter x Hunter prenait la version de 1999, Sakamoto Days une saison pas encore sortie. Ils n'avaient donc ni base ni musique.
- Saisons que MyAnimeList coupe en deux (Sakamoto Days, Spy x Family, Mushoku Tensei, Re:Zero) : la deuxième moitié a maintenant ses horaires et ses musiques.
- Fiche Anime-Skip fausse (Solo Leveling E4, 27 s de retard) : la musique l'emporte quand une autre base la soutient ou qu'elle est reconnue sur 20 s.
- Une musique d'opening jouée sur une scène de fin n'est plus prise pour l'ending.

### Nouveau
- Épisodes en version 25 images/s, 4 % plus rapides (Hunter x Hunter) : leurs musiques sont reconnues aussi.

## 2.4.1 · Calage · 23/12/2026

### Corrigé
- Fiches Anime-Skip aussi longues que l'épisode (MHA S6E3 à E5) : leurs horaires étaient avancés de 8,6 s, eyecatch compris.
- L'opening entendu recale maintenant toute la fiche de l'épisode : eyecatch, résumé, aperçu.
- Aperçu « prochain épisode » absent des bases (MHA S2E13) : passé de nouveau, sauf au dernier épisode.
- 1,3 s d'opening pouvait rester après un rafraîchissement des horaires.

## 2.4.0 · Musique · 23/12/2026

### Nouveau
- Openings et endings reconnus à leur musique officielle (AnimeThemes), dès le premier épisode d'une saison et sans aucune base. Au banc, sur 40 épisodes de cinq saisons : 40 openings sur 40, 39 endings sur 40 (le dernier épisode n'en a pas), à 0,1 s près. Environ 8 Mo téléchargés une fois par saison.
- Deux bases qui se contredisent : seule la partie sur laquelle elles sont d'accord est sautée.

### Corrigé
- Une base seule se trompait d'opening une fois sur cinq (jusqu'à 90 s d'histoire sautées, par exemple S8E1). Quand la musique est connue, c'est l'oreille qui décide.
- IntroDB reprend des horaires d'AniSkip : les deux ne comptent plus pour deux avis.
- Un ending reconnu à l'oreille ne fait plus partir vers l'épisode suivant s'il reste une scène derrière.
- Les résumés trouvés à l'oreille, perdus dans la 2.3.0, sont de retour.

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
