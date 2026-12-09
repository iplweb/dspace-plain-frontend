# dspace-plain-frontend: shortcuts. Nothing here is required: the program is
# `node src/main.mjs` (development) or `node plugins/ops/serve.mjs` (production).

NODE ?= node
IMAGE ?= dspace-plain-frontend

.PHONY: help configure deps run serve test xss xss-browser docker

help: ## this list
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-10s %s\n", $$1, $$2}'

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

docker: ## build the Docker image (IMAGE=dspace-plain-frontend)
	docker build -t $(IMAGE) .
