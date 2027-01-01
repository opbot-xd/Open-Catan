import {
  BUILDING_COSTS,
  PIPS_BY_NUMBER,
  RESOURCES,
  TERRAIN_TO_RESOURCE,
} from '../board/config.js';
import {
  clientStateToRuleState,
  getActivePlayerId,
  getIncomingTradeOffers,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  sumResources,
} from '../rules/queries.js';
import type {
  ClientGameState,
  GameAction,
  Resource,
  ResourceCounts,
} from '../types.js';
import { formatResourceCounts, RESOURCE_LABEL } from './llmBriefing.js';
import {
  isRoadPurposeful,
  rankBuildGoals,
  shouldPlayPreRollKnight,
} from './planner.js';
import {
  chooseRobberVictim,
  computeOpponentThreat,
  scoreRobberHex,
} from './scoring.js';
import {
  searchBestDiscard,
  searchBestRoadBuildingEdge,
  searchBestTurnPlan,
} from './search.js';
import {
  analyzeBoardForSetup,
  pickStrategicSetupRoad,
  scoreStrategicSetupRoad,
  scoreStrategicSetupVertex,
  searchStrategicSetupSettlement,
  selectSetupStrategy,
} from './setup.js';
import { createCardTracker, type CardTrackerState } from './tracker.js';
import {
  chooseCleverTradeOffer,
  evaluateSmartIncomingTrade,
} from './trading.js';

export interface AlgoAdvice {
  /** Recommended primary action computed by the deterministic Grandmaster Algo Bot. */
  recommendedAction: GameAction | null;
  /** True when the 5-depth beam search proved a guaranteed winning sequence this turn! */
  isWinningLine: boolean;
  /** Structured textual breakdown of the algo bot's calculations & heuristics for Gemini. */
  briefing: string;
}

function summarizeActionShort(action: GameAction): string {
  switch (action.type) {
    case 'placeSetupSettlement':
      return `Place Setup Settlement @ ${action.vertexId}`;
    case 'placeSetupRoad':
      return `Place Setup Road @ ${action.edgeId}`;
    case 'rollDice':
      return 'Roll Dice';
    case 'playKnight':
      return 'Play Knight';
    case 'discardCards':
      return `Discard ${formatResourceCounts(action.resources)}`;
    case 'moveRobber':
      return `Move Robber -> ${action.hexId}`;
    case 'stealCard':
      return `Steal from ${action.victimId}`;
    case 'placeFreeRoad':
      return `Place Free Road @ ${action.edgeId}`;
    case 'buildCity':
      return `Build City @ ${action.vertexId}`;
    case 'buildSettlement':
      return `Build Settlement @ ${action.vertexId}`;
    case 'buildRoad':
      return `Build Road @ ${action.edgeId}`;
    case 'buyDevCard':
      return 'Buy Dev Card';
    case 'playRoadBuilding':
      return 'Play Road Building';
    case 'playYearOfPlenty':
      return `Play Year of Plenty (${action.resources.map((r) => RESOURCE_LABEL[r]).join(' + ')})`;
    case 'playMonopoly':
      return `Play Monopoly on ${RESOURCE_LABEL[action.resource]}`;
    case 'maritimeTrade':
      return `Bank Trade ${action.giveAmount} ${RESOURCE_LABEL[action.giveResource]} -> 1 ${RESOURCE_LABEL[action.getResource]}`;
    case 'offerTrade':
      return `Offer Trade: Give [${formatResourceCounts(action.give)}] -> Ask [${formatResourceCounts(action.get)}]`;
    case 'acceptTrade':
      return `Accept Trade (${action.offerId})`;
    case 'declineTrade':
      return `Decline Trade (${action.offerId})`;
    case 'endTurn':
      return 'End Turn';
    case 'passSbp':
      return 'Pass SBP';
    default:
      return action.type;
  }
}

