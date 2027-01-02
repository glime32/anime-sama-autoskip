# Journal

[English](CHANGELOG.md) · Français

## 2.7.12 · La narration du début · 01/01/2027

### Corrigé
- Son coupé après une pause ou une mise à jour : lancée seule et refusée par le navigateur, la lecture part muette et le premier geste rend le son.
- Seul un appui sur le bouton du son (ou M, les flèches haut et bas, la molette) compte comme un choix. Avant, un lecteur coupé par le navigateur, par lui-même ou pendant une mise à jour était retenu « muet », et chaque épisode s'ouvrait sans le son.
- Le lecteur garde le dernier réglage fait dans la page. Avant, il remettait à chaque lecture celui du chargement : le son rendu au bouton était recoupé après chaque pause.
- Une vidéo coupée sans qu'il l'ait voulu retrouve son volume au premier toucher, ou quand elle est relancée par la notification du téléphone.
- « Muet » choisi pour de bon : l'épisode démarre. Le volume réglé juste avant remettait le son un instant, et le navigateur arrêtait la vidéo.
- À la mise à jour, « muet » est effacé une fois des réglages.

### Banc
- tests/unit/son.test.mjs, et tests/e2e/son-reel.mjs : le vrai site avec la règle de lecture automatique d'Android et un écran tactile. Vidmoly et Uqload.

### Corrigé
- La présentation du monde (« Nous vivons dans une société surhumaine ») revient de loin : un épisode n'était comparé qu'aux quatre d'avant. Il l'est maintenant aussi à ce qui précède l'opening de tous les épisodes d'avant, dans la saison ; le premier d'une saison, à ceux de la saison d'avant. Dans le 4x18, elle rejoue celle du 4x01 à l'image près : 46 s sautées, 0 avant.
- Dans le 5x01, mêmes phrases mais images refaites : jamais sautée d'office. « Passer le résumé » (S) s'affiche de 4:21 à l'opening, et mène d'un coup après lui, à 6:49. La scène de classe qui précède, neuve, reste entière.

### Banc
- tests/banc/releve.mjs --jusque 150 : seulement les premières secondes de chaque épisode, 11 Mo au lieu de 100.

## 2.7.11 · Caché pour de bon · 29/12/2026

### Corrigé
- Tout caché, une mise à jour de l'extension arrivée en plein écran faisait tout revenir. L'état passe maintenant de l'ancien script au nouveau.
- Chassé du plein écran par une autre fenêtre (une page de pub), le retour se fait encore caché, même si le navigateur refuse d'abord de le rendre.
- Sorti du plein écran et revenu dans la minute : toujours caché. Plus tard, tout est là.
- « Reprendre la lecture ? » (Vidmoly, « Resume watching? » chez Uqload) restait devant l'épisode alors qu'il jouait déjà au bon endroit. Vidmoly la pose à la première image, juste après l'avoir ôtée ; elle attendait la pause suivante. Elle part maintenant dès que la lecture tourne à la bonne place, sans toucher à la position. Vidéo encore au début : elle reste, elle sert.
- Premier épisode d'une saison : il rejoue parfois la fin de la saison d'avant, et personne ne l'y comparait. Dans le 5x01, 2 min 24 de résumé passaient en entier. Les morceaux prouvés sont maintenant sautés, et « Passer le résumé » (S) mène d'un coup à la suite. Pareil pour le 8x01 ; dans le 6x01, seulement le bouton : mêmes images, autre narration. La scène neuve qui suit, dans le 5x01, reste entière.

