# gog-check

The safety check every card's reference site has to pass before it goes live. Owned by the deck's owner. Card repos can
read it but not change it.

## Where it runs

Each card repo deploys through its own Cloudflare Pages project on the deck owner's account. The **build command** is set
in the Cloudflare dashboard, not in the card repo, so a repo can't change or skip it:

```
Build command:          cd /tmp && npx -y github:gogcaches/gog-check "$OLDPWD"
Build output directory: /
```

It runs from `/tmp` so the card repo's own npm settings (an `.npmrc` can point npm at other programs) never apply;
the repo is only *read*. This repo has to be **public** so Pages can fetch it without a login. The rules aren't
secret.

- **Pass:** Pages deploys the repo as it is. The card picks up `cache.json` changes within a minute.
- **Fail:** the build fails and nothing deploys. The card keeps the last version that passed. The commit gets a
  red ✗ on GitHub, and the build log lists every problem with its reason.

Run it yourself before pushing: `npx -y github:gogcaches/gog-check` in your repo (or `node check.mjs <dir>` here).

## What it checks

**cache.json**, by exactly the rules the card's Worker uses (keep in step with `cleanList()` in
`nfc-caches/worker/src/index.ts`): feature ids, icons (SVG path `d` only), pages (must exist in the repo), style
colors and font names. The Worker quietly drops a bad entry; this names it and stops the deploy.

**The code.** It blocks:
- talking to or loading from any site but `https://c.gogcaches.app` (scripts, fetch, imports, CSS, fonts, images)
- `eval`, `new Function`, string timers, `document.write`, `import()` of a variable
- reaching outside the frame: `top`, `parent.location`, `document.cookie`, `window.open`, `opener`, service workers,
  `sendBeacon`
- inline scripts and `onclick=` handlers (the CSP wouldn't run them anyway), `<iframe>`/`<object>`/`<embed>`/`<base>`,
  meta refresh, `javascript:` links, scripts in SVG
- minified or scrambled code (lines over 2000 characters) and long base64 blobs
- anything that looks like a secret (private keys, GitHub/AWS/Anthropic/Slack tokens, 64-hex keys)
- file types other than pages, styles, scripts, JSON, images, fonts and audio; files over 5 MB; sites over 25 MB
- `_headers` loosened: the CSP must keep `frame-ancestors https://c.gogcaches.app` and allow nothing beyond `'self'`,
  `data:`, `blob:` and the card; no CORS headers

These are pattern checks. They catch mistakes and obvious misuse, not a determined attacker. The real walls are at
runtime: the board's sandboxed frame on its own origin, the page CSP, and a Worker that only ever gives a board its
own card's data.

## Tests

`npm test` starts from `fixtures/good` (a site that passes) and plants one problem per case.
