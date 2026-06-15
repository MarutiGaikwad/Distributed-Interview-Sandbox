const { appendSessionMessage, retrieveActiveSession } = require("./redisState");
const { searchTechnicalTruths } = require("./utils/ragService");

async function runTests() {
  console.log("=========================================================");
  console.log("RUNNING INTEGRATION TEST SUITE (NO DOCKER REQUIREMENT)");
  console.log("=========================================================\n");

  let passed = 0;
  let failed = 0;

  // Test 1: Redis State Caching
  try {
    console.log("[Test 1] Testing Redis state caching...");
    const sessionId = "test-session-uuid-12345";
    const turn = { role: "user", text: "Explain processes vs threads", timestamp: new Date().toISOString() };
    
    await appendSessionMessage(sessionId, turn);
    console.log("  * Appended message successfully.");

    const session = await retrieveActiveSession(sessionId);
    if (session && session.conversation.length === 1 && session.conversation[0].text === turn.text) {
      console.log("  * Retrieved message successfully. (PASS)");
      passed++;
    } else {
      console.error("  * Session state does not match appended values. (FAIL)");
      failed++;
    }
  } catch (err) {
    console.error("  * Cache test encountered error:", err.message);
    failed++;
  }

  // Test 2: RAG Grounding Fallback Search
  try {
    console.log("\n[Test 2] Testing RAG Grounding keyword fallback search...");
    const result = await searchTechnicalTruths("What are ACID properties in database transactions?");
    if (result && result.includes("Atomicity") && result.includes("Consistency")) {
      console.log("  * Grounding keyword search matched ACID definitions. (PASS)");
      passed++;
    } else {
      console.error("  * RAG search did not match correct technical terms. (FAIL)");
      failed++;
    }
  } catch (err) {
    console.error("  * RAG test encountered error:", err.message);
    failed++;
  }

  console.log("\n=========================================================");
  console.log(`TEST COMPLETED: ${passed} Passed, ${failed} Failed.`);
  console.log("=========================================================");
  process.exit(0);
}

runTests().catch(err => {
  console.error("Test runner crashed:", err);
  process.exit(1);
});
