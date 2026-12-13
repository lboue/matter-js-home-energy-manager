# The app folder is the build context, so the HEMS source is fetched from git.
ARG NODE_IMAGE=node:22-alpine
# Keep aligned with the Alpine version of NODE_IMAGE: the node binary is copied from it.
ARG ALPINE_IMAGE=alpine:3.22

FROM ${NODE_IMAGE} AS build
ARG HEMS_REPO=https://github.com/lboue/matter-js-home-energy-manager.git
ARG HEMS_REF=home-assistant-app
RUN apk add --no-cache git
WORKDIR /src
# The clone command never changes, so Docker would reuse a cached clone and ship
# old code under a new version. The branch's current commit, fetched here,
# changes whenever the branch moves, which invalidates the clone below.
ADD https://api.github.com/repos/lboue/matter-js-home-energy-manager/commits/${HEMS_REF} /tmp/hems-ref.json
RUN git clone --depth 1 --branch "${HEMS_REF}" "${HEMS_REPO}" . \
    && npm ci \
    && npm run build
# The UI is served as static files, so only the server's production dependencies are needed.
# matter.js ships an unused CommonJS build next to the ESM one.
RUN mkdir -p /out/server /out/ui \
    && cp package.json package-lock.json /out/ \
    && cp server/package.json /out/server/ \
    && cp -r server/dist /out/server/dist \
    && cp ui/package.json /out/ui/ \
    && cp -r ui/dist /out/ui/dist \
    && cd /out \
    && npm ci --omit=dev --workspace server --include-workspace-root=false --ignore-scripts \
    && find node_modules \( -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name '*.md' \) -type f -delete \
    && rm -rf node_modules/@matter/*/dist/cjs node_modules/@types package-lock.json

FROM ${NODE_IMAGE} AS node

FROM ${ALPINE_IMAGE}
RUN apk add --no-cache libstdc++ tzdata
COPY --from=node /usr/local/bin/node /usr/local/bin/node
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out /app
# Home Assistant passes its time zone in TZ, which the HEMS uses when HEMS_TZ is unset.
CMD ["node", "server/dist/main.js"]
