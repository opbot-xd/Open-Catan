import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultSettings,
  createLobbyState,
  createPlayerState,
  PLAYER_COLORS,
  startGameState,
  type GameEvent,
  type GameState,
} from '@catan/shared';
import { loadConfig } from '../src/config.js';
import { RoomTimers, shouldResetActiveTimer } from '../src/room/timers.js';

function makeInGameState(turnTimerSec = 60, sbpDurationSec = 30): GameState {
  const settings = createDefaultSettings('timer-test-seed', 3);
  settings.turnTimerSec = turnTimerSec;
  settings.sbpEnabled = true;
  settings.sbpDurationSec = sbpDurationSec;
  settings.sbpAllowMaritime = true;
  settings.sbpAllowPlayDevCards = true;

  const lobby = createLobbyState(settings);
  const ids = ['p1', 'p2', 'p3', 'p4'];
  ids.forEach((id, idx) => {
    lobby.players[id] = createPlayerState(id, idx, `Player ${idx + 1}`, PLAYER_COLORS[idx], idx === 0);
  });

  const started = startGameState(lobby, ids, 'deck-seed-1', 0, true);
  const state = started.state;
  state.phase = 'main';
  state.turnNumber = 5;
  state.turnIndex = 0;
  return state;
}

describe('shouldResetActiveTimer', () => {
  it('returns true only for building, playing a dev card, or accepted trades', () => {
    const resettingEvents: GameEvent[] = [
      { type: 'roadBuilt', playerId: 'p1', edgeId: 'e1' },
      { type: 'roadBuilt', playerId: 'p1', edgeId: 'e2', free: true },
      { type: 'settlementBuilt', playerId: 'p1', vertexId: 'v1' },
      { type: 'cityBuilt', playerId: 'p1', vertexId: 'v2' },
      { type: 'devCardPlayed', playerId: 'p1', cardType: 'knight' },
      { type: 'maritimeTraded', playerId: 'p1', giveResource: 'ore', giveAmount: 4, getResource: 'lumber' },
      { type: 'tradeAccepted', offerId: 'tr_1', fromPlayerId: 'p1', toPlayerId: 'p2' },
    ];
    for (const ev of resettingEvents) {
      expect(shouldResetActiveTimer([ev])).toBe(true);
    }

    expect(shouldResetActiveTimer([])).toBe(false);
    const nonResettingEvents: GameEvent[] = [
      {
        type: 'tradeOffered',
        offer: {
          id: 'tr_2',
          fromPlayerId: 'p1',
          toPlayerIds: null,
          give: { ore: 15 },
          get: { lumber: 1 },
          declinedBy: [],
          interestedBy: [],
          createdAt: 10,
        },
      },
      { type: 'tradeDeclined', offerId: 'tr_2', playerId: 'p2' },
      { type: 'tradeCancelled', offerId: 'tr_2' },
      { type: 'tradeInterested', offerId: 'tr_2', playerId: 'p3' },
      { type: 'devCardBought', playerId: 'p1' },
      { type: 'resourceClaimed', playerId: 'p1', resource: 'lumber', amount: 1 },
      { type: 'cardsDiscarded', playerId: 'p2', count: 4 },
    ];
    for (const ev of nonResettingEvents) {
      expect(shouldResetActiveTimer([ev])).toBe(false);
    }
  });
});

