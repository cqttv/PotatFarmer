const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
const AI_PROVIDERS = ["openai", "gemini", "deepseek"] as const;
const MIN_COMMAND_DELAY_MS = 5_000;

export type LogLevel = (typeof LOG_LEVELS)[number];
export type AIProvider = (typeof AI_PROVIDERS)[number];

export const BEARER_TOKEN = requireEnv(
  "BEARER_TOKEN",
  process.env["BEARER_TOKEN"],
);
export const API_URL =
  process.env["API_URL"] ?? "https://api.potat.app/execute";
export const BOT_PREFIX = process.env["BOT_PREFIX"] ?? "#";
export const USER_AGENT = "PotatFarmer - https://github.com/cqttv/PotatFarmer";
export const WEB_DASHBOARD_ENABLED = isEnabled(
  process.env["WEB_DASHBOARD_ENABLED"],
);
export const CONSOLE_STATS_ENABLED = isEnabled(
  process.env["CONSOLE_STATS_ENABLED"],
);
export const WEB_PORT = parseEnvNumber(process.env["WEB_PORT"], 3000);
export const COMMAND_DELAY = Math.max(
  MIN_COMMAND_DELAY_MS,
  parseEnvNumber(process.env["COMMAND_DELAY"], MIN_COMMAND_DELAY_MS),
);
export const STATUS_INTERVAL = parseEnvNumber(
  process.env["STATUS_INTERVAL"] ?? process.env["PLAN_DELAY"],
  30_000,
);
export const QUIZ_ENABLED = isEnabled(process.env["QUIZ_ENABLED"]);
export const AI_API_KEY = process.env["AI_API_KEY"]?.trim() ?? "";
export const API_PROVIDER = parseEnvChoice(
  "API_PROVIDER",
  process.env["API_PROVIDER"],
  AI_PROVIDERS,
  "openai",
);
export const CAN_RUN_QUIZZES = QUIZ_ENABLED && AI_API_KEY !== "";
export const LOG_LEVEL = parseEnvChoice(
  "LOG_LEVEL",
  process.env["LOG_LEVEL"],
  LOG_LEVELS,
  "debug",
);
export const LOG_FILE =
  process.env["LOG_FILE"]?.trim() ?? "logs/potatfarmer.log";
export const FILE_LOGGING_ENABLED = isEnabled(
  process.env["FILE_LOGGING_ENABLED"],
);

function requireEnv(name: string, raw: string | undefined): string {
  if (raw === undefined) throw new Error(`Missing ${name} env var`);
  return raw;
}

function isEnabled(raw: string | undefined): boolean {
  return raw !== "false";
}

function parseEnvChoice<Choice extends string>(
  name: string,
  raw: string | undefined,
  choices: readonly Choice[],
  defaultChoice: Choice,
): Choice {
  const normalized = raw?.trim().toLowerCase() ?? defaultChoice;
  const choice = choices.find((candidate) => candidate === normalized);
  if (choice !== undefined) return choice;

  const expected = new Intl.ListFormat("en", { type: "disjunction" }).format(
    choices,
  );
  throw new Error(
    `Unsupported ${name} ${JSON.stringify(raw)}; expected ${expected}`,
  );
}

function parseEnvNumber(raw: string | undefined, defaultValue: number): number {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") return defaultValue;

  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultValue;
}
