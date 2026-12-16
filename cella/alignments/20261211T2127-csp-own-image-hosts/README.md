---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: img-src, frame-src, logoUri, logo_uri, youtube, vimeo, ytimg
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 35bfe442) -->

# CSP loads images from the app's own hosts

The frontend's Content-Security-Policy (`frontendCsp` in `shared/src/frontend-csp.ts`) lists the hosts an image may come from: the app's origin, `blob:`, `data:`, the buckets and CDN, the map style hosts and the chat widget's. It no longer allows `https:` for images, and it no longer lists YouTube, Vimeo or `i.ytimg.com`. An app that shows a picture or a frame from another host moves the picture into its bucket or adds the host in its copy of `frontendCsp`.

## What & why

`img-src https:` let any injected markup or style send data to any host as an image request. The template itself needs no image from an outside host: the SSO entry page shows the organization's avatar, and the consent page shows a registered app's logo only when its address is on the app's origin or CDN (`shownLogo` in `backend/src/modules/oauth-server/interactions.ts`). The YouTube and Vimeo sources were leftovers of a media allowlist that documents no longer have.

No local run sends this policy: only the deployed proxy does. A blocked image shows in the browser console of a deployed environment as `Refused to load the image`.

## Blast radius

Breaking for an app whose own code shows an image from a host outside the list (an avatar copied from an identity provider, a link preview, a badge), embeds a YouTube or Vimeo frame, or registered an OAuth app (`oauth_clients.logo_uri`) with a logo on another host. Other apps are unaffected. No `clientCacheVersion` bump, no migration.

## Run

No script: manual.

## Manual steps

1. Search the app's own frontend code for images whose address can be on another host. Store each in the bucket, or add its host to `img-src` in the app's copy of `frontendCsp` under a `// fork:` line.
2. If the app's own code frames YouTube or Vimeo, add those hosts to `frame-src` in the app's copy of `frontendCsp` under a `// fork:` line.
3. For each row in `oauth_clients` without an `lti_tool_config`, move the logo to the app's origin (a file under `frontend/public/static/`) or its CDN and store that address in `logo_uri`. A logo on another host is not shown.

## Verify

```sh
pnpm check
node -e "import('./shared/src/frontend-csp.ts').then((m) => console.log(m.frontendHeaders.csp))"   # img-src holds no https:
```

On a deployed environment, open each page of the app's own that shows a picture with the browser console open: no `Refused to load the image` and no `Refused to frame` line appears. The consent details of a registered app with a logo on another host answer `"logoUri": null`.
