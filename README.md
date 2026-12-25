# Starter web service

A UI and a JSON API in one container, with a managed Postgres attached and optional OIDC sign-in.

```sh
docker compose -f compose.yaml -f compose.dev.yaml up --build   # local, builds from source
```

| Route | Purpose |
| --- | --- |
| `/` | The page. Replace it with your app. |
| `/api/ping` | JSON, proves the service is reachable through the platform's host. |
| `/healthz` | What platfolio's healthcheck calls. **Keep this route.** |

## What platfolio does with it

  The starter template uses the hosting definitions in `compose.yaml`. OCI publication pairs that same
  Compose file with `platfolio.marketplace.yaml`. Platfolio provisions the database and wires `DATABASE_URL`.

  `environment.yaml` at the root of this repository is the registry (D58): one entry per variable this platform
  reads or deploys, saying whether it is a `secret` (a custody claim -- platfolio delivers it into your provider
  and cannot read it back), a `value` with a `default`, or `reference`/`output` wiring the platform resolves.
  This template declares two entries -- `DATABASE_URL` (wiring) and `UI_BRAND` (a default) -- and NO secrets at
  all: there is no session signing here, so the earlier version of this paragraph promising you
  `APP_SESSION_KEY` described a feature that does not exist. When your app needs a credential, add its name
  here; `pnpm run environment:registry` refuses to let the file claim an obligation nothing reads.

No custom domain is declared. Attaching a host whose DNS you do not yet control does not fail — it sticks at
`applying` with no certificate, which looks like progress and is not. Add `domains:` under `x-platfolio` on
the `web` service once the zone is yours.

## First changes worth making

1. Delete the page markup, keep the route.
2. Add your own table to the migration in `src/`, then read `DATABASE_URL` once at startup.
  3. Change `UI_BRAND`'s `default` in `environment.yaml`, or move it into `x-platfolio.services.web.environmentValues.staging` so staging and production differ inside the platform description rather than across two deployments (D56).

## Shared Identity

The app stays usable without a binding. To enable sign-in, load the private installation's
per-environment OpenBao placement into the web process. It supplies the issuer, JWKS URI,
client ID, and exact `/auth/callback` URL. A confidential client also needs the placed
client secret. Give the runtime read access to its own placement only.

Use `/login` to sign in with the application realm and `/api/session` to verify the app
session. Sign-in uses the authorization code flow with PKCE. The app keeps session IDs
in memory and clears sessions on a restart. HTTP origins are accepted on IPv4 loopback
for local testing.

## Embed feedback

Select the approved Starter Web origin from the feedback project on the Platfolio hub.
Set `PLATFOLIO_FEEDBACK_IFRAME` to the `src` URL in the copied iframe code.
The header opens the publisher's iframe beside the app on desktop and below it on compact
screens. The app keeps its scroll, form and dialog state while the dock is open. The iframe
receives the current path without query parameters. The app runs normally if the setting is unset.

Use **Capture current page** or **Alt+Shift+S** and select the current tab in a browser
with Capture Handle and Region Capture. Starter Web verifies the selected tab and the
app viewport. It covers form fields, embedded media, and elements marked
`data-feedback-redact` or `data-private` before showing a preview. You can drag over other
areas, undo your last mask, or discard the capture. The connected feedback iframe receives
the flattened PNG after **Use redacted screenshot**. If capture is unavailable, you can
still submit text or upload a file through the iframe.

## Publish an OCI release to Platfolio

In the hub team's **Connections → Publish from GitHub**, install the GitHub App for this repository
and authorize it. Select Starter Web, choose **Hosted application**, and enter the version and offer.
Use the same listing slug and title to publish the next version.

The default branch includes the publishing workflow. GitHub Actions builds the image once, requests
a scoped upload grant using its job identity, and publishes the exact digest with `compose.yaml`,
`environment.yaml`, and the deployment settings in `platfolio.marketplace.yaml`. The same Compose file
works for local development. GitHub Actions shows the build and publication result.

## Push an image to your private spoke

In your spoke team's **Connections → Private CI registry**, create a CI key for this repository.
In the GitHub repository's Actions settings, save the image repository as the variable
`PLATFOLIO_CI_IMAGE`. Save the one-time username and password as the secrets
`PLATFOLIO_CI_REGISTRY_USER` and `PLATFOLIO_CI_REGISTRY_PASSWORD`.

Run **Push private image to Platfolio spoke** in GitHub Actions and choose a tag. Copy the
digest from the run summary. This workflow talks only to your private registry.

To publish that image, set the repository variable `PLATFOLIO_CI_MARKETPLACE_API` to the
HTTPS API origin of the hub you want to publish to. In **Publish from GitHub**, enter the
digest in **Private spoke image digest** along with the version and offer. The publishing
job copies that exact image and uses the deployment files from the default branch.
