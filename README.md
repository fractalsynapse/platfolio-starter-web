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

## Publish an OCI release to Platfolio

Register a hosted application in the hub marketplace. In the publisher repository's protected
`marketplace-publisher` environment, set `MARKETPLACE_API`, `MARKETPLACE_ISSUER`,
`MARKETPLACE_PUBLISHER_TEAM`, `MARKETPLACE_PLATFORM`, and `MARKETPLACE_CLIENT`. Store
`MARKETPLACE_CLIENT_SECRET` as an environment secret for a dedicated Keycloak service account that
owns the publisher team. Configure its access token with the `platfolio-api` audience and `platfolio.user`
scope. Set `MARKETPLACE_RELEASE_TOOLS_REF` to the reviewed Platfolio commit containing the publisher command.

Run **Publish Starter Web to Platfolio** for a reviewed source revision and an unused release
version. The workflow builds the image once, asks the hub for a release-scoped registry grant,
pushes the image, and publishes the exact digest with `compose.yaml`, `environment.yaml`, and
the hosting settings in `platfolio.marketplace.yaml`. The application can still use the same
Compose file locally.
