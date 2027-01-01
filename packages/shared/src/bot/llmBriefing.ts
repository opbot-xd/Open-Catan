import {
  PIPS_BY_NUMBER,
  RESOURCES,
  TERRAIN_TO_RESOURCE,
} from '../board/config.js';
import { computePlayerLongestRoad } from '../rules/longestRoad.js';
import {
  clientStateToRuleState,
  getAllOccupiedVertices,
  getLegalSettlementVertices,
  getMaritimeRates,
  isDistanceRuleSatisfied,
  sumResources,
} from '../rules/queries.js';
import type {
  BoardData,
  ClientGameState,
  GameEvent,
  HarborType,
  Resource,
  ResourceCounts,
} from '../types.js';
import {
  computeProductionProfile,
  computePublicVPFromClient,
  computeSelfTotalVP,
  getVertexHarbor,
  getVertexInfo,
} from './scoring.js';
import { analyzeBoardForSetup } from './setup.js';
import {
  estimateOpponentHiddenVP,
  getOpponentMaxPossibleVP,
  getOpponentUrgentNeeds,
  getUnseenDevCounts,
  type CardTrackerState,
} from './tracker.js';
import { isOpponentUnderTradeEmbargo } from './trading.js';

export const RESOURCE_LABEL: Record<Resource, string> = {
  lumber: 'Wood',
  brick: 'Brick',
  wool: 'Sheep',
  grain: 'Wheat',
  ore: 'Ore',
};

export function formatHarborLabel(harbor: HarborType): string {
  return harbor === 'generic' ? '3:1 Port' : `2:1 ${RESOURCE_LABEL[harbor]} Port`;
}

export function formatResourceCounts(counts: Partial<ResourceCounts>): string {
  const parts: string[] = [];
  for (const r of RESOURCES) {
    const amt = counts[r] ?? 0;
    if (amt > 0) parts.push(`${amt} ${RESOURCE_LABEL[r]}`);
  }
  return parts.length > 0 ? parts.join(', ') : 'none';
}

export function getTwoHopVertices(board: BoardData, startVertexId: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v1 of board.vertexToVertices[startVertexId] ?? []) {
    for (const v2 of board.vertexToVertices[v1] ?? []) {
      if (v2 === startVertexId || seen.has(v2)) continue;
      seen.add(v2);
      out.push(v2);
    }
  }
  return out;
}

export function describeVertex(board: BoardData, vertexId: string): string {
  const info = getVertexInfo(board, vertexId);
  const hexParts: string[] = [];
  for (const hId of board.vertexToHexes[vertexId] ?? []) {
    const h = board.hexes[hId];
    if (!h) continue;
    const res = TERRAIN_TO_RESOURCE[h.terrain];
    if (!res || !h.numberToken) continue;
    const pips = PIPS_BY_NUMBER[h.numberToken] ?? 0;
    hexParts.push(`${h.numberToken}-${RESOURCE_LABEL[res]}(${pips}p)`);
  }
  const harbor = info.harbor ? formatHarborLabel(info.harbor) : null;
  const base = `${info.totalPips}p [${hexParts.join(', ') || 'desert/coast'}]`;
  return harbor ? `${base} + ${harbor}` : base;
}

export function describeTwoHopPortsFromVertex(
  board: BoardData,
  occupiedVerts: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
  vertexId: string,
): string {
  const ports = new Set<string>();
  for (const v2 of getTwoHopVertices(board, vertexId)) {
    if (!isDistanceRuleSatisfied(board, occupiedVerts, v2)) continue;
    const h = getVertexHarbor(board, v2);
    if (h) ports.add(formatHarborLabel(h));
  }
  return ports.size > 0 ? ` | 2-hop ports: ${[...ports].join(', ')}` : '';
}

