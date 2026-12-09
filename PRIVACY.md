# Privacy policy: G2 for T3 Code

_Last updated: 2026-12-09_

This policy covers the build published on Even Hub as **G2 for T3 Code** (`dev.hecz.t3g2`), maintained at [h3cz/t3-g2](https://github.com/h3cz/t3-g2), a fork of [xrehpicx/t3-g2](https://github.com/xrehpicx/t3-g2) by Raj Sharma.

G2 for T3 Code is a client for [T3 Code](https://github.com/pingdotgg/t3code) servers that you run yourself. It has no backend of its own, no accounts, no analytics and no tracking.

## What the app connects to

Only the T3 Code servers you pair it with, at the addresses you enter or approve. Nothing is sent to the developer of this app, and the app has no analytics. What happens after a message reaches your server (for example, which AI provider your agent uses) depends on your server and how you have configured it. From those servers it reads your threads and, for the Dashboard and Usage pages, the machine's CPU and memory, usage limits for each account a server reports (including accounts behind a usage-limit proxy, shown by email), scheduled tasks and token spend. It can also, when you ask on the glasses, run or pause a scheduled task, allow or deny an approval, or spend a reset credit. It shows them on your glasses and phone and stores none of them. When you open a picture or HTML file an agent attached to a reply, the app downloads it from that same server, converts it for the glasses on your phone, and keeps only the last one in memory. Images that link to any other site are never fetched.

## Permissions

| Permission | What it is used for |
|---|---|
| **Network** | Reading your pinned threads from your own T3 server and sending your messages to it. The app's network whitelist covers Tailscale HTTPS addresses (`*.ts.net`) used to reach self-hosted servers. |
| **Glasses microphone** | Recording a voice message. Recording starts only when you hold the touchpad or choose hands-free recording from the glasses menu, and stops when you release (or tap, in hands-free mode), double tap, or leave the app. |

The Camera permission is not requested by the public build. It is used only in personal builds with the Snap & Ask feature enabled.

## Voice recordings

A recording is uploaded as a WAV file only to the T3 server you are talking to, as an attachment on your thread, and only when you send it: start recording by holding the touchpad or choosing hands-free recording. If a send countdown is enabled, you can cancel before the recording is uploaded. Empty, very short or silent recordings are discarded on the device and never uploaded. Transcription happens on your T3 machine, by the agent, using whatever speech-to-text that machine has. This app does not transcribe audio or send it anywhere else. Any further processing depends on your server and its configured AI provider. In demo mode nothing is uploaded at all.

## Photos (Snap & Ask — personal builds only)

The Snap & Ask feature (voice + photo messages) is not included in the public build. It is available in personal builds built with the `VITE_FEATURE_SNAP` flag. If you use a personal build: a photo is taken only when you pick Snap & Ask on the glasses and take it on your phone. It is shrunk on the phone (at most 1600 px on its longest side, JPEG) and kept in memory only until it is sent, together with the voice question you record next, to the paired T3 server. Cancelling or discarding the question, recording silence, or leaving that thread discards the photo; nothing is uploaded. Photos are never saved on the phone by this app or sent anywhere else.

## Stored on your phone

- The address of each paired server and its access token (issued by your server when you pair, revocable there at any time with `t3 auth session revoke`).
- Your settings for new threads, and which threads you have already seen.
- Pages: the pages you have enabled and their display order.
- Alerts: your alert preferences and daily spend budget.
- Spend budget: the daily limit you set.
- Quick replies: the canned reply text you have saved.
- Theme and appearance: the phone theme you chose and the light/dark/system setting.

These stay in the Even Realities app's storage on your phone. Removing a machine in the app deletes its token.

## Your data and your choices

The developer of this app receives none of your data, so there is nothing held by the developer to access, export or delete. Everything the app keeps is on your phone and on your own T3 server: remove a machine in the app to delete its token, revoke the session on your server with `t3 auth session revoke`, or uninstall the app to delete the rest. Data on your T3 server is governed by how you run that server.

## Contact

Questions or problems with this build: https://github.com/h3cz/t3-g2/issues

Security vulnerabilities: https://github.com/h3cz/t3-g2/security/advisories/new

For the original app: https://github.com/xrehpicx/t3-g2/issues
