import { CommandError, sendCommand } from "../api/client.js";
import { COMMAND_DELAY } from "../config.js";
import {
  deleteQuizAnswer,
  getQuizAnswer,
  recordEvent,
  saveQuizAnswer,
} from "../db/index.js";
import { errorMessage } from "../errors.js";
import { formatLogText, log } from "../logger.js";
import { Actions } from "../plans.js";
import { sleep } from "../sleep.js";
import { playerInfo, refreshRank, setLastCommand } from "../stats/player.js";
import { recordQuizStats } from "../stats/recording.js";

import { answerQuizQuestion } from "./solver.js";

const QUIZ_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
// #quiz and its #a alias share the same five-second command cooldown.
const ANSWER_COOLDOWN_MS = Math.max(5_500, COMMAND_DELAY);
const NO_ANSWER_RETRY_DELAY_MS = 1_000;
const QUIZ_SUFFIX =
  /\s*\(You have five minutes to answer correctly, time starts now!\)\s*$/i;
const COOLDOWN =
  /✋⏰|next quiz is not available|quiz is not available|cooldown/i;
const CORRECT = /that'?s right|congratulations/i;
const INCORRECT = /incorrect answer/i;
const TERMINAL_FAILURE = /expired|failed to answer|five attempts/i;
const NO_RESULT = /didn'?t return any result/i;
let quizSequence = 0;

export type QuizResult = "completed" | "unavailable" | "failed";

export type AnswerVerdict =
  | "correct"
  | "incorrect"
  | "terminal"
  | "cooldown"
  | "missing"
  | "unrecognized";

type AnswerSource = "cache" | "ai";

type SubmissionOutcome =
  | "correct"
  | "incorrect"
  | "cooldown"
  | "failed"
  | "unrecognized";

interface Quiz {
  readonly id: string;
  readonly startedAt: number;
  readonly deadline: number;
  readonly question: string;
  readonly questionKey: string;
  readonly cachedAnswer: string | null;
  readonly balanceBefore: number;
  readonly rejectedAnswers: string[];
}

interface Submission {
  readonly answer: string;
  readonly source: AnswerSource;
  readonly attempt: number;
}

export function classifyAnswerResponse(text: string | null): AnswerVerdict {
  if (text === null) return "missing";
  if (CORRECT.test(text)) return "correct";
  if (INCORRECT.test(text)) return "incorrect";
  if (TERMINAL_FAILURE.test(text)) return "terminal";
  if (COOLDOWN.test(text)) return "cooldown";
  return "unrecognized";
}

function normalizeQuestion(question: string): string {
  return question.trim().replace(/\s+/g, " ").toLowerCase();
}

function failQuiz(): QuizResult {
  recordEvent({
    executedAt: new Date().toISOString(),
    command: Actions.QUIZ,
    category: "quiz_failure",
    delta: 0,
    balanceAfter: playerInfo.potatoes,
    responseText: "Quiz attempt failed",
  });
  recordQuizStats({ quizFailures: 1 });
  return "failed";
}

function isCooldown(error: unknown): boolean {
  return error instanceof Error && COOLDOWN.test(error.message);
}

function isMissingResultError(error: unknown): boolean {
  return (
    error instanceof CommandError &&
    error.status === 404 &&
    NO_RESULT.test(error.message)
  );
}

async function confirmQuizCompleted(quizId: string): Promise<boolean> {
  await sleep(ANSWER_COOLDOWN_MS);
  try {
    const result = await sendCommand(Actions.QUIZ);
    const completed = result.text !== null && COOLDOWN.test(result.text);
    log.info("Quiz completion check finished", {
      quizId,
      completed,
      response: formatLogText(result.text),
    });
    return completed;
  } catch (err) {
    const completed = isCooldown(err);
    log.info("Quiz completion check returned an error", {
      quizId,
      completed,
      error: errorMessage(err),
    });
    return completed;
  }
}

