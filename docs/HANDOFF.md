# Handoff: Field Guide v2

Notes for continuing work (by a person or a new Claude Code session) inside the dev container.

## Where things stand (2026-12-25)
- **Site**: Cloudflare Pages at https://repo-field-guide.pages.dev. The old GitHub Pages URL redirects there.
- **Branch `live-companion`** holds the second-screen companion work and isn't merged into `main` yet. Preview: https://live-companion.repo-field-guide.pages.dev/#/live
  - Live page: minimap (fills its box, Near/Mid/Far/All), threat, monsters met, extraction planner, Find with walking routes, team status, demo and replay.
  - **Map pieces** (`DirtFinderMapFloor`/`Wall`, checked on real dumps from Museum, Swiftbroom and Manor):
    - Floors are squares (1, 0.5 or 0.25 tiles) anchored at a corner, extending along local +X and +Z.
    - Walls start at their pivot and run along local +X.
  - **Routes** (`src/engine/pathfind.ts`): 1.25 m cells per map layer.
    - **Stairs**: the map's "Stairs" wall pieces each climb one storey along their forward axis. They're chained together, and L-shaped staircases work.
    - **Unmarked floor changes**: links between layers that meet edge to edge without overlapping.
    - **Partial routes**: when the way isn't explored, the route goes to the closest explored spot.
  - **Spectating** (you're dead): the fog relaxes to what the team can see. The map centres on the player you're watching, and your own head is shown.
- **Companion mod v0.3.3**, published on GitHub Releases (`.github/workflows/release.yml`, tag `v<mod version>`):
  - Members newer than the NuGet reference libs are read by reflection (`GameCompat.cs`); enum values are compared by name.
  - The map re-scans until the rooms have spawned.
  - Extractions count as found when they're in an explored room.
  - Map pieces are sent to 5 cm.
  - Debug recorder: one file per level, with a level dump rewritten once the rooms exist.
- **Recordings** from real runs: `/r2modman/profiles/Merged/BepInEx/config/RepoFieldGuide/recordings/` (pruned to the newest 20). Copies of the useful ones (Museum, Swiftbroom, Manor, Sunstone level dumps and layouts, one shop visit) are in `.recordings/` (git-ignored: they contain player names).

## Bingo (branch `bingo`, preview https://bingo.repo-field-guide.pages.dev/#/bingo)
Private-group feature; not meant for `main` unless the owner asks. Goals from the owner's doc in `src/data/bingo.json`, logic in `src/bingo/`, UI in `src/components/bingo/`.
- Modes: co-op, race, lockout, separate cards, same card without sync. Up to 6 players.
- Sync (`src/bingo/hub.ts`): everything is compressed and AES-GCM encrypted with a key derived from the card id in the invite link (`codec.ts`). Two ways carry it:
  - Web: retained MQTT messages on the public `broker.hivemq.com` (`broker.emqx.io` silently drops retained messages). Topics and player slots are hashes.
  - Game (mod 0.4+): the page `POST`s its sealed state to the mod (`/bingo`), which attaches it to the local Photon player (`BingoLink.cs`). The page stops publishing to the web once everyone in the lobby is on the card this way.
- Custom rules (`#/bingo/rules`, `src/bingo/rules.ts` + `library.ts`): a card with them has link "settings.rules" (header `v:2`, rules deflated). Rules are a snapshot: editing them never changes an existing card.
- Reload and reopen are safe (localStorage). On another browser, joining with the same name offers to take that player over (`takeOver` in `useBingo.ts`); tabs on one card merge through the `storage` event.
- Host-only mod: a card with "Auto-tick from: the host's mod" uses the host's `crew` (what each player had on screen) and passes it on; each page applies only its own player's part. In lockout, team-wide goals are claimed by hand.
- Test two linked mods: `node scripts/mock-game.mjs level --host --link 47382` and `node scripts/mock-game.mjs level --port 47382 --link 47381`.
- Not tried in a real game: the Photon relay and the host's per-player tracking.
- Auto-tick from the companion: monsters seen (via "Who's who" nickname mapping), valuables in the extraction (or found), round, map order, deaths (optional penalty).
- Monster nicknames are mapped from the group's monster list (`DEFAULT_WHO` in `src/bingo/auto.ts`).

## Open
- **Test in game:**
  - Mod 0.3.2.
  - Spectating mode.
  - Stair and ramp routes on more maps. Swiftbroom has no stair pieces at all.
- **The "72K left" report in the shop:** couldn't be reproduced. The recording shows surplus 73 and a $72K basket, and the advisor's math is consistent. Ask the owner which screen showed it.
- **Not done yet:**
  - Help-level preset, MenuLib page, Canvas HUD, REPOLib teammate sharing.

## Hard rules
- **The mod is 100% optional.** Every site feature works with manual entry. The site never contacts localhost unless the user turns on "Connect to game". The mod never changes gameplay (it only reads, apart from attaching the encrypted bingo card to your own player), is client-side only, and doesn't need the website.
- **Fair info only**:
  - Show only what's been discovered: explored rooms, discovered valuables, found heads, monsters seen on screen, pings, and what the Tab map shows.
  - A ping without Ping Info is only a spot on the map.
  - While spectating, show what the team can see.
- Never commit game files or decompiled code.
- **Pushing:** push feature branches like `live-companion` directly. Ask before pushing to `main`, merging, tagging or publishing.
- Each mod build gets a new version number.

## Useful commands
```bash
npm run check                   # validate data + tests + type-check + build
npm run dev                     # website on :5173
cd mod && bash pack.sh          # build the companion zip into mod/dist/
node scripts/mock-game.mjs --replay <file.jsonl>   # replay a recording as a fake game
ilspycmd -t ShopManager /game/Managed/Assembly-CSharp.dll
```
