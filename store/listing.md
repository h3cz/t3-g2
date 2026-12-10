# Even Hub store listing: G2 for T3 Code

**Name** (1–20 characters, matches `app.json` and the portal exactly): G2 for T3 Code

**Tagline** (1–50 characters): Your T3 Code agents, live on your glasses

**Category:** Productivity

**Tags (max 5):** coding, agents, developer, voice, ai

**Cover image (576×288):** `store/screenshots/2-live-thread.png`

**Screenshots (576×288, from the simulator):**
1. `1-list.png`: pinned threads with live status
2. `2-live-thread.png`: a thread working, with the live activity line
3. `3-question.png`: answering an agent's question
4. `4-multi-select.png`: a multi-select answer
5. `5-answered.png`: the answer in the thread and the agent's reply
6. `6-dashboard.png`: the dashboard: what needs you (with approve or deny), what is running, machines, spend, limits
7. `7-usage.png`: usage across all your Claude and Codex accounts: how many are free, what resets first
8. `8-thread-page.png`: a page a thread made, with a chart, kept up to date
9. `9-chats.png`: every other open chat
10. `10-usage-accounts.png`: each account's limits and when it comes back
11. `11-tasks.png`: scheduled tasks, run or pause from the glasses
12. `12-image-line.png`: an image attached to a reply shown as a tappable line
13. `13-image-fullscreen.png`: the image full screen on the glasses
14. `14-quick-replies.png`: the quick replies menu (send, suggestions, canned replies)

**Icon (24×24, monochrome):** `assets/icon.png`

## About (≤ 2000 characters)

G2 for T3 Code connects only to T3 Code servers you run on your own network. T3 Code is free and open source (github.com/pingdotgg/t3code). Your server must be reachable over Tailscale HTTPS from your phone:

```
t3 serve --tailscale-serve
```

Then pair from the app: Machines → enter the https://\<machine\>.\<tailnet\>.ts.net address and a code from `t3 auth pairing create`.

No server? Tap "Try the demo" on the first screen.

An independent, open-source client for T3 Code; not made by or affiliated with T3 Tools or Even Realities.

---

Keep your coding agents moving from your glasses.

See your T3 Code threads live: which agents are working, what each is doing right now, and replies as they stream in. Hold the touchpad to send a voice message; the agent transcribes it on your own machine.

- Pages: Pinned, Chats, Dashboard, Usage, Scheduled tasks
- Dashboard: what needs you (allow or deny an approval), running agents, machines, spend, limits
- Usage: Claude and Codex accounts — free/reset status, per-account limits, reset credits
- Your own pages: tell a thread what to show; it builds the page and keeps it fresh
- Alerts when a thread needs you, finishes or fails, or a limit runs low; daily spend budget
- Answer questions and approvals by tapping or speaking; quick replies from the menu
- Images from agents, full-screen with zoom and pan
- Seven phone themes (Even, T3 Code, T3 Chat, Grove, Ocean, Ember, Iris) with light/dark and Follow T3
- Several machines at once; hands-free recording; cancel a voice message before it sends

Source: https://github.com/h3cz/t3-g2

## Privacy

**Policy:** https://github.com/h3cz/t3-g2/blob/hecz/PRIVACY.md

**Support:** https://github.com/h3cz/t3-g2/issues

**Access permissions:**
- Network: only your own T3 Code server over Tailscale HTTPS (`*.ts.net`)
- Glasses microphone: voice messages, only while you hold the touchpad or during hands-free recording

**Data collection:** AI technology used. Your messages and voice recordings are sent only to your paired T3 Code server; the app's developer receives nothing and the app has no analytics. Any further processing depends on your server and its configured AI provider.

**Third-party services:** The app itself talks only to T3 Code servers you pair. Your server may use an AI provider you configure.

## Release notes (first public version)

G2 for T3 Code is an open-source Even Hub client for T3 Code (the open-source AI coding agent at github.com/pingdotgg/t3code). See your pinned threads live on your glasses, answer your agents' questions, and send voice messages — transcribed on your own machine. Covers live thread list, dashboard, usage across Claude and Codex accounts, scheduled tasks, agent-built pages, alerts, quick replies, images, and seven phone themes with light and dark variants.

## Release notes (0.1.36)

Swipe between tabs on the phone (Threads, Pages, Display, Alerts, Voice, Machines). App source and links in the About section now point to this fork (https://github.com/h3cz/t3-g2).

## Release notes (0.1.37)

New pages default to the first available machine. Internal cleanup and dependency trim.

## Release notes (0.1.38)

Pick a phone theme: Even (matches your glasses), T3 Code, T3 Chat, Grove, Ocean, Ember, or Iris — each with light and dark variants. Set appearance to Light, Dark, or System. Choose Follow T3 to inherit the theme your server uses.

## Release notes (0.1.39)

Theme fixes: switch thumbs are visible in every dark theme, error text meets contrast standards, theme labels are no longer dimmed, no flash on startup, Follow T3 now tracks server appearance changes and the system appearance correctly.

## Release notes (0.1.40)

Even theme now matches the Even app's dark look: neutral charcoal tones, natural rounded corners. Follow T3 now shows a note when your server has no theme set.

## Release notes (0.1.42)

Faster startup — your thread list appears instantly from the last session while it refreshes; offline machines no longer hold things up.

## Release notes (0.1.41)

First public-ready build: clearer first screen and pairing errors, double tap exits on the first screen, new name and icon, phone themes.

## Reviewer notes

On the first screen, tap starts the demo and double tap exits. To leave the demo: phone > Machines > swipe Demo left > confirm. A real server must be T3 Code reachable over Tailscale at an https://*.ts.net address.

The app's network whitelist allows `*.ts.net` — each user's T3 server has its own Tailscale MagicDNS HTTPS name, so the wildcard covers all self-hosted servers without listing individual hostnames; there is no developer backend at *.ts.net.