### Banc
- tests/banc/debuts.mjs : premier épisode d'une saison contre la fin de celle d'avant ; un original y porte sa saison (« 4x25 »), et c'est ce qu'il a vu de cette saison-là qui décide.
- tests/e2e/place.mjs : Helium tué net en pleine lecture, rouvert, la place revient à 10 s près (correction dans l'extension Nouvel onglet).
- tests/e2e/cacher.mjs --cas : remplaçant préparé pendant une pause (la scène du 27/12 à 23 h 08), lecteur relancé, autre lecteur, mise à jour, fenêtre par-dessus ; avec l'Upscaler allumé et éteint. Ce qui se montre même un instant pendant le remplacement compte comme raté.
- Un lecteur relancé a la même adresse que l'ancien : l'essai regardait parfois le mauvais des deux.
- tests/e2e/reprendre.mjs, la même scène avant et après : 32 s sans partir → 0,2 s. VOE et Earnvids n'ont pas cette fenêtre.

## 2.7.10 · Rien que l'image · 27/12/2026

### Nouveau
- En plein écran, l'œil barré en haut à gauche (ou la touche H) enlève tout ce qui se pose sur l'image : boutons et barre du lecteur, voile sombre, « Télécharger », nos propres boutons et bandeaux, ceux des autres extensions (Upscaler), pointeur. Rien ne revient en pause, quand la souris bouge, après un saut ou à l'épisode suivant. Les sous-titres restent.
- H encore, ou la sortie du plein écran, fait tout revenir ; le plein écran suivant repart avec tout. Clavier, clic sur la vidéo et sauts marchent pareil pendant ce temps.

### Banc
- tests/e2e/cacher.mjs : tout ce qui montre d'habitude quelque chose, sur Vidmoly, Uqload et VOE, par les touches et par les boutons.

## 2.7.9 · Un trait sous la barre · 26/12/2026

### Changé
- Les passages ne recouvrent plus la barre de lecture : un trait fin juste en dessous, aux mêmes couleurs.

### Corrigé
- Vidmoly : « Raté » et le plein écran se posaient sur son bouton « Télécharger », visible à chaque pause. Ils sont maintenant juste en dessous, à la même place sur tous les lecteurs.

### Banc
- tests/e2e/barre.mjs vérifie que le trait est sous la barre et qu'aucun de nos boutons ne touche « Télécharger ».

## 2.7.8 · Sans les pubs · 26/12/2026

### Nouveau
- Les pubs d'Anime-Sama et de ses lecteurs ne se chargent plus : bannières de la page, fausses cases « pas un robot » posées sur la vidéo, sites ouverts au premier toucher. Seulement sur ce site : ailleurs, rien n'est bloqué. Aucune demande d'accord en plus.
- Les régies changent de nom d'un chargement à l'autre, une liste de noms en laisserait passer. Dans Vidmoly, Uqload, VOE et Earnvids, tout script venu d'ailleurs est donc arrêté, sauf les bibliothèques des lecteurs (src/content/ads.json). YouTube, Sibnet, Sendvid, VK, Dailymotion et OK.ru, sans pub, gardent tous leurs scripts.
- Un lecteur ne peut plus ouvrir d'onglet ni de fenêtre (src/content/ads.js).
- Il faut maintenant Chrome 145 ou plus récent : avant, le navigateur ne sait pas limiter une règle à un site.

### Banc
- tests/e2e/ads.mjs, écran de téléphone, sans bloqueur, cinq touchers, le même épisode avant et après. Fenêtres ouvertes : Vidmoly 2 à 5 → 0, Uqload 3 → 0, VOE 3 → 0, Earnvids 3 → 0. Scripts de régie : 11 à 19 → 0. Première image : Vidmoly 12,5 → 8,2 s (milieu de quatre passages), Uqload 12,7 → 7,6 s et VOE 10,5 → 8,2 s (un passage chacun).
- Earnvids ne donne pas sa vidéo au banc, avec ou sans cette version : lecture pas vérifiée.

## 2.7.7 · Les autres animes, mesurés par un autre PC · 26/12/2026

### Nouveau
- Un anime sans saison livrée est mesuré par un autre PC : l'extension note l'épisode en cours dans un dossier partagé, l'autre PC mesure les dix suivants (et deux d'avant) et rend openings, endings et logos. Sans l'hôte natif ou sans ce dossier, rien ne change. tools/saisons/installer.sh.
- La mesure attend que personne ne joue ni ne regarde rien, passe par un relais à 8 Mbit/s, s'arrête à 0 h 40 et reprend à l'épisode près. Les vidéos ne sont pas gardées.

### Corrigé
- Un générique trouvé à l'oreille pendant que la préparation de la saison rangeait ses résultats pouvait être effacé, et réécouté pour rien. Les écritures passent une par une.
- Une version neuve se chargeait dès la pause. Elle attend maintenant que la page de l'épisode soit fermée, ou quatre heures sans rien. Les autres extensions de la maison posent la même question avant de se recharger, et n'apprennent que oui ou non.

