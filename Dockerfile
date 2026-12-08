# dspace-plain-frontend: production image (docs/deployment.md).
#   docker build -t dspace-plain-frontend .
#   docker run -p 4400:4400 -e REST=http://dspace:8080/server \
#     -e PUBLIC_REST=https://repo.example.org/server dspace-plain-frontend
# No build step and no dependencies in the core; plugins and themes (core,
# contrib/, local/) that bring their own package.json get their dependencies
# installed into their directory (e.g. Mirador's prebuilt bundle for the IIIF
# viewer, plugins/iiif, fetched from the npm registry). local/ (plugins, themes, site content) is
# copied in; settings are not (local/plain.env: use env_file: or -e).
FROM node:22-alpine

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4400 \
    CSP=on \
    WORKERS=1

WORKDIR /app
COPY --chown=root:root . .
RUN tools/install-plugin-deps.sh \
 && npm cache clean --force \
 && rm -rf test bench tools

# the "node" user of the base image; the code stays owned by root (read-only for the app)
USER node
EXPOSE 4400
# liveness; use /readyz in an orchestrator to also wait for the REST API
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" || exit 1
STOPSIGNAL SIGTERM
CMD ["node", "plugins/ops/serve.mjs"]
