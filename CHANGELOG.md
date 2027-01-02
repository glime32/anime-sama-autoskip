# Changelog

English · [Français](CHANGELOG.fr.md)

## 2.7.12 · The opening narration · 01/01/2027

### Fixed
- Sound muted after a pause or an update: when playback starts by itself and the browser refuses, it starts muted and the first gesture brings the sound back.
- Only a press on the sound button (or M, up and down arrows, the wheel) counts as a choice. Before, a player muted by the browser, by itself or during an update was remembered as "muted", and every episode opened without sound.
- The player keeps the last setting made in the page. Before, it restored the one from loading time at every play: sound turned back on with the button was cut again after each pause.
- A video muted without the viewer wanting it gets its volume back at the first touch, or when restarted from the phone notification.
- "Muted" chosen for good: the episode starts. The volume set just before turned the sound back on for a moment, and the browser stopped the video.
- On update, "muted" is cleared once from the settings.

### Test bench
- tests/unit/son.test.mjs and tests/e2e/son-reel.mjs: the real site with Android's autoplay rule and a touch screen. Vidmoly and Uqload.

### Fixed
- The world introduction ("We live in a superhuman society") comes back from far away: an episode was only compared with the four before it. It is now also compared with what precedes the opening of every earlier episode of the season; the first episode of a season, with those of the previous season. In 4x18, it replays the one from 4x01 frame for frame: 46 s skipped, 0 before.
- In 5x01, same lines but redrawn images: never skipped automatically. "Skip recap" (S) shows from 4:21 to the opening, and jumps straight past it, to 6:49. The new classroom scene before it stays whole.

### Test bench
- tests/banc/releve.mjs --jusque 150: only the first seconds of each episode, 11 MB instead of 100.

## 2.7.11 · Hidden for good · 29/12/2026

### Fixed
- With everything hidden, an extension update arriving in full screen brought everything back. The state now passes from the old script to the new one.
- Pushed out of full screen by another window (an ad page), the return is still hidden, even if the browser first refuses to restore it.
- Left full screen and came back within a minute: still hidden. Later, everything is there.
- "Resume watching?" (Vidmoly and Uqload) stayed in front of the episode while it was already playing at the right place. Vidmoly asks it on the first frame, just after it was removed; it waited for the next pause. It now goes away as soon as playback runs at the right place, without touching the position. Video still at the start: it stays, it is useful.
- First episode of a season: it sometimes replays the end of the previous season, and nobody compared it there. In 5x01, 2 min 24 of recap played in full. The proven parts are now skipped, and "Skip recap" (S) jumps straight to what follows. Same for 8x01; in 6x01, only the button: same images, different narration. The new scene that follows in 5x01 stays whole.

### Test bench
- tests/banc/debuts.mjs: first episode of a season against the end of the previous one; an original carries its season ("4x25"), and what the viewer saw of that season decides.
- tests/e2e/place.mjs: Helium killed during playback, reopened, the position comes back within 10 s (fix in the New tab extension).
- tests/e2e/cacher.mjs --cas: replacement prepared during a pause (the scene of 27/12 at 23:08), player restarted, other player, update, window on top; with the Upscaler on and off. Anything that shows even for a moment during the replacement counts as a failure.
- A restarted player has the same address as the old one: the test sometimes looked at the wrong one of the two.
- tests/e2e/reprendre.mjs, same scene before and after: 32 s without leaving → 0.2 s. VOE and Earnvids don't have this window.

## 2.7.10 · Nothing but the picture · 27/12/2026

### New
- In full screen, the crossed-out eye at the top left (or the H key) removes everything laid over the picture: player buttons and bar, dark veil, "Download", our own buttons and banners, those of other extensions (Upscaler), pointer. Nothing comes back on pause, when the mouse moves, after a skip or at the next episode. Subtitles stay.
- H again, or leaving full screen, brings everything back; the next full screen starts with everything. Keyboard, clicks on the video and skips work the same meanwhile.

### Test bench
- tests/e2e/cacher.mjs: everything that usually shows something, on Vidmoly, Uqload and VOE, by keys and by buttons.

## 2.7.9 · A line under the bar · 26/12/2026

