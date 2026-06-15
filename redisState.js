const IORedis = require("ioredis");
const { db } = require("./utils/db");
const { interviews, userAnswers } = require("./utils/schema");
const { eq } = require("drizzle-orm");

const redis = new IORedis(process.env.REDIS_URL || "redis://127.0.0.1:6379");

/**
 * Updates the active conversation history inside a Redis Hash.
 * @param {string} interviewId 
 * @param {object} turn - { role: 'user'|'model', text: string, timestamp: string }
 */
async function appendSessionMessage(interviewId, turn) {
  const key = `interview:session:${interviewId}`;
  
  // Retrieve the existing history or initialize a new array
  const currentHistoryRaw = await redis.hget(key, "conversation");
  const history = currentHistoryRaw ? JSON.parse(currentHistoryRaw) : [];
  
  history.push(turn);
  
  // Write the updated history with an expiry of 2 hours
  await redis.hset(key, "conversation", JSON.stringify(history));
  await redis.expire(key, 7200); // 2-hour TTL
}

/**
 * Retrieves the complete active session state.
 * @param {string} interviewId 
 */
async function getSessionState(interviewId) {
  const key = `interview:session:${interviewId}`;
  const data = await redis.hgetall(key);
  if (!data || Object.keys(data).length === 0) return null;
  
  return {
    conversation: data.conversation ? JSON.parse(data.conversation) : [],
    currentQuestionIndex: parseInt(data.currentQuestionIndex || "0", 10),
    scores: data.scores ? JSON.parse(data.scores) : []
  };
}

/**
 * Retrieves the active session state explicitly for reconnection restoration.
 * @param {string} interviewId 
 */
async function retrieveActiveSession(interviewId) {
  return getSessionState(interviewId);
}

/**
 * Flush cached session data to PostgreSQL in a single database transaction.
 * @param {number} dbInterviewId - The Primary Key ID in Postgres
 * @param {string} uuidMockId - The Session UUID
 */
async function persistInterviewSessionToDb(dbInterviewId, uuidMockId) {
  const session = await getSessionState(uuidMockId);
  if (!session) throw new Error("No active interview session found in cache");

  // Perform transactional write to SQL
  await db.transaction(async (tx) => {
    // 1. Bulk insert evaluations and answers
    for (const scoreObj of session.scores) {
      await tx.insert(userAnswers).values({
        interviewId: dbInterviewId,
        questionId: scoreObj.questionId,
        userResponse: scoreObj.userResponse,
        communicationScore: scoreObj.communicationScore,
        technicalDepthScore: scoreObj.technicalDepthScore,
        problemSolvingScore: scoreObj.problemSolvingScore,
        feedback: scoreObj.feedback,
        improvementSuggestions: scoreObj.improvementSuggestions || []
      });
    }

    // 2. Update parent interview state
    const averageScore = Math.round(
      session.scores.reduce((acc, curr) => acc + (curr.communicationScore + curr.technicalDepthScore + curr.problemSolvingScore) / 3, 0) / session.scores.length * 10
    );

    await tx.update(interviews)
      .set({
        status: "completed",
        overallScore: averageScore,
        completedAt: new Date()
      })
      .where(eq(interviews.id, dbInterviewId));
  });

  // 3. Clear Redis state after successful transaction write
  const key = `interview:session:${uuidMockId}`;
  await redis.del(key);
}

module.exports = {
  appendSessionMessage,
  getSessionState,
  retrieveActiveSession,
  persistInterviewSessionToDb
};
