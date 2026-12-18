<!-- review:reviewed by:flipvanhaaren (2026-12-11, 9c4f8c5b) -->
<div align="center">

  <img alt="screenshot" src="./frontend/public/static/marketing/screenshots/readme-screenshot-dark.webp#gh-dark-mode-only" />
  <img alt="screenshot" src="./frontend/public/static/marketing/screenshots/readme-screenshot.webp#gh-light-mode-only" />

<br />

<!--
 *                            _ _
 *    ░▒▓█████▓▒░     ___ ___| | | __ _
 *    ░▒▓█   █▓▒░    / __/ _ \ | |/ _` |
 *    ░▒▓█   █▓▒░   | (_|  __/ | | (_| |
 *    ░▒▓█████▓▒░    \___\___|_|_|\__,_|
 *
 -->

<h1><b>Cella</b></h1>
<p>
    <b>Template to build web apps with sync engine for offline and realtime use. Postgres, openapi & react-query are foundational layers.</b>
    <br />
    <br />
    <a href="https://cellajs.com">Website</a>
    ·
    Prerelease
    ·
    MIT license
</p>
<br />
</div>

#### Contents

- [Quickstart](./cella/docs/QUICKSTART.md)
- [Architecture](./cella/docs/ARCHITECTURE.md)

## Requirements

Node.js 26, [pnpm 11](https://pnpm.io/installation), [Docker](https://docs.docker.com/get-docker/). Recommended: [gh cli](https://cli.github.com/)

<br>

## Create app

For the best experience **do not** clone or copy this repo. Use the create CLI:

```bash
pnpm create @cellajs/cella
```

Then read the [Quickstart](./cella/docs/QUICKSTART.md).

<br>

## AI policy / disclaimer
Last updated Dec 11, 2026

Cella began in December 2023 as a side project to modernize our own web apps. AI agents help us write most new code and docs from early 2026. Lots of code and all decisions are made by humans. That said, you can consider this project to be using AI beyond code assistance: to iterate more quickly until we approach v1.

Our AI policy is about requiring full understanding and reviewing. We do this in two ways: required reviews before a PR is merged (the best but not enforced pre-v1) and for all files separately. Source files and docs have a line like this:

```ts
// review:unreviewed
```

or

```ts
// review:reviewed by:flipvanhaaren (2026-12-11, b064bea7)
```

As a reviewer you fill in the review status: `unreviewed`, `partly` or `reviewed`. Name of reviewer, date and fingerprint of file get stamped during commit if you replace unreviewed with partly or reviewed.

<!-- review-count -->
<details>
<summary>Reviewed so far: 440 files fully and 0 partly out of about 3,330 (13%), 231 changed since review</summary>

| Package | Files | Reviewed | Partly | Share | Changed since |
| :-- | --: | --: | --: | --: | --: |
| frontend | 1,480 | 221 | 0 | 15% | 126 |
| backend | 1,260 | 65 | 0 | 5% | 35 |
| cella | 220 | 119 | 0 | 53% | 32 |
| shared | 210 | 17 | 0 | 8% | 15 |
| cdc | 80 | 1 | 0 | 1% | 2 |
| yjs | 50 | 4 | 0 | 8% | 6 |
| (root) | 16 | 7 | 0 | 44% | 7 |
| sdk | 16 | 6 | 0 | 38% | 8 |
| **total** | **3,330** | **440** | **0** | **13%** | **231** |

</details>
<!-- /review-count -->
