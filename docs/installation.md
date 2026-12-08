# Installation: from zero to a running site

Two ways: **A. without Docker** (Node.js, systemd, nginx; a Debian/Ubuntu
server) and **B. with Docker**. Both need a DSpace 7+ backend (tested with
DSpace 10.1) and end with the same settings file, `local/plain.env`, written
by `make configure`. The production settings themselves are described in
[deployment.md](deployment.md).

Throughout, `repository.example.org` is the public address of the site, and
the DSpace REST API runs on the same machine at `http://localhost:8080/server`.

## 0. What DSpace needs

plain talks to DSpace only through the REST API, server to server: nothing is
installed in DSpace, and no CORS settings are needed (browsers talk only to
plain; the one exception is the last step of a Shibboleth, ORCID, OIDC or SAML
login, see below). In DSpace's `local.cfg`:

```properties
# the address of THIS interface: e-mails (password reset, registration,
# notifications) link here
dspace.ui.url = https://repository.example.org
# the REST API as the world sees it; plain's PUBLIC_REST must be the same
dspace.server.url = https://repository.example.org/server
```

Restart DSpace (Tomcat) after a change. `make configure` reads both values
from `GET /server/api` and warns when they do not match your answers.

Shibboleth, ORCID, OIDC or SAML login (if DSpace has them on): DSpace leaves
the login in a cookie on the REST API's host that only the browser can send,
so the browser fetches the token from `PUBLIC_REST` as dspace-angular does.
Serve plain and `/server` from one host (the nginx site below does), use
HTTPS, and keep `dspace.ui.url` pointing to plain (ORCID, OIDC and SAML
return there). If the REST API is on another subdomain, keep plain's origin in
`rest.cors.allowed-origins` (the default `${dspace.ui.url}` is enough when
plain is the UI). Details: [authentication.md](authentication.md#deployment-requirement).

For the optional `iplweb-*` features that keep content in the Site object
(news, site texts, the iplweb appearance designer) DSpace also needs
dspace-iplweb's metadata schema `iplweb-cms-types.xml`; without it those
features show nothing. Everything else works with a stock DSpace.

## A. Without Docker (systemd + nginx)

### A1. Node.js and a user

Node 20 or later. On Debian/Ubuntu, if `node --version` is older or missing:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git make nginx
```

A user to run the service, owning the checkout:

```bash
sudo useradd --system --create-home --home-dir /opt/dspace-plain --shell /bin/bash dspace-plain
```

### A2. The code

```bash
sudo -iu dspace-plain
git clone https://github.com/iplweb/dspace-plain-frontend.git ~/frontend
cd ~/frontend
```

No `npm install` is needed: the core has no dependencies.

### A3. Configure

Still as `dspace-plain`, in `~/frontend`:

```bash
make configure
```

The wizard (arrow keys, Space, Enter; Esc goes back) asks for:

- the REST API address (it checks that DSpace answers and takes the name, the
  public REST address and the public site address from it);
- the public addresses, site name, languages;
- the theme and the optional plugins (with descriptions);
- how it runs: choose **"Behind nginx or Caddy on this machine"**, the port
  and the number of worker processes;
- an optional Sentry/GlitchTip DSN, the GROBID address when you chose
  `iplweb-grobid`, and the name fields when you chose `iplweb-name-suggest`.

At the end it shows the file and writes `local/plain.env`, and (ticked by
default for nginx setups) `local/deploy/dspace-plain-frontend.service` and
`local/deploy/nginx.conf`, made for this checkout, user and port. It then
prints the next commands. Run it again at any time to change something; the
current file gives the defaults.

Without a terminal (automation): copy `local/plain.env.example` to
`local/plain.env` and edit it.

Install the dependencies of plugins that have them: Mirador for the IIIF
viewer of item pages (core `iiif` plugin; `npm pack` downloads its prebuilt
bundle, ~2.5 MB) and, if you chose it, `iplweb-citation` (or a plugin of
your own with a `package.json`):

```bash
make deps
```

Without it everything works, but item pages with `dspace.iiif.enabled` show
a link to the IIIF manifest instead of the viewer.

If you chose `iplweb-grobid` (new submissions filled from a PDF), it needs a
GROBID service of your own (a container with ~4 GB RAM): see
[grobid.md](grobid.md) for Docker, Compose and a systemd unit.

Try it in the foreground (Ctrl-C stops):

```bash
make run
curl -s localhost:4400/healthz     # in another terminal
```

### A4. systemd

Back as an administrator:

```bash
sudo cp /opt/dspace-plain/frontend/local/deploy/dspace-plain-frontend.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now dspace-plain-frontend
systemctl status dspace-plain-frontend
journalctl -u dspace-plain-frontend -f
curl -s localhost:4400/readyz       # 200 when DSpace answers too
```

The unit runs `node plugins/ops/serve.mjs` (cluster mode, graceful shutdown,
access log) from the checkout; the program reads `local/plain.env` itself.

### A5. nginx and HTTPS

```bash
sudo cp /opt/dspace-plain/frontend/local/deploy/nginx.conf /etc/nginx/sites-available/dspace-plain-frontend
sudo ln -s ../sites-available/dspace-plain-frontend /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d repository.example.org
```

The generated site sends `/` to plain and, when `PUBLIC_REST` is on the same
domain, `/server/` to DSpace's REST API. It passes `X-Forwarded-For` and
`X-Forwarded-Proto`, which plain trusts from the local proxy
(`TRUST_PROXY=loopback`): visitors' addresses in logs, `Secure` cookies over
HTTPS. Uploads are streamed (no buffering in nginx) up to
`UPLOAD_LIMIT_BYTES`.

Replacing a dspace-angular installation on the same domain: point the
`location /` that went to Angular's Node server (port 4000) at plain instead,
and keep the `/server` part as it was.

### A6. Updating

```bash
sudo -iu dspace-plain
cd ~/frontend && git pull && make deps
exit
sudo systemctl restart dspace-plain-frontend
```

`git pull` never touches `local/`. Back up `local/` (settings, your plugins
and themes, site content).

## B. With Docker

### B1. plain next to an existing DSpace

The image: `ghcr.io/iplweb/dspace-plain-frontend:latest` (published for every
release), or build it from the checkout: `make docker`.

Settings: run `make configure` in a checkout (needs Node on that machine), or
copy `local/plain.env.example` to `local/plain.env` and edit it. In the wizard
choose **"In a container, behind a proxy container"**: it listens on
`0.0.0.0` inside the container and trusts `X-Forwarded-*` from private
networks (the `-e` options below make sure of that whatever the file says).
The address of DSpace (`REST`) must be reachable from inside the container:
not `localhost`, but the host's address or the DSpace container's name on a
shared network.

```bash
docker run -d --name plain --restart unless-stopped \
  --env-file local/plain.env -e HOST=0.0.0.0 -e TRUST_PROXY=private \
  -p 127.0.0.1:4400:4400 \
  ghcr.io/iplweb/dspace-plain-frontend:latest
curl -s localhost:4400/readyz
```

Then put nginx in front as in [A5](#a5-nginx-and-https) (the generated
`nginx.conf` works for a port published on 127.0.0.1).

Your own plugins, themes and site content: put them in `local/` and either
build your own image (`make docker`: `local/` is copied in, `local/plain.env`
is not) or mount it: `-v "$PWD/local:/app/local:ro"`.

### B2. Everything in Docker (DSpace too)

`docker-compose.example.yml` runs DSpace 10 (PostgreSQL, Solr, REST API),
plain and Caddy in front (`/server` to DSpace, the rest to plain):

```bash
cp docker-compose.example.yml docker-compose.yml
# replace the three http://localhost:8000 addresses with your public address
docker compose up -d --build
docker compose exec dspace /dspace/bin/dspace create-administrator
```

Settings of plain are under `environment:` of the `plain` service; to use
`local/plain.env` instead, uncomment `env_file:` there.

Metadata from PDFs (`iplweb-grobid`): `docker compose --profile grobid up -d`
also starts GROBID; uncomment `PLUGINS` and `GROBID_URL` of the `plain`
service ([grobid.md](grobid.md)).

## After the installation: a check list

- The home page shows your communities: REST works (`/readyz` answers 200).
- Log in with a DSpace account: works over HTTPS; if the login form comes back
  without an error, check that the proxy sends `X-Forwarded-Proto` and that
  `PUBLIC_REST` equals DSpace's `dspace.server.url`.
- "Forgot password": the link in the e-mail must point to this site
  (DSpace's `dspace.ui.url`).
- Shibboleth/ORCID/OIDC/SAML (if offered on `/login`): log in once; a failure
  shows "Logging in through the external service did not succeed" and the log
  says why (`external login: …`).
- Open a file of an item: downloads are streamed through plain.
- With `ACCESS_LOG=json`, `journalctl -u dspace-plain-frontend` (or
  `docker logs plain`) shows one line per request.

## Troubleshooting

| Symptom | Cause |
|---|---|
| Every page is the 503 page "Temporarily unavailable" | plain cannot reach `REST`: check the address from the machine (or container) that runs plain: `curl $REST/api` |
| `plain: ./plugins/… has moved to ./contrib/…` in the log | an old path in `PLUGINS`/`THEME`: use the name (`PLUGINS=iplweb-share`) |
| `Cannot find package 'iplweb-xyz'` at start | a name in `PLUGINS` that is in none of `local/plugins`, `contrib/plugins`, `plugins`: a typo |
| `Cannot find package '@citation-js/core'` | `make deps` was not run after enabling `iplweb-citation` |
| IIIF items show "IIIF manifest" links instead of the viewer | `make deps` was not run (Mirador is missing from `plugins/iiif/node_modules`), or `IIIF_VIEWER=links` |
| The IIIF viewer stays empty, browser console: `Refused to connect` | the IIIF image server is on plain `http:`: add it to `CSP_EXTRA` ([deployment.md](deployment.md)); or the backend's `iiif.cors.allowed-origins` does not include plain's origin |
| E-mail links open the old interface | `dspace.ui.url` in DSpace's `local.cfg` |
| ORCID/OIDC/SAML login ends in the old interface | `dspace.ui.url` must point to plain: DSpace sends the browser there after the login |
| External login fails, log: `no token from the browser: TypeError: Failed to fetch` | CORS or third-party cookies: plain and `PUBLIC_REST` on different sites, plain's origin missing in `rest.cors.allowed-origins`, or REST not on HTTPS |
| Visitors' addresses in the access log are 127.0.0.1 | the proxy does not send `X-Forwarded-For`, or `TRUST_PROXY` does not include it |
