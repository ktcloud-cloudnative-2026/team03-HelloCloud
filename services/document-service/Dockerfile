FROM node:24.22.3-alpine3.24 AS dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM dependencies AS test
COPY *.mjs ./
RUN npm test

FROM dependencies AS runtime
RUN apk upgrade --no-cache \
 && npm cache clean --force \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY server.mjs documents.mjs startup-database.mjs ./
USER 1000:1000
EXPOSE 8086
CMD ["node", "server.mjs"]
