import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate as nextEventLoopTurn } from "node:timers/promises";

import {
  closeDb,
  getEvents,
  getQuizAnswer,
  initDb,
  saveQuizAnswer,
  ZERO_STATS,
} from "../src/db/index.js";
import { Rank } from "../src/plans.js";
import {
  classifyAnswerResponse,
  runQuizPlan,
  type QuizResult,
} from "../src/quiz/runner.js";
import { playerInfo } from "../src/stats/player.js";
import { sessionTotals } from "../src/stats/recording.js";

type FetchResponse = Awaited<ReturnType<typeof fetch>>;

const originalFetch = globalThis.fetch;
const AI_ENDPOINT = "https://api.openai.com/v1/chat/completions";
const QUIZ_PROMPT =
  "What is 2 + 2? (You have five minutes to answer correctly, time starts now!)";
const QUIZ_CLOSED = "✋⏰ Your next quiz is not available yet";

function ok(text?: string): FetchResponse {
  return {
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        statusCode: 200,
        data: text === undefined ? [] : { text },
      }),
  } as FetchResponse;
}

function rejected(status: number, message: string): FetchResponse {
  return {
    ok: false,
    status,
    json: () =>
      Promise.resolve({
        statusCode: status,
        data: [],
        errors: [{ message }],
      }),
  } as FetchResponse;
}

function rank(potatoes: number): FetchResponse {
  return ok(
    `farmer has ${potatoes} potatoes ● Prestige: 0 ● Farm: Greenhouse ● Ranked #1/10 for most potatoes!`,
  );
}

interface Script {
  commands: string[];
  aiRequests: number;
}

function scriptFetch(
  potatResponses: FetchResponse[],
  aiAnswers: string[],
): Script {
  const script: Script = { commands: [], aiRequests: 0 };
  globalThis.fetch = (url, init): ReturnType<typeof fetch> => {
    if (url === AI_ENDPOINT) {
      script.aiRequests += 1;
      const content = aiAnswers.shift();
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ choices: [{ message: { content } }] }),
      } as FetchResponse);
    }
    const { text } = JSON.parse(init?.body as string) as { text: string };
    script.commands.push(text);
    const response = potatResponses.shift();
    assert.ok(response, `unexpected command ${text}`);
    return Promise.resolve(response);
  };
  return script;
}

function startQuizTest(t: TestContext): void {
  initDb(":memory:");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => {
    globalThis.fetch = originalFetch;
    closeDb();
  });
  Object.assign(sessionTotals, ZERO_STATS);
  Object.assign(playerInfo, {
    potatoes: 100,
    rank: Rank.Greenhouse,
    prestige: 0,
    lastCommand: null,
  });
}

async function runQuizSkippingDelays(t: TestContext): Promise<QuizResult> {
  let result: QuizResult | undefined;
  const pending = runQuizPlan().then((value) => {
    result = value;
  });
  while (result === undefined) {
    t.mock.timers.tick(60_000);
    await nextEventLoopTurn();
  }
  await pending;
  return result;
}

function recordedEvents(): { command: string; category: string }[] {
  return getEvents("2026-01-01T00:00:00.000Z", "2100-01-01T00:00:00.000Z").map(
    ({ command, category }) => ({ command, category }),
  );
}

test("answer responses are classified by PotatBotat's wording", () => {
  const cases = [
    [null, "missing"],
    ["That's right! You earned 250 potatoes", "correct"],
    ["Congratulations, thats right", "correct"],
    ["Incorrect answer, 3 attempts left", "incorrect"],
    ["The quiz expired", "terminal"],
    ["You failed to answer in five attempts", "terminal"],
    ["✋⏰ slow down", "cooldown"],
    ["Command is on cooldown", "cooldown"],
    ["", "unrecognized"],
    ["something else entirely", "unrecognized"],
  ] as const;

  for (const [text, verdict] of cases) {
    assert.equal(classifyAnswerResponse(text), verdict, String(text));
  }
});

test("an incorrect answer outranks terminal and cooldown wording", () => {
  assert.equal(
    classifyAnswerResponse("Incorrect answer, the quiz expired"),
    "incorrect",
  );
  assert.equal(
    classifyAnswerResponse("Quiz expired, next quiz is not available"),
    "terminal",
  );
});

test("quiz plan reports unavailable when the quiz is on cooldown", async (t) => {
  startQuizTest(t);

  scriptFetch([ok(QUIZ_CLOSED)], []);
  assert.equal(await runQuizPlan(), "unavailable");

  scriptFetch([ok()], []);
  assert.equal(await runQuizPlan(), "unavailable");

  scriptFetch([rejected(400, "quiz is not available")], []);
  assert.equal(await runQuizPlan(), "unavailable");

  assert.deepEqual(sessionTotals, ZERO_STATS);
});