export function actionsMatch(a: GameAction, b: GameAction): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'placeSetupSettlement':
    case 'buildSettlement':
    case 'buildCity':
      return a.vertexId === (b as typeof a).vertexId;
    case 'placeSetupRoad':
    case 'buildRoad':
    case 'placeFreeRoad':
      return a.edgeId === (b as typeof a).edgeId;
    case 'moveRobber':
      return a.hexId === (b as typeof a).hexId;
    case 'stealCard':
      return a.victimId === (b as typeof a).victimId;
    case 'playMonopoly':
      return a.resource === (b as typeof a).resource;
    case 'playYearOfPlenty': {
      const bRes = (b as typeof a).resources;
      return (
        (a.resources[0] === bRes[0] && a.resources[1] === bRes[1]) ||
        (a.resources[0] === bRes[1] && a.resources[1] === bRes[0])
      );
    }
    case 'maritimeTrade': {
      const bm = b as typeof a;
      return (
        a.giveResource === bm.giveResource &&
        a.giveAmount === bm.giveAmount &&
        a.getResource === bm.getResource
      );
    }
    case 'discardCards': {
      const bd = (b as typeof a).resources;
      return RESOURCES.every((r) => (a.resources[r] ?? 0) === (bd[r] ?? 0));
    }
    case 'offerTrade': {
      const bo = b as typeof a;
      const sameGive = RESOURCES.every((r) => (a.give[r] ?? 0) === (bo.give[r] ?? 0));
      const sameGet = RESOURCES.every((r) => (a.get[r] ?? 0) === (bo.get[r] ?? 0));
      return sameGive && sameGet;
    }
    case 'acceptTrade':
    case 'declineTrade':
    case 'cancelTrade':
      return a.offerId === (b as typeof a).offerId;
    default:
      return true;
  }
}

/**
 * Runs the pure-TS Grandmaster Algo Bot engine strictly on the redacted `ClientGameState`
 * to provide Gemini with exact quantitative scores, 5-depth beam search plans,
 * snake-draft minimax rankings, exhaustive discard picks, and trade evaluations.
 */