### Banc
- One Piece, Death Note et Solo Leveling, qui n'ont servi à aucune règle : 27 bords regardés un par un sur 9 épisodes, aucune scène coupée.
- liens.mjs --par-numero : l'épisode est cherché par son nom, un hors-série décalait la liste.
- tests/e2e/local.mjs pause : deux extensions, un épisode en pause, une version neuve. La 2.7.6 se recharge, celle-ci attend.
- tests/unit/cache.test.mjs : les trois essais ratent avec la 2.7.6.
- Essai « lecteur suivant mort » : il disait « bon » sans jamais passer à l'épisode suivant, un saut encore en route ramenait la vidéo au début. Il exige maintenant l'épisode suivant et des demandes refusées.
- Essais des résumés : une lecture trop lente se dit, au lieu de compter la fin comme perdue.
- Quatre épisodes d'un anime sans saison livrée, de bout en bout : 13 passages regardés à leurs deux bords, aucune scène coupée.

## 2.7.6 · Le bon épisode après un rechargement · 25/12/2026

### Corrigé
- Page qui se recharge seule entre deux épisodes : l'épisode d'avant rejouait parfois, avec les passages du suivant (6 fois sur 19 au banc, versions 2.7.4 et 2.7.5). Elle renaît maintenant directement sur le bon épisode.

### Banc
- tests/e2e/local.mjs et lot f de tout.sh : une mise à jour pendant une page ouverte, dans un vrai navigateur, sans réseau. La vidéo (VIDEO, ou ~/banc-autoskip/local/v.mp4) se fabrique avec ffmpeg : une image fixe de 1430 s.

## 2.7.5 · Messages des lecteurs · 25/12/2026

### Corrigé
- Un message venu de la page d'un lecteur ne garde que les champs attendus.
- Vérification d'un serveur vidéo : seulement une adresse publique, sans suivre de redirection.

### Banc
- tests/unit/messages.test.mjs : les deux, avec les vrais scripts, dans node.

## 2.7.4 · Plus jamais « Recharger » · 25/12/2026

### Corrigé
- Page ouverte pendant une mise à jour : l'épisode d'après partait sans un seul passage (4x9, 24/12). Un onglet gelé par le navigateur ne recevait jamais le script neuf, et retenait ceux d'après. Chaque onglet est maintenant servi à part, puis à l'alarme de cinq minutes, ou dès que son lecteur suivant s'annonce. La vidéo ne s'arrête pas, et le son réglé entre-temps est gardé.
- Page impossible à reprendre : elle se recharge seule au changement d'épisode, sur le suivant, avec le même lecteur, le plein écran et le son. Le bouton « Recharger » n'existe plus.
- Un épisode préparé sans fiche ne prend plus celle de l'épisode d'avant.

### Nouveau
- Un épisode qui joue sans un seul passage alors que personne n'a répondu, ou que sa saison est mesurée : alerte au journal (sans_passages), et nouvel essai tout de suite, puis de plus en plus espacé.

### Banc
- tests/unit/navigateur.mjs : la page, ses lecteurs et le script de fond ensemble, dans node, avec un onglet gelé et une mise à jour. Pas encore essayé dans un vrai navigateur (tests/e2e/maj.mjs).

## 2.7.3 · Fiche d'un autre montage · 24/12/2026

### Nouveau
- Autres animes mesurés sur un autre PC, éteint (réglage measuredOthers) : opening, ending et logo du milieu lus dans src/data/autres. tests/banc/autres.mjs les calcule avec le son et les vignettes déjà collectés. Un logo redessiné à chaque épisode est retrouvé par son air, s'il est commun à trois épisodes ; ses bords sont rentrés de 0,25 à 0,75 s, jamais dans l'histoire.

