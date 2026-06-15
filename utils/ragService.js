const { GoogleGenerativeAI } = require("@google/generative-ai");
const IORedis = require("ioredis");
const crypto = require("crypto");

const apiKey = process.env.GEMINI_API_KEY;
const genAI = apiKey ? new GoogleGenerativeAI(apiKey) : null;
const redis = new IORedis(process.env.REDIS_URL || "redis://127.0.0.1:6379");

redis.on("error", (err) => {
  // Gracefully log Redis connection errors without crashing the main application thread
  console.error("[RAG Redis Error]", err.message);
});

const TECHNICAL_CORE_TRUTHS = [
  {
    topic: "ACID Properties",
    content: "ACID stands for Atomicity (all or nothing transactions), Consistency (database transitions from one valid state to another), Isolation (concurrent execution of transactions results in a state equivalent to serial execution), and Durability (once committed, changes survive system failures)."
  },
  {
    topic: "CAP Theorem",
    content: "CAP Theorem states that a distributed data store can simultaneously provide at most two of three guarantees: Consistency (every read receives the most recent write or an error), Availability (every request receives a non-error response), and Partition Tolerance (the system continues to operate despite an arbitrary number of messages being dropped or delayed)."
  },
  {
    topic: "Database Indexing",
    content: "Database indexes speed up data retrieval. B-Tree indexes store sorted data with logarithmic search, insertion, and deletion complexity. Hash indexes are optimized for point lookups (O(1)) but do not support range queries. Clustered indexes dictate the physical order of data rows, while non-clustered indexes contain pointers to data rows."
  },
  {
    topic: "Processes vs Threads",
    content: "A process is an independent execution unit with its own virtual memory space and system resources allocated by the OS. A thread is the smallest unit of execution within a process; threads of the same process share its code, data, and system resources but have their own call stack and program counter."
  },
  {
    topic: "Caching & CDN",
    content: "Caching stores copies of data in high-speed storage (e.g., Redis, Memcached) to reduce database load. CDNs (Content Delivery Networks) cache static and dynamic content at edge servers geographically closer to users to reduce network latency and TTFB."
  },
  {
    topic: "TCP vs UDP",
    content: "TCP (Transmission Control Protocol) is connection-oriented, reliable, guarantees packet delivery and order using a three-way handshake, flow control, and retransmission. UDP (User Datagram Protocol) is connectionless, lightweight, does not guarantee delivery or ordering, making it ideal for real-time media streaming."
  }
];

let truthsWithEmbeddings = [];
let embeddingInProgress = false;

/**
 * Computes the SHA-256 hash of text to create a uniform Redis key.
 */
function getQueryHash(text) {
  return crypto.createHash("sha256").update(text.trim().toLowerCase()).digest("hex");
}

/**
 * Retrieves the embedding vector for a given string, caching it in Redis to avoid API latency.
 */
async function getEmbedding(text) {
  const cacheKey = `embedding:cache:${getQueryHash(text)}`;
  
  // 1. Attempt Redis Cache Lookup
  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      console.log("[RAG Cache] Embedding cache hit.");
      return JSON.parse(cached);
    }
  } catch (err) {
    console.warn("[RAG Cache] Redis lookup failed, falling back directly to Gemini API:", err.message);
  }

  // 2. Fetch via Gemini API on Cache Miss
  if (!genAI) {
    throw new Error("Gemini API Client not initialized. GEMINI_API_KEY is missing.");
  }
  const model = genAI.getGenerativeModel({ model: "text-embedding-004" });
  const result = await model.embedContent(text);
  if (!result?.embedding?.values) {
    throw new Error("Invalid embedding response format");
  }
  const vector = result.embedding.values;

  // 3. Cache the newly computed vector (TTL: 7 Days)
  try {
    await redis.set(cacheKey, JSON.stringify(vector), "EX", 86400 * 7);
  } catch (err) {
    console.warn("[RAG Cache] Failed to write vector to Redis cache:", err.message);
  }

  return vector;
}

function cosineSimilarity(vecA, vecB) {
  if (!vecA || !vecB || vecA.length !== vecB.length) return 0;
  let dotProduct = 0.0;
  let normA = 0.0;
  let normB = 0.0;
  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function initializeTruths() {
  if (truthsWithEmbeddings.length > 0 || !genAI || embeddingInProgress) return;
  embeddingInProgress = true;
  console.log("[RAG Service] Pre-embedding Technical Core Truths...");
  const tempEmbeddings = [];
  for (const truth of TECHNICAL_CORE_TRUTHS) {
    try {
      const vec = await getEmbedding(truth.content);
      tempEmbeddings.push({ ...truth, embedding: vec });
    } catch (err) {
      console.warn(`[RAG Service] Failed to embed truth: ${truth.topic}. Error: ${err.message}`);
    }
  }
  truthsWithEmbeddings = tempEmbeddings;
  embeddingInProgress = false;
  console.log(`[RAG Service] Pre-embedded ${truthsWithEmbeddings.length} core truths.`);
}

async function searchTechnicalTruths(query, limit = 2) {
  // Gracefully attempt initialization
  if (genAI && truthsWithEmbeddings.length === 0) {
    await initializeTruths();
  }

  // Fallback to keyword matching if embedding API is unavailable
  if (!genAI || truthsWithEmbeddings.length === 0) {
    console.warn("[RAG Service] Fallback: Utilizing keyword search matching.");
    return fallbackKeywordSearch(query, limit);
  }

  try {
    const queryVector = await getEmbedding(query);
    const scored = truthsWithEmbeddings.map(truth => {
      const score = cosineSimilarity(queryVector, truth.embedding);
      return { content: truth.content, score };
    });

    // Sort descending by score
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map(s => s.content).join("\n\n");
  } catch (err) {
    console.error("[RAG Service] Vector similarity search failed. Falling back to keyword match.", err);
    return fallbackKeywordSearch(query, limit);
  }
}

function fallbackKeywordSearch(query, limit) {
  const queryTokens = query.toLowerCase().split(/\W+/);
  const scored = TECHNICAL_CORE_TRUTHS.map(truth => {
    let score = 0;
    const truthContent = truth.content.toLowerCase();
    const topic = truth.topic.toLowerCase();
    
    // Exact match in topic gets high priority
    if (query.toLowerCase().includes(topic)) {
      score += 10;
    }
    
    for (const token of queryTokens) {
      if (token.length > 2 && truthContent.includes(token)) {
        score += 1;
      }
    }
    return { content: truth.content, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(s => s.content).join("\n\n");
}

module.exports = {
  searchTechnicalTruths,
  TECHNICAL_CORE_TRUTHS
};
