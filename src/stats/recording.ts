import {
  addToStats,
  record,
  recordEvent,
  type StatsRow,
  ZERO_STATS,
} from "../db/index.js";
import { log } from "../logger.js";
import { Actions } from "../plans.js";

import {
  eventCategory,
  parseBalanceChange,
  parseDelta,
} from "./command-result.js";
import { playerInfo } from "./player.js";

export const sessionTotals: StatsRow = { ...ZERO_STATS };
export const sessionStart = Date.now();

const COOLDOWN_REGEX = /✋⏰|aren'?t ready|not ready/i;
const RECYCLED_HARVEST_REGEX = /♻⏰/;
const MAX_STORED_RESPONSE_LENGTH = 500;

type QuizStats = Pick<
  StatsRow,
  | "quizReward"
  | "quizAttempts"
  | "quizSuccesses"
  | "quizFailures"
  | "quizAnswerAttempts"
  | "quizIncorrectAnswers"
  | "quizCacheHits"
  | "quizApiCalls"
>;

function recordStats(increment: Partial<StatsRow>): void {
  const stats = { ...ZERO_STATS, ...increment };
  record(stats);
  addToStats(sessionTotals, stats);
}

export function recordQuizStats(increment: Partial<QuizStats>): void {
  recordStats(increment);
}

function commandStats(
  command: string,
  delta: number,
): Partial<StatsRow> | null {
  const succeeded = delta > 0 ? 1 : 0;
  switch (command) {
    case Actions.FARM:
      return { farm: delta, farmAttempts: 1, farmSuccesses: succeeded };
    case Actions.STEAL:
      return { steal: delta, stealAttempts: 1, stealSuccesses: succeeded };
    case Actions.RANKUP:
      return { rankups: 1 };
    case Actions.PRESTIGE:
      return { prestiges: 1 };
    default:
      return null;
  }
}

export function recordCommandResult(
  command: string,
  responseText: string | null,
  isError: boolean,
): boolean {
  if (command === Actions.STATUS || responseText === null) return false;
  if (COOLDOWN_REGEX.test(responseText)) {
    log.debug("Ignoring cooldown response for stats", { command });
    return false;
  }
  if (command === Actions.FARM && RECYCLED_HARVEST_REGEX.test(responseText)) {
    log.debug("Ignoring recycled farm response for stats", { command });
    return false;
  }

  const balanceChange = parseBalanceChange(responseText);
  // PotatBotat reports failed steals as API errors after applying their loss.
  // A full balance transition proves that the command changed game state.
  if (isError && balanceChange === null) return false;

  const delta = balanceChange?.delta ?? parseDelta(command, responseText);
  if (balanceChange) playerInfo.potatoes = balanceChange.balanceAfter;
  else if (command === Actions.EAT) playerInfo.potatoes += delta;

  recordEvent({
    executedAt: new Date().toISOString(),
    command,
    category: eventCategory(command),
    delta,
    balanceAfter: playerInfo.potatoes,
    responseText: responseText.slice(0, MAX_STORED_RESPONSE_LENGTH),
  });

  const increment = commandStats(command, delta);
  if (increment) {
    recordStats(increment);
    log.debug("Command stats recorded", { command, isError, delta, increment });
  }
  return true;
}
