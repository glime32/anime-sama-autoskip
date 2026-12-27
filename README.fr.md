# Anime-Sama AutoSkip

Extension Chrome (Manifest V3) pour Anime-Sama : elle passe les résumés, openings et endings, puis lance l'épisode suivant. Faite pour Helium sous Linux, chargeable dans tout navigateur Chromium. [English version](README.md)

<p align="center"><img src="docs/fenetre.png" width="380" alt="La fenêtre de l'extension : les passages trouvés pour l'épisode en cours et un réglage par type de saut"></p>

## Installation avec mises à jour automatiques (recommandé)

1. Télécharger `anime-sama-autoskip.crx` depuis la [dernière Release GitHub](https://github.com/glime32/anime-sama-autoskip/releases/latest).
2. Ouvrir `chrome://extensions` dans Helium Browser et activer le **Mode développeur**.
3. Glisser-déposer `anime-sama-autoskip.crx` sur la page `chrome://extensions` et confirmer l'ajout.
4. Les futures mises à jour publiées sur GitHub Releases s'installeront ensuite **automatiquement** via `update_url` (`update.xml`).

### Installation en mode dossier local (développement)

1. Ouvrir `chrome://extensions` et activer le **Mode développeur**.
2. Cliquer sur **Charger l'extension non empaquetée** et choisir le dossier cloné.

## Fonctionnalités

- **Saut automatique précis** des résumés de début d'épisode, openings (y compris tardifs) et endings par fusion multi-sources (`IntroDB` + `AniSkip v2` + `Anime-Skip GraphQL`) avec filtrage des soumissions aberrantes et alignement automatique sur la durée réelle du lecteur.
- **Protection des scènes post-générique** : saute uniquement l'ending jusqu'à la scène post-générique, puis passe à l'épisode suivant une fois celle-ci terminée.
- **Sauts vérifiés** : un saut n'est annoncé qu'une fois la nouvelle position relue. S'il ne prend pas, il est retenté trois fois, puis un bouton reste affiché. Avancer ou reculer soi-même dans un passage le laisse jouer.
- **Pas de saut sur un simple doute** : si une seule base donne un horaire et que rien ne le confirme, ou si le générique défile sur une vraie scène, un bouton « Passer » remplace le saut.
- **Sans les pubs** d'Anime-Sama et de ses lecteurs : bannières, fausses cases posées sur la vidéo, sites ouverts au toucher. Seulement sur ce site, sur ordinateur et sur téléphone, sans rien à régler. Demande Chrome 145 ou plus récent.
- **Journal** : chaque décision et chaque saut (série par son numéro MyAnimeList, jamais de titre ni d'adresse), bouton « Journal » dans la fenêtre de l'extension.
- **Écoute d'avance** : télécharge l'épisode et trois voisins en 360p (environ 100 Mo chacun, une seule fois), compare le son et les images, et trouve sans aucune base les eyecatchs, les résumés et les aperçus. Éteinte par défaut, elle s'allume dans la fenêtre de l'extension, et ne tourne jamais en partage de téléphone quand le système sait le dire (`tools/reseau/installer.sh`, Linux avec NetworkManager). Les saisons déjà mesurées (`src/data`) n'en ont pas besoin.
- **Saison suivante** préchargée et enchaînée sur place, plein écran compris.
- **Canon ou filler**, à côté des langues, d'après [animefillerlist.com](https://www.animefillerlist.com). Rien n'est écrit quand on ne sait pas.
- **Reconnaissance audio locale** : chaque segment chargé par le lecteur donne une empreinte (environ 90 Ko par épisode, 5 épisodes gardés par saison).
  - Opening, eyecatch, ending et aperçu sont retrouvés d'un épisode à l'autre, même absents des bases ou mal placés.
  - Les musiques officielles de la saison ([AnimeThemes](https://animethemes.moe), environ 8 Mo une fois par saison) font reconnaître l'opening et l'ending dès le premier épisode, sans aucune base. Quand elles sont connues, c'est l'oreille qui décide, pas les bases.
  - Sans musique officielle ni base : opening dès le 2e épisode vu, eyecatch au 3e.
  - Limites : les lecteurs MP4 (sans HLS) ne sont pas écoutés, et un eyecatch différent à chaque épisode n'est connu que des bases.
- **Préchargement optimisé** :
  - Préchargement HLS post-opening (tampon borné à 2 segments, libéré immédiatement après saut).
  - Préchargement chaud de l'épisode suivant avant l'ending (muet, mis en pause dès tampon prêt -> 0 % décodage GPU/VA-API, bascule sans rechargement d'iframe).
- **Préférences conservées** : volume/muet, qualité vidéo, hébergeur de lecteur (`Vidmoly`, `Uqload`, `VOE`, `Earnvids`, ...), langue (`VOSTFR`/`VF`) et **plein écran persistant** sur `.ct-lecteur` (touche `F` ou bouton discret en haut à droite).
- **Optimisations MV3 & ressources** : état d'onglet persisté dans `chrome.storage.session`, déconnexion immédiate du `MutationObserver` une fois `<video>` attaché, protection contre le re-saut après retour arrière manuel, nettoyage mémoire sur `pagehide`.
- **Catalogue** : **My Hero Academia (S1–S8, VOSTFR & VF)** vérifié en priorité + profils pré-vérifiés (Jujutsu Kaisen, Attack on Titan multi-parties, Demon Slayer, Solo Leveling, Frieren, Chainsaw Man, Dandadan) + résolution dynamique **AniList GraphQL + Yuna Relations + Anime-Skip** pour le reste du catalogue.

## Tests

```bash
# Tests unitaires (fusion, catalogue, empreinte audio)
node --test tests/unit/*.test.mjs

# Tests réels end-to-end dans une instance isolée d'Helium Browser
node tests/e2e/essai.mjs my-hero-academia/saison2 19:576:3 16:612:32

# Banc : note une version sur des épisodes dont les passages ont été relevés à l'œil
node tests/banc/noter.mjs données/ . --sans-avance
```

## Raccourcis

- `F` : plein écran persistant (survit aux transitions d'épisodes).
- `H`, en plein écran (ou l'œil barré, en haut à gauche) : il ne reste que l'image et ses sous-titres, même en pause, après un saut ou à l'épisode suivant. `H` encore, ou la sortie du plein écran, fait tout revenir.
- `U` : annuler le dernier saut effectué.
