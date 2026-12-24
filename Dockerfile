# The panel in a container, for a server with Docker: the web, its queue and its database. What builds is always outside:
# your Mac, or a Linux machine with the agent. docs/homelab.md says how they find each other.
FROM node:24-alpine

WORKDIR /app
COPY package.json ./
COPY server server
COPY shared shared
COPY web web

ENV HOST=0.0.0.0 PORT=4970 FASTLANE_GUI_DATA=/data FASTLANE_GUI_SOCKET=/data/panel.sock FASTLANE_GUI_CONTAINER=1
USER node
EXPOSE 4970
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "fetch('http://127.0.0.1:4970/api/session').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server/main.mjs"]