export function describeTwoHopTargets(
  board: BoardData,
  occupiedVerts: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
  edgeId: string,
  fromVertexId?: string | null,
): string {
  const pair = board.edgeToVertices[edgeId];
  if (!pair) return '';
  const endpoints = fromVertexId ? pair.filter((v) => v !== fromVertexId) : pair;
  const found: Array<{ v: string; pips: number; harbor: string | null }> = [];
  const seen = new Set<string>();

  for (const ep of endpoints) {
    if (isDistanceRuleSatisfied(board, occupiedVerts, ep) && !seen.has(ep)) {
      seen.add(ep);
      const info = getVertexInfo(board, ep);
      found.push({
        v: ep,
        pips: info.totalPips,
        harbor: info.harbor ? formatHarborLabel(info.harbor) : null,
      });
    }
    for (const nextV of board.vertexToVertices[ep] ?? []) {
      if (nextV === fromVertexId || seen.has(nextV)) continue;
      seen.add(nextV);
      if (!isDistanceRuleSatisfied(board, occupiedVerts, nextV)) continue;
      const info = getVertexInfo(board, nextV);
      found.push({
        v: nextV,
        pips: info.totalPips,
        harbor: info.harbor ? formatHarborLabel(info.harbor) : null,
      });
    }
  }

  found.sort((a, b) => b.pips - a.pips);
  const top = found.slice(0, 2);
  if (top.length === 0) return 'no immediate open spot';
  return top
    .map((t) => `${t.v}(${t.pips}p${t.harbor ? `, ${t.harbor}` : ''})`)
    .join(' / ');
}

/**
 * Formats a strictly REDACTED GameEvent into a compact 1-line summary for an LLM bot's
 * recent table-history context (never reveals hidden info).
 */
export function formatRedactedEventForLlm(
  ev: GameEvent,
  state: ClientGameState,
  botId: string,
): string | null {
  const nameOf = (id: string) => (id === botId ? 'You' : (state.players[id]?.name ?? id));
  const t = `T${state.turnNumber}`;

  switch (ev.type) {
    case 'diceRolled':
      return `${t}: ${nameOf(ev.roll.rollerId)} rolled ${ev.roll.total} (${ev.roll.d1}+${ev.roll.d2})`;
    case 'setupSettlementPlaced':
      return `${t}: ${nameOf(ev.playerId)} settled ${ev.vertexId}${ev.granted ? ` (+${formatResourceCounts(ev.granted)})` : ''}`;
    case 'settlementBuilt':
      return `${t}: ${nameOf(ev.playerId)} built Settlement @ ${ev.vertexId}`;
    case 'cityBuilt':
      return `${t}: ${nameOf(ev.playerId)} upgraded City @ ${ev.vertexId}`;
    case 'roadBuilt':
      return `${t}: ${nameOf(ev.playerId)} built ${ev.free ? 'free ' : ''}Road @ ${ev.edgeId}`;
    case 'devCardBought':
      return `${t}: ${nameOf(ev.playerId)} bought a Dev Card`;
    case 'devCardPlayed':
      return `${t}: ${nameOf(ev.playerId)} played ${ev.cardType}`;
    case 'monopolyClaimed':
      return `${t}: ${nameOf(ev.playerId)} played Monopoly on ${RESOURCE_LABEL[ev.resource]} (took ${ev.totalTaken})`;
    case 'yearOfPlentyTaken':
      return `${t}: ${nameOf(ev.playerId)} took ${ev.resources.map((r) => RESOURCE_LABEL[r]).join(' + ')} (YoP)`;
    case 'maritimeTraded':
      return `${t}: ${nameOf(ev.playerId)} bank-traded ${ev.giveAmount} ${RESOURCE_LABEL[ev.giveResource]} -> 1 ${RESOURCE_LABEL[ev.getResource]}`;
    case 'tradeOffered':
      return `${t}: ${nameOf(ev.offer.fromPlayerId)} offered [${formatResourceCounts(ev.offer.give)}] for [${formatResourceCounts(ev.offer.get)}]`;
    case 'tradeAccepted':
      return `${t}: ${nameOf(ev.toPlayerId)} accepted trade from ${nameOf(ev.fromPlayerId)}`;
    case 'robberMoved': {
      const hex = state.board.hexes[ev.hexId];
      const res = hex ? TERRAIN_TO_RESOURCE[hex.terrain] : null;
      const num = hex?.numberToken ?? '-';
      return `${t}: ${nameOf(ev.playerId)} moved Robber -> ${ev.hexId} (${num}-${res ? RESOURCE_LABEL[res] : 'Desert'})`;
    }
    case 'cardStolen':
      return `${t}: ${nameOf(ev.thiefId)} stole 1 card${ev.resource ? ` (${RESOURCE_LABEL[ev.resource]})` : ''} from ${nameOf(ev.victimId)}`;
    case 'cardsDiscarded':
      return `${t}: ${nameOf(ev.playerId)} discarded ${ev.count} cards`;
    case 'longestRoadChanged':
      return `${t}: Longest Road -> ${ev.holderId ? nameOf(ev.holderId) : 'none'} (${ev.length})`;
    case 'largestArmyChanged':
      return `${t}: Largest Army -> ${ev.holderId ? nameOf(ev.holderId) : 'none'} (${ev.count})`;
    default:
      return null;
  }
}

