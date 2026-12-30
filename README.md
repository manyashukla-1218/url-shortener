# URL Shortener

A URL shortener built for read-heavy traffic. PostgreSQL stores the links, Redis caches redirects and counts requests for rate limiting, and the whole stack was load tested with k6. A small animated frontend is served by the same app.

**Live demo:** https://url-shortener-pn32.onrender.com &nbsp;|&nbsp; **License:** MIT &nbsp;|&nbsp; **Contributions:** welcome, see [CONTRIBUTING.md](CONTRIBUTING.md)

![Frontend demo](docs/frontend-demo.png)

**Stack:** Node.js · TypeScript · Express · PostgreSQL · Redis · Docker Compose · k6

---

## Table of contents

1. [Features](#features)
2. [Architecture](#architecture)
3. [API](#api)
4. [Design decisions](#design-decisions)
5. [Capacity math](#capacity-math)
6. [Run locally](#run-locally)
7. [Frontend](#frontend)
8. [Load test results](#load-test-results)
9. [Configuration](#configuration)
10. [Project structure](#project-structure)
11. [Limitations and future work](#limitations-and-future-work)
12. [Contributing](#contributing)

---

## Features

- Short links using base62-encoded database IDs, with no collision handling needed
- Cache-aside redirects through Redis with a 24 hour TTL
- Per-IP rate limiting on link creation, backed by Redis
- Input validation: http(s) only, maximum 2048 characters, links back to the service itself are rejected
- Animated single-page frontend with a live Redis versus Postgres cache demo
- One-command setup with Docker Compose, with health checks on Postgres and Redis
- Load tested with k6, with measured results and bottleneck analysis below

---

## Architecture

```mermaid
flowchart LR
    C[Client / Browser] --> A[Express API]
    A -->|1. lookup| R[(Redis)]
    R -->|hit: long URL| A
    A -->|2. on miss| P[(PostgreSQL)]
    P -->|long URL| A
    A -->|3. populate cache| R
    A -->|302 redirect| C
```

### Creating a link

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant R as Redis
    participant P as PostgreSQL
    C->>A: POST /shorten {url}
    A->>R: INCR rate limit counter for this IP
    R-->>A: count (429 if above limit)
    A->>A: validate URL
    A->>P: BEGIN, INSERT row, get id
    A->>A: code = base62(id)
    A->>P: UPDATE row SET code, COMMIT
    A-->>C: 201 {code, shortUrl}
```

### Redirecting

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant R as Redis
    participant P as PostgreSQL
    C->>A: GET /:code
    A->>R: GET url:code
    alt cache hit
        R-->>A: long URL
    else cache miss
        R-->>A: nil
        A->>P: SELECT long_url WHERE code = $1
        P-->>A: long URL
        A->>R: SET url:code (TTL 24h)
    end
    A-->>C: 302 Location: long URL
```

---

## API

| Method | Path                 | Description                                                                                           | Success                                  |
| ------ | -------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `POST` | `/shorten`           | Create a short link. Body: `{"url": "https://..."}`                                                   | `201` with `code`, `shortUrl`, `longUrl` |
| `GET`  | `/:code`             | Redirect to the original URL                                                                          | `302` with `X-Cache: HIT` or `MISS`      |
| `GET`  | `/api/resolve/:code` | Resolve a code and report whether Redis or Postgres answered, with latency. Used by the frontend demo | `200` with `longUrl`, `cache`, `ms`      |
| `GET`  | `/health`            | Liveness check                                                                                        | `200`                                    |

Errors: `400` invalid URL, `404` unknown code, `429` rate limit exceeded.

---

## Design decisions

| Decision                                            | Why                                                                   |
| --------------------------------------------------- | --------------------------------------------------------------------- |
| Base62 of the database ID instead of random strings | Unique by construction, no collision checks or retries                |
| IDs start at 62^5                                   | Every code is at least 6 characters long                              |
| 6-7 character codes                                 | 62^7 is about 3.5 trillion possible URLs                              |
| Cache-aside with a 24 hour TTL                      | Reads dominate writes, and hot links stay in memory                   |
| `302` instead of `301`                              | Browsers do not cache the redirect forever, so links can change later |
| Rate limiter fails open                             | A cache outage should not take the API down                           |
| Parameterized SQL everywhere                        | Prevents SQL injection                                                |
| Insert and code update in one transaction           | A row never exists without its code after a successful request        |

---

## Capacity math

- Assume 100M redirects per day: about 1,150 req/s on average and about 5,000 req/s at peak.
- Read to write ratio is about 100:1, so a single Postgres cannot serve every redirect. A cache is required.
- Storage: about 500 bytes per row x 100M rows is roughly 50 GB.

---

## Run locally

Requires Docker Desktop.

```bash
docker compose up --build
```

Then open `http://localhost:3000`, or use the API directly:

```bash
curl -X POST localhost:3000/shorten -H "Content-Type: application/json" -d '{"url":"https://github.com"}'
curl -i localhost:3000/<code>
```

On Windows PowerShell:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/shorten -ContentType "application/json" -Body '{"url":"https://github.com"}'
```

---

## Frontend

A small animated single-page UI is served by the same Express app (`public/index.html`), so there is nothing extra to run.

- Shorten a link and copy it
- "Watch the cache work" resolves a link through `GET /api/resolve/:code` and shows whether Redis (hit) or Postgres (miss) answered, with the latency
- Recent links are kept in the browser (localStorage)

---

## Load test results

**Setup:** Windows laptop with 8 GB RAM and a roughly 3.5 GHz CPU. k6, the app, Redis and Postgres all ran on this one machine inside Docker Desktop, so they competed for the same CPU and memory (RAM usage was about 94% during testing). Because of that, run-to-run noise is large. Test data: 1,000 short links, 80% of traffic on the hottest 20%, 30 second runs. `http_req_failed` was 0% in every run.

### Cache OFF vs ON (1 app process)

| Target RPS | Cache | Median | p95    | Dropped iterations |
| ---------- | ----- | ------ | ------ | ------------------ |
| 1,000      | OFF   | 837 ms | 2.36 s | 6,526              |
| 1,000      | ON    | 14 ms  | 147 ms | 216                |
| 2,000      | OFF   | 737 ms | 1.21 s | 27,987             |
| 2,000      | ON    | 131 ms | 374 ms | 11,152             |

At 1,000 req/s the cache cut median latency about 60x and p95 about 16x. Without the cache, Postgres saturated at roughly 800-900 req/s and requests queued up.

### Sustainable load (cache ON)

At 500 to 1,200 req/s the median stayed at 2-6 ms with about 1% dropped iterations. p95 varied between roughly 50 and 150 ms across runs. On this machine about 1,000 req/s is the practical ceiling, and 2,000 req/s overloaded it.

### Bottleneck analysis

- `docker stats` during the 2,000 req/s test showed the single Node process at about 105% CPU (one core saturated) while Postgres sat at about 7% and Redis at about 9%. The cache was working, and the app process was the limit.
- Node cluster mode (`WORKERS` env var) did **not** improve throughput on this laptop: 2 and 4 workers performed about the same as 1 worker, and 4 workers was slightly worse at 2,000 req/s. k6 itself used about 115% CPU, so the workers competed for cores.
- 5,000 req/s was not reached on this hardware and is not claimed. That would need the load generator on a separate machine.

### Rate limiter

`POST /shorten` is limited to 60 requests per minute per IP. Request 61 returns `429`:

![Rate limit test](docs/rate-limit-test.png)

---

## Configuration

| Variable              | Default                                       | Meaning                                              |
| --------------------- | --------------------------------------------- | ---------------------------------------------------- |
| `PORT`                | `3000`                                        | HTTP port                                            |
| `DATABASE_URL`        | `postgres://app:app@localhost:5432/shortener` | Postgres connection string                           |
| `REDIS_URL`           | `redis://localhost:6379`                      | Redis connection string                              |
| `BASE_URL`            | `http://localhost:3000`                       | Base used in the `shortUrl` field of API responses   |
| `CACHE_ENABLED`       | `true`                                        | Turn the Redis cache on or off                       |
| `CACHE_TTL`           | `86400`                                       | Cache TTL in seconds                                 |
| `WORKERS`             | `min(cpus, 4)`                                | Node cluster workers (Docker Compose sets 1)         |
| `PG_POOL_SIZE`        | `20`                                          | Postgres pool size per worker                        |
| `RATE_LIMIT_SHORTEN`  | `60`                                          | Requests per minute per IP on `POST /shorten`        |
| `RATE_LIMIT_REDIRECT` | `0`                                           | Requests per minute per IP on redirects (0 disables) |

For load tests set `RATE_LIMIT_SHORTEN` high (for example 5000), because the k6 setup creates 1,000 links from one IP. See [.env.example](.env.example).

---

## Project structure

```
url-shortener/
├── docker-compose.yml      Postgres, Redis and the app
├── Dockerfile
├── migrations/             SQL run by Postgres on first start
├── public/index.html       Animated frontend
├── loadtest/redirect.js    k6 script
├── docs/                   Screenshots
└── src/
    ├── index.ts            Server, cluster mode, graceful shutdown
    ├── config.ts           Environment configuration
    ├── db.ts               Postgres connection pool
    ├── cache.ts            Redis client
    ├── base62.ts           ID to short code encoding
    ├── migrate.ts          Idempotent table creation on startup
    ├── middleware/
    │   └── rateLimit.ts    Fixed-window limiter
    └── routes/
        ├── shorten.ts      POST /shorten
        ├── redirect.ts     GET /:code
        └── api.ts          GET /api/resolve/:code
```

---

## Limitations and future work

Known limitations:

- Single Postgres and single Redis instance, with no replication
- Fixed-window rate limiting allows short bursts at window boundaries
- No authentication, link expiry or deletion
- Load tests ran on one laptop with the load generator on the same machine

Planned:

- Token bucket and sliding window limiters
- Click analytics through Redis counters flushed to Postgres in batches
- Custom aliases and link expiry
- Tests for `base62` and the API routes
- Re-run cluster mode and higher RPS tests with k6 on a separate machine

---

## Contributing

This is an open-source project under the MIT license. Look for issues labelled `good first issue` and read [CONTRIBUTING.md](CONTRIBUTING.md) to get started.
