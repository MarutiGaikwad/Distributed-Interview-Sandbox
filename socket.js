const { Server } = require("socket.io");
const { createAdapter } = require("@socket.io/redis-adapter");
const IORedis = require("ioredis");
const speech = require("@google-cloud/speech");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const { retrieveActiveSession } = require("./redisState");

const speechClient = new speech.SpeechClient();
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// Setup Redis Pub/Sub Clients for Horizontal Scalability (Socket.io Adapter)
const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6379";
const pubClient = new IORedis(redisUrl);
const subClient = pubClient.duplicate();

pubClient.on("error", (err) => console.error("[Redis PubClient Error]", err));
subClient.on("error", (err) => console.error("[Redis SubClient Error]", err));

function initializeWebSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: process.env.ALLOWED_ORIGINS?.split(",") || "*",
      methods: ["GET", "POST"]
    }
  });

  // Attach Redis Adapter to allow socket scaling across multiple dynos/servers
  io.adapter(createAdapter(pubClient, subClient));
  console.log("[WS Server] Socket.io Redis Adapter successfully connected.");

  io.on("connection", (socket) => {
    console.log(`[WS Connection] Client connected: ${socket.id}`);
    
    let recognizeStream = null;
    let interviewContext = null;
    let geminiChat = null;

    // 1. Initialize Interview Session
    socket.on("start-interview", async (data) => {
      try {
        const { jobRole, experienceLevel, resumeText } = data;
        interviewContext = { jobRole, experienceLevel, resumeText };

        const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
        geminiChat = model.startChat({
          history: [],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 1024,
          }
        });

        socket.emit("interview-ready", { status: "initialized" });
      } catch (err) {
        socket.emit("error", { message: "Failed to initialize chat context" });
      }
    });

    // 2. Resume Stateful Session (Heartbeat reconnection recovery)
    socket.on("resume-session", async (data) => {
      const { interviewId } = data;
      try {
        const sessionState = await retrieveActiveSession(interviewId);
        if (!sessionState) {
          socket.emit("error", { message: "Active session not found" });
          return;
        }

        interviewContext = { id: interviewId };

        // Reconstruct the Gemini chat session with the historical message log
        const formattedHistory = sessionState.conversation.map(turn => ({
          role: turn.role === "model" ? "model" : "user",
          parts: [{ text: turn.text }]
        }));

        const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
        geminiChat = model.startChat({
          history: formattedHistory,
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 1024,
          }
        });

        socket.emit("session-restored", {
          status: "restored",
          currentQuestionIndex: sessionState.currentQuestionIndex,
          conversation: sessionState.conversation
        });

        console.log(`[WS Session Restored] Restored session ${interviewId} for socket ${socket.id}`);
      } catch (err) {
        console.error("[WS Resume Error]", err);
        socket.emit("error", { message: "Failed to resume session" });
      }
    });

    // 3. Stream Ingest: Receive Binary Audio Chunks
    socket.on("audio-chunk", (chunk) => {
      if (!recognizeStream) {
        // Initialize Speech-to-Text streaming configuration
        recognizeStream = speechClient
          .streamingRecognize({
            config: {
              encoding: "WEBM_OPUS",
              sampleRateHertz: 48000,
              languageCode: "en-US",
            },
            interimResults: false,
          })
          .on("error", (err) => {
            console.error(`[STT Error]`, err);
            socket.emit("error", { message: "Speech processing pipeline failed" });
            recognizeStream = null;
          })
          .on("data", async (data) => {
            const transcript = data.results[0]?.alternatives[0]?.transcript;
            if (transcript) {
              socket.emit("transcription-stream", { text: transcript });
              await handleLLMGeneration(transcript);
            }
          });
      }

      // Write binary chunk into the pipeline non-blockingly
      if (recognizeStream.writable) {
        recognizeStream.write(chunk);
      }
    });

    // 4. Streaming LLM Text Generation
    async function handleLLMGeneration(userText) {
      if (!geminiChat) return;
      try {
        const result = await geminiChat.sendMessageStream(userText);
        
        for await (const chunk of result.stream) {
          const chunkText = chunk.text();
          socket.emit("llm-reply-chunk", { text: chunkText });
        }
      } catch (err) {
        console.error("[LLM Streaming Error]", err);
        socket.emit("error", { message: "LLM generation failed" });
      }
    }

    // 5. Terminate Stream on Command
    socket.on("stop-audio-stream", () => {
      if (recognizeStream) {
        recognizeStream.end();
        recognizeStream = null;
      }
    });

    // 6. Cleanup
    socket.on("disconnect", () => {
      console.log(`[WS Disconnect] Client disconnected: ${socket.id}`);
      if (recognizeStream) {
        recognizeStream.end();
      }
    });
  });

  return io;
}

module.exports = { initializeWebSocketServer };
