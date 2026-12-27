# Anime-Sama AutoSkip

A Chrome extension (Manifest V3) that skips recaps, openings and endings on Anime-Sama, then starts the next episode. Made for Helium on Linux; any Chromium browser should load it. The interface is in French. [Version française](README.fr.md)

<p align="center"><img src="docs/fenetre.png" width="380" alt="The extension window: skip times found for the current episode, and one setting per kind of skip"></p>

## Install

1. Download `anime-sama-autoskip.crx` from the [latest release](https://github.com/glime32/anime-sama-autoskip/releases/latest).
2. Open `chrome://extensions` and turn on developer mode.
3. Drop the file on the page. Later versions install by themselves.

To work on the code, use "Load unpacked" and pick the cloned folder.

## What it does

- Finds the times in three databases (IntroDB, AniSkip, Anime-Skip), drops the ones that make no sense and adjusts the rest to the real length of the video.
- Listens to the sound of each episode, on your computer, to find openings and endings that no database knows.
- Finds mid-episode eyecatches without any database, by comparing the sound and pictures of an episode with three neighbours. This downloads about 100 MB per episode, once, in the lightest quality. It is off by default; turn it on in the extension window. It never runs on a phone hotspot when the system can tell (`tools/reseau/installer.sh`, Linux with NetworkManager). Seasons measured beforehand (`src/data`) need none of this.
- Removes the ads of Anime-Sama and its players: banners, fake boxes over the video, sites opened by a tap. Only on this site, on computer and phone, with nothing to set. Needs Chrome 145 or later.
- Goes on to the next season the same way as to the next episode, already loaded and still in full screen.
- Tells you next to the language buttons whether the episode is manga canon, anime canon, mixed or filler, from [animefillerlist.com](https://www.animefillerlist.com). It writes nothing when it does not know.
- Shows a "Skip" button instead of skipping when only one source gives a time and nothing confirms it.
- Keeps the scene after the credits, then goes to the next episode.
- Reads the new position after each skip. If the player did not move, it tries again three times.
- Keeps your volume, quality, player, language and full screen from one episode to the next.

`F` toggles full screen, `U` undoes the last skip. In full screen, `H` (or the crossed-out eye, top left) leaves nothing but the picture and its subtitles, through pauses, skips and the next episodes; `H` again, or leaving full screen, brings everything back.

Limits: MP4 players without HLS are not listened to, and an eyecatch that changes with every episode has to come from a database.

## Tests

```sh
node --test tests/unit/*.test.mjs
```
