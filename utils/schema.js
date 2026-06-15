const { pgTable, serial, text, varchar, integer, timestamp, pgEnum, jsonb } = require("drizzle-orm/pg-core");
const { relations } = require("drizzle-orm");

// Enums for state enforcement
const interviewStatusEnum = pgEnum("interview_status", ["pending", "in_progress", "completed"]);
const questionTypeEnum = pgEnum("question_type", ["behavioral", "technical", "coding"]);
const submissionStatusEnum = pgEnum("submission_status", [
  "accepted",
  "wrong_answer",
  "time_limit_exceeded",
  "memory_limit_exceeded",
  "runtime_error",
  "compilation_error"
]);

// 1. Users Table
const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// 2. Interviews Table (Multi-round state holder)
const interviews = pgTable("interviews", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  jobRole: varchar("job_role", { length: 255 }).notNull(),
  experienceLevel: varchar("experience_level", { length: 100 }).notNull(),
  resumeText: text("resume_text"),
  overallScore: integer("overall_score"),
  status: interviewStatusEnum("status").default("pending").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
});

// 3. Stateful Questions Table
const questions = pgTable("questions", {
  id: serial("id").primaryKey(),
  interviewId: integer("interview_id").references(() => interviews.id, { onDelete: "cascade" }).notNull(),
  text: text("text").notNull(),
  type: questionTypeEnum("type").notNull(),
  sortOrder: integer("sort_order").notNull(),
  suggestedAnswer: text("suggested_answer"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 4. User Answers & Evaluation Table
const userAnswers = pgTable("user_answers", {
  id: serial("id").primaryKey(),
  interviewId: integer("interview_id").references(() => interviews.id, { onDelete: "cascade" }).notNull(),
  questionId: integer("question_id").references(() => questions.id, { onDelete: "cascade" }).notNull(),
  userResponse: text("user_response").notNull(),
  
  communicationScore: integer("communication_score"),
  technicalDepthScore: integer("technical_depth_score"),
  problemSolvingScore: integer("problem_solving_score"),
  
  feedback: text("feedback"),
  improvementSuggestions: jsonb("improvement_suggestions"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 5. Code Submission Metadata
const codeSubmissions = pgTable("code_submissions", {
  id: serial("id").primaryKey(),
  userAnswerId: integer("user_answer_id").references(() => userAnswers.id, { onDelete: "cascade" }).notNull(),
  codeContent: text("code_content").notNull(),
  language: varchar("language", { length: 50 }).notNull(),
  languageVersion: varchar("language_version", { length: 50 }).notNull(),
  runtimeMs: integer("runtime_ms"),
  memoryKb: integer("memory_kb"),
  status: submissionStatusEnum("status").notNull(),
  errorMessage: text("error_message"),
  testCasesPassed: integer("test_cases_passed"),
  totalTestCases: integer("total_test_cases"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Relations Setup
const usersRelations = relations(users, ({ many }) => ({
  interviews: many(interviews),
}));

const interviewsRelations = relations(interviews, ({ one, many }) => ({
  user: one(users, {
    fields: [interviews.userId],
    references: [users.id],
  }),
  questions: many(questions),
  userAnswers: many(userAnswers),
}));

const questionsRelations = relations(questions, ({ one, many }) => ({
  interview: one(interviews, {
    fields: [questions.interviewId],
    references: [interviews.id],
  }),
  userAnswers: many(userAnswers),
}));

const userAnswersRelations = relations(userAnswers, ({ one, many }) => ({
  interview: one(interviews, {
    fields: [userAnswers.interviewId],
    references: [interviews.id],
  }),
  question: one(questions, {
    fields: [userAnswers.questionId],
    references: [questions.id],
  }),
  codeSubmissions: many(codeSubmissions),
}));

const codeSubmissionsRelations = relations(codeSubmissions, ({ one }) => ({
  userAnswer: one(userAnswers, {
    fields: [codeSubmissions.userAnswerId],
    references: [userAnswers.id],
  }),
}));

module.exports = {
  interviewStatusEnum,
  questionTypeEnum,
  submissionStatusEnum,
  users,
  interviews,
  questions,
  userAnswers,
  codeSubmissions,
  usersRelations,
  interviewsRelations,
  questionsRelations,
  userAnswersRelations,
  codeSubmissionsRelations
};
