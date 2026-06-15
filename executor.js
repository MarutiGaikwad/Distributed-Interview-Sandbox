const Docker = require("dockerode");
const docker = new Docker(); // Connects via local unix socket or tcp

const pool = [];
const POOL_LIMIT = 3;
let initializing = false;

/**
 * Creates and starts a secure, unprivileged sandbox container in idle standby mode.
 */
async function createPreWarmedContainer() {
  const container = await docker.createContainer({
    Image: "sandbox-runtime:latest",
    Cmd: ["node", "-e", "setInterval(() => {}, 1000)"], // Keeps container active and idle
    NetworkDisabled: true, // Network isolation
    HostConfig: {
      Memory: 50 * 1024 * 1024, // 50MB RAM limit
      CpuQuota: 50000,          // 50% CPU allocation
      CpuPeriod: 100000,
      AutoRemove: false
    }
  });

  await container.start();
  return container;
}

/**
 * Bootstraps the pre-warmed pool up to the limit.
 */
async function initializeContainerPool(size = POOL_LIMIT) {
  if (initializing) return;
  initializing = true;
  console.log(`[Sandbox Pool] Initializing pool to size: ${size}`);
  while (pool.length < size) {
    try {
      const container = await createPreWarmedContainer();
      pool.push(container);
    } catch (err) {
      console.error("[Sandbox Pool] Failed to create pre-warmed container:", err.message);
      break;
    }
  }
  initializing = false;
  console.log(`[Sandbox Pool] Pool successfully populated with ${pool.length} containers.`);
}

/**
 * Asynchronously replenishes the container pool in the background.
 */
function refillPool() {
  initializeContainerPool(POOL_LIMIT).catch(err => 
    console.error("[Sandbox Pool] Background refill failed:", err)
  );
}

/**
 * Retrieves an active container from the pool, refilling in the background.
 */
async function getContainerFromPool() {
  if (pool.length === 0) {
    console.warn("[Sandbox Pool] Pool exhausted. Spawning container dynamically...");
    return await createPreWarmedContainer();
  }
  const container = pool.shift();
  refillPool(); // Trigger async replenishment
  return container;
}

/**
 * Asynchronously stops and removes a used container.
 */
function destroyContainerAsync(container) {
  if (!container) return;
  container.kill()
    .then(() => container.remove({ force: true }))
    .catch(() => {});
}

/**
 * Executes user code inside a pre-warmed, resource-constrained container.
 * @param {string} code - The user submitted JS code.
 * @param {Array<object>} testCases - Array of { input, expected }
 * @returns {Promise<object>} Results of the execution
 */
async function executeCodeSandbox(code, testCases) {
  const wrappedCode = `
    const testCases = ${JSON.stringify(testCases)};
    const userFn = ${code};
    
    let passed = 0;
    const results = [];
    
    for (let i = 0; i < testCases.length; i++) {
      const { input, expected } = testCases[i];
      try {
        const out = userFn(...input);
        const match = JSON.stringify(out) === JSON.stringify(expected);
        if (match) passed++;
        results.push({ input, expected, output: out, passed: match });
      } catch (err) {
        results.push({ input, expected, error: err.message, passed: false });
      }
    }
    console.log(JSON.stringify({ passed, total: testCases.length, results }));
  `;

  const base64Code = Buffer.from(wrappedCode).toString("base64");
  
  let container = null;
  let execInstance = null;
  let startTime;

  try {
    // Acquire a pre-warmed container immediately (sub-ms lookup)
    container = await getContainerFromPool();
    
    startTime = process.hrtime.bigint();

    // Create execution payload inside the container
    execInstance = await container.exec({
      Cmd: ["node", "-e", `eval(Buffer.from("${base64Code}", "base64").toString("utf-8"))`],
      AttachStdout: true,
      AttachStderr: true,
      Tty: true // Enables raw output parsing, bypassing demux protocol headers
    });

    const stream = await execInstance.start();

    // Collect stream output
    const outputPromise = new Promise((resolve, reject) => {
      let output = "";
      stream.on("data", (chunk) => {
        output += chunk.toString("utf-8");
      });
      stream.on("end", () => resolve(output));
      stream.on("error", (err) => reject(err));
    });

    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error("Time Limit Exceeded (TLE)")), 3000)
    );

    // Race execution against 3s timeout
    const logs = await Promise.race([outputPromise, timeoutPromise]);
    
    const endTime = process.hrtime.bigint();
    const runtimeMs = Number(endTime - startTime) / 1e6;

    // Fetch memory stats
    let memoryBytesUsed = 0;
    try {
      const stats = await container.stats({ stream: false });
      memoryBytesUsed = stats.memory_stats?.max_usage || stats.memory_stats?.usage || 0;
    } catch (statsErr) {}

    // Destroy used container asynchronously
    destroyContainerAsync(container);
    container = null; // Prevent finally block cleanup double-triggering

    const jsonStart = logs.indexOf('{"passed"');
    if (jsonStart === -1) {
      return { 
        status: "runtime_error", 
        error: logs || "Execution failed without output.",
        runtimeMs,
        memoryBytesUsed
      };
    }

    const executionData = JSON.parse(logs.substring(jsonStart).trim());
    return {
      status: executionData.passed === executionData.total ? "accepted" : "wrong_answer",
      runtimeMs,
      memoryBytesUsed,
      testCasesPassed: executionData.passed,
      totalTestCases: executionData.total,
      results: executionData.results
    };

  } catch (err) {
    const endTime = startTime ? process.hrtime.bigint() : 0;
    const runtimeMs = startTime ? Number(endTime - startTime) / 1e6 : 0;
    let memoryBytesUsed = 0;

    if (container) {
      try {
        const stats = await container.stats({ stream: false });
        memoryBytesUsed = stats.memory_stats?.max_usage || stats.memory_stats?.usage || 0;
      } catch (statsErr) {}
      
      destroyContainerAsync(container);
    }

    return {
      status: err.message.includes("Time Limit Exceeded") ? "time_limit_exceeded" : "compilation_error",
      errorMessage: err.message,
      runtimeMs,
      memoryBytesUsed
    };
  }
}

module.exports = { 
  executeCodeSandbox,
  initializeContainerPool
};
