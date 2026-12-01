import { CAN_RUN_QUIZZES } from "../config.js";
import { Actions, type Command } from "../plans.js";

const STATUS_LABELS = [
  "Potato",
  "Cooldown",
  "Steal",
  "Eat",
  "Quiz",
  "Shop-Quiz",
  "Shop-Cdr",
  "Shop-Fertilizer",
  "Shop-Guard",
] as const;

type StatusLabel = (typeof STATUS_LABELS)[number];

export type CooldownStatus = Partial<Record<StatusLabel, boolean>>;

function isStatusLabel(label: string): label is StatusLabel {
  return STATUS_LABELS.some((known) => known === label);
}

export function parseStatus(text: string): CooldownStatus {
  const status: CooldownStatus = {};
  for (const segment of text.split(" ● ")) {
    const separator = segment.indexOf(":");
    if (separator < 0) continue;
    const label = segment.slice(0, separator).trim();
    if (!isStatusLabel(label)) continue;
    // isStatusLabel constrains the key to a known label.
    // eslint-disable-next-line security/detect-object-injection
    status[label] = segment
      .slice(separator + 1)
      .trim()
      .startsWith("✅");
  }
  return status;
}

export function buildQueueFromStatus(status: CooldownStatus): Command[] {
  const queue: Command[] = [];
  const harvestsCoolingDown = status.Potato === false && status.Steal === false;

  if (harvestsCoolingDown) {
    if (status.Cooldown === true) queue.push(Actions.CDR);
    else if (status.Cooldown === false && status["Shop-Cdr"] === true) {
      queue.push(Actions.SHOP_CDR);
    }
  }

  if (status["Shop-Guard"] === true) queue.push(Actions.SHOP_GUARD);
  if (status["Shop-Fertilizer"] === true) queue.push(Actions.SHOP_FERTILIZER);
  if (status.Eat === true) queue.push(Actions.EAT);
  if (status.Potato === true) queue.push(Actions.FARM);
  if (status.Steal === true) queue.push(Actions.STEAL);

  if (CAN_RUN_QUIZZES) {
    if (status.Quiz === true) queue.push(Actions.QUIZ);
    else if (status["Shop-Quiz"] === true) queue.push(Actions.SHOP_QUIZ);
  }
  return queue;
}
