# SHC Patient Ingestion Pipeline

Internal documentation for the GlobalHealth Corp legacy data migration.

A NestJS (TypeScript) service that reads a legacy patient CSV export, cleans and normalizes it, and loads it into the SHC REST API in batches with rate limiting and fault tolerance. It is packaged as a Docker container for on-premise deployment.

## Table of contents

1. [Architecture](#architecture)
2. [Project structure](#project-structure)
3. [Configuration](#configuration)
4. [Data cleaning rules](#data-cleaning-rules)
5. [Date parsing logic](#date-parsing-logic)
6. [API integration and fault tolerance](#api-integration-and-fault-tolerance)
7. [Running locally](#running-locally)
8. [Swagger endpoints](#swagger-endpoints)
9. [Running with Docker](#running-with-docker)
10. [Tests](#tests)
11. [Output files](#output-files)
12. [Assumptions and known limitations](#assumptions-and-known-limitations)

## Architecture

```
CSV file (INPUT_CSV_PATH or uploaded)
        |
        v
CsvParserService   -> parse, repair ragged rows, normalize, dedupe
        |
        v
IngestionService   -> slice into batches of <= 100, orchestrate, bisect on 400
        |
        v
PatientsApiClient  -> rate limit (5 req/s), retry with backoff, POST to SHC API
        |
        v
SHC API   (failures -> output/failed_records.json)
```

### Key decisions

| Decision | Reason |
|---|---|
| **Two entrypoints** (`cli.ts`, `main.ts`) | `cli.ts` runs once and exits, so the container behaves like a batch job. `main.ts` serves Swagger for demos and manual runs. |
| **Pure normalizer functions** | Date and money parsing live in `normalizers.ts` with no dependencies, so they are trivial to unit test. |
| **Parser, orchestrator and API client are separate services** | Each has one job and can be tested or replaced independently. |
| **Rate limiter spaces calls evenly** (one every 200 ms) | Guarantees at most 5 req/s without bursts. Every attempt, including retries, passes through it. |
| **Bisect a batch on HTTP 400** | A 400 is not attributed to a single record, so the batch is split in half repeatedly until the bad record is isolated. The other records still load. |
| **Fatal errors stop the pipeline** (401, 403, 404) | These mean misconfiguration. Continuing would only produce more failures. The CLI exits with code 1. |
| **Env vars for all config** | Secrets and paths are never baked into the image. |
| **Multi-stage Docker build, non-root user** | Smaller image, no dev dependencies or compiler in production, reduced attack surface. |

## Project structure

```
src/
  main.ts                          Swagger/HTTP server entrypoint
  cli.ts                           Batch entrypoint used by Docker
  app.module.ts
  ingestion/
    normalizers.ts                 normalizeDob, parseMoney, parseTimestamp
    normalizers.spec.ts            unit tests
    csv-parser.service.ts          parse, repair, normalize, dedupe
    rate-limiter.ts                even-spacing limiter + sleep helper
    patients-api.client.ts         POST with retry, backoff, rate limit
    ingestion.service.ts           batching and orchestration
    ingestion.controller.ts        Swagger endpoints
    ingestion.module.ts
    ingestion.dto.ts               response schema for Swagger
Dockerfile
.dockerignore
.env.example
```

## Configuration

All settings come from environment variables (or a local `.env` file).

| Variable | Default | Description |
|---|---|---|
| `API_BASE_URL` | `https://api.mock-shc.com` | Base URL of the SHC API |
| `API_TOKEN` | (empty) | Bearer token for authentication |
| `INPUT_CSV_PATH` | `./data/patients.csv` | CSV to ingest in CLI mode |
| `FAILED_RECORDS_PATH` | `./output/failed_records.json` | Where rejected records are written |
| `CLEANED_RECORDS_PATH` | `./output/cleaned_patients.json` | Where cleaned records are written |
| `BATCH_SIZE` | `100` | Records per request (capped at 100, the API maximum) |
| `MAX_RPS` | `5` | Maximum requests per second |
| `MAX_RETRIES` | `5` | Retries for 429, 5xx and network errors |
| `BACKOFF_BASE_MS` | `500` | Base delay for exponential backoff |
| `DRY_RUN` | `false` | If `true`, no HTTP call is made and every batch is treated as successful |

> `api.mock-shc.com` is not a real host. Keep `DRY_RUN=true` for local testing, or point `API_BASE_URL` at a mock server.

## Data cleaning rules

| Anomaly | Handling |
|---|---|
| Missing email or phone | Stored as `null` and counted in the summary (`missingEmail`, `missingPhone`). |
| Inconsistent dob formats | Normalized to ISO 8601 `YYYY-MM-DD` (see below). Unparseable dates become `null` and are counted in `invalidDob`. |
| Duplicate `patient_id` | The record with the latest `last_modified` wins. On an exact tie, the later row in the file wins. |
| Currency symbols and commas | Stripped, then parsed as a float. `$150.50` becomes `150.5`, `2,450.75` becomes `2450.75`, `$-15.00` becomes `-15`, `(10.00)` becomes `-10`. |
| Unquoted thousands separator (`1,250.00`) | Creates an extra CSV column. The parser detects rows with more than 8 columns and rejoins the balance fields (counted in `repairedRows`). |
| Missing `patient_id` or invalid `last_modified` | Row is rejected and written to `failed_records.json` with a reason. |
| Rows with too few columns | Rejected with reason `too few columns`. |
| UTF-8 BOM | Stripped from the start of the file. |

## Date parsing logic

Dates like `07/04/1988` are genuinely ambiguous (July 4 or 7 April), so the format is decided by the **separator**, which is the only consistent signal in the sample file:

| Pattern | Interpreted as | Example | Result |
|---|---|---|---|
| `YYYY-MM-DD` | ISO | `1980-05-15` | `1980-05-15` |
| `MM/DD/YYYY` (slash) | US format | `12/31/1992` | `1992-12-31` |
| `DD-MM-YYYY` (dash) | European format | `25-04-1975` | `1975-04-25` |

Additional rules:

- **Swap on impossible month.** If the value that should be the month is greater than 12 and the other value is 12 or less, they are swapped. So `25/04/1975` still resolves to `1975-04-25`.
- **Calendar validation.** The parsed date is rebuilt with `Date.UTC` and compared back to the input, so impossible dates such as `31-02-2000` return `null` instead of silently rolling over to March.
- **UTC throughout** to avoid time zone shifts.
- Anything that matches no pattern returns `null`.

The ambiguity cannot be removed by code. Confirm the assumption with the client, and see the upstream recommendation in `client_communication.md`.

## API integration and fault tolerance

- **Endpoint:** `POST {API_BASE_URL}/v1/patients` with `Authorization: Bearer <API_TOKEN>`.
- **Payload shape (assumed):** `{ "patients": [ ... ] }`. If the real API differs, change it in `PatientsApiClient.sendBatch`.
- **Batching:** `IngestionService.run()` slices patients into chunks of at most 100.
- **Rate limiting:** `RateLimiter` allows one call every `1000 / MAX_RPS` ms (200 ms by default).

### Retry flow

```
sendBatch(batch)
  loop attempt = 0..MAX_RETRIES
    wait for rate limiter slot
    POST
      2xx          -> return ok
      429 or 5xx   -> wait Retry-After if present, else backoff, then retry
      network err  -> backoff, then retry
      400          -> return bad_request (no retry)
      other 4xx    -> throw fatal error (pipeline stops)
  retries exhausted -> return failed
```

Backoff formula: `BACKOFF_BASE_MS * 2^attempt + random(0..250 ms)`. With defaults that is roughly 0.5 s, 1 s, 2 s, 4 s, 8 s.

### Handling a 400

`IngestionService.submit()` bisects the batch and resubmits each half. When a single record still returns 400, it is written to `failed_records.json` and the pipeline continues. Batches that exhaust their retries are written there too.

## Running locally

```bash
npm install
cp .env.example .env        # set API_TOKEN, keep DRY_RUN=true for testing
mkdir -p data output        # put patients.csv in data/
npm run build
npm run start:cli           # one-off run using INPUT_CSV_PATH
npm run start:server        # Swagger at http://localhost:3000/docs
```

Requires Node 20+ and TypeScript 5.x. TypeScript 7 is not supported by ts-jest or NestJS tooling yet.

## Swagger endpoints

Available at `http://localhost:3000/docs` when running `start:server`.

| Endpoint | Purpose |
|---|---|
| `POST /ingestion/run` | Run the pipeline on the file at `INPUT_CSV_PATH` |
| `POST /ingestion/upload` | Upload a CSV, clean it and load it into the SHC API |
| `POST /ingestion/preview` | Upload a CSV and return the cleaned data **without** sending it to the SHC API |
| `GET /health` | Health check |

The file path is never accepted from a request, only from environment config. This prevents path traversal. The upload and preview endpoints are conveniences for demos. The Docker CLI mode is the production path.

## Running with Docker

### Build

```bash
docker build -t shc-ingestion:1.0 .
```

### Run

```bash
mkdir -p output && chmod 777 output    # container runs as non-root (uid 1000)

docker run --rm \
  -e API_BASE_URL=https://api.mock-shc.com \
  -e API_TOKEN=YOUR_TOKEN \
  -e DRY_RUN=false \
  -v "$(pwd)/data:/data:ro" \
  -v "$(pwd)/output:/output" \
  shc-ingestion:1.0
```

The input CSV is mounted read-only at `/data/patients.csv`. Results are written to the mounted `output` folder.

### Production notes

- Multi-stage build: compile in one stage, install only production dependencies in another, and copy both into a slim runtime image.
- Runs as the non-root `node` user.
- No secrets in the image. Pass `API_TOKEN` at runtime, or use your orchestrator's secret store.
- Exit code is `0` on completion and `1` on a fatal error, so schedulers can detect failure.

## Tests

```bash
npm test
```

`normalizers.spec.ts` covers date parsing (all three formats, day/month swap, impossible dates, blanks) and money parsing (symbols, thousands separators, negatives, parentheses, blanks).

## Output files

| File | Contents |
|---|---|
| `output/cleaned_patients.json` | Normalized, deduplicated records |
| `output/failed_records.json` | Rejected rows and records the API refused, each with a reason |

Both are rewritten on every run.

## Assumptions and known limitations

- **Date format by separator.** `07/04/1988` is read as July 4. Genuinely ambiguous dates cannot be verified without the client.
- **Currency is dropped.** `€300.00` becomes `300`, which silently treats euros as the same unit as dollars. Ask the client whether a currency field is needed.
- **Payload shape is assumed** to be `{ "patients": [...] }`.
- **Synchronous upload.** `/ingestion/upload` holds the request open until ingestion finishes. For large files, a production version should return a `jobId` and expose a status endpoint.
- **No idempotency key.** Re-running the pipeline re-sends every record. Add an idempotency key or upsert semantics if the SHC API supports them.
- **No PII redaction in logs yet.** Logs show patient IDs only, but failed records files contain full patient data. Store them securely.