### Corrigé
- Un lecteur que le site affiche en SD (VOE) n'est plus jamais pris seul : ni secours, ni épisode ou saison d'après, ni lecteur retenu. S'il ne reste que lui, la vidéo reste et un petit bouton « Lire en SD » le propose. Choisi à la main, il vaut pour cet épisode. Lecteur sans pastille : jugé sur la hauteur de son image, 720 lignes au moins.
- Uqload commençait en 360 pendant 6 s : sa version HD est demandée dès le début, préchargement compris.
- Hunter x Hunter E3 : la fiche décrit un montage plus long d'une minute, et 9 s d'histoire étaient prises pour le logo. Au-delà de 15 s d'écart de durée, seulement le bouton.
- Écoute d'avance : une musique d'ending entendue chez un voisin, mais sur d'autres images, n'est plus sautée (Spy x Family E1, 43 s d'histoire). Même son et mêmes images : un seul voisin suffit.

### Banc
- Douze épisodes de plus relevés à l'œil (Fullmetal Alchemist Brotherhood, Hunter x Hunter, Spy x Family). bases.mjs donne enfin le nombre d'épisodes : sans lui, Hunter x Hunter tombait sur la série de 1999.
- tests/banc/comparer.mjs : deux versions font-elles les mêmes sauts dans les saisons livrées ? My Hero Academia, saisons 3 à 8 : 131 épisodes, 798 sauts, aucun ne change depuis la 2.7.2. Dans une langue pas mesurée, le logo du 3x12 passe au bouton : sa fiche est plus courte de 15,3 s.

## 2.7.2 · Saisons 6 à 8 · 24/12/2026

### Nouveau
- My Hero Academia, saisons 6 à 8 : résumés sautés d'office dans 31 épisodes (17 en saison 6, 13 en saison 7, 1 en saison 8), avant l'opening et aussi après (6x11, 6x13, 7x07, 7x13). Douze épisodes jugés à l'œil : 671 s à sauter à la main avant, 55 s maintenant, 0 s neuve sautée.

### Corrigé
- Quelques secondes déjà vues au milieu d'une scène neuve ne sont plus prises pour un résumé : la même histoire vue par un autre (6x06), un souvenir raconté (6x12). 5x17, déjà en service, coupait ainsi 9 s au milieu d'un récit neuf. Un résumé touche le bord de l'épisode, de l'opening ou du logo, ou il est long et presque tout y est répété.
- Deux longues phrases sans rapport se ressemblent parfois assez pour passer l'une pour l'autre. La règle cherche maintenant où la phrase a vraiment été dite.

### Banc
- tests/banc/phrases.mjs : chaque phrase sautée à côté de l'endroit où elle a été dite. Les 731 phrases sautées des saisons 4 à 8 ont été relues.

## 2.7.1 · Filler sur tous les animes · 24/12/2026

### Nouveau
- Conseil à côté des langues : quand animefillerlist.com ne connaît pas l'anime (elle n'en a que 370), MyAnimeList prend le relais. Il marque les fillers et les épisodes résumés, et n'écrit jamais « canon ». Sur 72 animes tirés au sort dans le catalogue, 5 avaient un conseil ; 55 de plus sont maintenant suivis.
- Aucune source : un petit « pas d'info » au lieu de rien. Un site qui ne répond pas : toujours rien.

### Corrigé
- Deux séries du même nom : celle où la date tombe juste. Années entre parenthèses, avant-première quelques jours plus tôt : reconnues (Sword Art Online, Hellsing).
- My Hero Academia, saison 3 : résumés d'après l'opening prouvés et sautés, avec la même règle que les saisons 4 et 5.

## 2.7.0 · Barre, « Raté » et saison 5 · 24/12/2026

### Nouveau
- Les passages en couleur sur la barre de lecture : opening corail, ending vert, résumé jaune, logo du milieu blanc. Plus pâle : seulement proposé, pas sauté d'office. La pastille sous le lecteur prend les mêmes couleurs. Lecteurs JW Player, Video.js et Plyr ; une autre barre reste comme elle est. Se coupe dans la fenêtre de l'extension.
- Bouton « Raté », à côté du bouton plein écran, quand la souris bouge : un clic note au journal l'instant, le dernier saut et tous les passages connus. La lecture et le clavier ne bougent pas.

- My Hero Academia, saison 5 : résumés sautés d'office dans 17 épisodes, avant l'opening et aussi après (5x06, 5x11, 5x13, 5x15). Six épisodes jugés à l'œil : 266 s à sauter à la main avant, 18 s maintenant, 0 s neuve sautée.

### Changé
- « Revenir » après un saut le note faux, comme un retour en arrière.
- La règle des répétitions ne lit plus que les deux lignes de sous-titres : un décor clair faisait passer une phrase pour une autre. Le titre de l'épisode n'est plus jamais pris avec un résumé. Quand l'original est lui-même une répétition, c'est la toute première fois qui compte.

## 2.6.9 · Saison 4 entière · 24/12/2026

- Résumés de 4x14 et 4x22 sautés aussi, celui de 4x07 presque en entier. Une phrase remontée sur d'autres images, ou reformulée d'un mot, compte comme déjà dite.
- Le bouton « Passer le résumé » couvre toute la zone du résumé, même quand seuls des morceaux sont prouvés.
- Banc : dix épisodes de la saison 4. À sauter à la main : 430 s avant, 25 s maintenant. Scène neuve sautée : 0 s. Le 4x22 n'avait servi à aucun réglage : tout ce qui est répété est sauté, son dialogue neuf est gardé.