async function recordSuccess(quiz: Quiz, answer: string): Promise<void> {
  await refreshRank();
  const reward = Math.max(0, playerInfo.potatoes - quiz.balanceBefore);
  recordEvent({
    executedAt: new Date().toISOString(),
    command: `${Actions.ANSWER} ${answer}`,
    category: "quiz",
    delta: reward,
    balanceAfter: playerInfo.potatoes,
    responseText: `Correct quiz answer: ${answer}`,
  });
  saveQuizAnswer(quiz.questionKey, answer);
  recordQuizStats({ quizSuccesses: 1, quizReward: reward });
  log.info("Quiz completed successfully", {
    quizId: quiz.id,
    answer,
    reward,
    balanceBefore: quiz.balanceBefore,
    balanceAfter: playerInfo.potatoes,
  });
}

async function requestQuestion(
  quizId: string,
): Promise<{ question: string } | { result: QuizResult }> {
  let text: string | null;
  try {
    ({ text } = await sendCommand(Actions.QUIZ));
  } catch (err) {
    if (isCooldown(err)) {
      log.info("Quiz is on cooldown", { quizId });
      return { result: "unavailable" };
    }
    log.error("Unable to start quiz", err, { quizId });
    return { result: "failed" };
  }

  if (text === null || COOLDOWN.test(text)) {
    log.info("Quiz is unavailable", { quizId, response: formatLogText(text) });
    return { result: "unavailable" };
  }

  const question = text.replace(QUIZ_SUFFIX, "").trim();
  if (question === text.trim()) {
    log.warn("Unable to parse quiz question", {
      quizId,
      response: formatLogText(text, 500),
    });
    return { result: "failed" };
  }
  return { question };
}

async function proposeAnswer(
  quiz: Quiz,
  source: AnswerSource,
  answerAttempts: number,
): Promise<string | null> {
  let answer: string | null;
  if (source === "cache") {
    answer = quiz.cachedAnswer;
    recordQuizStats({ quizCacheHits: 1 });
    log.info("Using cached quiz answer", { quizId: quiz.id, answer });
  } else {
    recordQuizStats({ quizApiCalls: 1 });
    log.debug("Requesting answer from AI", {
      quizId: quiz.id,
      rejectedAnswers: quiz.rejectedAnswers,
      answerAttempts,
    });
    answer = await answerQuizQuestion(quiz.question, quiz.rejectedAnswers);
  }

  const alreadyRejected =
    answer !== null && quiz.rejectedAnswers.includes(answer);
  if (answer === null || alreadyRejected) {
    log.warn("No usable quiz answer was produced", {
      quizId: quiz.id,
      answer,
      alreadyRejected,
      rejectedAnswers: quiz.rejectedAnswers,
    });
    return null;
  }
  return answer;
}

async function submitAnswer(
  quiz: Quiz,
  { answer, attempt }: Submission,
): Promise<SubmissionOutcome> {
  const logFields = { quizId: quiz.id, answer, attempt };
  const succeed = async (): Promise<SubmissionOutcome> => {
    await recordSuccess(quiz, answer);
    return "correct";
  };
  const failTerminally = (error: string | null): SubmissionOutcome => {
    log.warn("Quiz ended with a terminal failure", { ...logFields, error });
    return "failed";
  };

  try {
    const { text, isError } = await sendCommand(`${Actions.ANSWER} ${answer}`);
    switch (classifyAnswerResponse(text)) {
      case "correct":
        return await succeed();
      case "incorrect":
        return "incorrect";
      case "terminal":
        return failTerminally(text);
      case "cooldown":
        return "cooldown";
      case "missing":
        // PotatBotat sends a correct-answer message directly to Twitch and
        // then may return no result to the REST caller. Verify the quiz is
        // closed before treating that ambiguous response as another attempt.
        if (await confirmQuizCompleted(quiz.id)) return await succeed();
        break;
      case "unrecognized":
        break;
    }
    log.warn("Quiz answer returned an unrecognized response", {
      ...logFields,
      response: formatLogText(text, 500),
      isError,
    });
    return "unrecognized";
  } catch (err) {
    if (isMissingResultError(err) && (await confirmQuizCompleted(quiz.id))) {
      return await succeed();
    }
    const message = errorMessage(err);
    if (INCORRECT.test(message)) return "incorrect";
    if (TERMINAL_FAILURE.test(message)) return failTerminally(message);
    log.error("Quiz answer submission failed", err, logFields);
    return "failed";
  }
}

