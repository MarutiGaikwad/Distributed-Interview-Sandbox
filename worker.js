const { Worker, Queue } = require("bullmq");
const IORedis = require("ioredis");
const { executeCodeSandbox } = require("./executor");
const { db } = require("./utils/db"); // Drizzle connection
const { codeSubmissions } = require("./utils/schema");

const connection = new IORedis(process.env.REDIS_URL || "redis://127.0.0.1:6379");

// Create execution queue
const executionQueue = new Queue("code-execution", { connection });

// Define Worker to process BullMQ jobs
const executionWorker = new Worker(
  "code-execution",
  async (job) => {
    const { submissionId, code, testCases, userAnswerId } = job.data;
    console.log(`[Worker] Executing job ${job.id} for submission ${submissionId}`);

    // Execute within sandbox
    const result = await executeCodeSandbox(code, testCases);

    // Write result down to PostgreSQL Drizzle Layer
    await db.insert(codeSubmissions).values({
      userAnswerId: userAnswerId,
      codeContent: code,
      language: "javascript",
      languageVersion: "20.x",
      runtimeMs: result.runtimeMs || 0,
      memoryKb: result.memoryKb || 0,
      status: result.status,
      errorMessage: result.errorMessage || null,
      testCasesPassed: result.testCasesPassed || 0,
      totalTestCases: result.totalTestCases || 0,
    });

    return result;
  },
  {
    connection,
    concurrency: 5 // Process up to 5 concurrent docker instances safely per node worker
  }
);

executionWorker.on("completed", (job) => {
  console.log(`[Worker] Job ${job.id} completed successfully.`);
});

executionWorker.on("failed", (job, err) => {
  console.error(`[Worker] Job ${job.id} failed:`, err);
});

module.exports = { executionQueue, executionWorker };
