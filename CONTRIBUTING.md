# Contributing

## Branches

- **`hecz`** is this fork's main branch and its default. Every change lands here through a pull request, and CI must be green first.
- **Upstream** is [xrehpicx/t3-g2](https://github.com/xrehpicx/t3-g2). Changes meant for upstream are offered there as their own pull requests, from a branch cut from upstream's `main`, not from `hecz`. Keep them free of fork-only changes (the package id, name and credits in `app.json`, this CI setup, personal settings) so they apply cleanly.
- Work on a short-lived branch from `hecz` (`fix/...`, `feat/...`, `ci/...`), one change per pull request.

Remotes, as used here:

```sh
git remote add upstream https://github.com/xrehpicx/t3-g2  # upstream: fetch only
git remote add origin https://github.com/h3cz/t3-g2.git    # this fork: push here
```

## Setup

Node 24 (`.nvmrc`). Then:

```sh
npm ci
npx playwright install chromium   # once, for the end-to-end tests
```

## Checks

Run these before opening a pull request. CI runs the same.

```sh
npm run typecheck
npm test                 # unit tests; npm run test:coverage for a coverage summary
npm run e2e              # builds, serves with vite preview, runs Playwright headless
npm run pack             # t3-g2.ehpk with the public manifest
```

- Unit tests live beside the code as `src/**/*.test.ts`.
- End-to-end tests live in `e2e/`. They need no T3 server: they start the demo and drive the glasses through the fake Even bridge in `e2e/fake-bridge.ts` (see `e2e/glasses.ts` for `tap()`, `swipe()`, `record()` and reading a text container). Wait for what the screen shows with `glasses.expectText(...)` rather than fixed sleeps, except where the test is about time passing.
- `npx playwright test --ui` or `--headed` helps when one fails; on CI the report and traces are uploaded as an artifact.

## Packaging and releases

- `npm run pack` uses the committed `app.json` (generic `*.ts.net` whitelist) and builds with `--mode public`: env files come only from the committed `env/public/`, and `VITE_*` variables in your shell are ignored. `scripts/check-public-package.mjs` then fails the pack if any file handed to the packer, or the `.ehpk` itself, mentions a tailnet host, a 100.64.0.0/10 address, or an origin outside its allowlist. That is the only package CI builds or releases.
- `npm run pack:personal` adds your own origins from `.env.personal.local`. Use it for your own phone only. Never commit that file, and never upload or attach a personal package anywhere public.
- To release: bump `version` in `app.json` and `package.json`, merge to `hecz`, then push a tag `v<version>`. CI attaches `t3-g2-v<version>.ehpk` to a GitHub Release. Uploading to Even Hub is done by hand.

## Pull requests

- Title in conventional-commit form describing the visible result, e.g. `fix(glasses): a held voice send survives switching threads`.
- Body: **Problem**, **Fix**, **Evidence** (what you ran and saw; screenshots for UI changes).