### Changed
- Segments no longer cover the progress bar: a thin line just below it, in the same colors.

### Fixed
- Vidmoly: "Missed" and the full screen button sat on its "Download" button, visible at every pause. They are now just below, at the same place on all players.

### Test bench
- tests/e2e/barre.mjs checks that the line is under the bar and that none of our buttons touches "Download".

## 2.7.8 · Without ads · 26/12/2026

### New
- Ads from Anime-Sama and its players no longer load: page banners, fake "not a robot" boxes over the video, sites opened at the first touch. Only on this site: elsewhere nothing is blocked. No extra permission prompt.
- Ad networks change names from one load to the next, so a list of names would let some through. In Vidmoly, Uqload, VOE and Earnvids, every script from elsewhere is therefore stopped, except the players' libraries (src/content/ads.json). YouTube, Sibnet, Sendvid, VK, Dailymotion and OK.ru, without ads, keep all their scripts.
- A player can no longer open a tab or a window (src/content/ads.js).
- Chrome 145 or newer is now required: before that, the browser can't limit a rule to one site.

### Test bench
- tests/e2e/ads.mjs, phone screen, no blocker, five touches, same episode before and after. Windows opened: Vidmoly 2 to 5 → 0, Uqload 3 → 0, VOE 3 → 0, Earnvids 3 → 0. Ad scripts: 11 to 19 → 0. First frame: Vidmoly 12.5 → 8.2 s (median of four runs), Uqload 12.7 → 7.6 s and VOE 10.5 → 8.2 s (one run each).
- Earnvids doesn't give its video to the test bench, with or without this version: playback not checked.

## 2.7.7 · Other animes, measured by another PC · 26/12/2026

### New
- An anime with no shipped season is measured by another PC: the extension notes the current episode in a shared folder, the other PC measures the next ten (and two earlier ones) and returns openings, endings and logos. Without the native host or that folder, nothing changes. tools/saisons/installer.sh.
- Measuring waits until nobody is playing or watching anything, goes through an 8 Mbit/s relay, stops at 0:40 and resumes at the same episode. Videos are not kept.

### Fixed
- A theme song found by ear while the season preparation was saving its results could be erased, and listened to again for nothing. Writes now go one at a time.
- A new version loaded as soon as you paused. It now waits until the episode page is closed, or four hours without activity. The other home-made extensions ask the same question before reloading, and only learn yes or no.

### Test bench
- One Piece, Death Note and Solo Leveling, which were not used for any rule: 27 boundaries checked one by one on 9 episodes, no scene cut.
- liens.mjs --par-numero: the episode is looked up by name, a special shifted the list.
- tests/e2e/local.mjs pause: two extensions, one paused episode, one new version. 2.7.6 reloads, this one waits.
- tests/unit/cache.test.mjs: the three tests fail with 2.7.6.
- "Dead next player" test: it said "good" without ever reaching the next episode, a skip still in flight brought the video back to the start. It now requires the next episode and refused requests.
- Recap tests: a playback that is too slow is reported, instead of counting the end as lost.
- Four episodes of an anime with no shipped season, end to end: 13 segments checked at both boundaries, no scene cut.

## 2.7.6 · The right episode after a reload · 25/12/2026

### Fixed
- Page reloading by itself between two episodes: the previous episode sometimes replayed, with the next one's segments (6 times out of 19 on the bench, versions 2.7.4 and 2.7.5). It now comes back directly on the right episode.

### Test bench
- tests/e2e/local.mjs and batch f of tout.sh: an update while a page is open, in a real browser, without network. The video (VIDEO, or ~/banc-autoskip/local/v.mp4) is made with ffmpeg: a still image of 1430 s.

## 2.7.5 · Player messages · 25/12/2026

### Fixed
- A message coming from a player's page only keeps the expected fields.
- Video server check: public addresses only, without following redirects.

### Test bench
- tests/unit/messages.test.mjs: both, with the real scripts, in node.

## 2.7.4 · No more "Reload" · 25/12/2026

