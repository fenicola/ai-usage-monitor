# AI Usage Monitor

A **local, real-time** dashboard for Claude and ChatGPT usage. It shows tokens, weekly and 5-hour limits, resets, subscription renewals, work areas and models. It helps you plan large requests and see unused capacity.

It needs no account, cloud service or dependencies. A Node.js server reads the logs on your computer. A web page updates itself. The interface is in Italian.

> Personal project, not affiliated with Anthropic or OpenAI. It started from an idea, without knowledge of the languages it uses. The work involved choosing features, data and rules, then testing and revising the app, revision after revision. AI coding agents wrote the code.

![Overview page with demo data](docs/screenshots/overview.png)

<table>
<tr>
<td width="50%"><img src="docs/screenshots/limits.png" alt="Limits section"></td>
<td width="50%"><img src="docs/screenshots/projects.png" alt="Projects section"></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/models.png" alt="Models section"></td>
<td width="50%"><img src="docs/screenshots/entity.png" alt="Page of a single project"></td>
</tr>
</table>

<sub>All screenshots use invented demo data.</sub>

## What it shows

Eight sections. Each opens with a few panels; details are in its inner tabs.

- **Today** (Oggi): four live gauges, what to do now, last 60 minutes, latest requests
- **Limits** (Limiti): weekly curve with an uncertainty band, 5-hour windows, history, accuracy of the estimates, resets and routines
- **Activity** (Attività): calendar, rhythms, comparisons between periods, tools and their errors, every request
- **Projects** (Progetti): work areas, projects, sessions
- **Models** (Modelli): shares, cost by token type, efficiency, a what-if simulator
- **Spending** (Spesa): API value against the subscription, billing periods
- **My dashboards** (Le mie dashboard): build your own charts with a live preview
- **Settings** (Impostazioni): sources, areas, routines, prices, alerts, data

**Everything is linked.** Days, weeks, windows, sessions, projects, areas and models have their own page. Click a bar or a name to open it, filter everything or exclude it. Filters live in the address, so the back button and saved views work. `⌘K` searches.

**Honest numbers.** Estimates are marked with ≈ and show their origin and range. A missing price or an expired limit is "not available", never zero.

**No AI needed.** Routines, prices, areas, alerts and charts are edited inside the app.

**Mac app**: installs in Applications with its own icon and opens in its own window, without a browser. The dashboard updates in the background, including after a restart.

## Installation

### On a Mac (recommended): one command

You need [Node.js](https://nodejs.org) 18 or later (`brew install node`) and Apple's command line tools (`xcode-select --install`, if you do not have them yet).

```bash
git clone https://github.com/fenicola/ai-usage-monitor.git
cd ai-usage-monitor
./scripts/install-macos.sh
```

The script:
1. creates the `dati-personali/` folder next to the code for settings, cache and imports. The folder stays on your Mac;
2. installs a service that starts the dashboard **at every startup** and updates it in the background. When the window is closed, it only saves the logs;
3. builds and installs **AI Usage Monitor.app** in Applications. You can find it in Launchpad and Spotlight, and drag it to the Dock.

### On Windows, Linux or without the app

```bash
npm start            # opens http://localhost:4317 in the browser
```

## Passing it on to someone else

Each person sees their own data. The dashboard reads Claude Code and Codex logs on their computer. Only the code needs to be shared.

1. Send them the repository link: https://github.com/fenicola/ai-usage-monitor (or *Code → Download ZIP* on GitHub).
2. On their Mac they run the three commands in *Installation*. If they downloaded the ZIP, they enter the folder and run `./scripts/install-macos.sh`.
3. At the first start, the dashboard reads the history automatically. On the **Settings** page (Impostazioni), they set subscription costs, renewal days and work areas with keywords. They can also import ChatGPT and Claude.ai exports.
4. Optional: if they use Claude scheduled routines, they describe them in Settings → Routine.

It works best for people who use **Claude Code** and/or **Codex**: without these tools, it can only use imported web exports.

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

The server reads only new log data (incremental reading). It sends live updates to the browser through Server-Sent Events. It saves responses in a local cache. The history stays available when Claude Code deletes transcripts after 30 days.

### How the estimates are computed

- **API value**: tokens in each response multiplied by the official prices (`pricing.json`). This estimates the API value of the usage. It is different from the subscription cost.
- **Live percentages**: each official reading, such as "week 17%", is compared with the value used in that window. The median estimates the value of 1% of the limit. Between readings, the dashboard adds usage from the logs. Historical estimates use the model weights for limits stored locally by Claude Code.
- **Reconstructed days**: days with deleted transcripts use `stats-cache.json`. A correction factor is measured on days with both sources. Charts mark these days as reconstructed.
- **Web chats**: estimated from exports at about 4 characters per token. The estimate accounts for each response rereading the whole conversation.

## Privacy

- The server listens only on `127.0.0.1` and rejects requests with other hosts. Write operations need an anti-CSRF header.
- Data stays on the computer, with one optional exception that is off by default. "Direct reading" asks `api.anthropic.com` for limit percentages. It uses the token that Claude Code already stores in the Keychain.
- Uploaded exports are read and deleted immediately. Only conversation titles, dates and sizes remain, never the text.
- From logs, only numbers and metadata are kept. Data files are readable only by your user, with automatic backups. A content security policy stops the page from contacting any other address.
- Settings, cache and imports are stored in a separate folder: `../dati-personali/` if it exists next to the repository, otherwise `./data/` (ignored by git). You can also choose a path with `AIUD_DATA=/path node server.js`.

```
AI Usage Monitor/
├── ai-usage-monitor/     ← this repository
└── dati-personali/       ← config, cache, routines, imports (never on git)
```

## Configuration

Use the **Settings** page for most options: subscription costs and renewal days, bonus resets and expiry dates, work areas with keywords to group projects, export imports and direct reading of limits.

**Routines** (scheduled messages that open the 5-hour windows at fixed times) are described in Settings → Routine. The app uses them to predict windows; it does not change them on claude.ai.

## Structure

```
server.js            HTTP server, incremental log reading, event registry, SSE
lib/                 query engine, prices, settings validation, cron, safe storage
pricing.json         default API prices per model (override them in Settings)
public/              interface in plain JavaScript: charts, widgets, sections, pages, builder, settings
test/                automated tests (npm test)
macos/               native app (Swift + WebKit) and icon generator
scripts/             installation, autostart, app build
```

## Credits

The idea came from open source projects such as [ccusage](https://github.com/ryoppippi/ccusage) and [Claude Code Usage Monitor](https://github.com/Maciek-roboblog/Claude-Code-Usage-Monitor). The code was written from scratch. The sound effects and the logo were generated with ChatGPT (Codex).

## License

[MIT](LICENSE) © 2026 Nicola ([fenicola](https://github.com/fenicola)). You can use, change and share it if you keep the copyright notice and the author's name.
