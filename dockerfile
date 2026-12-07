# ---- build stage: compile TypeScript ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build

# ---- deps stage: production-only node_modules ----
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- runtime stage ----
FROM node:20-alpine AS runtime
ENV NODE_ENV=production \
    INPUT_CSV_PATH=/data/patients.csv \
    FAILED_RECORDS_PATH=/output/failed_records.json \
    BATCH_SIZE=100
WORKDIR /app
COPY --from=deps  /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
RUN mkdir -p /data /output && chown -R node:node /app /data /output
USER node
CMD ["node", "dist/cli.js"]