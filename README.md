# AI Usage Monitor

A **local, real-time** dashboard that shows how much you use Claude and ChatGPT: tokens, weekly and 5-hour limits, resets, renewals, work areas and models. It helps you decide **when** to run heavy requests and **where** you are wasting capacity.

No account, no cloud, no dependencies: a Node.js server that reads the logs already on your computer and a web page that updates itself. The interface is in Italian.

> Personal project, not affiliated with Anthropic or OpenAI. It started from an idea, without knowing the languages it is written in: AI coding agents wrote the code, while I decided what to build, the data and the rules.

## What it shows

**Overview** (Panoramica): the essentials at a glance
- Four live gauges: Claude week, Claude 5h session, ChatGPT week, ChatGPT 5h session, with a countdown to the reset and a projection to the end of the week
- "What to do now": suggestions computed from remaining limit, hours to the reset, bonus resets and 5-hour windows
- GitHub-style calendar since you started, with streaks of consecutive days
- Weeks "used against unused" (how much of the limit you left on the table, also in value)
- Breakdown by work area and by model, latest requests live

**Planning** (Pianifica)
- Curve of the week: cumulative usage against a constant pace, last week and projection
- Margin to the reset: % left, value left, how much you can use per day
- Timeline of today's 5-hour windows, including those opened by automatic routines
- Day × hour map of your habits, recent 5-hour sessions
- Billing (days to renewal, value used in the period), bonus resets with expiry date and advice on when to use them, list of routines
- Optimisation suggestions (long contexts, choice of models, cache)

**Claude**, **ChatGPT**, **Areas**, **Models**: details with daily and weekly charts, by project, session, token type and model, cache efficiency and context size.

**Customisable**: from the gear menu you can reorder, resize and hide the panels (`E` key), switch to the light theme (`T`) and turn sounds on or off. Explanations sit behind the ⓘ icons, so the interface stays clean.

**Mac app**: it installs in Applications with its own icon, opens in its own window (no browser) and the dashboard stays up to date in the background, even after a restart.

## Installation

### On a Mac (recommended): one command

You need [Node.js](https://nodejs.org) 18 or later (`brew install node`) and Apple's command line tools (`xcode-select --install`, if you do not have them yet).

```bash
git clone https://github.com/fenicola/ai-usage-monitor.git
cd ai-usage-monitor
./scripts/install-macos.sh
```

The script:
1. creates the `dati-personali/` folder next to the code (configuration, cache, imports: it stays on your Mac only);
2. installs a service that starts the dashboard **at every startup** and keeps it updated in the background (minimal load: when the window is closed it only archives the logs);
3. builds and installs **AI Usage Monitor.app** in Applications: you find it in Launchpad and Spotlight and can drag it to the Dock.

### On Windows, Linux or without the app

```bash
npm start            # opens http://localhost:4317 in the browser
```

## Passing it on to someone else

Everyone sees only their own data: the dashboard reads the Claude Code and Codex logs of the computer it runs on, so there is nothing to share besides the code.

1. Send them the repository link: https://github.com/fenicola/ai-usage-monitor (or *Code → Download ZIP* on GitHub).
2. On their Mac they run the three commands in *Installation*. If they downloaded the ZIP, they enter the folder and run `./scripts/install-macos.sh`.
3. At the first start the dashboard reads the history by itself. From the **Settings** page (Impostazioni) they set the cost and renewal day of their subscriptions, their work areas with keywords and, if they want, import the ChatGPT and Claude.ai exports.
4. Optional: if they use Claude scheduled routines, they describe them in `dati-personali/routines.json` (see `examples/routines.example.json`).

It works best for people who use **Claude Code** and/or **Codex**: without these tools only the imports of the web exports are available.

**Update**: `git pull` and then `./scripts/build-macos-app.sh` (the service restarts with `launchctl kickstart -k gui/$(id -u)/local.ai-usage-monitor`).
**Uninstall**: `./scripts/autostart-macos.sh uninstall` and drag the app to the Trash.

## Where the data comes from

| Source | What it contains | Where |
|---|---|---|
| Claude Code logs | every response with input, output and cache tokens, model, project | `~/.claude/projects/**/*.jsonl` |
| Claude Code statistics | daily history (even after old logs are deleted) | `~/.claude/stats-cache.json` |
| Claude Code limits cache | official session and week percentages, reset times | `~/.claude.json` |
| Claude desktop app (macOS) | history of the official percentages | `~/Library/Application Support/Claude/plan-usage-history.json` |
| Codex logs | tokens and official ChatGPT limits (5 hours and week) | `~/.codex/sessions/**/*.jsonl` |
| ChatGPT / Claude.ai exports (optional) | volume of web chats, imported from the Settings page | files you upload |

The server reads only the new bytes of the logs (incremental reading) and pushes updates to the browser in real time (Server-Sent Events). It archives the responses in a local cache, so the history remains even when Claude Code deletes the transcripts after 30 days.

### How the estimates are computed

- **API value**: the tokens of each response multiplied by the official prices (`pricing.json`). It is not what you pay with a subscription, but it is a good measure of how much work you did.
- **Live percentages**: every official reading (e.g. "week 17%") is compared with the value used in the same window. The median gives the "price" of 1% of the limit; between one reading and the next the dashboard adds the usage from the logs. For the history it uses the model weights on the limits that Claude Code keeps locally.
- **Reconstructed days**: for days whose transcripts were deleted it uses `stats-cache.json`, corrected with a factor measured on the days where both sources exist. Charts mark them as reconstructed.
- **Web chats**: from the exports, about 4 characters per token, counting that each response rereads the whole conversation.

## Privacy

- The server listens only on `127.0.0.1` and rejects requests with other hosts; write operations require an anti-CSRF header.
- No data leaves the computer. The only exception is optional and off by default: the "direct reading" of the limits asks `api.anthropic.com` for the percentages using the token Claude Code already has in the Keychain.
- Uploaded exports are read and deleted immediately: only an aggregate summary remains.
- Configuration, cache and imports sit in a folder separate from the code: `../dati-personali/` if it exists next to the repository, otherwise `./data/` (ignored by git). You can also choose a path with `AIUD_DATA=/path node server.js`.

```
AI Usage Monitor/
├── ai-usage-monitor/     ← this repository
└── dati-personali/       ← config, cache, routines, imports (never on git)
```

## Configuration

Almost everything is set from the **Settings** page: cost and renewal day of the subscriptions, bonus resets with expiry date, work areas with keywords to classify projects, import of exports, direct reading of the limits.

**Routines** (scheduled messages that open the 5-hour windows at fixed times) are described in `dati-personali/routines.json`: see `examples/routines.example.json`.

## Structure

```
server.js            HTTP server + incremental log reading + aggregations + SSE
pricing.json         API prices per model (editable)
public/index.html    page
public/app.js        pages, panels, customisation, real time
public/charts.js     SVG charts without dependencies (bars, lines, calendar, matrix, donut, gauges)
public/styles.css    light and dark theme
public/sounds.js     sound effects synthesised with Web Audio
macos/               native app (Swift + WebKit) and icon generator
scripts/             installation, autostart, app build
```

## Credits

Idea inspired by open source projects such as [ccusage](https://github.com/ryoppippi/ccusage) and [Claude Code Usage Monitor](https://github.com/Maciek-roboblog/Claude-Code-Usage-Monitor); the code is written from scratch. The sound effects and the logo were generated with ChatGPT (Codex).

## License

[MIT](LICENSE) © 2026 Nicola ([fenicola](https://github.com/fenicola)). You can use, modify and redistribute it, as long as you keep the copyright notice with the author's name.