function buildHarborIntelLines(
  state: ClientGameState,
  botId: string,
  occupiedVerts: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
): string[] {
  const board = state.board;
  const nameOf = (id: string) => (id === botId ? 'You' : (state.players[id]?.name ?? id));
  const lines: string[] = [];

  for (const h of board.harbors) {
    const owners = new Set<string>();
    const nearby = new Set<string>();
    let anyOpen = false;

    for (const pv of [h.v1, h.v2]) {
      const occ = occupiedVerts.get(pv);
      if (occ) {
        owners.add(nameOf(occ.playerId));
      } else if (isDistanceRuleSatisfied(board, occupiedVerts, pv)) {
        anyOpen = true;
        for (const nv of getTwoHopVertices(board, pv)) {
          const nOcc = occupiedVerts.get(nv);
          if (nOcc) nearby.add(nameOf(nOcc.playerId));
        }
      }
    }

    const status =
      owners.size > 0
        ? `OWNED by ${[...owners].join(', ')}`
        : anyOpen
          ? `OPEN${nearby.size > 0 ? ` (2-hop nearby: ${[...nearby].join(', ')})` : ''}`
          : 'BLOCKED';
    lines.push(`- ${formatHarborLabel(h.type)} (${h.v1}/${h.v2}): ${status}`);
  }
  return lines;
}

function buildBoardMapLines(
  state: ClientGameState,
  botId: string,
  occupiedVerts: Map<string, { playerId: string; kind: 'settlement' | 'city' }>,
): string[] {
  const board = state.board;
  const nameOf = (id: string) => (id === botId ? 'You' : (state.players[id]?.name ?? id));
  const lines: string[] = [];

  for (const hId of board.hexOrder) {
    const h = board.hexes[hId];
    if (!h) continue;
    const res = TERRAIN_TO_RESOURCE[h.terrain];
    const pips = h.numberToken ? (PIPS_BY_NUMBER[h.numberToken] ?? 0) : 0;
    const robberTag = hId === state.robberHexId ? ' [ROBBER]' : '';
    const occupants: string[] = [];
    for (const v of board.hexToVertices[hId] ?? []) {
      const occ = occupiedVerts.get(v);
      if (occ) {
        occupants.push(`${nameOf(occ.playerId)}(${occ.kind === 'city' ? 'C' : 'S'}@${v})`);
      }
    }
    const desc = res
      ? `${h.numberToken}-${RESOURCE_LABEL[res]}(${pips}p)`
      : 'Desert';
    lines.push(
      `- ${hId}: ${desc}${robberTag}${occupants.length > 0 ? ` | ${occupants.join(', ')}` : ''}`,
    );
  }
  return lines;
}

/**
 * Builds the complete zero-cheat intelligence briefing for Gemini:
 * - Game overview, awards, bank stock, exact unseen dev deck, board scarcity & archetype
 * - Self empire (VP, hand, production, ports, open expansion spots)
 * - Opponent dossiers (public VP, production, ports, CardTracker estimated hands & urgent needs)
 * - All harbors (ownership + 2-hop proximity) & full board hex map
 * - Chronological recent redacted table events
 */
