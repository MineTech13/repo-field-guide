# R.E.P.O. Field Guide Companion

An **optional**, **client-side** companion for the [R.E.P.O. Field Guide](https://repo-field-guide.pages.dev) website. It fills the guide in for you, so you don't have to type anything.

- **Monsters you've met:** a monster is recorded once it has been on *your* screen or has spotted *you*. Monsters you haven't met are never revealed.
- **Shop reader:** in the Service Station it reads every copy on the shelf with its real price, your surplus, and everyone's upgrades.
- **Respawn timers:** the real time until a monster you've met comes back.
- **Live link:** the website gets the data from your own PC as a live stream (`http://127.0.0.1:47380/events`, updates only when something changes; `/state` for a one-off read). Game data stays on your computer, and only the guide's address may read it.
- **Bingo (0.4+):** if you play a shared bingo card, companions in the same lobby pass the card to each other through the game's own network. It's encrypted with a key from your invite link, and players without the mod ignore it. Turn it off with **Sync bingo through the game**. The website's bingo rules editor can also ask for the names of every installed monster, valuable and map (mods included) so you can pick them from a list (0.4.1+). On the host's PC it also notes which monsters each player had on screen, so the whole group can auto-tick from the host's mod.
- **Copy code:** press **Ctrl+F10** and paste the code into the website.

It never changes gameplay: apart from the optional bingo card above, it only reads. Teammates don't need it, and players who don't have it see no difference.

## Hotkeys
| Key | Action |
|---|---|
| F10 | Show or hide the companion panel |
| Ctrl+F10 | Copy a game code for the website |
| Ctrl+Shift+F10 | Write a data dump (items, prices, monsters, spawn curves) to `BepInEx/config/RepoFieldGuide.dump.json` |

All keys can be changed under **[Keys]** in the config or in-game with REPOConfig, in case another mod uses the same ones.

Every feature can be switched off in the config, or in-game with REPOConfig.

Unofficial fan project, not affiliated with semiwork.

## Debug / collect mode (off by default)

Turn on **Debug → Record sessions** (in REPOConfig or the `.cfg` file) to save, for every level:

- a **recording** (`.jsonl`): what the live link sends, every 2 seconds (adjustable). Play it back on the website's Live page with **▶ Play a recording…**, or send it to the developer to test the guide against real games.
- a **level dump** (`_level.json`): the full map tiles, rooms, extraction points, spawned monsters and level values, for checking the guide's data and the map drawing.

Files go to `BepInEx/config/RepoFieldGuide/recordings` and stay on your PC. Only the newest 20 are kept (adjustable). The level dump contains things you haven't discovered, so don't open it mid-game if you don't want spoilers. The website never reads it.
