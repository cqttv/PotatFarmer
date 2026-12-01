import { Rank, type RankValue } from "../plans.js";

import { parseCount } from "./numbers.js";

export interface ParsedPlayerInfo {
  username: string;
  potatoes: number;
  prestige: number;
  harvests: number;
  steals: number;
  stolenFrom: number;
  farmSize: string;
  rank: RankValue;
  leaderboardRank: number;
  totalPlayers: number;
}

const RANK_BY_NAME = new Map<string, RankValue>([
  ["Bankrupt", Rank.Bankrupt],
  ["Backyard Garden", Rank.BackyardGarden],
  ["Greenhouse", Rank.Greenhouse],
  ["Acre Farm", Rank.AcreFarm],
  ["10 Acre Farm", Rank.TenAcreFarm],
  ["Potato Plantation", Rank.PotatoPlantation],
  ["Industrial Potato Facility", Rank.Industrial],
]);

export function parseRankResponse(text: string): Partial<ParsedPlayerInfo> {
  const parsed: Partial<ParsedPlayerInfo> = {};
  const username = text.match(/(\w+)/)?.[1];
  const potatoes = text.match(/has (-?[\d,]+) potatoes/)?.[1];
  const prestige = text.match(/Prestige: (\d+)/)?.[1];
  const harvests = text.match(/Harvests: ([\d,]+)/)?.[1];
  const steals = text.match(/Stole ([\d,]+) times?/)?.[1];
  const stolenFrom = text.match(/Stolen from ([\d,]+) times?/)?.[1];
  const farmSize = text.match(/Farm: ([^●]+)/)?.[1];
  const rankMatch = text.match(/Ranked #([\d,]+)\/([\d,]+)/);

  if (username) parsed.username = username;
  if (potatoes) parsed.potatoes = parseCount(potatoes);
  if (prestige) parsed.prestige = parseCount(prestige);
  if (harvests) parsed.harvests = parseCount(harvests);
  if (steals) parsed.steals = parseCount(steals);
  if (stolenFrom) {
    parsed.stolenFrom = parseCount(stolenFrom);
  }
  if (farmSize) {
    const trimmed = farmSize.trim();
    parsed.farmSize = trimmed;
    const rank = RANK_BY_NAME.get(trimmed);
    if (rank !== undefined) parsed.rank = rank;
  }
  if (rankMatch?.[1] && rankMatch[2]) {
    parsed.leaderboardRank = parseCount(rankMatch[1]);
    parsed.totalPlayers = parseCount(rankMatch[2]);
  }
  return parsed;
}
