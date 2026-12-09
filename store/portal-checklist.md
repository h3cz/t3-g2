# Even Hub portal submission checklist: G2 for T3 Code

Paste-ready text for every portal field. Character counts verified against documented limits.

---

## Name
**Limit: 1–20 characters. Actual: 14 characters.**

```
G2 for T3 Code
```

---

## Tagline
**Limit: 1–50 characters. Actual: 41 characters.**

```
Your T3 Code agents, live on your glasses
```

---

## Category

```
Productivity
```

---

## Tags (max 5)

```
coding
agents
developer
voice
ai
```

---

## Description / About
**Limit: 1–2000 characters. Actual: 1560 characters.**

```
G2 for T3 Code connects only to T3 Code servers you run on your own network. T3 Code is free and open source (github.com/pingdotgg/t3code). Your server must be reachable over Tailscale HTTPS from your phone:

  t3 serve --tailscale-serve

Then pair from the app: Machines -> enter the https://<machine>.<tailnet>.ts.net address and a code from `t3 auth pairing create`.

No server? Tap "Try the demo" on the first screen.

An independent, open-source client for T3 Code; not made by or affiliated with T3 Tools or Even Realities.

---

Keep your coding agents moving from your glasses.

See your T3 Code threads live: which agents are working, what each is doing right now, and replies as they stream in. Hold the touchpad to send a voice message; the agent transcribes it on your own machine.

- Pages: Pinned, Chats, Dashboard, Usage, Scheduled tasks
- Dashboard: what needs you (allow or deny an approval), running agents, machines, spend, limits
- Usage: Claude and Codex accounts - free/reset status, per-account limits, reset credits
- Your own pages: tell a thread what to show; it builds the page and keeps it fresh
- Alerts when a thread needs you, finishes or fails, or a limit runs low; daily spend budget
- Answer questions and approvals by tapping or speaking; quick replies from the menu
- Images from agents, full-screen with zoom and pan
- Seven phone themes (Even, T3 Code, T3 Chat, Grove, Ocean, Ember, Iris) with light/dark and Follow T3
- Several machines at once; hands-free recording; cancel a voice message before it sends

Source: https://github.com/h3cz/t3-g2
```

---

## Permissions

### Network
**Justification:** Reads threads and sends voice messages to the user's own T3 Code server over Tailscale HTTPS. The network whitelist is `*.ts.net` — each user's server has its own Tailscale MagicDNS HTTPS name; there is no developer backend at `*.ts.net`.

```
Network: only your own T3 Code server over Tailscale HTTPS (*.ts.net)
```

### Glasses microphone
**Justification:** Records voice messages while the user holds the touchpad or enables hands-free recording. Recording only starts on user action.

```
Glasses microphone: voice messages, only while you hold the touchpad or during hands-free recording
```

> Note: Camera is NOT requested in the public build. Snap & Ask (voice + photo) is available only in personal builds built with VITE_FEATURE_SNAP=true.

---

## Data collection / AI disclosure

```
AI technology used. Recording starts when you hold the touchpad or choose hands-free recording; if a send countdown is enabled, you can cancel before the recording is uploaded. Sent messages and recordings go only to your paired T3 Code server; the app's developer receives nothing and the app has no analytics. Any further processing depends on your server and its configured AI provider.
```

---

## Privacy policy URL

```
https://github.com/h3cz/t3-g2/blob/hecz/PRIVACY.md
```

---

## Support URL

```
https://github.com/h3cz/t3-g2/issues
```

---

## Security / vulnerability reporting

```
https://github.com/h3cz/t3-g2/security/advisories/new
```

---

## Reviewer notes

```
On the first screen, tap starts the demo and double tap exits. To leave the demo: phone > Machines > swipe Demo left > confirm. A real server must be T3 Code reachable over Tailscale at an https://*.ts.net address.

The app's network whitelist allows *.ts.net — each user's T3 server has its own Tailscale MagicDNS HTTPS name, so the wildcard covers all self-hosted servers without listing individual hostnames; there is no developer backend at *.ts.net.
```

---

## Release notes (first public version)
**Limit: ≤500 characters. Actual: 458 characters.**

```
G2 for T3 Code is an open-source Even Hub client for T3 Code (the open-source AI coding agent at github.com/pingdotgg/t3code). See your pinned threads live on your glasses, answer your agents' questions, and send voice messages — transcribed on your own machine. Covers live thread list, dashboard, usage across Claude and Codex accounts, scheduled tasks, agent-built pages, alerts, quick replies, images, and seven phone themes with light and dark variants.
```

---

## Screenshots (576×288, from the Even Hub simulator)

Cover image: `store/screenshots/2-live-thread.png` (live thread activity)

1. `1-list.png` — pinned threads with live status
2. `2-live-thread.png` — a thread working, with the live activity line
3. `3-question.png` — answering an agent's question
4. `4-multi-select.png` — a multi-select answer
5. `5-answered.png` — the answer in the thread and the agent's reply
6. `6-dashboard.png` — dashboard: needs-you, running agents, machines, spend, limits
7. `7-usage.png` — usage across all Claude and Codex accounts: how many are free, what resets first
8. `8-thread-page.png` — a page a thread made, with a chart, kept up to date
9. `9-chats.png` — every other open chat
10. `10-usage-accounts.png` — each account's limits and when it comes back
11. `11-tasks.png` — scheduled tasks, run or pause from the glasses
12. `12-image-line.png` — an image attached to a reply shown as a tappable line
13. `13-image-fullscreen.png` — the image full screen on the glasses
14. `14-quick-replies.png` — the quick replies menu

---

## Checklist

- [x] Name verified against app.json (other agent sets app.json `name` field to "G2 for T3 Code")
- [x] Tagline ≤50 chars: 41
- [x] About ≤2000 chars: 1560
- [x] Release notes ≤500 chars: 458
- [x] No "Even" wording issues in public release notes
- [x] Camera permission not listed (Snap & Ask hidden from public build)
- [x] Disclaimer present in About: "not made by or affiliated with T3 Tools or Even Realities"
- [x] Tag changed from "T3 Code" to "ai"
- [x] Support URL: https://github.com/h3cz/t3-g2/issues (Issues enabled via gh api)
- [x] Security URL: https://github.com/h3cz/t3-g2/security/advisories/new (private vuln reporting enabled via gh api)
- [x] Tailscale requirement stated in About
- [x] Reviewer notes explain demo navigation and *.ts.net whitelist
- [x] Feature claims verified against README/src: threads, dashboard, usage, tasks, pages, alerts, quick replies, images, themes ✓
- [x] Screenshots regenerated (14 shots from Even Hub simulator, 576x288, demo mode)
- [ ] Icon updated to generic glyph (separate task — requires 24×24 PNG asset work)