## 2.6.8 · Résumés de la saison 4 · 24/12/2026

- My Hero Academia, saison 4 : les résumés de 4x03, 4x07, 4x10, 4x12, 4x15, 4x16 et 4x19 sont sautés d'office. Une seule règle pour tous : l'image est déjà passée dans un épisode d'avant, et ce qu'on y dit a déjà été dit (même son ou mêmes sous-titres). Une narration neuve posée sur de vieilles images reste montrée.
- Résumé prouvé en partie : le bouton « Passer le résumé » reste sur ses trous, et mène à la fin du résumé entier.
- Banc : huit épisodes jugés à l'œil, seconde par seconde (tests/banc/deux-chiffres.mjs). À sauter à la main : 308 s avant, 20 s maintenant. Scène neuve sautée : 0 s.

## 2.6.7 · Plus rien à sauter à la main · 24/12/2026

- Avancer à la flèche ne désarme plus aucun saut : si on arrive dans un opening, un résumé ou un ending, le reste est sauté. Avant, il fallait continuer à la main jusqu'au bout. Reculer dedans, ou viser un endroit dans la barre, l'arrête toujours.
- Revoir un résumé ne fait plus jouer l'opening qui le suit.
- Touche S : passe jusqu'à sa fin exacte tout passage connu, bouton affiché ou non.
- Une version neuve ne se charge plus jamais pendant une vidéo : elle attend une pause.

## 2.6.6 · Journal de ce qui est regardé, résumés d'avant l'opening · 24/12/2026

- Journal, sur l'appareil seulement : chaque morceau regardé au dixième de seconde (vitesse, onglet visible, son coupé), chaque bouton montré, cliqué ou ignoré, où commence un épisode enchaîné, et pour chaque saut la règle qui a décidé et ses preuves. 60 lignes par heure, 0,2 ms de calcul par minute de vidéo.
- `tools/vu.mjs` relit ce journal : vu, sauté et loupé, épisode par épisode, en couleur, avec le lien pour revenir à la scène. `tools/vu.mjs 3x16` pour un épisode, `--tout` pour tous.
- Un épisode d'avant compte comme vu, sauf s'il s'est arrêté avant la scène ou si elle a été sautée. Avant, il fallait la preuve qu'il l'avait vue. C'est jugé au moment de passer au suivant, pas 45 s avant.
- 3x23 (0:00 à 0:42) et 3x25 (0:00 à 0:35) : résumé sauté d'office. Les images et les sous-titres sont ceux de l'épisode d'avant, seule la bande-son est refaite.
- Quand un résumé n'est pas sauté : grand bouton « Passer le résumé », touche S. Il reste quand on avance dans le résumé, au lieu de partir au premier appui.

## 2.6.5 · Saisons 6 à 8 · 23/12/2026

### Nouveau
- Saisons 6, 7 et 8 de My Hero Academia livrées mesurées (saison 8 : épisodes 1 à 10). En saison 7, le carton est redessiné à chaque épisode : il est trouvé par son air, commun à toute la saison, et ses bords par les coupes de la vidéo.
- 6x25, 8x09 et 8x10 : l'ending joue par-dessus une scène, il n'est pas sauté d'office.

### Corrigé
- L'arrivée d'un saut est lue au fil de l'eau : 10 à 45 Mo de moins gardés en mémoire à chaque fois.

## 2.6.4 · Prouvé et déjà vu · 23/12/2026

### Changé
- Un résumé n'est sauté d'office que pour les morceaux où l'image et le son sont retrouvés ensemble dans un des quatre épisodes d'avant, demi-seconde par demi-seconde, le son comparé onde contre onde. Jamais les trous entre eux, et seulement si l'original a vraiment été regardé : au 3x19, la scène répétée était la fin du 3x18, qu'une panne avait cachée.
- Revenir en arrière dans un passage qui vient d'être sauté le note comme faux : il ne se saute plus dans cet épisode, ni dans le suivant si c'est un résumé.

### Nouveau
- Saisons 4 et 5 de My Hero Academia livrées mesurées ; saison 3 remesurée avec tous ses génériques officiels.
- Un ending joué par-dessus une scène (6x25) n'est plus sauté d'office : ses images ne sont pas celles des autres épisodes.

## 2.6.3 · Secours · 23/12/2026

