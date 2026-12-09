# G2 for T3 Code

> Fork of [xrehpicx/t3-g2](https://github.com/xrehpicx/t3-g2) by Raj Sharma (MIT). Includes [xrehpicx/t3-g2#3](https://github.com/xrehpicx/t3-g2/pull/3) and [xrehpicx/t3-g2#4](https://github.com/xrehpicx/t3-g2/pull/4) by Aaron Storrer and [xrehpicx/t3-g2#5](https://github.com/xrehpicx/t3-g2/pull/5); picker idea from [xrehpicx/t3-g2#2](https://github.com/xrehpicx/t3-g2/pull/2) by Kelvin Jardin. Changes are offered upstream first.

Your pinned [T3 Code](https://github.com/pingdotgg/t3code) threads on Even Realities G2 glasses: what each agent is doing right now, its replies as they stream in, and push-to-talk voice messages that steer it. Start new threads by voice too.

It runs as an Even Hub app on your phone and talks straight to your own T3 server, paired the same way as T3's mobile app. No bridge, no cloud service, no transcription service: the agent transcribes your audio on your machine.

| Pinned threads | A thread, live | Answering a question |
|---|---|---|
| ![Pinned threads](assets/screenshots/list.png) | ![A running thread](assets/screenshots/thread.png) | ![A question](assets/screenshots/question.png) |
| **Dashboard** | **Usage across accounts** | **Each account** |
| ![Dashboard](assets/screenshots/dashboard.png) | ![Usage](assets/screenshots/usage.png) | ![Accounts](assets/screenshots/usage-accounts.png) |
| **A page made by a thread, with a chart** | **Scheduled tasks** | |
| ![A thread page](assets/screenshots/page.png) | ![Tasks](assets/screenshots/tasks.png) | |

## See it

| Voice message countdown | Answering a question |
|---|---|
| ![Voice countdown](docs/media/voice-countdown.gif) | ![Answering a question](docs/media/question-answer.gif) |
| **Switching pages** | **Opening a picture** |
| ![Switching pages](docs/media/switch-pages.gif) | ![Opening a picture](docs/media/open-picture.gif) |

Phone — Display tab (seven themes):

![Display tab with themes](docs/media/phone-display-tab.png)

## On the glasses

The glasses have pages. Tap, then hold, to open the menu and switch; double tap goes back to the page they open on. Dots at the top right show which page you are on. Choose which pages to show, and which one to open on, on the phone.

- **Pinned**: your pinned threads (see List below).
- **Chats**: every other open thread, newest first.
- **Dashboard**: what needs you (tap to open it), what is running and what each is doing, each machine's CPU and memory, today's spend, the busiest usage limit and the next scheduled run.
- **Usage**: every provider's limits, pooled across all its accounts. With a usage-limit source (a proxy holding several Claude and Codex subscriptions) it shows, per provider, how many accounts are free, which account frees up first, and what is left in each window (session, weekly, per model) as a meter. Tap a provider to list its accounts with each window's use and time to reset: free ones first, then blocked ones by when they come back. Tap an account that has a reset credit, then tap again, to spend it. Below that: spend and tokens for today and the last 7 days, and the most expensive models. Accounts reported by several machines are counted once.
- **Scheduled tasks**: your T3 scheduled tasks and when each runs next; tap twice to run one now; pause or resume it from the menu.
- **Your own pages**: a page is a thread whose latest reply is the page. Say what you want ("my open PRs and CI") with **New page by voice** in the menu, or on the phone, and a thread builds it and keeps it current: on a timer, when something happens (a webhook it sets up), or only when you ask (**Update this page** in the menu). Hold to talk on the page to change it. If the reply includes a small inline `<svg>` (light strokes on a transparent background), the glasses draw it as a picture beside the text.
- **Alerts**: a short message replaces the top row for a few seconds when a thread needs you, finishes or fails, when a page of yours is rewritten, or when a usage pool passes the percentage you set. While it shows, the menu (tap, then hold) has an item to open the thread (or the Usage page). A header note appears once today's spend reaches your daily budget. All of it is optional.
- **Answer from the dashboard**: the dashboard's "needs you" lines say what each thread is waiting on. Tap an approval twice to allow it, or pick Allow or Deny in the menu. A question opens its thread.
- **Quick replies**: in a thread, tap then hold opens the menu with canned replies ("Continue", "Ship it", …) that you set on the phone; one pick sends it. Answers suggested from the agent's last message (marked ▷) come first; the menu's last item, Replies, or the phone switches between both, suggestions only (your replies when there is nothing to suggest) and your replies only.

- **List**: your pinned threads (not settled or snoozed), ten at a time, loading the next ten as you reach the end, each with a status mark (threads waiting on you first, then ones with a new reply), and a right-hand column: `▶ 3:12` running with its timer, `★` waiting for you, `●` new reply, `○` done, `■` failed. `+ New thread` is always first. On the New thread screen, swipe to pick the project ("No project" included). With more than one machine paired, tap switches between Machine and Project.
- **Thread**: the latest messages, newest at the bottom, with a live line under them showing what the agent is doing (`▅ $ pnpm test`, `▃ edit auth.ts`, `▇ thinking`).
- **Scrolling** follows new output. Swipe up to read back; it stops following and shows `▼ 3 new · tap for latest`. Tap, or swipe back to the bottom, to resume.
- **Questions and approvals**: when an agent asks something, the live line says `★ a question for you · tap to answer`. Tap to answer one question at a time: swipe to an option, tap to pick (or tick, for multi-select), or hold to say your answer. Approvals (run a command, change files) work the same way with the agent's own options.
- **Messages from other agents** show as a single line: `▷ sending thread: message`.
- **Pictures and HTML from agents**: an image attached to a reply, or a markdown image (`![alt](/path/on/the/machine.png)` or a `data:image/...` URI), shows as a `▣ image: name` line. Tap while it is on screen (or pick **View newest image** in the menu) to see it full screen: it is downloaded only then, only from the paired server, scaled and drawn in up to four image containers, in a way that suits what it is: a diagram or a light screenshot is inverted so lines and text glow on black (a transparent picture gets the right sheet behind it, and thin strokes are thickened before a big shrink), line art gets four clean greys, and a photo is dithered to the glasses' 16 greys. The header says how it was drawn; if the guess is wrong, the menu (tap, then hold) offers Auto, Diagram, Screenshot, Photo and Invert. Swipe for the thread's other pictures, double tap to go back. Tap to zoom in (2x, on the whole screen, without a new download); zoomed, a tap moves between Zoom, Pan across and Pan down, and a swipe zooms (down in, up out; out past 2x is the whole picture again) or pans half a screen. Marks drawn in the corner or on the edges say which mode is on and which ways there is more to see. **Regions** in the menu splits the picture into its readable blocks (paragraphs, panels; a photo into overlapping windows), and a swipe goes from one to the next. Double tap goes back to the whole picture, and again to the thread. The last picture is kept, so reopening it is instant. An HTML attachment opens as a text outline (title, headings, paragraphs, lists, tables); a page with no readable text says `HTML embed — open on phone`. A markdown image on another site is listed but never fetched.
- **Voice**: hold the touchpad, speak, release to send. The message steers the running turn if there is one. Empty, too-short or silent recordings are never sent. After you release there is a short wait (3 seconds by default, set on the phone, or none): the bottom line counts down, a swipe sends straight away, and tap, then hold cancels it (so does **Cancel voice send** in the menu). The tap stops the countdown, so the message waits until you swipe to send or hold to cancel; with neither for a minute it is discarded. A queued message keeps its original destination: a reply goes to the thread you recorded it in, and a new thread or page starts on the machine and project chosen when you recorded it, even if you open another thread or change those settings while it waits. If its page was removed or its machine unpaired by then, the message is discarded; if its thread was deleted, the send fails and says so. Tap, then hold, opens the glasses menu: **Record hands-free** keeps recording after you let go (tap sends, double tap pauses). A double tap mid-recording (for example to dismiss a notification) pauses it: hold to continue, tap to send, swipe to discard.
- **Snap & Ask** _(personal builds only)_: in a thread or on **+ New thread**, pick **Snap & Ask** from the glasses menu. The glasses have no camera: the Even app opens your **phone's** camera, and the glasses (and the phone page) say so. Press the shutter and confirm the photo on the phone; the glasses then show "Photo ready": tap to record your question (it records hands-free: tap again sends), or double tap to drop the photo. The photo (shrunk on the phone to 1600 px, JPEG) and the voice go together in one message, with the same wait and cancel as a voice message (the status shows 📷 photo + voice). Cancelling, discarding, silence or leaving the thread drops the photo; it only ever goes to the machine and pairing it was taken for, so changing the default machine, unpairing or re-pairing meanwhile discards it. If the camera returns nothing (backed out, or the simulator), the glasses say "Photo cancelled on phone. Nothing sent." While the camera is open the glasses ignore everything but a double tap, which gives up, so nothing else is recorded or sent. After two minutes, or when the app exits, the glasses stop waiting; a photo confirmed after those two minutes is still offered ("Photo arrived late"), checked again against where it was taken. Uploads refuse redirects; inside the Even app the native fetch's redirect handling cannot be verified from the web page, so the app fails closed on any redirected, opaque or off-origin response it can see.

| Gesture | List | Thread | Dashboard | Usage | Tasks | Your pages |
|---|---|---|---|---|---|---|
| Swipe | move | scroll history | pick a "needs you" line | pick a provider or account | pick a task | scroll |
| Tap | open | answer a question, open the picture on screen, or jump to latest | twice: allow; a question opens | open a provider; twice on an account: use a reset credit | twice: run now | |
| Hold, release | jump to top | record, send | | | | record a change, send |
| Tap, then hold (menu) | pages, new page | hands-free, Snap & Ask (personal), cancel send, view newest image, quick replies | allow, deny, pages | pages, refresh, back | pause or resume, pages | update now, hands-free, pages |
| Double tap | first page, then exit | back | first page | back to overview, then first page | first page | first page |

## On the phone

The app's page in the Even Realities app holds everything the glasses don't, in six tabs so each setting is easy to find:

| Threads | Pages | Display | Alerts | Voice | Machines |
|---|---|---|---|---|---|
| Pinned and other chats; tap one to open it on the glasses | Turn pages on or off, pick the page to open on, make pages from a description, set how each updates | Density, the clock, what the list shows beside each title, whether per-model limits (like Fable) show on Usage, and phone theme (seven themes with light and dark variants, or Follow T3) | What to be alerted about, the limit warning level, the daily budget | Time to cancel a voice message, quick replies, voice instructions, defaults for new threads | Paired machines, connection test, pairing |

| Pages | Alerts | Voice |
|---|---|---|
| ![Pages tab](assets/screenshots/phone-pages.png) | ![Alerts tab](assets/screenshots/phone-alerts.png) | ![Voice tab](assets/screenshots/phone-voice.png) |

**Try it without a server:** tap on the glasses' first screen, or "Try the demo" on the phone.

## Setup

1. Run T3 Code with an HTTPS address your phone can reach. With [Tailscale](https://tailscale.com) on both devices:
   ```sh
   t3 serve --tailscale-serve     # or, for a running server: t3 pair --tailscale
   ```
   Live updates need a secure WebSocket, so use the `https://<machine>.<tailnet>.ts.net` address rather than a `100.x` IP.
2. Make a pairing code on that machine:
   ```sh
   t3 auth pairing create --scope orchestration:read --scope orchestration:operate --scope filesystem:read --scope diagnostics:read --scope providers:manage
   ```
   Leave out `orchestration:operate` for a watch-only pairing (no sending, answering, task control). `filesystem:read` lets the glasses show pictures and HTML an agent saved as a file and linked in a reply (`![chart](C:\path\chart.png)`); without it only attached pictures open. `diagnostics:read` adds spend and tokens to the Usage page; `providers:manage` lets you spend reset credits from the glasses. These three are optional.
3. Open G2 for T3 Code in the Even Realities app, enter the address and code. Pair more machines the same way; their pinned threads are merged.

Voice messages are transcribed by the agent on the machine running the thread, so that machine needs speech-to-text, for example [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (`brew install whisper-cpp`) with a model in `~/.cache/whisper-models`. The instructions sent with each voice message can be edited on the phone; a note on how many lines of reply fit the screen (fewer when comfortable, more when compact) is added automatically.

## Develop

```sh
npm install
npm run dev            # http://localhost:5173
npm run simulate       # Even Hub simulator (separate terminal)
npm test
npm run pack           # t3-g2.ehpk with the public manifest
```

Open the simulator at `http://localhost:5173/#demo` for sample data, or `#server=<https origin>&token=<pairing code>` to pair in one step. Those hashes are read only by `npm run dev`. A packed build ignores them.

### Personal builds

The committed manifest allows `https://*.ts.net` — each user's T3 server has its own Tailscale MagicDNS HTTPS name, so the wildcard covers all self-hosted servers without listing individual hostnames. To add your own addresses, and have the phone page offer them as "found nearby", list them in `.env.personal.local` (git-ignored):

```sh
VITE_T3_CANDIDATES=https://my-mac.my-tailnet.ts.net,https://my-server.my-tailnet.ts.net
```

Build with `npm run pack:personal`. Never commit `.env.personal.local` or share a personal package publicly. Personal builds also enable Snap & Ask (voice + photo messages) via the `VITE_FEATURE_SNAP` flag.

See [CONTRIBUTING.md](CONTRIBUTING.md) for contributor setup, the full CI command reference, and release instructions.

### Development / CI

Node 24 (see `.nvmrc`).

```sh
npm run typecheck
npm test                  # unit tests (vitest)
npm run test:coverage     # the same, with a coverage summary
npm run e2e               # build, then Playwright against `vite preview`
npm run pack              # t3-g2.ehpk, public manifest
```

The first `npm run e2e` needs a browser: `npx playwright install chromium`.

The end-to-end tests in `e2e/` run the production build in headless Chromium in demo mode, so no T3 server is needed. A fake Even bridge (`e2e/fake-bridge.ts`), injected by Playwright only, stands in for the Even app: it answers the SDK's calls, keeps storage in memory, records what each glasses text container shows, and lets a test send taps, swipes, holds and audio. They cover the phone tabs, the glasses list and thread screens, and the voice-send countdown (send when left alone; tap, then hold cancels with nothing sent). The app code ships unchanged.

GitHub Actions (`.github/workflows/ci.yml`) runs on pushes and pull requests to `hecz`: typecheck, unit tests with coverage, build, `npm run pack` (public build isolated from personal env, checked against an origin allowlist) with the `.ehpk` uploaded as an artifact, and the Playwright suite. Pushing a tag `v<version>` that matches `app.json` and points at a commit on `hecz` also attaches the `.ehpk` to a GitHub Release. See [CONTRIBUTING.md](CONTRIBUTING.md).

### Layout

```
src/
  main.ts              boot: SDK bridge, storage, phone page, glasses
  fleet.ts             every paired machine, merged pinned list, settings
  t3/                  T3 Code client: pairing, HTTP, WebSocket RPC + streams, voice send, demo machine
  glasses/             glasses UI: screens, measured font metrics, scrolling, controller
  phone/               phone page (React + even-toolkit)
  audio/               push-to-talk recorder (pause/resume) and WAV encoding
tools/calibrate.html   measures the firmware font's glyph widths in the simulator
```

### How it talks to T3

- `POST /oauth/token` exchanges the one-time pairing code for a bearer session.
- `orchestration.subscribeShell` (thread list) and `orchestration.subscribeThread` (messages and activity) stream over WebSocket; it falls back to polling if sockets are blocked.
- Dashboard, usage and tasks: `server.refreshProviders` (a machine's own provider limits), the `subscribeServerConfig` stream with `usageLimitSources` (accounts behind a limit source such as a proxy), `server.getUsageSummary` (spend and tokens), `server.getHostResources`, `scheduledTasks.list` / `runNow` / `setEnabled`, and `provider.consumeResetCredit` to reset a limit (for a source account, with the account and credit ids).
- Pictures: message `attachments` and markdown images in replies. `assets.createUrl` signs one (`attachment`, `media-file` or `workspace-file`), and the app downloads that `/api/assets/<token>/<name>` path from the same server only (the path is checked to stay on the paired origin; the signed token is the permission, so no bearer header is sent).
- Voice: `attachments.createUploadUrl`, upload the WAV, then `message.dispatch` with `deliveryIntent: steer`, or `orchestration.launchThread` for new threads.

## Privacy

See [PRIVACY.md](PRIVACY.md). In short: the app only talks to servers you pair, and audio only goes to your own machine.

## Support

Questions or problems: https://github.com/h3cz/t3-g2/issues

Security vulnerabilities: https://github.com/h3cz/t3-g2/security/advisories/new

## License

MIT: see [LICENSE](LICENSE) (copyright Raj Sharma, the upstream author) and [NOTICE](NOTICE) for credits.

Not affiliated with or endorsed by Even Realities, T3 Tools Inc. or the upstream author. "T3 Code" is T3 Tools Inc.'s product and "Even Realities", "G2" and "Even Hub" are Even Realities' names; this is an independent client that works with them.
