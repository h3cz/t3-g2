# Privacy policy: T3 Code G2

_Last updated: 2026-12-06_

This policy covers the build published on Even Hub as **T3 Code G2 (h3cz)** (`dev.hecz.t3g2`), maintained at [h3cz/t3-g2](https://github.com/h3cz/t3-g2), a fork of [xrehpicx/t3-g2](https://github.com/xrehpicx/t3-g2) by Raj Sharma.

T3 Code G2 is a client for [T3 Code](https://github.com/pingdotgg/t3code) servers that you run yourself. It has no backend of its own, no accounts, no analytics and no tracking.

## What the app connects to

Only the T3 Code servers you pair it with, at the addresses you enter or approve. Nothing is sent to the developer of this app or to any other third party. From those servers it reads your threads and, for the Dashboard and Usage pages, the machine's CPU and memory, usage limits for each account a server reports (including accounts behind a usage-limit proxy, shown by email), scheduled tasks and token spend. It can also, when you ask on the glasses, run or pause a scheduled task, allow or deny an approval, or spend a reset credit. It shows them on your glasses and phone and stores none of them. When you open a picture or HTML file an agent attached to a reply, the app downloads it from that same server, converts it for the glasses on your phone, and keeps only the last one in memory. Images that link to any other site are never fetched.

## Permissions

| Permission | What it is used for |
|---|---|
| **Network** | Reading your pinned threads from your own T3 server and sending your messages to it. The app's network whitelist covers Tailscale HTTPS addresses (`*.ts.net`) used to reach self-hosted servers. |
| **Glasses microphone** | Recording a voice message while you hold the touchpad. Recording starts only while you hold, and stops when you release, double tap, or leave the app. |
| **Camera** | Snap & Ask: when you choose it from the glasses menu, the Even app opens your phone's camera for one photo. Nothing is taken until you take the photo yourself. |

## Voice recordings

A recording is uploaded as a WAV file only to the T3 server you are talking to, as an attachment on your thread, and only when you release to send. Empty, very short or silent recordings are discarded on the device and never uploaded. Transcription happens on your T3 machine, by the agent, using whatever speech-to-text that machine has. This app does not transcribe audio or send it anywhere else. In demo mode nothing is uploaded at all.

## Photos (Snap & Ask)

A photo is taken only when you pick Snap & Ask on the glasses and take it on your phone. It is shrunk on the phone (at most 1600 px on its longest side, JPEG) and kept in memory only until it is sent, together with the voice question you record next, to the paired T3 server of the thread you took it on (or the machine you are starting a new thread on). Cancelling or discarding the question, recording silence, or leaving that thread discards the photo; nothing is uploaded. Photos are never saved on the phone by this app or sent anywhere else. In demo mode nothing is uploaded at all.

Uploads ask the network layer to refuse redirects. Inside the Even app, requests go through the app's own native fetch, and whether it follows a redirect before the page sees the response cannot be verified from the web page. What this app can check, it does: any upload response that is redirected, opaque, a 3xx, or from a different origin than the paired server is treated as a failure, and nothing more is sent.

## Stored on your phone

- The address of each paired server and its access token (issued by your server when you pair, revocable there at any time with `t3 auth session revoke`).
- Your settings for new threads, and which threads you have already seen.

These stay in the Even Realities app's storage on your phone. Removing a machine in the app deletes its token.

## Your data and your choices

The developer of this app receives none of your data, so there is nothing held by the developer to access, export or delete. Everything the app keeps is on your phone and on your own T3 server: remove a machine in the app to delete its token, revoke the session on your server with `t3 auth session revoke`, or uninstall the app to delete the rest. Data on your T3 server is governed by how you run that server.

## Contact

Questions, problems or security reports about this build: https://github.com/h3cz/t3-g2 . For the original app: https://github.com/xrehpicx/t3-g2/issues
