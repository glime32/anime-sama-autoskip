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
- Shows a "Skip" button instead of skipping when only one source gives a time and nothing confirms it.
- Keeps the scene after the credits, then goes to the next episode.
- Reads the new position after each skip. If the player did not move, it tries again three times.
- Keeps your volume, quality, player, language and full screen from one episode to the next.

`F` toggles full screen, `U` undoes the last skip.

Limits: MP4 players without HLS are not listened to, and a recap that only the images give away has to come from a database.

## Tests

```sh
node --test tests/unit/*.test.mjs
```
