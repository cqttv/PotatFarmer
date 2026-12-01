import { Actions } from "../plans.js";

import { parseCount, parseSignedCount } from "./numbers.js";

export interface BalanceChange {
  delta: number;
  balanceAfter: number;
}

const BALANCE_REGEX = /\[([+-])([\d,]+)\s*⇒\s*(-?[\d,]+)\]/;
const RELATIVE_BALANCE_COMMANDS: ReadonlySet<string> = new Set([
  Actions.FARM,
  Actions.STEAL,
  Actions.EAT,
]);

export function parseBalanceChange(text: string): BalanceChange | null {
  const match = text.match(BALANCE_REGEX);
  if (!match?.[1] || !match[2] || !match[3]) return null;
  return {
    delta: parseSignedCount(match[1], match[2]),
    balanceAfter: parseCount(match[3]),
  };
}

export function eventCategory(command: string): string {
  if (command === Actions.STEAL) return "steal";
  if (command === Actions.FARM) return "harvest";
  if (command === Actions.RANKUP) return "rankup";
  if (command === Actions.PRESTIGE) return "prestige";
  if (
    command === Actions.CDR ||
    command === Actions.EAT ||
    command.startsWith("shop ")
  ) {
    return "spending";
  }
  return "other";
}

export function parseDelta(command: string, responseText: string): number {
  if (!RELATIVE_BALANCE_COMMANDS.has(command)) return 0;

  const match =
    responseText.match(/\[([+-])([\d,]+)/) ??
    responseText.match(/([+-])\s*([\d,]+)\s*🥔/);
  return match?.[1] && match[2] ? parseSignedCount(match[1], match[2]) : 0;
}