export function buildAlgoAdvisorBriefing(
  state: ClientGameState,
  botId: string,
  tracker?: CardTrackerState,
  tradesOfferedThisTurn = 0,
): AlgoAdvice {
  const self = state.self;
  if (!self || self.id !== botId) {
    return { recommendedAction: null, isWinningLine: false, briefing: '' };
  }

  const lines: string[] = ['=== GRANDMASTER ALGO ENGINE ADVISOR (EXACT MATH & LOOKAHEAD) ==='];
  const synth = clientStateToRuleState(state);
  let recommendedAction: GameAction | null = null;
  let isWinningLine = false;

  // Threat ranking across all opponents
  const threats = state.turnOrder
    .filter((id) => id !== botId)
    .map((id) => ({
      name: state.players[id]?.name ?? id,
      threat: computeOpponentThreat(state, id, botId, tracker),
    }))
    .sort((a, b) => b.threat - a.threat);
  if (threats.length > 0) {
    lines.push(
      `OPPONENT THREAT RANKING: ${threats.map((t) => `${t.name}(${t.threat.toFixed(1)})`).join(' > ')}`,
    );
  }

  // 1. Discard Phase -> Exhaustive Combinatorial Optimizer
  if (state.phase === 'discard') {
    const req = state.discardRequired[botId] ?? 0;
    if (req > 0) {
      const bestDrop = searchBestDiscard(state, botId, req, tracker);
      recommendedAction = { type: 'discardCards', resources: bestDrop };
      const kept: Partial<ResourceCounts> = {};
      for (const r of RESOURCES) {
        kept[r] = Math.max(0, self.resources[r] - (bestDrop[r] ?? 0));
      }
      lines.push(
        `EXHAUSTIVE DISCARD OPTIMIZER: Discard [${formatResourceCounts(bestDrop)}] -> Keeps [${formatResourceCounts(kept)}] (highest post-discard board EV).`,
      );
    }
    return { recommendedAction, isWinningLine, briefing: lines.join('\n') };
  }

  // 2. Incoming Trade Offer -> Belief-Aware Utility & Anti-Kingmaking Evaluator
  if (state.phase === 'main' && getIncomingTradeOffers(state, botId).length > 0) {
    const offer = getIncomingTradeOffers(state, botId)[0];
    const shouldAccept = evaluateSmartIncomingTrade(state, botId, offer, tracker);
    recommendedAction = shouldAccept
      ? { type: 'acceptTrade', offerId: offer.id }
      : { type: 'declineTrade', offerId: offer.id };
    lines.push(
      `TRADE ENGINE VERDICT: ${shouldAccept ? 'ACCEPT' : 'DECLINE'} (factors: immediate build unlock, opponent VP-jump risk, 7+ VP embargo, own harbor rate, and 7-card risk before your next turn).`,
    );
    return { recommendedAction, isWinningLine, briefing: lines.join('\n') };
  }

  if (getActivePlayerId(state) !== botId) {
    return { recommendedAction, isWinningLine, briefing: lines.join('\n') };
  }

  // 3. Setup Phase -> Board-Adaptive Strategy + Snake-Draft Lookahead / Last-Pick Pair Search
  if (state.phase === 'setup' && state.setup) {
    const analysis = analyzeBoardForSetup(state);
    const profile = selectSetupStrategy(state, botId, analysis);
    const bottlenecks = RESOURCES.filter((r) => analysis.bottleneckScore[r] >= 0.9)
      .map((r) => `${RESOURCE_LABEL[r]}(${analysis.bottleneckScore[r].toFixed(1)})`)
      .join(', ');
    lines.push(
      `SETUP STRATEGY ENGINE: Archetype=${profile.archetype} | SeatRole=${profile.seatRole}${profile.targetPortResource ? ` | Target2:1Port=${RESOURCE_LABEL[profile.targetPortResource]}` : ''}${bottlenecks ? ` | Chokepoints: ${bottlenecks}` : ''}`,
    );

    if (state.setup.step === 'settlement') {
      const bestV = searchStrategicSetupSettlement(state, botId);
      if (bestV) {
        recommendedAction = { type: 'placeSetupSettlement', vertexId: bestV };
      }
      const isRound2 = state.setup.round === 2;
      const legal = getLegalSettlementVertices(synth, botId, true);
      const top5 = legal
        .map((v) => ({
          v,
          s: scoreStrategicSetupVertex(state, botId, v, isRound2, analysis, profile),
        }))
        .sort((a, b) => b.s - a.s)
        .slice(0, 5);
      lines.push(
        `SNAKE-DRAFT LOOKAHEAD TOP PICK: ${bestV ?? 'none'} | Single-spot heuristic scores: ${top5.map((x) => `${x.v}(${x.s.toFixed(1)})`).join(', ')}`,
      );
      if (profile.seatRole === 'last' && !isRound2) {
        lines.push(
          `LAST-PICK ADVANTAGE: You pick R1 & R2 back-to-back with ZERO intervening opponents — lookahead searched joint (R1, R2) pairs + starting-hand ordering!`,
        );
      }
    } else if (state.setup.lastSettlementVertexId) {
      const fromV = state.setup.lastSettlementVertexId;
      const bestE = pickStrategicSetupRoad(state, botId, fromV);
      if (bestE) recommendedAction = { type: 'placeSetupRoad', edgeId: bestE };
      const legalRoads = getLegalRoadEdges(synth, botId, fromV);
      const scored = legalRoads
        .map((e) => ({
          e,
          s: scoreStrategicSetupRoad(state, botId, e, fromV, analysis, profile),
        }))
        .sort((a, b) => b.s - a.s);
      lines.push(
        `SETUP ROAD SCORES: ${scored.map((x) => `${x.e}(${x.s.toFixed(1)})`).join(', ')} -> Top pick: ${bestE ?? 'none'}`,
      );
    }
    return { recommendedAction, isWinningLine, briefing: lines.join('\n') };
  }

  // 4. Roll Phase -> Pre-Roll Knight Discipline
  if (state.phase === 'roll') {
    const playPre = shouldPlayPreRollKnight(state, botId);
    recommendedAction = playPre ? { type: 'playKnight' } : { type: 'rollDice' };
    const robberHex = state.board.hexes[state.robberHexId];
    const robberPips = robberHex?.numberToken ? (PIPS_BY_NUMBER[robberHex.numberToken] ?? 0) : 0;
    const myVerts = new Set([...self.pieces.settlements, ...self.pieces.cities]);
    const blocksUs = (state.board.hexToVertices[state.robberHexId] ?? []).some((v) => myVerts.has(v));
    lines.push(
      `PRE-ROLL KNIGHT ENGINE: Recommends ${playPre ? 'PLAY PRE-ROLL KNIGHT' : 'ROLL DICE FIRST'} (robber on ${state.robberHexId} [${robberPips}p], blocksUs=${blocksUs}).`,
    );
    return { recommendedAction, isWinningLine, briefing: lines.join('\n') };
  }

  // 5. Robber Move -> Threat + Urgent-Need + Expected-Steal Scorer
  if (state.phase === 'robber_move') {
    const scoredHexes = state.board.hexOrder
      .filter((h) => h !== state.robberHexId)
      .map((h) => ({ h, s: scoreRobberHex(state, botId, h, tracker) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 5);
    if (scoredHexes[0]) {
      recommendedAction = { type: 'moveRobber', hexId: scoredHexes[0].h };
      lines.push(
        `ROBBER DENIAL SCORES (top 5): ${scoredHexes.map((x) => {
          const hex = state.board.hexes[x.h];
          const res = hex ? TERRAIN_TO_RESOURCE[hex.terrain] : null;
          return `${x.h}[${hex?.numberToken ?? '-'}-${res ? RESOURCE_LABEL[res] : 'Desert'}]:${x.s.toFixed(0)}`;
        }).join(', ')}`,
      );
    }
    return { recommendedAction, isWinningLine, briefing: lines.join('\n') };
  }

  // 6. Robber Steal -> Threat + CardTracker Expected Steal Utility
  if (state.phase === 'robber_steal') {
    const victimId = chooseRobberVictim(state, botId, tracker);
    if (victimId) {
      recommendedAction = { type: 'stealCard', victimId };
      lines.push(
        `STEAL OPTIMIZER: Recommends stealing from ${state.players[victimId]?.name ?? victimId} (best threat + CardTracker card EV).`,
      );
    }
    return { recommendedAction, isWinningLine, briefing: lines.join('\n') };
  }

  // 7. Road Building -> Joint 2-Road Lookahead
  if (state.phase === 'road_building') {
    const bestE = searchBestRoadBuildingEdge(state, botId, tracker);
    if (bestE) {
      recommendedAction = { type: 'placeFreeRoad', edgeId: bestE };
      lines.push(`JOINT 2-ROAD LOOKAHEAD: Recommends ${bestE} (optimizes combined 2-road expansion / Longest Road).`);
    }
    return { recommendedAction, isWinningLine, briefing: lines.join('\n') };
  }

  // 8. Main Phase & SBP -> 5-Depth Beam Search + Ranked Build Goals + Road Discipline + Trade Advisor
  if (state.phase === 'main' || state.phase === 'sbp') {
    const goals = rankBuildGoals(state, botId).slice(0, 4);
    if (goals.length > 0) {
      lines.push(
        `YOUR RANKED BUILD GOALS: ${goals
          .map((g) => {
            const missCounts: Partial<ResourceCounts> = {};
            for (const r of g.missing) missCounts[r] = (missCounts[r] ?? 0) + 1;
            const status = g.missing.length === 0 ? 'AFFORDABLE NOW' : `needs ${formatResourceCounts(missCounts)}`;
            return `${g.kind.toUpperCase()}(prio ${Math.round(g.priority)}${g.winsGame ? ', WINS GAME!' : ''}: ${status})`;
          })
          .join(' | ')}`,
      );
    }

    const plan = searchBestTurnPlan(state, botId, new Set<Resource>(), tracker);
    isWinningLine = plan.isWinningLine;
    recommendedAction = plan.action;

    const purposefulRoad = isRoadPurposeful(state, botId);
    lines.push(
      `5-DEPTH BEAM SEARCH PICK: ${summarizeActionShort(plan.action)}${plan.isWinningLine ? ' [*** GUARANTEED WINNING LINE — EXECUTE IMMEDIATELY! ***]' : ''}${plan.usesExpensiveMaritime ? ' (uses steep 3:1/4:1 bank trade — consider player trade first!)' : ''}`,
    );
    lines.push(
      `DISCIPLINE NOTES: Building a road right now is ${purposefulRoad ? 'PURPOSEFUL (opens spot / contests LR / >7 cards)' : 'LOW PRIORITY (save Wood+Brick if a settlement spot is already open)'} | Hand=${sumResources(self.resources)} (${sumResources(self.resources) > 7 ? 'TRIM TO <=7!' : 'safe <=7'}).`,
    );

    if (state.phase === 'main' && !plan.isWinningLine && tradesOfferedThisTurn === 0) {
      const cleverTrade = chooseCleverTradeOffer(
        state,
        botId,
        tracker ?? createCardTracker(),
        tradesOfferedThisTurn,
        goals,
        purposefulRoad,
      );
      if (cleverTrade && cleverTrade.type === 'offerTrade') {
        const targets = cleverTrade.toPlayerIds
          ? cleverTrade.toPlayerIds.map((id) => state.players[id]?.name ?? id).join(', ')
          : 'Table';
        lines.push(
          `CLEVER TRADE ADVISOR: Suggests offering [${formatResourceCounts(cleverTrade.give)}] -> [${formatResourceCounts(cleverTrade.get)}] to [${targets}] before ending turn or paying 4:1 bank.`,
        );
        if (plan.action.type === 'endTurn' || plan.usesExpensiveMaritime) {
          recommendedAction = cleverTrade;
        }
      }
    }
  }

  return {
    recommendedAction,
    isWinningLine,
    briefing: lines.join('\n'),
  };
}

export { BUILDING_COSTS };
