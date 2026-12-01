import { CommandError, sendCommand } from "../api/client.js";
import { formatLogText, log } from "../logger.js";
import {
  Actions,
  progressionReadiness,
  shouldRun,
  type Command,
} from "../plans.js";
import { playerInfo, refreshRank, setLastCommand } from "../stats/player.js";
import { recordCommandResult } from "../stats/recording.js";

import type { CommandOutcome } from "./command-queue.js";

export interface ExecutedCommand extends CommandOutcome {
  text: string | null;
}

const NOT_EXECUTED: CommandOutcome = {
  succeeded: false,
  rankupReady: false,
  prestigeReady: false,
};

function hasReadyMarker(
  text: string | null,
  marker: "rankup" | "prestige",
): boolean {
  return text?.toLowerCase().includes(`ready to ${marker}`) ?? false;
}

function recordFailedCommand(command: Command, error: unknown): string | null {
  const responseText =
    error instanceof CommandError ? error.responseText : null;
  const stateChanged =
    responseText !== null && recordCommandResult(command, responseText, true);
  if (stateChanged) {
    setLastCommand(command);
    log.info("Rejected command applied a game-state change", {
      command,
      response: formatLogText(responseText),
    });
  } else {
    log.error("Command execution failed", error, { command });
  }
  return responseText;
}

export async function executeCommand(
  command: Command,
): Promise<ExecutedCommand> {
  if (!shouldRun(command, playerInfo)) {
    log.info("Command skipped by plan guard", {
      command,
      potatoes: playerInfo.potatoes,
      rank: playerInfo.rank,
      prestige: playerInfo.prestige,
    });
    return { ...NOT_EXECUTED, text: null };
  }

  try {
    const startedAt = Date.now();
    const result = await sendCommand(command);
    if (result.text !== null && command !== Actions.STATUS) {
      setLastCommand(command);
    }
    if (
      (command === Actions.RANKUP || command === Actions.PRESTIGE) &&
      !result.isError
    ) {
      await refreshRank();
    }
    recordCommandResult(command, result.text, result.isError);
    const readiness = progressionReadiness(playerInfo);
    const executed: ExecutedCommand = {
      succeeded: !result.isError && result.text !== null,
      text: result.text,
      rankupReady:
        readiness.rankupReady || hasReadyMarker(result.text, "rankup"),
      prestigeReady:
        readiness.prestigeReady || hasReadyMarker(result.text, "prestige"),
    };
    log.info("Command executed", {
      command,
      succeeded: executed.succeeded,
      isError: result.isError,
      durationMs: Date.now() - startedAt,
      response: formatLogText(result.text),
    });
    return executed;
  } catch (error) {
    return { ...NOT_EXECUTED, text: recordFailedCommand(command, error) };
  }
}
