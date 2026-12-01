import {
  AI_API_KEY,
  API_PROVIDER,
  USER_AGENT,
  type AIProvider,
} from "../config.js";
import { formatLogText, log } from "../logger.js";

interface ChatCompletionResponse {
  choices?: { message?: { content?: string | null } }[];
}

interface ProviderConfig {
  endpoint: string;
  model: string;
}

const PROVIDERS: Record<AIProvider, ProviderConfig> = {
  openai: {
    endpoint: "https://api.openai.com/v1/chat/completions",
    model: "gpt-5-nano",
  },
  gemini: {
    endpoint:
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    model: "gemini-3.1-flash-lite",
  },
  deepseek: {
    endpoint: "https://api.deepseek.com/chat/completions",
    model: "deepseek-chat",
  },
};

// API_PROVIDER is validated against the supported providers at startup.
// eslint-disable-next-line security/detect-object-injection
const PROVIDER = PROVIDERS[API_PROVIDER];
const PROVIDER_LOG_FIELDS = { provider: API_PROVIDER, model: PROVIDER.model };
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_ANSWER_TOKENS = 100;

const SYSTEM_PROMPT =
  "Solve the math question. Return only the numeric answer, with no units, words, explanation, formatting, or punctuation other than a decimal point or leading minus sign.";

// eslint-disable-next-line security/detect-unsafe-regex
const NUMBER_ONLY = /^-?\d+(?:\.\d+)?$/;

function requestBody(question: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: PROVIDER.model,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: question },
    ],
  };

  if (API_PROVIDER === "openai") {
    body["service_tier"] = "flex";
    body["reasoning_effort"] = "minimal";
    body["store"] = false;
    body["max_completion_tokens"] = MAX_ANSWER_TOKENS;
  } else {
    body["max_tokens"] = MAX_ANSWER_TOKENS;
    body["stream"] = false;
  }

  return body;
}

export async function answerQuizQuestion(
  question: string,
  rejectedAnswers: readonly string[],
): Promise<string | null> {
  const exclusions =
    rejectedAnswers.length === 0
      ? ""
      : `\nThe following previous answers were rejected and must not be repeated: ${rejectedAnswers.join(", ")}.`;
  const startedAt = Date.now();
  log.debug("Requesting quiz answer", {
    ...PROVIDER_LOG_FIELDS,
    question: formatLogText(question),
    rejectedAnswers,
  });

  try {
    const response = await fetch(PROVIDER.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${AI_API_KEY}`,
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify(requestBody(`${question}${exclusions}`)),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const body = await response.text();
      log.warn("Quiz answer request was rejected", {
        ...PROVIDER_LOG_FIELDS,
        status: response.status,
        durationMs: Date.now() - startedAt,
        response: formatLogText(body, 500),
      });
      return null;
    }

    const data = (await response.json()) as ChatCompletionResponse;
    const answer = data.choices?.[0]?.message?.content?.trim();
    if (!answer || !NUMBER_ONLY.test(answer)) {
      log.warn("Provider returned an invalid quiz answer", {
        ...PROVIDER_LOG_FIELDS,
        durationMs: Date.now() - startedAt,
        answer: formatLogText(answer ?? null),
      });
      return null;
    }
    log.info("Quiz answer received", {
      ...PROVIDER_LOG_FIELDS,
      durationMs: Date.now() - startedAt,
      answer,
    });
    return answer;
  } catch (err) {
    log.error("Quiz answer request failed", err, {
      ...PROVIDER_LOG_FIELDS,
      durationMs: Date.now() - startedAt,
    });
    return null;
  }
}