### Fixed
- Page open during an update: the following episode started without any segment (4x9, 24/12). A tab frozen by the browser never received the new script, and held up the ones after it. Each tab is now served separately, then at the five-minute alarm, or as soon as its next player announces itself. The video doesn't stop, and the volume set meanwhile is kept.
- Page that can't be taken over: it reloads by itself at the episode change, on the next one, with the same player, full screen and sound. The "Reload" button no longer exists.
- An episode prepared without a record no longer takes the previous episode's.

### New
- An episode playing without any segment while nobody answered, or while its season is measured: warning in the log (sans_passages), and another try right away, then further and further apart.

### Test bench
- tests/unit/navigateur.mjs: the page, its players and the background script together, in node, with a frozen tab and an update. Not yet tried in a real browser (tests/e2e/maj.mjs).

## 2.7.3 · Record of another cut · 24/12/2026

### New
- Other animes measured on another PC, off (measuredOthers setting): opening, ending and middle logo read from src/data/autres. tests/banc/autres.mjs computes them from the audio and thumbnails already collected. A logo redrawn for each episode is found by its tune, if shared by three episodes; its boundaries are pulled in by 0.25 to 0.75 s, never into the story.

### Fixed
- A player that the site labels SD (VOE) is never picked on its own again: neither as backup, nor for the next episode or season, nor as the remembered player. If it is the only one left, the video stays and a small "Watch in SD" button offers it. Chosen by hand, it applies to that episode. Player without a label: judged on its picture height, at least 720 lines.
- Uqload started in 360p for 6 s: its HD version is requested from the start, preloading included.
- Hunter x Hunter E3: the record describes a cut one minute longer, and 9 s of story were taken for the logo. Beyond 15 s of length difference, button only.
- Listening ahead: ending music heard in a neighbor, but over different images, is no longer skipped (Spy x Family E1, 43 s of story). Same audio and same images: one neighbor is enough.

### Test bench
- Twelve more episodes checked by eye (Fullmetal Alchemist Brotherhood, Hunter x Hunter, Spy x Family). bases.mjs finally gives the number of episodes: without it, Hunter x Hunter landed on the 1999 series.
- tests/banc/comparer.mjs: do two versions make the same skips in the shipped seasons? My Hero Academia, seasons 3 to 8: 131 episodes, 798 skips, none changes since 2.7.2. In an unmeasured language, the 3x12 logo becomes a button: its record is 15.3 s shorter.

## 2.7.2 · Seasons 6 to 8 · 24/12/2026

### New
- My Hero Academia, seasons 6 to 8: recaps skipped automatically in 31 episodes (17 in season 6, 13 in season 7, 1 in season 8), before the opening and also after it (6x11, 6x13, 7x07, 7x13). Twelve episodes judged by eye: 671 s to skip by hand before, 55 s now, 0 s of new material skipped.

### Fixed
- A few already seen seconds in the middle of a new scene are no longer taken for a recap: the same story seen by someone else (6x06), a told memory (6x12). 5x17, already live, cut 9 s in the middle of a new story this way. A recap touches the edge of the episode, of the opening or of the logo, or it is long and almost all of it is repeated.
- Two long unrelated sentences are sometimes similar enough to be mistaken for each other. The rule now looks for where the sentence was really said.

### Test bench
- tests/banc/phrases.mjs: each skipped sentence next to where it was said. The 731 skipped sentences of seasons 4 to 8 were reread.

## 2.7.1 · Filler on all animes · 24/12/2026

### New
- Advice next to the languages: when animefillerlist.com doesn't know the anime (it only has 370), MyAnimeList takes over. It marks fillers and recap episodes, and never writes "canon". Of 72 animes drawn at random from the catalogue, 5 had advice; 55 more are now covered.
- No source: a small "no info" instead of nothing. A site that doesn't answer: still nothing.

### Fixed
- Two series with the same name: the one whose date matches. Years in brackets, preview a few days earlier: recognized (Sword Art Online, Hellsing).
- My Hero Academia, season 3: recaps after the opening proven and skipped, with the same rule as seasons 4 and 5.

## 2.7.0 · Bar, "Missed" and season 5 · 24/12/2026

