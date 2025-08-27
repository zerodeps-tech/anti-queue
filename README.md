# QUEUE Benchmark

Research testbed for comparing four approaches to task ingestion with **strict latency SLA** and **zero‑loss durability**:

1. **WAL** — custom write‑ahead log + batch replay into the main DB
2. **Ingest DB** — fast dedicated ingest DB → batch transfer to the main DB
3. **Valkey Streams + AOF** — a minimalistic queue
4. **RabbitMQ (Quorum)** — a classic broker

The testbed reproduces load, collects metrics, and compares behavior in terms of latency, backlog, fault tolerance, and operational “cognitive load”.

---

## Problem & Requirements

Service **A** must accept a task on `POST /tasks` and respond in **≤ 50 ms p99 at 500 RPS**.
Writing directly to the main DB is slow (~60 ms, emulated by `SLEEP` in a trigger).

**Requirements**

- **Ingress SLA**: `p99(t_api) ≤ 50 ms` @ 500 RPS (no failures).
- **At‑least‑once** delivery **without duplicates** by `id` (idempotency in DB).
- **Durability on ingress**: once the API replies to the client, the record must **not be lost** even if API/worker/DB crash.
- Ordering is not critical (parallel + batch writes are acceptable).

---

## Cases

Each case has its own **API** and **worker** (`apps/*`).

### 1) WAL
API writes to a local log file (`len + payload`), `fsync` per batch/timer; rotation by size/time. Workers read **closed** segments and batch‑replay into the main DB.

**+** 1–2 ms ingress latency, honest durability after `fsync`, simple failover, natural backpressure.

**–** disk pressure with `fsync=always`, code to maintain, monitor rotation/disk space.

### 2) Ingest DB
API writes into a separate “fast” ingest DB. Worker then batch‑transfers into the main DB.

**+** insert <20 ms, durability by DB, duplicates suppressed by `ON CONFLICT`, scale with batch size.

**–** indexes/vacuum may impact perf, need to tune batch size/concurrency, potential hot partition contention.

### 3) Valkey (Streams + AOF)
API issues `XADD`; with `appendfsync=always` we get durability at ingestion. Worker reads via consumer group (`XREADGROUP`) and `ACK`s.

**+** low base latency for `XADD`, built‑in at‑least‑once (PEL/ACK).

**–** p99 jitter due to fsync, backpressure via growing lag/memory, failover needs extra settings (`WAIT`, min‑replicas‑to‑write).

### 4) RabbitMQ (Quorum)
Durable queue, publisher confirms, ack/nack/retry/routing.

**+** rich routing/retry functionality.

**–** extra hop → higher latency and p99 jitter; durability depends on correct combo of durable+persistent+publisher confirm; cluster/policies/observability add operational complexity.

---

## What’s inside

- **Node.js ≥ 22** — APIs, workers, utils, load generator
- **PostgreSQL 16** — main “slow” DB + dedicated ingest DB
- **Valkey** — Streams + AOF (`appendfsync=always`)
- **RabbitMQ 4.1** — broker case
- **Autocannon** — load generator (`infra/load/generator.mjs`)
- **Telegraf 1.35** — OS metrics
- **Artifacts** — JSON timing logs are written under `artifacts/<run-id>/`

Everything is orchestrated via **Docker Compose profiles**: `wal`, `ingest`, `valkey`, `rabbit`, `load`, `telegraf`.

> Services are attached to a private network; the API is exercised via the **loadgen** container — you do not need host‑exposed ports.

---

## Quick start

### 0) Requirements
- Docker + Docker Compose
- GNU Make
- (optional) a `.env` file to override defaults

### 1) Bring up a single case
```bash
# WAL (same pattern for ingest / valkey / rabbit)
make up-wal      # start infra + api + worker
make load-wal    # run a short smoke load
make logs-wal    # tail logs
make down-wal    # stop and clean
```

