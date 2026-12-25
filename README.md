# R.E.P.O. Field Guide

An unofficial, interactive helper for **R.E.P.O.** Keep it open on a second screen or your phone while you play.

- **Live page** (optional companion mod): a second-screen view with a map of what you've explored, routes to things you've discovered, monsters you've met and an extraction plan.
- **Round helper**: pick the map and level, tap the monsters you've seen or heard, and get live advice: a threat meter, the rules that matter right now, dangerous combos (like Huntsman + Banger), map hazards for your level, and a spawn check showing which tiers are still unaccounted for.
- **Round memory (optional)**: log team status, quota progress and gear. The advice adapts, for example "quota met, extract now" or "you have a tranq gun, so you can fight this".
- **Shop advisor**: enter your surplus, team size and what's on the shelf to get a ranked shopping list that fits your budget, with the reasoning for each pick.
- **Loadout builder**: plan upgrades and gear, see the cost, stat boosts and which tier-3 monsters you can counter, and share builds by link.
- **Shop tips & tricks**: the upgrade pool trick, price rolls, Tax Token rerolls, and more.
- **Secret shop finder**: tap what you see in the station to find the hidden entrance for your layout.
- **Wiki**: searchable entries for all 30 monsters (incl. the v0.3.0 Monster Update and the v0.5.0 Pony), 5 maps, ~50 items and upgrades, and the spawn and respawn tables.

Built with Vite, TypeScript and Preact. No backend: everything runs in the browser, and your round is saved in `localStorage`.

## Companion mod (optional)

A small, client-side BepInEx mod that fills the guide in for you without changing gameplay. The website works fully without it.

1. Download `RepoFieldGuide_Companion-….zip` from the [latest release](https://github.com/MineTech13/repo-field-guide/releases/latest).
2. In r2modman, pick your profile → Settings → **Import local mod** → choose the zip.
3. Open the [Live page](https://repo-field-guide.pages.dev/#/live) on a second screen and turn on **Connect to game**.

It only shows what you've discovered in game. Details: [mod/thunderstore/README.md](mod/thunderstore/README.md).

**Building it:** `bash mod/pack.sh` (the dev container has everything). With the game's `Managed` folder available (`REPO_GAME_MANAGED`) it builds against your game; without it, against reference assemblies from NuGet. To release, push a `v<mod version>` tag.

## Development

### Dev container (recommended)

Everything you need (Node 22, the .NET 8 SDK, `ilspycmd`, the `gh` CLI, Claude Code) is inside a dev container, so nothing has to be installed on your machine. It works with rootless **Podman** or Docker.

1. Install VS Code's **Dev Containers** extension.
2. If you use Podman, add this to your VS Code settings: `"dev.containers.dockerPath": "podman"`.
3. Open this folder and run **Dev Containers: Reopen in Container** from the Command Palette.

The first build takes a few minutes. After that, `npm ci` runs automatically.

The container mounts:

| Host | Container | Why |
|---|---|---|
| this repo | same path | Edit files; tools see the same project path |
| `~/.claude`, `~/.claude.json` | `/home/vscode/…` | Claude Code login, settings and sessions |
| `…/REPO/REPO_Data/Managed` | `/game/Managed` (read-only) | Check game data, build the mod against the real game |
| `~/.config/r2modmanPlus-local/REPO/profiles` | `/r2modman/profiles` | Drop a fresh mod build into a profile |

If your Steam library or r2modman folder is somewhere else, change the paths in `.devcontainer/devcontainer.json`. Nothing from the game is ever copied into the repo.

To continue a Claude Code session inside the container, open the integrated terminal and run `claude --resume`.

### Without a container

Needs Node 20+ (22 recommended, see `.nvmrc`).

```bash
npm install
npm run dev        # http://localhost:5173
```

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm run validate` | Checks every JSON data file (ids, references, required fields) |
| `npm test` | Unit tests for the advice, spawn and shop engines |
| `npm run build` | Type-check and build to `dist/` |
| `npm run check` | All of the above |
| `npm run preview` | Serve the built `dist/` |

## Deploy

The site is hosted on **Cloudflare Pages**: <https://repo-field-guide.pages.dev>

Cloudflare builds it straight from this repo (dashboard Git integration) on every push to `main`, and pull requests get preview links. Settings: preset **Vite**, build command `npm run build`, output `dist`, environment variable `VITE_REPO_URL=https://github.com/MineTech13/repo-field-guide` (turns on the "Contribute / Edit on GitHub" links). Node comes from `.nvmrc`. `public/_headers` sets the cache headers.

The old address, <https://minetech13.github.io/repo-field-guide/>, still works: `.github/workflows/pages-redirect.yml` deploys `redirect/` there, which forwards to the new site and keeps the `#/page` you were on.

The build uses relative paths and hash routing (`#/shop`), so `dist/` also works on any other static host, at a domain root or under a sub-path.

## Project layout

```
src/
  data/            ← all game info lives here (edit these to contribute)
    monsters.json  maps.json  items.json  shop.json  spawns.json  sources.json
  engine/          ← pure logic, unit-tested
    advise.ts      round advice + threat score
    rules/         combos, level phases, optional-memory modifiers
    spawns.ts      spawn table check, respawn timers
    shop.ts        shop advisor, loadout builder, share links
  components/      ← Preact UI
  state/round.ts   round state + localStorage
tests/             ← vitest: engine tests + data validation
```

## Contributing

Spotted wrong or outdated info? See [CONTRIBUTING.md](CONTRIBUTING.md). Most fixes are a small JSON edit.

## Data & accuracy

The game is in Early Access and changes often. Info comes from community guides, cited per entry in `src/data/sources.json` and shown on the site. Where sources disagree, the entry says so. Shaky entries are marked *unconfirmed*. The threat score, level phases and shop priorities are this project's own heuristics, not game data.

## Disclaimer

Fan-made and not affiliated with or endorsed by semiwork. R.E.P.O. and related names belong to their respective owners. This project uses no game assets.

## License

[MIT](LICENSE)