### New
- Segments in color on the progress bar: opening coral, ending green, recap yellow, middle logo white. Paler: only offered, not skipped automatically. The badge under the player uses the same colors. JW Player, Video.js and Plyr players; another bar stays as it is. Can be turned off in the extension popup.
- "Missed" button, next to the full screen button, when the mouse moves: one click logs the moment, the last skip and all known segments. Playback and keyboard don't move.

- My Hero Academia, season 5: recaps skipped automatically in 17 episodes, before the opening and also after it (5x06, 5x11, 5x13, 5x15). Six episodes judged by eye: 266 s to skip by hand before, 18 s now, 0 s of new material skipped.

### Changed
- "Go back" after a skip marks it wrong, like seeking backwards.
- The repetition rule only reads the two subtitle lines now: a bright background made one sentence pass for another. The episode title is never taken with a recap any more. When the original is itself a repetition, the very first time counts.

## 2.6.9 · Whole season 4 · 24/12/2026

- Recaps of 4x14 and 4x22 skipped too, that of 4x07 almost entirely. A sentence moved onto other images, or rephrased by one word, counts as already said.
- The "Skip recap" button covers the whole recap area, even when only parts are proven.
- Bench: ten episodes of season 4. To skip by hand: 430 s before, 25 s now. New scene skipped: 0 s. 4x22 had not been used for any tuning: everything repeated is skipped, its new dialogue is kept.

## 2.6.8 · Season 4 recaps · 24/12/2026

- My Hero Academia, season 4: recaps of 4x03, 4x07, 4x10, 4x12, 4x15, 4x16 and 4x19 are skipped automatically. One rule for all: the image already appeared in an earlier episode, and what is said has already been said (same audio or same subtitles). New narration over old images is still shown.
- Partly proven recap: the "Skip recap" button stays over its gaps, and leads to the end of the whole recap.
- Bench: eight episodes judged by eye, second by second (tests/banc/deux-chiffres.mjs). To skip by hand: 308 s before, 20 s now. New scene skipped: 0 s.

## 2.6.7 · Nothing left to skip by hand · 24/12/2026

- Seeking forward with the arrow no longer disarms any skip: landing in an opening, recap or ending skips the rest. Before, you had to continue by hand to the end. Going back into one, or aiming at a spot on the bar, still stops it.
- Rewatching a recap no longer makes the following opening play.
- S key: jumps past any known segment to its exact end, whether the button is shown or not.
- A new version never loads during a video any more: it waits for a pause.

## 2.6.6 · Log of what is watched, recaps before the opening · 24/12/2026

- Log, on the device only: every watched piece to the tenth of a second (speed, visible tab, muted), every button shown, clicked or ignored, where a chained episode starts, and for each skip the rule that decided and its evidence. 60 lines per hour, 0.2 ms of computing per minute of video.
- `tools/vu.mjs` reads this log back: seen, skipped and missed, episode by episode, in color, with a link to return to the scene. `tools/vu.mjs 3x16` for one episode, `--tout` for all.
- An earlier episode counts as seen, unless it was stopped before the scene or the scene was skipped. Before, proof of having seen it was required. This is judged when moving to the next one, not 45 s before.
- 3x23 (0:00 to 0:42) and 3x25 (0:00 to 0:35): recap skipped automatically. Images and subtitles are those of the previous episode, only the soundtrack is redone.
- When a recap is not skipped: large "Skip recap" button, S key. It stays when you seek within the recap, instead of leaving at the first press.

## 2.6.5 · Seasons 6 to 8 · 23/12/2026

### New
- Seasons 6, 7 and 8 of My Hero Academia shipped already measured (season 8: episodes 1 to 10). In season 7, the title card is redrawn for each episode: it is found by its tune, shared by the whole season, and its boundaries by the video cuts.
- 6x25, 8x09 and 8x10: the ending plays over a scene, it is not skipped automatically.

### Fixed
- The landing point of a skip is read on the fly: 10 to 45 MB less kept in memory each time.

## 2.6.4 · Proven and already seen · 23/12/2026

### Changed
- A recap is only skipped automatically for the parts whose picture and audio are found together in one of the four previous episodes, half second by half second, audio compared wave against wave. Never the gaps between them, and only if the original was really watched: in 3x19, the repeated scene was the end of 3x18, which a failure had hidden.
- Going back into a segment that was just skipped marks it wrong: it is no longer skipped in this episode, nor in the next one for a recap.

