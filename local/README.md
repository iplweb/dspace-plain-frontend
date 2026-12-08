# local/: this installation

Everything that belongs to one installation and not to dspace-plain-frontend
itself. Git ignores this directory (except this file and
`plain.env.example`), so `git pull` never touches it. Keep a backup.

| Path | What |
|---|---|
| `plain.env` | settings, written by `make configure` (or copy `plain.env.example`); read at start, variables set in the environment win |
| `plugins/<name>/index.mjs` | your plugins; enable with `PLUGINS=<name>` |
| `themes/<name>/index.mjs` | your themes; select with `THEME=<name>` |
| `site/` | content for the iplweb theme and plugins: `branding/logo.svg`, `branding/favicon.*`, `i18n/<lang>.json`, `texts/` (set `SITE_DIR=local/site`) |
| `deploy/` | systemd unit and nginx site written by `make configure` |

A plugin or theme here with the same name as one in `contrib/` or the core
`plugins/`/`themes/` replaces it. To start one, copy an example:
`cp -r contrib/plugins/example-banner local/plugins/my-banner` (and change
`name` in its `index.mjs`), or `cp -r themes/default local/themes/my-look`.
How to write them: `docs/writing-plugins.md`.
