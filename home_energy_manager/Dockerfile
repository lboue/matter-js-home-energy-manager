# The app folder is the build context, so the HEMS source is fetched from git.
ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS build
ARG HEMS_REPO=https://github.com/lboue/matter-js-home-energy-manager.git
ARG HEMS_REF=home-assistant-app
RUN apk add --no-cache git
WORKDIR /src
RUN git clone --depth 1 --branch "${HEMS_REF}" "${HEMS_REPO}" . \
    && npm ci \
    && npm run build \
    && npm prune --omit=dev \
    && rm -rf .git home_energy_manager

FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /src /app
# Home Assistant passes its time zone in TZ, which the HEMS uses when HEMS_TZ is unset.
CMD ["node", "server/dist/main.js"]