export function buildFullIntelligenceBriefing(
  state: ClientGameState,
  botId: string,
  tracker?: CardTrackerState,
  recentEvents?: readonly string[],
): string {
  const self = state.self!;
  const board = state.board;
  const synth = clientStateToRuleState(state);
  const occupiedVerts = getAllOccupiedVertices(synth);

  const myProfile = computeProductionProfile(board, self.pieces, state.robberHexId);
  const myVP = computeSelfTotalVP(state);
  const hiddenVP = self.devCards.filter((c) => c.type === 'vp').length;
  const rates = getMaritimeRates(synth, botId);
  const myRoadLen = computePlayerLongestRoad(board, synth.players, botId);
  const unseenDevs = getUnseenDevCounts(state, botId);
  const analysis = analyzeBoardForSetup(state);

  const bankStr = RESOURCES.map((r) => `${RESOURCE_LABEL[r]}:${state.bank[r]}`).join(' ');
  const boardPipsStr = RESOURCES.map((r) => {
    const tag = analysis.bottleneckScore[r] >= 1.1 ? '!' : '';
    return `${RESOURCE_LABEL[r]}:${analysis.pipsByResource[r]}p${tag}`;
  }).join(' ');
  const unseenDevStr = `Kn:${unseenDevs.knight} VP:${unseenDevs.vp} RB:${unseenDevs.roadBuilding} YoP:${unseenDevs.yearOfPlenty} Mono:${unseenDevs.monopoly}`;

  const lrHolderName = state.longestRoadHolder
    ? state.longestRoadHolder === botId
      ? 'You'
      : (state.players[state.longestRoadHolder]?.name ?? state.longestRoadHolder)
    : 'None';
  const laHolderName = state.largestArmyHolder
    ? state.largestArmyHolder === botId
      ? 'You'
      : (state.players[state.largestArmyHolder]?.name ?? state.largestArmyHolder)
    : 'None';

  const handCount = sumResources(self.resources);
  const unplayedDevs = self.devCards
    .map((c) => `${c.type}${c.boughtTurn >= state.turnNumber && c.type !== 'vp' ? '(new)' : ''}`)
    .join(', ');
  const myProdStr = RESOURCES.map((r) => `${RESOURCE_LABEL[r]}:${myProfile.pipsByResource[r]}p`).join(' ');
  const myPortsStr = RESOURCES.filter((r) => rates[r] < 4)
    .map((r) => `${RESOURCE_LABEL[r]} ${rates[r]}:1`)
    .join(', ');

  const myOpenSpots = getLegalSettlementVertices(synth, botId, false)
    .slice(0, 4)
    .map((v) => `${v}(${describeVertex(board, v)})`)
    .join('; ');

  const oppBlocks = state.turnOrder
    .filter((id) => id !== botId)
    .map((id) => {
      const p = state.players[id];
      if (!p) return '';
      const pubVP = computePublicVPFromClient(state, id);
      const estHiddenVP = tracker ? estimateOpponentHiddenVP(tracker, state, id) : 0;
      const maxVP = getOpponentMaxPossibleVP(state, id, botId);
      const embargo = isOpponentUnderTradeEmbargo(state, id, tracker);
      const oppProfile = computeProductionProfile(board, p.pieces, state.robberHexId);
      const oppRates = getMaritimeRates(synth, id);
      const oppRoadLen = computePlayerLongestRoad(board, synth.players, id);
      const oppPorts = RESOURCES.filter((r) => oppRates[r] < 4)
        .map((r) => `${RESOURCE_LABEL[r]} ${oppRates[r]}:1`)
        .join(', ');

      // Classify what this opponent produces in surplus vs lacks/wants!
      const highProd = RESOURCES.filter((r) => oppProfile.pipsByResource[r] >= 6)
        .sort((a, b) => oppProfile.pipsByResource[b] - oppProfile.pipsByResource[a])
        .map((r) => RESOURCE_LABEL[r]);
      const zeroOrScarce = RESOURCES.filter((r) => oppProfile.pipsByResource[r] <= 2)
        .sort((a, b) => oppProfile.pipsByResource[a] - oppProfile.pipsByResource[b])
        .map((r) => RESOURCE_LABEL[r]);

      const tags: string[] = [];
      if (state.longestRoadHolder === id) tags.push(`LR(${state.longestRoadLength})`);
      if (state.largestArmyHolder === id) tags.push(`LA(${state.largestArmyCount})`);
      if (embargo) tags.push('TRADE EMBARGO >=7VP!');

      const prodLine = RESOURCES.map((r) => `${RESOURCE_LABEL[r]}:${oppProfile.pipsByResource[r]}p`).join(' ');
      const lines = [
        `- ${p.name}: ${pubVP} public VP${estHiddenVP > 0.15 ? ` (est ~${(pubVP + estHiddenVP).toFixed(1)}, max ${maxVP})` : ''} | ${p.resourceCount} cards | ${p.devCardCount} unplayed devs | ${p.playedKnights} knights | RoadLen:${oppRoadLen} | ${p.pieces.settlements.length}S/${p.pieces.cities.length}C/${p.pieces.roads.length}R${tags.length ? ` [${tags.join(', ')}]` : ''}`,
        `  Production (${oppProfile.totalPips}p): ${prodLine}${oppPorts ? ` | Ports: ${oppPorts}` : ''}`,
        ...(highProd.length > 0 || zeroOrScarce.length > 0
          ? [`  Economy Profile: Abundant=[${highProd.join(', ') || 'none'}] | Starved/Wants=[${zeroOrScarce.join(', ') || 'none'}]`]
          : []),
      ];

      if (tracker && p.resourceCount > 0) {
        const belief = tracker.beliefs[id];
        if (belief) {
          const estParts = RESOURCES.filter((r) => belief.expected[r] >= 0.15)
            .sort((a, b) => belief.expected[b] - belief.expected[a])
            .map((r) => {
              const minTag = belief.min[r] >= 1 ? ` [min ${belief.min[r]}]` : '';
              return `${RESOURCE_LABEL[r]}:${belief.expected[r].toFixed(1)}${minTag}`;
            });
          if (estParts.length > 0) {
            lines.push(`  CardTracker Est Hand: ${estParts.join(', ')}`);
          }
          const needs = getOpponentUrgentNeeds(tracker, state, id);
          const urgentParts = RESOURCES.filter((r) => needs[r] >= 0.5)
            .sort((a, b) => needs[b] - needs[a])
            .map((r) => RESOURCE_LABEL[r]);
          if (urgentParts.length > 0) {
            lines.push(`  Urgent Needs (avoid trading / block with robber): ${urgentParts.join(', ')}`);
          }
        }
      }
      return lines.join('\n');
    })
    .filter(Boolean);

  const harborLines = buildHarborIntelLines(state, botId, occupiedVerts);
  const hexLines = buildBoardMapLines(state, botId, occupiedVerts);

  const turnOrderStr = state.turnOrder
    .map((id, i) => `${i + 1}.${id === botId ? 'YOU' : (state.players[id]?.name ?? id)}${i === state.turnIndex ? '*' : ''}`)
    .join(' -> ');

  const sections: string[] = [
    `=== GAME OVERVIEW ===`,
    `TURN ${state.turnNumber} | PHASE: ${state.phase} | TARGET VP: ${state.settings.targetVP} | PLAYERS: ${state.turnOrder.length} | BOARD: ${state.settings.boardSize}`,
    `TURN ORDER (* = active): ${turnOrderStr}`,
    `AWARDS: Longest Road = ${lrHolderName} (${state.longestRoadLength}) | Largest Army = ${laHolderName} (${state.largestArmyCount})`,
    `BANK STOCK: ${bankStr} | DEV DECK: ${state.devDeckCount} left (Unseen pile: ${unseenDevStr})`,
    `BOARD RESOURCE RICHNESS (! = bottleneck): ${boardPipsStr} | Archetype: ${analysis.dominantArchetype}`,
    '',
    `=== YOUR EMPIRE (${self.name}) ===`,
    `VP: ${myVP} total (${myVP - hiddenVP} public + ${hiddenVP} hidden VP cards) | Pieces: ${self.pieces.settlements.length}/5 S, ${self.pieces.cities.length}/4 C, ${self.pieces.roads.length}/15 R | Your Road Len: ${myRoadLen} | Played Knights: ${self.playedKnights}`,
    `YOUR HAND (${handCount} cards${handCount > 7 ? ' — OVER 7 DISCARD RISK!' : ''}): ${formatResourceCounts(self.resources)}`,
    `YOUR PRODUCTION (${myProfile.totalPips}p): ${myProdStr}${myPortsStr ? ` | Your Ports: ${myPortsStr}` : ' | Ports: none (4:1)'}`,
    `YOUR DEV CARDS: ${unplayedDevs || 'none'}${self.playedDevThisTurn ? ' (already played a dev this turn)' : ''}`,
    ...(myOpenSpots ? [`YOUR OPEN SETTLEMENT SPOTS (0 roads away): ${myOpenSpots}`] : []),
    '',
    `=== OPPONENTS (PUBLIC + CARD TRACKER DEDUCTIONS) ===`,
    ...oppBlocks,
    '',
    `=== HARBORS & PORT PROXIMITY ===`,
    ...harborLines,
    '',
    `=== FULL BOARD HEX MAP ===`,
    ...hexLines,
  ];

  if (recentEvents && recentEvents.length > 0) {
    sections.push('', `=== RECENT TABLE EVENTS ===`, ...recentEvents.slice(-14));
  }

  return sections.join('\n');
}