### Nouveau
- « Video playback error » : le lecteur abandonne dès que son serveur ne répond plus, et ne réessaie jamais (3x18 chez Vidmoly : code 502, même avec un lien neuf). Un autre lecteur est maintenant préparé caché, à la même seconde, et prend sa place : plein écran, son et position restent. Lien périmé (403) : le même lecteur, avec un lien neuf. Serveur en panne : le lecteur suivant qui marche. Chaque lecteur est essayé une fois, jamais en boucle.
- Dès le premier refus du serveur, le remplaçant se prépare pendant que la réserve joue encore.
- L'épisode suivant est vérifié avant d'être annoncé prêt : 0 s de réserve au bout de 25 s ne passe plus pour prêt.
- Un saut ne va plus vers un endroit que le serveur refuse. Si aucun lecteur n'a la suite et qu'on en est au générique de fin, l'épisode suivant prend le relais.
- Le journal note chaque panne : code du serveur, âge du lien, seconde.

### Corrigé
- Plein écran : le lecteur ne savait pas que la page y était, et son bouton pouvait s'inverser. La touche F gardée enfoncée n'entre plus pour ressortir. Une sortie que personne n'a demandée est annulée, une fois.

## 2.6.2 · Résumés jamais d'office · 23/12/2026

### Corrigé
- Les résumés, avant ou après l'opening, et les scènes rejouées ne sont plus sautés d'office : un bouton les propose. Au 3x19, 39 s étaient sautées pour 24 s d'images déjà vues, dont une partie avec un autre dialogue ; au 3x18, sur la foi d'une base seule. Openings, eyecatchs et endings ne changent pas.
- 4x19 : l'aperçu mesuré partait 36 s trop tôt et aurait coupé la dernière scène.

## 2.6.1 · Clavier · 23/12/2026

### Corrigé
- Flèches et espace ne marchaient plus après le passage à l'épisode suivant : le clavier partait avec l'ancien lecteur. Il est donné au nouveau, en plein écran et au changement de saison aussi, sauf s'il est en train d'écrire. Après un clic ailleurs dans la page ou sur « Suivant », ces touches vont quand même à la vidéo quand elle est à l'écran.
- 3x18 : l'aperçu était placé 14 s trop tôt et aurait coupé la dernière scène ; 3x05 : 10 s trop tard. Sa longueur est vérifiée chez les épisodes voisins.
- 3x23 à 3x25 : eyecatchs trouvés, l'air y change mais pas le carton.

### Changé
- « Canon ou filler » : le conseil en grand, en jaune quand l'épisode peut être sauté.

## 2.6.0 · Eyecatchs · 23/12/2026

### Nouveau
- Les eyecatchs sont trouvés sans aucune base : l'extension écoute et regarde à l'avance l'épisode et trois voisins (en 360p, environ 100 Mo chacun, une seule fois), et cherche le carton court que deux d'entre eux au moins montrent avec le même air. Jamais en partage de connexion : le système le dit (`tools/reseau/installer.sh`).
- Leurs bords sont mesurés à l'image près. Le saut part juste avant le carton et arrive juste après : aucune image du logo ne s'affiche.
- La saison 3 de My Hero Academia est livrée déjà mesurée (`src/data`) : pour elle, rien n'est téléchargé, écouté ni comparé sur le PC. `tests/banc/mesurer.mjs` prépare une saison de la même façon.
- L'écoute d'avance est étalée, au plus un huitième d'un cœur, et reste éteinte par défaut : elle s'allume dans la fenêtre de l'extension.
- La saison suivante est préchargée et s'enchaîne sur place, comme un épisode : la page devient celle de la nouvelle saison sans se recharger, et le plein écran reste. Un film ou des épisodes aux noms spéciaux ouvrent encore leur vraie page, et la lecture y démarre seule.
- À côté de « VF » : canon, anime canon, mixte ou filler, et si l'épisode peut être sauté, d'après [animefillerlist.com](https://www.animefillerlist.com). Une page par anime, gardée un mois. Anime absent de la liste ou numéros incertains : rien n'est écrit.

### Corrigé
- Un eyecatch connu d'une base seulement était quitté 1,5 s trop tôt : le logo restait à l'écran (3x02).
- Arrivée automatique sur un épisode par un vrai changement de page : personne ne lançait la lecture (2x25 → 3x01).
- Écoute d'avance : une fiche AniSkip seule n'est plus crue quand la musique officielle la contredit (Jujutsu Kaisen E1, 86 s d'histoire), l'ending commence à sa première vraie image, et l'aperçu n'est plus confondu avec l'ending de l'épisode suivant.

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
