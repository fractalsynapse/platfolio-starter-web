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

### Check a successor issuer

Keep the active `OIDC_*` binding while checking a successor. For the reference app's opt-in account policy,
`OIDC_APP_ACCOUNTS` holds the expected `role` and an `accounts` array. Each account has `id` and an `identities`
list of explicit `issuer` and `subject` pairs. Both issuers must send exactly that role in the verified ID token’s
`app_roles` array. Set `verificationAccount` to the ID the app should use during the rehearsal. The account
selection stays with the app. The application does not link identities based on email.

The worker supplies `OIDC_SUCCESSOR_CLIENT` with the candidate issuer, client, credential, and exact current callback.
It sets `OIDC_SUCCESSOR_CHECK` with the expiring challenge and private read and policy keys. Use
`/auth/verify-successor` to check the candidate while the original session remains active.

After a separate approval, the worker sets the successor as the active client and issues a fresh challenge naming
that client. Use the same verification link to complete active sign-in and create a real app session. The worker reads
the expiring verdict and a keyed tag for the selected account and role at `/api/identity-transition`. It uses the tag
to check that both sign-ins exercised the same app policy before retiring the former client.

The spoke worker can read the configured role at `POST /api/platfolio/app-access`. The app verifies a
short-lived request signed for its active issuer, client, and callback. The response is signed for the
same request. Set `OIDC_APP_INVITE_ROLE` to an app role slug such as `app-member` to turn on invite-only
access with a confidential identity binding and `DATABASE_URL`. Leave the setting empty for closed
enrollment. An owner sends invitations from Configuration in the private workspace. The app requires a
verified address from the configured issuer and explicit role acceptance. Invitations expire after seven
days. The application stores grants in PostgreSQL and checks them whenever the invited user uses an app
session. The role applies to this app client and callback. An invitee can use an existing account or create
one when the configured application realm supports account creation and email verification.

An owner can enable public registration through a separate review in the selected environment. The
application realm must advertise OIDC account creation and have working email verification. Starter Web
checks the verified email and grants only the configured app role. Closing enrollment disables new
registrations and pending invitation acceptance. Existing grants remain usable until individually revoked.

An app owner can review removal of a specific app grant in the private workspace. Starter Web checks the
reviewed grant revision and approval deadline before changing the row. It denies further requests made
with that grant, including requests from a session created before the removal.

## Embed feedback

Select the approved Starter Web origin from the feedback project on the Platfolio hub.
Set `PLATFOLIO_FEEDBACK_IFRAME` to the `src` URL in the copied iframe code.
The header opens the publisher's iframe beside the app on desktop and below it on compact
screens. The app keeps its scroll, form and dialog state while the dock is open. The iframe
receives the current path without query parameters. When extending the app, keep its
dialogs and popovers scoped inside the app pane so they can stay open alongside the dock.
The app runs normally if the setting is unset.

Use **Capture current page** or **Alt+Shift+S** and select the current tab in a browser
with Capture Handle, Region Capture, and support for reading video frames locally. Starter Web verifies the selected tab and the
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

## Build from your private Platfolio workspace

In **Connections → Container registry**, create a push/pull key for the app's
`projects/<app-slug>/web` repository. Use the full image repository shown by
Platfolio, including the registry hostname and team namespace.

In the GitHub repository's Actions settings, set `PLATFOLIO_BUILD_IMAGE` to that
image repository and `PLATFOLIO_BUILD_SPOKE_API` to the spoke's HTTPS API origin.
Store the registry username and password as Actions secrets
`PLATFOLIO_BUILD_REGISTRY_USER` and `PLATFOLIO_BUILD_REGISTRY_TOKEN`.

Import this repository's Compose file at its full default-branch commit. From
the app environment's **Configuration** page, select **Build from GitHub** with
`build.yaml`. The workflow builds the `web` service from Compose, pushes to the
spoke registry, and reports the digest to the spoke using GitHub's job identity.
Review that digest in the build evidence before deploying. Retry failed builds
from Platfolio so it can track the new run against the same commit.

### Push an image for marketplace publication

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
