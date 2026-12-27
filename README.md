# kept

One gateway and one app for every kept service, plus a Docker Compose file that runs them all.

![The kept app: service status, counts for each service, and anomalies and failed jobs that need a look](site/assets/app.png)

**Replaces:** nothing on its own. It is the front door for the kept services, which replace retired AWS services.

Part of [kept](https://keptsh.vercel.app): open source that doesn't get shut down.

## Quick start

Docker Compose runs the gateway and every service. Clone the repos side by side:

```sh
mkdir keptsh && cd keptsh
for r in kept transcode watch flags rules button inspect send; do
  git clone https://github.com/keptsh/$r
done
cd kept
cp .env.example .env    # optional: set KEPT_API_KEY, SMTP, webhooks
docker compose up -d --build
```

Open http://localhost:8080 for the app. Each service is at `http://localhost:8080/<service>/`, for example:

```sh
curl localhost:8080/transcode/2012-09-25/presets
```

Only the gateway publishes a port; the services talk to it over the Compose network. If the other repos are not in `..`, set `KEPT_SRC` to the folder that holds them.

Just the gateway, with Docker:

```sh
docker build -t kept/kept .
docker run -p 8080:8080 -e KEPT_TRANSCODE_URL=http://host.docker.internal:8081 kept/kept
```

Or with Go:

```sh
KEPT_TRANSCODE_URL=http://localhost:8081 go run .
```

## Try it online for free

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/keptsh/kept)

This runs the gateway and every service as one free web service on Render, from `Dockerfile.all` and `render.yaml`. Render makes an API key for you: it is `KEPT_API_KEY` on the service's Environment page.

It is for trying kept out. Render's free services sleep after 15 minutes without visitors, and **everything you saved is erased** each time they sleep or restart. They also block the usual email ports (25, 465 and 587). Use Docker Compose for anything you want to keep.

## The app

The gateway serves a web app at `/` that manages all seven services: start transcodes, add metrics and alerts, switch flags, build detector models, press buttons, check images and send campaigns.

- **Sign in** with your `KEPT_API_KEY`. Without a key set, it opens straight away, so set one before you expose the port.
- **Install it** from the browser's menu ("Install" or "Add to Home Screen"). Browsers only offer a full install over `https` or on `localhost`, so put a TLS proxy in front to use it from your phone.
- It is plain HTML, CSS and JavaScript in [app/](app), built into the binary. There is no build step and it loads nothing from other sites.

## Services

| Service | Path | Replaces | Retired |
|---|---|---|---|
| [transcode](https://github.com/keptsh/transcode) | `/transcode/` | Amazon Elastic Transcoder | Nov 13, 2025 |
| [watch](https://github.com/keptsh/watch) | `/watch/` | Amazon Lookout for Metrics | Oct 10, 2025 |
| [flags](https://github.com/keptsh/flags) | `/flags/` | Amazon CloudWatch Evidently | Oct 17, 2025 |
| [rules](https://github.com/keptsh/rules) | `/rules/` | AWS IoT Events | May 20, 2026 |
| [button](https://github.com/keptsh/button) | `/button/` | AWS IoT 1-Click | Jan 29, 2025 |
| [inspect](https://github.com/keptsh/inspect) | `/inspect/` | Amazon Lookout for Vision | Oct 31, 2025 |
| [send](https://github.com/keptsh/send) | `/send/` | Amazon Pinpoint (email) | Oct 30, 2026 |

[starter](https://github.com/keptsh/starter) (replaces AWS CodeStar) is a CLI, so it is not behind the gateway.

## API

| Method | Path | What it does |
|---|---|---|
| GET | `/healthz` | `{"ok":true,"service":"kept","version":"0.1.0"}` |
| GET | `/`, `/app/...` | The app and its files |
| GET | `/api/session` | Whether a key is needed and whether this browser is signed in |
| POST / DELETE | `/api/session` | Sign in with `{"key":"..."}` / sign out |
| GET | `/api/services` | Each service's status: name, path, configured, up, version, latency, error |
| any | `/<service>/...` | Proxied to that service with the `/<service>` prefix removed. `502` if it is unreachable, `503` if its URL is not set |

The proxy passes the `Authorization` header through, so when the gateway and the services share `KEPT_API_KEY` (as they do in the Compose file), one key works everywhere. It also sets `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto` and `X-Forwarded-Prefix`.

### API key

When `KEPT_API_KEY` is set, every route needs `Authorization: Bearer <key>`, except:

- the app's own files and sign-in, which hold no data
- `/healthz` and each service's `/<service>/healthz`
- links that services hand to other people: `/button/press/...` (button press URLs) and `/send/unsubscribe/...` (unsubscribe links in emails)

Each service also checks the key itself, so these exceptions match what the services already allow.

Signing in to the app sets an `HttpOnly`, `SameSite=Strict` cookie that lasts 30 days. Changing `KEPT_API_KEY` signs everyone out. Requests that another website's page makes a browser send are refused, unless they carry the key or use one of the public links above.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | Port to listen on |
| `KEPT_API_KEY` | (unset) | If set, required as a Bearer token (see above) |
| `KEPT_TRANSCODE_URL` | (unset) | Base URL of transcode, such as `http://transcode:8081` |
| `KEPT_WATCH_URL` | (unset) | Base URL of watch |
| `KEPT_FLAGS_URL` | (unset) | Base URL of flags |
| `KEPT_RULES_URL` | (unset) | Base URL of rules |
| `KEPT_BUTTON_URL` | (unset) | Base URL of button |
| `KEPT_INSPECT_URL` | (unset) | Base URL of inspect |
| `KEPT_SEND_URL` | (unset) | Base URL of send |

A service whose URL is unset shows as "not set up" in the app. The gateway keeps no data, so `KEPT_DATA` is not used here. The Compose file's own settings are listed in [.env.example](.env.example).

## Development

```sh
go vet ./...
go test ./...
```

## Licence

AGPL-3.0-or-later. See [LICENSE](LICENSE).
