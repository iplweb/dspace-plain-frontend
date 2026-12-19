# dspace-plain-frontend: shortcuts. Nothing here is required: the program is
# `node src/main.mjs` (development) or `node plugins/ops/serve.mjs` (production).

NODE ?= node
IMAGE ?= dspace-plain-frontend

.PHONY: help configure deps run serve test xss xss-browser a11y a11y-demo a11y-demo-down a11y-nvda a11y-nvda-setup docker

help: ## this list
	@grep -E '^[a-z0-9-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-10s %s\n", $$1, $$2}'

configure: ## ask about the settings and write local/plain.env (and systemd/nginx files)
	@$(NODE) tools/configure.mjs

deps: ## install npm dependencies of the plugins and themes that have them
	@tools/install-plugin-deps.sh

run: ## start for development (one process; default http://localhost:4400)
	$(NODE) src/main.mjs

serve: ## start as in production (cluster, graceful shutdown, access log)
	$(NODE) plugins/ops/serve.mjs

test: ## unit tests (with REST=… also smoke tests against a live DSpace)
	$(NODE) --test test/*.test.mjs

xss: ## XSS with poisoned data from a live DSpace (REST=…; XSS_USER/XSS_PASSWORD also logged in; test/xss-live.test.mjs)
	$(NODE) --test test/xss-live.test.mjs

xss-browser: ## the same in Chromium and Firefox (Playwright via uv, slow; test/xss-browser.test.mjs)
	XSS_BROWSER=1 $(NODE) --test test/xss-browser.test.mjs

a11y: ## accessibility audit (WCAG 2.1 AA) of the demo backend or REST=…; report in local/a11y/ (docs/accessibility-audit.md)
	$(NODE) tools/a11y/audit.mjs

a11y-demo: ## start a DSpace with the demo data for the audit (Docker; http://localhost:18080/server)
	tools/a11y/demo.sh up

a11y-demo-down: ## stop the demo DSpace and delete its data
	tools/a11y/demo.sh down

a11y-nvda: ## what NVDA says on a few paths, in a Windows VM; transcripts in local/a11y/ (docs/accessibility-audit.md)
	NODE=$(NODE) tools/a11y/nvda/run.sh

a11y-nvda-setup: ## once: prepare the Windows VM for a11y-nvda (account, Node.js, Playwright, NVDA) and snapshot it
	NODE=$(NODE) tools/a11y/nvda/run.sh setup

docker: ## build the Docker image (IMAGE=dspace-plain-frontend)
	docker build -t $(IMAGE) .