### 2) Run the full scenario for all 4 cases
`run-all.sh` orchestrates **warm‑up → main → cool‑down**, injects a **fault** (kill worker for 30s), exports logs, and stores artifacts under `./artifacts/<run-id>/`.

```bash
# Use .env if present and run all scenarios sequentially
npm run bench-all
# or
export RPS=500 DURATION=360 WARM=30 COOLDOWN=30 FAULT_KIND=worker-kill
./scripts/run-all.sh
```

Useful env (defaults in `scripts/env.sh`):
- `SCENARIOS="wal ingest rabbit valkey"` — which cases to run
- `RPS=500 WARM=30 DURATION=360 COOLDOWN=30`
- `FAULT_KIND=worker-kill` (`worker-kill` | `worker-pause` | `pg-restart` | `rabbit-restart` | etc.)
- `FAULT_AT=180 FAULT_TIME=30`
- `KEEP_UP=0` (do not tear down after run), `EXPORT_LOGS=1`
- `RUN_ID` (auto‑generated if not set)

### 3) Export & analyze
```bash
# Export raw logs of a run to artifacts/
make export-logs RUN=<run-id>

# Basic analysis (p99, backlog, commit times)
npm run analyze
```

Artifacts layout:
- `*-api_latency.json` — per‑request API timing
- `*-durable.json` — time to **durable ingress**
- `*-committed.json` — time to **commit in main DB**
- `*-backlog.json`, `*-db_count.json` — backlog & DB counters
- `os/*.jsonl` — OS metrics from Telegraf

Report sample:
- [docs/compare.sample.md](./docs/compare.sample.md)
- [docs/report.sample.txt](./docs/report.sample.txt)

---

## Configuration

Most knobs are wired via Compose env vars (override in `.env`):

```
API_PORT
PGUSER PGPASSWORD
PGDATABASE
PGPORT_MAIN
PGPORT_INGEST
WAL_DIR
WAL_MODE
BATCH_WAL_SIZE
WAL_WORKER_CONCURRENCY
INGEST_MODE
INGEST_IDLE_MS
BATCH_WORKER_SIZE
INGEST_WORKER_CONCURRENCY
VALKEY_URL
VALKEY_STREAM
VALKEY_GROUP
VALKEY_CONSUMER
VALKEY_BLOCK_MS
VALKEY_CLAIM_IDLE_MS
VALKEY_MAXLEN
VALKEY_MODE
VALKEY_WORKER_CONCURRENCY
RABBIT_URL
RABBIT_QUEUE
RABBIT_MODE
RABBIT_WORKER_CONCURRENCY
RPS
DURATION WARM
COOLDOWN
```

> Sensible defaults live in `scripts/env.sh` and service code. You can start without `.env` and add overrides later.

---

## Repo layout

```
apps/               # api & worker for each case
infra/              # docker files, load generator
scripts/            # runners, fault injectors, log export
analizer/           # log readers and basic reporting
utils/              # shared libs (WAL, logger, http, metrics, etc.)
tests/              # utility tests
docker-compose.yml  # services & profiles
Makefile            # up-*, load-*, logs-*, export-logs, analyze-logs
```

---

## Metrics collected

- `durable` — time to durable ingestion
  - WAL — log write (after `fsync`)
  - Ingest — ingest DB commit
  - Valkey — `XADD` latency with `appendfsync=always`
  - Rabbit — publisher confirm
- `committed` — time until commit in main DB
- `db_count` — current number of records in main DB
- `backlog` — backlog size
- `api_latency` — API response latency & status code
- OS metrics (CPU/MEM/DISK/NET) via Telegraf

---

## Why this is useful

It helps compare alternatives to “broker by default” and shows that **WAL** and **Ingest** often meet SLA and durability **more simply and predictably** than a full broker; **Valkey Streams** work well for UX events and “short” queues but may show p99 jitter; **RabbitMQ** is justified for complex routing/topologies — at the cost of added operational complexity and latency variance.

---

## License

MIT © 2025 zerodeps