### New
- Seasons 4 and 5 of My Hero Academia shipped measured; season 3 measured again with all its official theme songs.
- An ending played over a scene (6x25) is no longer skipped automatically: its images are not those of the other episodes.

## 2.6.3 · Backup · 23/12/2026

### New
- "Video playback error": the player gives up as soon as its server stops answering, and never retries (3x18 on Vidmoly: code 502, even with a fresh link). Another player is now prepared hidden, at the same second, and takes its place: full screen, sound and position stay. Expired link (403): same player, with a fresh link. Server down: the next player that works. Each player is tried once, never in a loop.
- At the server's first refusal, the replacement is prepared while the buffer is still playing.
- The next episode is checked before being announced ready: 0 s of buffer after 25 s no longer counts as ready.
- A skip no longer goes to a spot the server refuses. If no player has the rest and we are at the ending, the next episode takes over.
- The log records each failure: server code, link age, second.

### Fixed
- Full screen: the player didn't know the page was in it, and its button could be inverted. The F key held down no longer enters only to leave. An exit nobody asked for is cancelled, once.

## 2.6.2 · Recaps never automatic · 23/12/2026

### Fixed
- Recaps, before or after the opening, and replayed scenes are no longer skipped automatically: a button offers it. In 3x19, 39 s were skipped for 24 s of already seen images, part of them with different dialogue; in 3x18, on the word of a single database. Openings, eyecatches and endings don't change.
- 4x19: the measured preview started 36 s too early and would have cut the last scene.

## 2.6.1 · Keyboard · 23/12/2026

### Fixed
- Arrows and space stopped working after moving to the next episode: the keyboard left with the old player. It is given to the new one, in full screen and at season changes too, unless you are typing. After a click elsewhere in the page or on "Next", these keys still go to the video when it is on screen.
- 3x18: the preview was placed 14 s too early and would have cut the last scene; 3x05: 10 s too late. Its length is checked against neighboring episodes.
- 3x23 to 3x25: eyecatches found, the tune changes there but not the card.

### Changed
- "Canon or filler": the advice in large, in yellow when the episode can be skipped.

## 2.6.0 · Eyecatches · 23/12/2026

