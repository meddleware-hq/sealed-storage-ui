# ── build stage ───────────────────────────────────────────────────────────────
# Standalone build — the Docker context is this repo root. @meddleware/* dependencies resolve
# from npm, so @meddleware/sealed-storage-client must be published before this image is built.
#
# VITE_* build args (baked into the static bundle at build time):
#   VITE_NETWORK                          — "testnet" | "mainnet" (default testnet)
#   (the sealed_storage and access_gate ids come from the published `deployments`, not build args)
#   VITE_SEAL_SERVER_OBJECT_IDS_{NET}     — CSV of key-server object ids (committee)
#   VITE_SEAL_AGGREGATOR_URLS_{NET}       — CSV of aggregator URLs, index-aligned with the ids
#   VITE_SEAL_THRESHOLD_{NET}             — t over the configured servers (default 2 on testnet and mainnet)
#   VITE_SEAL_KEY_CUSTODY_{NET}           — "independent" (default) or "operator" (own key server: shows a notice)
#   (no API key: one in a VITE_* var would ship in the public bundle)
#   VITE_WALRUS_RELAY_{NET}               — the Walrus upload relay the ciphertext is stored through (default: the public Walrus relay)
#   VITE_ACCESS_GATE_ID_{NET}             — the relay's access gate (required on mainnet; the same gate as the Walrus Storage tool)
#   VITE_ACCESS_GATE_SOULBOUND_{NET}      — "true" if that gate's passes are soulbound (optional)
#   VITE_UPLOAD_RELAY_MAX_TIP_MIST        — ceiling on the relay tip in MIST (optional, default 5000000)
#   VITE_WALRUS_AGGREGATOR_{NET}          — Walrus HTTP aggregator for reading back (optional; Mysten reference default)
#   VITE_WALRUS_EPOCHS                    — blob lifetime in epochs (default 5)
#   VITE_WALRUS_MAX_UPLOAD_BYTES          — largest ciphertext stored (default 10 MiB)
#   VITE_INDEXER_URL                      — read-indexer for discovery (optional; falls back to the full node)
# Content-Security-Policy served by static-server (verified 2026-09-30: production build loaded in
# Chromium under this policy with zero violations). script-src stays 'self'; connect-src allows
# any https origin because RPC, relay, aggregator and Seal key-server hosts are partly operator- or
# chain-configured; img-src allows https:/data:/blob: for on-chain images and local previews.
ARG CSP="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; upgrade-insecure-requests"

FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci
COPY . .

ARG VITE_NETWORK=testnet
ARG VITE_SEAL_SERVER_OBJECT_IDS_TESTNET
ARG VITE_SEAL_SERVER_OBJECT_IDS_MAINNET
ARG VITE_SEAL_AGGREGATOR_URLS_TESTNET
ARG VITE_SEAL_AGGREGATOR_URLS_MAINNET
ARG VITE_SEAL_THRESHOLD_TESTNET
ARG VITE_SEAL_THRESHOLD_MAINNET
ARG VITE_SEAL_KEY_CUSTODY_TESTNET
ARG VITE_SEAL_KEY_CUSTODY_MAINNET
ARG VITE_WALRUS_RELAY_TESTNET
ARG VITE_WALRUS_RELAY_MAINNET
ARG VITE_ACCESS_GATE_ID_TESTNET
ARG VITE_ACCESS_GATE_ID_MAINNET
ARG VITE_ACCESS_GATE_SOULBOUND_TESTNET
ARG VITE_ACCESS_GATE_SOULBOUND_MAINNET
ARG VITE_UPLOAD_RELAY_MAX_TIP_MIST
ARG VITE_WALRUS_AGGREGATOR_TESTNET
ARG VITE_WALRUS_AGGREGATOR_MAINNET
ARG VITE_WALRUS_EPOCHS
ARG VITE_WALRUS_MAX_UPLOAD_BYTES
ARG VITE_INDEXER_URL