test("quiz plan fails without recording when the quiz cannot be started", async (t) => {
  startQuizTest(t);

  scriptFetch([ok("What is 2 + 2?")], []);
  assert.equal(await runQuizPlan(), "failed");

  globalThis.fetch = (): ReturnType<typeof fetch> =>
    Promise.reject(new Error("network unavailable"));
  assert.equal(await runQuizPlan(), "failed");

  assert.deepEqual(sessionTotals, ZERO_STATS);
  assert.deepEqual(recordedEvents(), []);
  assert.equal(playerInfo.lastCommand, null);
});

test("a correct AI answer is rewarded, recorded, and cached", async (t) => {
  startQuizTest(t);
  const script = scriptFetch(
    [ok(QUIZ_PROMPT), ok("That's right! 🥔"), rank(350)],
    ["4"],
  );

  assert.equal(await runQuizSkippingDelays(t), "completed");

  assert.deepEqual(script.commands, ["#quiz", "#a 4", "#rank"]);
  assert.equal(getQuizAnswer("what is 2 + 2?"), "4");
  assert.equal(playerInfo.potatoes, 350);
  assert.equal(playerInfo.lastCommand, "#a 4");
  assert.deepEqual(recordedEvents(), [{ command: "a 4", category: "quiz" }]);
  assert.deepEqual(sessionTotals, {
    ...ZERO_STATS,
    quizAttempts: 1,
    quizApiCalls: 1,
    quizAnswerAttempts: 1,
    quizSuccesses: 1,
    quizReward: 250,
  });
});

test("a wrong cached answer is evicted and a cooldown does not spend an attempt", async (t) => {
  startQuizTest(t);
  saveQuizAnswer("what is 2 + 2?", "5");
  const script = scriptFetch(
    [
      ok(QUIZ_PROMPT),
      ok("Incorrect answer, try again"),
      ok("Command is on cooldown"),
      ok(),
      ok(QUIZ_CLOSED),
      rank(100),
    ],
    ["5", "4", "4"],
  );

  assert.equal(await runQuizSkippingDelays(t), "completed");

  assert.deepEqual(script.commands, [
    "#quiz",
    "#a 5",
    "#a 4",
    "#a 4",
    "#quiz",
    "#rank",
  ]);
  assert.equal(script.aiRequests, 3);
  assert.equal(getQuizAnswer("what is 2 + 2?"), "4");
  assert.deepEqual(sessionTotals, {
    ...ZERO_STATS,
    quizAttempts: 1,
    quizCacheHits: 1,
    quizApiCalls: 3,
    quizAnswerAttempts: 2,
    quizIncorrectAnswers: 1,
    quizSuccesses: 1,
  });
});

test("a 404 without a result counts as correct once the quiz is closed", async (t) => {
  startQuizTest(t);
  const script = scriptFetch(
    [
      ok(QUIZ_PROMPT),
      rejected(404, "Command didn't return any result"),
      rejected(400, QUIZ_CLOSED),
      rank(100),
    ],
    ["4"],
  );

  assert.equal(await runQuizSkippingDelays(t), "completed");
  assert.deepEqual(script.commands, ["#quiz", "#a 4", "#quiz", "#rank"]);
  assert.equal(sessionTotals.quizSuccesses, 1);
});

test("terminal and unexpected rejections fail the quiz and record the failure", async (t) => {
  startQuizTest(t);

  scriptFetch([ok(QUIZ_PROMPT), ok("The quiz expired")], ["4"]);
  assert.equal(await runQuizSkippingDelays(t), "failed");

  scriptFetch([ok(QUIZ_PROMPT), rejected(500, "internal error")], ["4"]);
  assert.equal(await runQuizSkippingDelays(t), "failed");

  assert.equal(getQuizAnswer("what is 2 + 2?"), null);
  assert.equal(sessionTotals.quizFailures, 2);
  assert.deepEqual(recordedEvents(), [
    { command: "quiz", category: "quiz_failure" },
    { command: "quiz", category: "quiz_failure" },
  ]);
});

test("the quiz fails after five incorrect answers", async (t) => {
  startQuizTest(t);
  const answers = ["1", "2", "3", "5", "6"];
  const script = scriptFetch(
    [ok(QUIZ_PROMPT), ...answers.map(() => ok("Incorrect answer"))],
    [...answers],
  );

  assert.equal(await runQuizSkippingDelays(t), "failed");
  assert.deepEqual(script.commands, [
    "#quiz",
    ...answers.map((answer) => `#a ${answer}`),
  ]);
  assert.equal(sessionTotals.quizIncorrectAnswers, 5);
  assert.equal(sessionTotals.quizFailures, 1);
});
