const { executeCodeSandbox, initializeContainerPool } = require("./executor");
const { searchTechnicalTruths } = require("./utils/ragService");
const Docker = require("dockerode");
const docker = new Docker();

async function runBenchmarks() {
  console.log("=========================================================");
  console.log(">>> STARTING SYSTEM PERFORMANCE BENCHMARKS <<<");
  console.log("=========================================================");

  // 1. Benchmark RAG Grounding Search & Caching
  console.log("\n[1/2] RUNNING RAG SEMANTIC CACHE BENCHMARKS...");
  const query = "Explain DBMS ACID transactions";

  // Simulate Cache Miss / Cold run
  const t0 = process.hrtime.bigint();
  await searchTechnicalTruths(query);
  const t1 = process.hrtime.bigint();
  const coldRagTime = Number(t1 - t0) / 1e6;
  console.log(`- Query: "${query}"`);
  console.log(`- Cold Execution (Cache Miss / Fallback Query): ${coldRagTime.toFixed(2)} ms`);

  // Simulate Cache Hit / Hot run
  const t2 = process.hrtime.bigint();
  await searchTechnicalTruths(query);
  const t3 = process.hrtime.bigint();
  const hotRagTime = Number(t3 - t2) / 1e6;
  console.log(`- Warm Execution (Cache Hit / Hot Match):      ${hotRagTime.toFixed(2)} ms`);
  console.log(`- Caching Performance Ratio:                  ${(coldRagTime / (hotRagTime || 1)).toFixed(1)}x speedup`);

  // 2. Benchmark Code Sandbox Runtimes (Cold vs Pre-warmed Pool)
  console.log("\n[2/2] RUNNING SANDBOX EXECUTION BENCHMARKS...");
  const code = "x => x * x";
  const tests = [{ input: [5], expected: 25 }];

  // Measure Cold Start (dynamic container creation and start)
  console.log("- Benchmarking Cold Start execution...");
  const t4 = process.hrtime.bigint();
  let coldResult;
  try {
    const container = await docker.createContainer({
      Image: "sandbox-runtime:latest",
      Cmd: ["node", "-e", "console.log(25)"],
      HostConfig: { Memory: 50 * 1024 * 1024 }
    });
    await container.start();
    await container.wait();
    await container.remove({ force: true });
    coldResult = "Success";
  } catch (err) {
    coldResult = `Error (${err.message})`;
  }
  const t5 = process.hrtime.bigint();
  const coldSandboxTime = Number(t5 - t4) / 1e6;
  console.log(`  * Cold Start Duration: ${coldSandboxTime.toFixed(2)} ms [Result: ${coldResult}]`);

  // Measure Pre-warmed Pool execution
  console.log("- Benchmarking Pre-warmed Pool execution...");
  // Attempt pool population (1 container for test)
  try {
    await initializeContainerPool(1);
  } catch (e) {
    console.log("  * Pool Initialization skipped/failed.");
  }
  
  const t6 = process.hrtime.bigint();
  const warmResultPayload = await executeCodeSandbox(code, tests);
  const t7 = process.hrtime.bigint();
  const warmSandboxTime = Number(t7 - t6) / 1e6;
  console.log(`  * Pre-Warmed Duration: ${warmSandboxTime.toFixed(2)} ms [Status: ${warmResultPayload.status}]`);
  console.log(`  * Sandbox Performance Gain:            ${(coldSandboxTime / (warmSandboxTime || 1)).toFixed(1)}x speedup`);

  console.log("\n=========================================================");
  console.log("BENCHMARK RUN COMPLETED");
  console.log("=========================================================");
  process.exit(0);
}

runBenchmarks().catch(err => {
  console.error("Benchmark failed with error:", err);
  process.exit(1);
});