function rejectAnswer(
  quiz: Quiz,
  { answer, source, attempt }: Submission,
): void {
  recordQuizStats({ quizIncorrectAnswers: 1 });
  quiz.rejectedAnswers.push(answer);
  if (source === "cache") deleteQuizAnswer(quiz.questionKey, answer);
  log.warn("Quiz answer was incorrect", {
    quizId: quiz.id,
    answer,
    attempt,
    source,
    cacheEntryDeleted: source === "cache",
    rejectedAnswers: quiz.rejectedAnswers,
  });
}

async function answerQuiz(quiz: Quiz): Promise<QuizResult> {
  let answerAttempts = 0;

  while (answerAttempts < MAX_ATTEMPTS) {
    if (Date.now() >= quiz.deadline) {
      log.warn("Quiz deadline reached before selecting an answer", {
        quizId: quiz.id,
        answerAttempts,
        durationMs: Date.now() - quiz.startedAt,
      });
      return failQuiz();
    }

    const source: AnswerSource =
      answerAttempts === 0 && quiz.cachedAnswer !== null ? "cache" : "ai";
    const answer = await proposeAnswer(quiz, source, answerAttempts);
    if (answer === null) {
      await sleep(NO_ANSWER_RETRY_DELAY_MS);
      continue;
    }
    if (Date.now() >= quiz.deadline) {
      log.warn("Quiz deadline reached before submitting answer", {
        quizId: quiz.id,
        answer,
        durationMs: Date.now() - quiz.startedAt,
      });
      return failQuiz();
    }

    setLastCommand(`${Actions.ANSWER} ${answer}`);
    answerAttempts += 1;
    recordQuizStats({ quizAnswerAttempts: 1 });
    const submission: Submission = { answer, source, attempt: answerAttempts };
    log.info("Submitting quiz answer", {
      quizId: quiz.id,
      ...submission,
      remainingMs: quiz.deadline - Date.now(),
    });

    switch (await submitAnswer(quiz, submission)) {
      case "correct":
        return "completed";
      case "failed":
        return failQuiz();
      case "incorrect":
        rejectAnswer(quiz, submission);
        await sleep(ANSWER_COOLDOWN_MS);
        break;
      case "cooldown":
        // A command cooldown does not consume one of PotatBotat's five quiz
        // attempts, so do not let it exhaust the local attempt budget either.
        answerAttempts -= 1;
        recordQuizStats({ quizAnswerAttempts: -1 });
        log.info("Quiz answer command is on cooldown; retrying", {
          quizId: quiz.id,
          answer,
          remainingMs: quiz.deadline - Date.now(),
        });
        await sleep(ANSWER_COOLDOWN_MS);
        break;
      case "unrecognized":
        break;
    }
  }

  log.warn("Quiz exhausted all answer attempts", {
    quizId: quiz.id,
    answerAttempts,
    rejectedAnswers: quiz.rejectedAnswers,
    durationMs: Date.now() - quiz.startedAt,
  });
  return failQuiz();
}

export async function runQuizPlan(): Promise<QuizResult> {
  const quizId = `${Date.now().toString(36)}-${++quizSequence}`;
  const startedAt = Date.now();
  log.info("Starting quiz", { quizId });

  const started = await requestQuestion(quizId);
  if ("result" in started) return started.result;

  setLastCommand(Actions.QUIZ);
  recordQuizStats({ quizAttempts: 1 });

  const { question } = started;
  const questionKey = normalizeQuestion(question);
  const quiz: Quiz = {
    id: quizId,
    startedAt,
    deadline: Date.now() + QUIZ_TIMEOUT_MS,
    question,
    questionKey,
    cachedAnswer: getQuizAnswer(questionKey),
    balanceBefore: playerInfo.potatoes,
    rejectedAnswers: [],
  };
  log.info("Quiz question parsed", {
    quizId,
    question: formatLogText(question, 500),
    questionKey,
    cacheHit: quiz.cachedAnswer !== null,
    balanceBefore: quiz.balanceBefore,
    timeoutMs: QUIZ_TIMEOUT_MS,
  });

  await sleep(ANSWER_COOLDOWN_MS);
  return answerQuiz(quiz);
}