### New
- Eyecatches are found without any database: the extension listens to and watches the episode and three neighbors in advance (in 360p, about 100 MB each, once), and looks for the short card that at least two of them show with the same tune. Never on a tethered connection: the system says so (`tools/reseau/installer.sh`).
- Their boundaries are measured to the frame. The skip starts just before the card and lands just after: no frame of the logo shows.
- Season 3 of My Hero Academia is shipped already measured (`src/data`): for it, nothing is downloaded, listened to or compared on the PC. `tests/banc/mesurer.mjs` prepares a season the same way.
- Listening ahead is spread out, at most an eighth of a core, and stays off by default: it is turned on in the extension popup.
- The next season is preloaded and chains in place, like an episode: the page becomes the new season's without reloading, and full screen stays. A film or specially named episodes still open their real page, and playback starts there by itself.
- Next to "VF": canon, anime canon, mixed or filler, and whether the episode can be skipped, according to [animefillerlist.com](https://www.animefillerlist.com). One page per anime, kept a month. Anime missing from the list or uncertain numbers: nothing is written.

### Fixed
- An eyecatch known from one database only was left 1.5 s too early: the logo stayed on screen (3x02).
- Automatic arrival on an episode through a real page change: nobody started playback (2x25 → 3x01).
- Listening ahead: a lone AniSkip record is no longer believed when the official music contradicts it (Jujutsu Kaisen E1, 86 s of story), the ending starts at its first real frame, and the preview is no longer mistaken for the next episode's ending.

## 2.5.2 · Second opinion · 23/12/2026

### Fixed
- An Anime-Skip record can be wrong on its own (Mushoku Tensei E3: 95 s of story taken for the opening). When the official music is known, it needs the agreement of another database or of the ear; otherwise, a button.

## 2.5.1 · VOE · 23/12/2026

### Fixed
- VOE serves some episodes as MP4 chunks, audio and video separate: the ear heard nothing there and only the audio was loaded ahead. Both now work, as on Vidmoly and Uqload.
- VOE also changes the tokens in its addresses from one playback to the next: what is loaded ahead is really used.

## 2.5.0 · Identity · 23/12/2026

### Fixed
- The right anime is found from the number of episodes shown by the site: Hunter x Hunter took the 1999 version, Sakamoto Days a season not yet released. So they had neither database nor music.
- Seasons that MyAnimeList splits in two (Sakamoto Days, Spy x Family, Mushoku Tensei, Re:Zero): the second half now has its timings and music.
- Wrong Anime-Skip record (Solo Leveling E4, 27 s late): the music wins when another database supports it or when it is recognized over 20 s.
- Opening music played over a final scene is no longer taken for the ending.

### New
- Episodes in a 25 fps version, 4% faster (Hunter x Hunter): their music is recognized too.

## 2.4.1 · Alignment · 23/12/2026

### Fixed
- Anime-Skip records as long as the episode (MHA S6E3 to E5): their timings were 8.6 s early, eyecatch included.
- The opening heard now realigns the whole episode record: eyecatch, recap, preview.
- "Next episode" preview missing from the databases (MHA S2E13): skipped again, except on the last episode.
- 1.3 s of opening could remain after a timing refresh.

## 2.4.0 · Music · 23/12/2026

### New
- Openings and endings recognized by their official music (AnimeThemes), from the first episode of a season and without any database. On the bench, over 40 episodes of five seasons: 40 openings out of 40, 39 endings out of 40 (the last episode has none), within 0.1 s. About 8 MB downloaded once per season.
- Two databases that contradict each other: only the part they agree on is skipped.

### Fixed
- A database on its own got the opening wrong one time in five (up to 90 s of story skipped, for example S8E1). When the music is known, the ear decides.
- IntroDB copies AniSkip timings: the two no longer count as two opinions.
- An ending recognized by ear no longer jumps to the next episode if a scene remains behind it.
- Recaps found by ear, lost in 2.3.0, are back.

## 2.3.0 · Reviewed · 23/12/2026

### Fixed
- "Ending skipped" could show without the video having moved. A skip is only announced once the position is read back; otherwise it is retried, then a button remains.
- Another extension, which resumes videos where you stopped, moved the video back just after a skip and placed the preloaded episode at the current episode's position. This is detected and corrected.
- Seeking back or forward yourself within a segment lets it play, even if its timings change later.
- Player buttons stayed shown on the next episode.
- The landing after the opening was not always preloaded: the chunk to load is chosen from the stream timestamp.
- The preloaded episode lost its first 2 to 3 seconds.
- Anime-Skip: another episode's record is no longer taken for the right one.

### Changed
- A lone database that nothing confirms offers a "Skip" button instead of skipping. Same when the credits roll over a real scene.
- While a slow database has not answered (45 s at most), the opening is not skipped on the word of the other two.

### New
- Log of each episode: timings and their source, skips, gestures, waits, errors. "Log" button.
- Listening ahead of episodes (audio and video), off: it is not validated yet.

## 2.1.0 · Ear · 22/12/2026

### New
- Audio fingerprint redone (32 bits per frame, overlapping frames): a segment is recognized whatever its offset. Checked on My Hero Academia, Jujutsu Kaisen, Frieren and Dan Da Dan.
- The eyecatch missing from databases is found thanks to the season's already seen episodes. Without any database, the opening is found from the 2nd episode and the eyecatch at the 3rd.
- The extension reloads by itself when its version changes, and resumes in the open episode, without refreshing the page.

### Fixed
- Openings misplaced when databases contradict each other (S2E16: 1:33 instead of 0:27): the music decides.
- Audio positions follow the stream timestamp; the playlist differs from it by 0 to 4 s.
- Anime-Skip sometimes takes 20 s to answer: the empty answer is no longer kept for 30 days, and the series is stored on disk.
- Database eyecatches shifted by 2 to 4 s when the opening start was badly entered.
- The player could start without the settings, and skip nothing.
- The "Clear cache" button failed.

### Changed
- No more double downloads: audio comes from the segments the player already loads.
