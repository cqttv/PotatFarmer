import { API_URL, BEARER_TOKEN, BOT_PREFIX, USER_AGENT } from "../config.js";
import { errorMessage } from "../errors.js";
import { formatLogText, log } from "../logger.js";
import { Actions } from "../plans.js";

import { parseApiResponse, type ApiResponse } from "./response.js";

const REQUEST_TIMEOUT_MS = 10_000;

type FetchResponse = Awaited<ReturnType<typeof fetch>>;

export interface CommandResult {
  text: string | null;
  isError: boolean;
}

export class CommandError extends Error {
  readonly status: number;
  readonly responseText: string | null;

  constructor(
    message: string,
    status: number,
    responseText: string | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "CommandError";
    this.status = status;
    this.responseText = responseText;
  }
}

function postCommand(command: string): Promise<FetchResponse> {
  return fetch(API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${BEARER_TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": USER_AGENT,
    },
    body: JSON.stringify({ text: `${BOT_PREFIX}${command}` }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

async function readApiResponse(response: FetchResponse): Promise<ApiResponse> {
  try {
    return parseApiResponse(await response.json());
  } catch (cause) {
    throw new CommandError(
      `Unreadable API response (HTTP ${response.status}): ${errorMessage(cause)}`,
      response.status,
      null,
      { cause },
    );
  }
}

function toCommandResult({ data }: ApiResponse): CommandResult {
  const [first] = Array.isArray(data) ? data : [data];
  if (!first) return { text: null, isError: false };
  if (first.error !== undefined) return { text: first.error, isError: true };
  return { text: first.text ?? null, isError: false };
}

export async function sendCommand(command: string): Promise<CommandResult> {
  const startedAt = Date.now();
  log.debug("Sending command", { command });

  let response: FetchResponse;
  let data: ApiResponse;
  try {
    response = await postCommand(command);
    data = await readApiResponse(response);
  } catch (err) {
    log.error("Command request failed", err, {
      command,
      durationMs: Date.now() - startedAt,
    });
    throw err;
  }

  if (!response.ok || data.statusCode !== 200) {
    const responseText =
      data.errors?.map((error) => error.message).join("; ") ?? null;
    const error = new CommandError(
      responseText ?? `HTTP ${response.status}`,
      data.statusCode || response.status,
      responseText,
    );
    log.warn("Command was rejected", {
      command,
      httpStatus: response.status,
      apiStatus: data.statusCode,
      durationMs: Date.now() - startedAt,
      error: error.message,
    });
    throw error;
  }

  const result = toCommandResult(data);
  log.debug("Command completed", {
    command,
    durationMs: Date.now() - startedAt,
    isError: result.isError,
    response: formatLogText(result.text),
  });
  return result;
}

export async function fetchRank(): Promise<string | null> {
  try {
    const { text } = await sendCommand(Actions.RANK);
    return text;
  } catch (err) {
    log.warn("Unable to refresh rank", { error: errorMessage(err) });
    return null;
  }
}