describe('RoomTimers.syncPhaseTimers', () => {
  let timers: RoomTimers;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    timers = new RoomTimers();
  });

  afterEach(() => {
    timers.dispose();
    vi.useRealTimers();
  });

  it('does not reset main-turn timer on trade offers/declines/cancels, dev card purchase, claims, or empty events', () => {
    const config = loadConfig();
    const state = makeInGameState(60, 30);
    const onTurnTimeout = vi.fn();
    const callbacks = {
      onSbpTimeout: vi.fn(),
      onSbpAutoSkip: vi.fn(),
      onTurnTimeout,
    };

    const t0 = Date.now();
    timers.syncPhaseTimers(state, config, callbacks, { forceReset: true });
    expect(timers.getDeadlines().turnDeadline).toBe(t0 + 60_000);

    const nonResettingBatches: GameEvent[][] = [
      [
        {
          type: 'tradeOffered',
          offer: {
            id: 'tr_abuse',
            fromPlayerId: 'p1',
            toPlayerIds: null,
            give: { ore: 15 },
            get: { lumber: 1 },
            declinedBy: [],
            interestedBy: [],
            createdAt: 10,
          },
        },
      ],
      [{ type: 'tradeInterested', offerId: 'tr_abuse', playerId: 'p2' }],
      [{ type: 'tradeDeclined', offerId: 'tr_abuse', playerId: 'p2' }],
      [{ type: 'tradeCancelled', offerId: 'tr_abuse' }],
      [{ type: 'devCardBought', playerId: 'p1' }],
      [{ type: 'resourceClaimed', playerId: 'p1', resource: 'lumber', amount: 1 }],
      [],
    ];

    for (const batch of nonResettingBatches) {
      vi.advanceTimersByTime(5_000);
      timers.syncPhaseTimers(state, config, callbacks, { events: batch });
      expect(timers.getDeadlines().turnDeadline).toBe(t0 + 60_000);
    }

    // 35s elapsed so far; advancing remaining 25s should fire onTurnTimeout right at t0 + 60s
    vi.advanceTimersByTime(24_999);
    expect(onTurnTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onTurnTimeout).toHaveBeenCalledTimes(1);
    expect(timers.getDeadlines().turnDeadline).toBeNull();
  });

  it('resets main-turn timer on construction, dev card play, and accepted bank or player trades', () => {
    const config = loadConfig();
    const state = makeInGameState(60, 30);
    const onTurnTimeout = vi.fn();
    const callbacks = {
      onSbpTimeout: vi.fn(),
      onSbpAutoSkip: vi.fn(),
      onTurnTimeout,
    };

    timers.syncPhaseTimers(state, config, callbacks, { forceReset: true });

    const resettingBatches: GameEvent[][] = [
      [{ type: 'roadBuilt', playerId: 'p1', edgeId: 'e1' }],
      [{ type: 'settlementBuilt', playerId: 'p1', vertexId: 'v1' }],
      [{ type: 'cityBuilt', playerId: 'p1', vertexId: 'v1' }],
      [{ type: 'devCardPlayed', playerId: 'p1', cardType: 'yearOfPlenty' }],
      [{ type: 'maritimeTraded', playerId: 'p1', giveResource: 'lumber', giveAmount: 4, getResource: 'ore' }],
      [{ type: 'tradeAccepted', offerId: 'tr_1', fromPlayerId: 'p1', toPlayerId: 'p2' }],
    ];

    for (const batch of resettingBatches) {
      vi.advanceTimersByTime(25_000);
      const resetAt = Date.now();
      timers.syncPhaseTimers(state, config, callbacks, { events: batch });
      expect(timers.getDeadlines().turnDeadline).toBe(resetAt + 60_000);
      expect(onTurnTimeout).not.toHaveBeenCalled();
    }

    // Timeout now fires 60s after the final reset
    vi.advanceTimersByTime(59_999);
    expect(onTurnTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onTurnTimeout).toHaveBeenCalledTimes(1);
  });

  it('resets on phase/turn transitions, keeps discard timer during intermediate discards, and clears on lobby/gameover', () => {
    const config = loadConfig();
    const state = makeInGameState(60, 30);
    state.phase = 'roll';
    const onTurnTimeout = vi.fn();
    const callbacks = {
      onSbpTimeout: vi.fn(),
      onSbpAutoSkip: vi.fn(),
      onTurnTimeout,
    };

    const tRoll = Date.now();
    timers.syncPhaseTimers(state, config, callbacks, { forceReset: true });
    expect(timers.getDeadlines().turnDeadline).toBe(tRoll + 60_000);

    // Discard phase with 2 players discarding: first discard does not reset, phase transition to robber_move does
    vi.advanceTimersByTime(15_000);
    state.phase = 'discard';
    state.discardRequired = { p2: 4, p3: 4 };
    const tDiscard = Date.now();
    timers.syncPhaseTimers(state, config, callbacks, {
      events: [{ type: 'discardRequired', required: { p2: 4, p3: 4 } }],
    });
    expect(timers.getDeadlines().turnDeadline).toBe(tDiscard + 60_000);

    vi.advanceTimersByTime(10_000);
    delete state.discardRequired.p2;
    timers.syncPhaseTimers(state, config, callbacks, {
      events: [{ type: 'cardsDiscarded', playerId: 'p2', count: 4 }],
    });
    expect(timers.getDeadlines().turnDeadline).toBe(tDiscard + 60_000);

    vi.advanceTimersByTime(10_000);
    state.discardRequired = {};
    state.phase = 'robber_move';
    const tRobber = Date.now();
    timers.syncPhaseTimers(state, config, callbacks, {
      events: [{ type: 'cardsDiscarded', playerId: 'p3', count: 4 }],
    });
    expect(timers.getDeadlines().turnDeadline).toBe(tRobber + 60_000);

    // Transition to main resets
    vi.advanceTimersByTime(10_000);
    state.phase = 'main';
    const tMain = Date.now();
    timers.syncPhaseTimers(state, config, callbacks, {
      events: [{ type: 'robberMoved', playerId: 'p1', hexId: 'h1', candidates: [] }],
    });
    expect(timers.getDeadlines().turnDeadline).toBe(tMain + 60_000);

    // Next turn in same phase name (e.g. if turnIndex/turnNumber changed) resets
    vi.advanceTimersByTime(10_000);
    state.turnNumber = 6;
    state.turnIndex = 1;
    state.phase = 'roll';
    const tNextTurn = Date.now();
    timers.syncPhaseTimers(state, config, callbacks, {
      events: [{ type: 'turnStarted', playerId: 'p2', turnNumber: 6 }],
    });
    expect(timers.getDeadlines().turnDeadline).toBe(tNextTurn + 60_000);

    // Entering gameover clears all timers
    state.phase = 'gameover';
    timers.syncPhaseTimers(state, config, callbacks, {
      events: [{ type: 'gameWon', winnerId: 'p2', vpBreakdown: { p2: 10 } }],
    });
    expect(timers.getDeadlines()).toEqual({ turnDeadline: null, sbpDeadline: null });
    vi.advanceTimersByTime(120_000);
    expect(onTurnTimeout).not.toHaveBeenCalled();

    // Entering lobby clears all timers
    state.phase = 'main';
    timers.syncPhaseTimers(state, config, callbacks, { forceReset: true });
    expect(timers.getDeadlines().turnDeadline).not.toBeNull();
    state.phase = 'lobby';
    timers.syncPhaseTimers(state, config, callbacks, { forceReset: true });
    expect(timers.getDeadlines()).toEqual({ turnDeadline: null, sbpDeadline: null });
  });

  it('in SBP, only resets sbpDeadline on qualifying actions or sbpIndex advance, while preserving auto-skip evaluation', () => {
    const config = loadConfig({ sbpAutoSkipMs: 1_500 });
    const state = makeInGameState(60, 30);
    state.phase = 'sbp';
    state.sbpOwnerId = 'p1';
    state.sbpQueue = ['p4', 'p2'];
    state.sbpIndex = 0;

    // Give p4 enough resources to buy 1 dev card (ore, wool, grain) so auto-skip doesn't start initially
    state.players.p4.resources = { lumber: 0, brick: 0, wool: 1, grain: 1, ore: 1 };

    const onSbpTimeout = vi.fn();
    const onSbpAutoSkip = vi.fn();
    const callbacks = {
      onSbpTimeout,
      onSbpAutoSkip,
      onTurnTimeout: vi.fn(),
    };

    const tStart = Date.now();
    timers.syncPhaseTimers(state, config, callbacks, {
      events: [
        { type: 'sbpStarted', ownerId: 'p1', queue: ['p4', 'p2'] },
        { type: 'sbpAdvanced', playerId: 'p4' },
      ],
    });
    expect(timers.getDeadlines()).toEqual({ turnDeadline: null, sbpDeadline: tStart + 30_000 });

    // Non-resetting resourceClaimed or empty event does not reset sbpDeadline
    vi.advanceTimersByTime(10_000);
    timers.syncPhaseTimers(state, config, callbacks, {
      events: [{ type: 'resourceClaimed', playerId: 'p4', resource: 'ore', amount: 1 }],
    });
    expect(timers.getDeadlines().sbpDeadline).toBe(tStart + 30_000);

    // Buying a dev card does NOT reset sbpDeadline, and since p4 can no longer afford anything, auto-skip arms!
    vi.advanceTimersByTime(5_000);
    state.players.p4.resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
    timers.syncPhaseTimers(state, config, callbacks, {
      events: [{ type: 'devCardBought', playerId: 'p4' }],
    });
    expect(timers.getDeadlines().sbpDeadline).toBe(tStart + 30_000);
    vi.advanceTimersByTime(1_500);
    expect(onSbpAutoSkip).toHaveBeenCalledTimes(1);
    expect(onSbpAutoSkip).toHaveBeenCalledWith('p4');

    // Give p4 resources again and test resetting actions in SBP
    state.players.p4.resources = { lumber: 5, brick: 5, wool: 5, grain: 5, ore: 5 };
    for (const ev of [
      { type: 'roadBuilt', playerId: 'p4', edgeId: 'e1' },
      { type: 'settlementBuilt', playerId: 'p4', vertexId: 'v1' },
      { type: 'cityBuilt', playerId: 'p4', vertexId: 'v1' },
      { type: 'devCardPlayed', playerId: 'p4', cardType: 'knight' },
      { type: 'maritimeTraded', playerId: 'p4', giveResource: 'lumber', giveAmount: 4, getResource: 'ore' },
    ] satisfies GameEvent[]) {
      vi.advanceTimersByTime(8_000);
      const resetAt = Date.now();
      timers.syncPhaseTimers(state, config, callbacks, { events: [ev] });
      expect(timers.getDeadlines().sbpDeadline).toBe(resetAt + 30_000);
    }

    // Advancing sbpIndex to p2 resets sbpDeadline
    vi.advanceTimersByTime(7_000);
    state.sbpIndex = 1;
    state.players.p2.resources = { lumber: 2, brick: 2, wool: 2, grain: 2, ore: 2 };
    const tNextSbp = Date.now();
    timers.syncPhaseTimers(state, config, callbacks, {
      events: [{ type: 'sbpAdvanced', playerId: 'p2' }],
    });
    expect(timers.getDeadlines().sbpDeadline).toBe(tNextSbp + 30_000);

    vi.advanceTimersByTime(30_000);
    expect(onSbpTimeout).toHaveBeenCalledTimes(1);
  });
});
