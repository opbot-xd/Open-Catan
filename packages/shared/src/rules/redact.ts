import { RESOURCES } from '../board/config.js';
import type {
  ClientGameState,
  DiceRollInfo,
  GameEvent,
  GamePhase,
  GameState,
  GameStats,
  LobbySettings,
  OrderRollState,
  PlayerState,
  PublicPlayerState,
  SetupState,
  TradeOffer,
} from '../types.js';

export interface ClientStatePatch {
  stateVersion: number;
  phase: GamePhase;
  returnPhase: 'roll' | 'main' | 'sbp' | null;
  settings: LobbySettings;
  players: Record<string, PublicPlayerState>;
  self: PlayerState | null;
  turnOrder: string[];
  turnIndex: number;
  turnNumber: number;
  orderRoll: OrderRollState | null;
  setup: SetupState | null;
  lastRoll: DiceRollInfo | null;
  discardRequired: Record<string, number>;
  robberHexId: string;
  robberCandidates: string[];
  roadBuildingRemaining: number;
  sbpQueue: string[];
  sbpIndex: number;
  sbpOwnerId: string | null;
  bank: Record<string, number>;
  devDeckCount: number;
  tradeOffers: TradeOffer[];
  longestRoadHolder: string | null;
  longestRoadLength: number;
  largestArmyHolder: string | null;
  largestArmyCount: number;
  winnerId: string | null;
  stats?: GameStats;
}

function sumResources(res: Record<string, number>): number {
  let total = 0;
  for (const r of RESOURCES) total += res[r] ?? 0;
  return total;
}

export function toPublicPlayer(
  p: PlayerState,
  revealVP: boolean,
): PublicPlayerState {
  const pub: PublicPlayerState = {
    id: p.id,
    seatIndex: p.seatIndex,
    name: p.name,
    color: p.color,
    ready: p.ready,
    isHost: p.isHost,
    isBot: Boolean(p.isBot),
    ...(p.isBot ? { botKind: p.botKind ?? 'smart' } : {}),
    connected: p.connected,
    disconnectedAt: p.disconnectedAt,
    autoCollect: p.autoCollect,
    resourceCount: sumResources(p.resources),
    devCardCount: p.devCards.length,
    playedKnights: p.playedKnights,
    playedDevCards: {
      knight: p.playedDevCards?.knight ?? p.playedKnights ?? 0,
      roadBuilding: p.playedDevCards?.roadBuilding ?? 0,
      yearOfPlenty: p.playedDevCards?.yearOfPlenty ?? 0,
      monopoly: p.playedDevCards?.monopoly ?? 0,
    },
    playedDevThisTurn: p.playedDevThisTurn,
    pieces: {
      settlements: p.pieces.settlements.slice(),
      cities: p.pieces.cities.slice(),
      roads: p.pieces.roads.slice(),
    },
    pendingClaimCount: sumResources(p.pendingClaims),
  };

  if (revealVP) {
    pub.revealedVPCards = p.devCards.filter((c) => c.type === 'vp').length;
  }

  return pub;
}

export function redactPatch(
  state: GameState,
  viewerId: string | null,
  includeStats = state.phase === 'gameover',
): ClientStatePatch {
  const revealVP = state.phase === 'gameover';
  const publicPlayers: Record<string, PublicPlayerState> = {};

  for (const [id, p] of Object.entries(state.players)) {
    publicPlayers[id] = toPublicPlayer(p, revealVP);
  }

  const selfPlayer = viewerId && state.players[viewerId]
    ? structuredClone(state.players[viewerId])
    : null;

  return {
    stateVersion: state.stateVersion,
    phase: state.phase,
    returnPhase: state.returnPhase,
    settings: { ...state.settings },
    players: publicPlayers,
    self: selfPlayer,
    turnOrder: state.turnOrder.slice(),
    turnIndex: state.turnIndex,
    turnNumber: state.turnNumber,
    orderRoll: state.orderRoll
      ? {
          round: state.orderRoll.round,
          contenders: state.orderRoll.contenders.slice(),
          rollerIndex: state.orderRoll.rollerIndex,
          rolls: { ...state.orderRoll.rolls },
          lastTiedTotal: state.orderRoll.lastTiedTotal,
        }
      : null,
    setup: state.setup ? { ...state.setup } : null,
    lastRoll: state.lastRoll ? { ...state.lastRoll } : null,
    discardRequired: { ...state.discardRequired },
    robberHexId: state.robberHexId,
    robberCandidates: state.robberCandidates.slice(),
    roadBuildingRemaining: state.roadBuildingRemaining,
    sbpQueue: state.sbpQueue.slice(),
    sbpIndex: state.sbpIndex,
    sbpOwnerId: state.sbpOwnerId,
    bank: { ...state.bank },
    devDeckCount: state.devDeck.length,
    tradeOffers: state.tradeOffers.map((o) => ({
      ...o,
      toPlayerIds: o.toPlayerIds ? o.toPlayerIds.slice() : null,
      give: { ...o.give },
      get: { ...o.get },
      declinedBy: o.declinedBy.slice(),
      interestedBy: o.interestedBy.slice(),
    })),
    longestRoadHolder: state.longestRoadHolder,
    longestRoadLength: state.longestRoadLength,
    largestArmyHolder: state.largestArmyHolder,
    largestArmyCount: state.largestArmyCount,
    winnerId: state.winnerId,
    ...(includeStats ? { stats: structuredClone(state.stats) } : {}),
  };
}

export function redactState(
  state: GameState,
  viewerId: string | null,
): ClientGameState {
  const patch = redactPatch(state, viewerId, true);
  return {
    ...patch,
    stats: patch.stats ?? structuredClone(state.stats),
    bank: state.bank,
    board: state.board,
  };
}

export function applyClientPatch(
  prev: ClientGameState,
  patch: ClientStatePatch,
): ClientGameState {
  return {
    ...patch,
    stats: patch.stats ?? prev.stats,
    bank: {
      lumber: patch.bank.lumber ?? 0,
      brick: patch.bank.brick ?? 0,
      wool: patch.bank.wool ?? 0,
      grain: patch.bank.grain ?? 0,
      ore: patch.bank.ore ?? 0,
    },
    board: prev.board,
  };
}

export function redactEvent(
  event: GameEvent,
  viewerId: string | null,
): GameEvent {
  if (event.type === 'cardStolen') {
    if (viewerId === event.thiefId || viewerId === event.victimId) {
      return event;
    }
    const { resource: _hidden, ...rest } = event;
    return rest;
  }

  if (event.type === 'devCardBought') {
    if (viewerId === event.playerId) {
      return event;
    }
    const { card: _hidden, ...rest } = event;
    return rest;
  }

  if (event.type === 'cardsDiscarded') {
    if (viewerId === event.playerId) {
      return event;
    }
    const { resources: _hidden, ...rest } = event;
    return rest;
  }

  return event;
}
