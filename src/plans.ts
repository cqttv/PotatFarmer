export const Actions = {
  FARM: "p",
  CDR: "cdr",
  SHOP_CDR: "shop cdr",
  SHOP_GUARD: "shop guard",
  SHOP_FERTILIZER: "shop fertilizer",
  EAT: "eat",
  STEAL: "steal",
  RANKUP: "rankup",
  PRESTIGE: "prestige",
  RANK: "rank",
  QUIZ: "quiz",
  ANSWER: "a",
  SHOP_QUIZ: "shop quiz",
  STATUS: "status",
} as const;

export type Command = (typeof Actions)[keyof typeof Actions];

export const Rank = {
  Bankrupt: 0,
  BackyardGarden: 1,
  Greenhouse: 2,
  AcreFarm: 3,
  TenAcreFarm: 4,
  PotatoPlantation: 5,
  Industrial: 6,
} as const;

export type RankValue = (typeof Rank)[keyof typeof Rank];

const RANKUP_COSTS: Partial<Record<RankValue, number>> = {
  [Rank.Bankrupt]: 200,
  [Rank.BackyardGarden]: 1_000,
  [Rank.Greenhouse]: 5_000,
  [Rank.AcreFarm]: 10_000,
  [Rank.TenAcreFarm]: 25_000,
  [Rank.PotatoPlantation]: 50_000,
};

const PRESTIGE_BASE_COST = 100_000;
const PRESTIGE_COST_PER_LEVEL = 20_000;

const SHOP_BASE_COSTS: Partial<Record<Command, number>> = {
  [Actions.SHOP_CDR]: 30,
  [Actions.SHOP_GUARD]: 100,
  [Actions.SHOP_FERTILIZER]: 30,
  [Actions.SHOP_QUIZ]: 125,
};

export interface PlayerProgress {
  potatoes: number;
  rank: RankValue;
  prestige: number;
}

export interface ProgressionReadiness {
  rankupReady: boolean;
  prestigeReady: boolean;
}

export function progressionReadiness({
  potatoes,
  rank,
  prestige,
}: PlayerProgress): ProgressionReadiness {
  const rankupCost = RANKUP_COSTS[rank]; // eslint-disable-line security/detect-object-injection
  const prestigeCost = PRESTIGE_BASE_COST + PRESTIGE_COST_PER_LEVEL * prestige;
  return {
    rankupReady: rankupCost !== undefined && potatoes >= rankupCost,
    prestigeReady: rank === Rank.Industrial && potatoes >= prestigeCost,
  };
}

export function shouldRun(
  command: Command,
  { potatoes, rank }: Pick<PlayerProgress, "potatoes" | "rank">,
): boolean {
  const shopBaseCost = SHOP_BASE_COSTS[command]; // eslint-disable-line security/detect-object-injection
  if (shopBaseCost === undefined) return true;
  return potatoes >= shopBaseCost * Math.max(1, rank);
}
