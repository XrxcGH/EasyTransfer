# Contributing to EasyTransfer

Thank you for helping. EasyTransfer is in development, so expect things to move.

## Before you start

- Read the [Code of Conduct](CODE_OF_CONDUCT.md).
- For anything larger than a small fix, open an issue first so we can agree on the approach.
- Report security problems privately, as [SECURITY.md](SECURITY.md) says.

## Set up

You need Node.js 24 and npm on Windows or macOS.

```sh
npm install
npm run rclone
npm run typecheck
npm run lint
npm test
npm run e2e
```

`npm run dev` opens the app. `npm run rclone` downloads the copying engine and checks it against a pinned checksum.

## Rules for changes

- Keep every command above passing, and add tests with your change. A bug fix adds a test that fails without the fix.
- Never change, rename, or delete anything at the source, and never overwrite a different file at the destination.
- Every item ends as copied, skipped, unsupported, or failed, with a reason.
- Tests never use real accounts. Never commit a sign-in, an app registration, or anyone's file names.
- Only `src/main/engine/` and `src/main/providers/` know about rclone. What people read never mentions it, except under **Details**.
- Write American English with the Oxford comma, and no em or en dashes. `npm test` checks this.
- Colors, sizes, and fonts come from the Groundwork tokens in `src/renderer/brand/`. Do not edit those files here.

## Commit messages

One line, `KEYWORD: Sentence-case summary`, where KEYWORD is ADD, UPDATE, FIX, DOCS, TEST, BUILD, REMOVE, or MERGE. For example: `FIX: Keep a paused copy after a restart`.

## Sign your work (DCO)

EasyTransfer uses the [Developer Certificate of Origin](https://developercertificate.org/) instead of a contributor license agreement. Every commit in a pull request from an outside contributor must carry a sign-off line, which `git commit -s` adds for you. A check on each pull request confirms it. By signing off, you certify that you wrote the change or have the right to submit it under the Apache License 2.0.