ENV VITE_NETWORK=${VITE_NETWORK} \
    VITE_SEAL_SERVER_OBJECT_IDS_TESTNET=${VITE_SEAL_SERVER_OBJECT_IDS_TESTNET} \
    VITE_SEAL_SERVER_OBJECT_IDS_MAINNET=${VITE_SEAL_SERVER_OBJECT_IDS_MAINNET} \
    VITE_SEAL_AGGREGATOR_URLS_TESTNET=${VITE_SEAL_AGGREGATOR_URLS_TESTNET} \
    VITE_SEAL_AGGREGATOR_URLS_MAINNET=${VITE_SEAL_AGGREGATOR_URLS_MAINNET} \
    VITE_SEAL_THRESHOLD_TESTNET=${VITE_SEAL_THRESHOLD_TESTNET} \
    VITE_SEAL_THRESHOLD_MAINNET=${VITE_SEAL_THRESHOLD_MAINNET} \
    VITE_SEAL_KEY_CUSTODY_TESTNET=${VITE_SEAL_KEY_CUSTODY_TESTNET} \
    VITE_SEAL_KEY_CUSTODY_MAINNET=${VITE_SEAL_KEY_CUSTODY_MAINNET} \
    VITE_WALRUS_RELAY_TESTNET=${VITE_WALRUS_RELAY_TESTNET} \
    VITE_WALRUS_RELAY_MAINNET=${VITE_WALRUS_RELAY_MAINNET} \
    VITE_ACCESS_GATE_ID_TESTNET=${VITE_ACCESS_GATE_ID_TESTNET} \
    VITE_ACCESS_GATE_ID_MAINNET=${VITE_ACCESS_GATE_ID_MAINNET} \
    VITE_ACCESS_GATE_SOULBOUND_TESTNET=${VITE_ACCESS_GATE_SOULBOUND_TESTNET} \
    VITE_ACCESS_GATE_SOULBOUND_MAINNET=${VITE_ACCESS_GATE_SOULBOUND_MAINNET} \
    VITE_UPLOAD_RELAY_MAX_TIP_MIST=${VITE_UPLOAD_RELAY_MAX_TIP_MIST} \
    VITE_WALRUS_AGGREGATOR_TESTNET=${VITE_WALRUS_AGGREGATOR_TESTNET} \
    VITE_WALRUS_AGGREGATOR_MAINNET=${VITE_WALRUS_AGGREGATOR_MAINNET} \
    VITE_WALRUS_EPOCHS=${VITE_WALRUS_EPOCHS} \
    VITE_WALRUS_MAX_UPLOAD_BYTES=${VITE_WALRUS_MAX_UPLOAD_BYTES} \
    VITE_INDEXER_URL=${VITE_INDEXER_URL}

RUN npm run build && npm run check:bundle && npm run licenses
ARG CSP
# The CSP has no 'unsafe-inline' for scripts: the build fails if dist/ ever carries an inline <script>.
RUN npx mw-check-csp-inline "${CSP}" dist

# ── runtime stage ─────────────────────────────────────────────────────────────
FROM quay.io/meddleware/static-server:0.1.17@sha256:0cc2f424485e4f2bf0f0e129bf85975cdc18322e45817f789164ae2d912b4ec6
ARG CSP
ENV CONTENT_SECURITY_POLICY="${CSP}"

COPY --from=build /app/dist /app/public
# The lockfile lets SBOM scanners see the npm packages the bundle was built from (the bundle itself carries no
# package metadata). It sits outside the served directory; THIRD_PARTY_LICENSES is served with the site.
COPY --from=build /app/package-lock.json /usr/share/doc/sealed-storage-ui/package-lock.json

ENV SERVE_DIR=/app/public \
    SPA_FALLBACK=true \
    CACHE_IMMUTABLE_PREFIX=/assets/

# The base image already runs as nobody; say so here too so the Dockerfile is self-describing.
USER 65534:65534

EXPOSE 8080
