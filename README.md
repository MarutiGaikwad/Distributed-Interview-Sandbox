# Distributed Mock Interview Sandbox

A high-performance, hardened backend engineering platform built to run simulated mock interviews with real-time audio streaming, sandboxed code execution, and semantic answer grading.

Designed with a focus on **low latency, security-first container isolation, and distributed state caching**.

---

## 🛠️ Architecture & System Design

```mermaid
graph TD
    Client[Client Browser] -->|Socket.io event: resume-session / start-interview| WS[Socket.io Server]
    WS -->|hgetall / retrieveActiveSession| Redis[(Redis Hash Session Cache)]
    Redis -->|Reconstruct Chat History| WS
    
    Client -->|Submit Code| Worker[BullMQ worker]
    Worker -->|Execute| Sandbox[Docker Sandbox Container]
    Sandbox -->|Microsecond Telemetry Process.hrtime| Worker
    Worker -->|Persist runtimeMs & memoryBytesUsed| Postgres[(PostgreSQL Database)]

    Client -->|Submit Answer| API[Evaluation Endpoint]
    API -->|Embed Query| EmbedEngine[Gemini text-embedding-004]
    EmbedEngine -->|Vector Search / Similarity| RAG[RAG Service]
    RAG -->|Grounding Context| GradingEngine[Gemini Grading LLM]
    GradingEngine -->|Structured feedback| Postgres
```

### 1. Isolated Code Execution Sandbox
To securely execute user-submitted code (similar to LeetCode) without risking Remote Code Execution (RCE) or thread blockages:
* **Docker Isolation**: Code runs in unprivileged Alpine-based containers with strict resource caps (**50MB memory ceiling**, **0.5 CPU quota**, and **no network access**).
* **Pre-warmed Container Pool**: Maintains a pool of stand-by idle containers for sub-millisecond execution start times, refilled asynchronously in the background.
* **Microsecond-Precision Metrics**: Leverages `process.hrtime.bigint()` to track execution duration alongside cgroups max memory usage statistics, persisting the telemetry data to PostgreSQL.

### 2. Low-Latency Audio Streaming & Resilient WebSockets
To handle high-frequency voice interaction with minimal Time-to-First-Byte (TTFB):
* **Binary Chunk Streaming**: Replaces bulky HTTP uploads with binary WebM audio chunking over Socket.io, piped directly into Google Speech-to-Text streaming channels.
* **Distributed Session Recovery**: Reconnection heartbeat listens for `resume-session` and reconstructs the live Gemini Chat history from Redis.
* **Horizontal Scalability**: Uses a Redis Pub/Sub adapter to allow WebSockets to scale seamlessly across multiple application instances.

### 3. Vector RAG Grounding & Caching Pipeline
To grade candidates' responses semantically against canonical technical definitions:
* **Semantic Vector Search**: Uses Gemini `text-embedding-004` to perform cosine similarity calculations against a technical core truth dataset.
* **Hybrid Search Fallback**: Transparently falls back to local token keyword-matching if API keys or network requests fail.
* **Embedding Cache**: Cache embeddings in Redis with a 7-day TTL to minimize duplicate API costs and search latency.

---

## 🚀 Technology Stack

* **Runtime & Framework**: Node.js, Express, Socket.io
* **Database & ORM**: PostgreSQL, Drizzle ORM
* **Caching & Queues**: Redis, BullMQ
* **Isolation**: Docker, Dockerode (Docker API client)
* **AI & NLP**: Google Generative AI (Gemini 2.5 Flash, Text Embedding 004), Google Speech-to-Text

---

## ⚡ Setup & Verification

### Prerequisites
Make sure you have Node.js (v20+) installed. Docker and Redis are required for running container sandboxes and session caches.

```bash
# Install dependencies
npm install
```

### Running Tests
Execute the integration test suite to verify Redis caching operations and RAG fallbacks:
```bash
node integrationTest.js
```

### Running Benchmarks
Run the system benchmark script to measure performance differences between warm and cold execution states:
```bash
node benchmark.js
```
