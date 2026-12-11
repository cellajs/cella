<!-- review:flipvanhaaren status:reviewed (2026-12-11, 9c4f8c5b) -->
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
- [Agent guidelines](./cella/AGENTS.md)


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

Cella began in December 2023 as a side project to modernize our own web apps. Cella has been rewritten several times since. AI agents help us write most new code and docs from early 2026. 

This AI policy isn't about how code or docs gets built: it is about requiring human understanding and reviewing. We do this in two ways: required reviews before a PR is merged (the best but not enforced pre-v1) and for all files separately. Source files and docs have a line like this: 

```ts
// review:flipvanhaaren status:reviewed (2026-12-11, b064bea7)
```

As a reviewer you only fill in the review status: `unreviewed`, `partly` or `reviewed`. We review on many aspects but the marker only represents a security & privacy review. The name of the reviewer, the date and a fingerprint of the file gets stamped during commit.

<!-- review-count -->
<details>
<summary>Reviewed so far: 18 files wholly and 0 partly out of about 3,200 (1%)</summary>

| Package | Files | Wholly | Partly | Share |
| :-- | --: | --: | --: | --: |
| frontend | 1,450 | 0 | 0 | 0% |
| backend | 1,270 | 0 | 0 | 0% |
| shared | 210 | 0 | 0 | 0% |
| cella | 110 | 5 | 0 | 4% |
| cdc | 80 | 0 | 0 | 0% |
| yjs | 52 | 0 | 0 | 0% |
| sdk | 16 | 0 | 0 | 0% |
| (root) | 15 | 13 | 0 | 87% |
| **total** | **3,200** | **18** | **0** | **1%** |

</details>
<!-- /review-count -->
