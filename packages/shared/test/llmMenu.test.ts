import { describe, expect, it } from 'vitest';
import {
  applyAction,
  buildLlmDecisionPrompt,
  chooseSmartBotAction,
  classifyDecisionTier,
  createDefaultSettings,
  createLobbyState,
  createPlayerState,
  getActivePlayerId,
  getZeroChoiceBotAction,
  PLAYER_COLORS,
  redactState,
  startGameState,
  type GameState,
} from '../src/index.js';

function makeGame(seed = 'llm-menu-1', playerCount = 4): GameState {
  const settings = createDefaultSettings(seed, 3);
  settings.boardSize = 'standard';
  const lobby = createLobbyState(settings);
  const ids: string[] = [];
  for (let i = 0; i < playerCount; i++) {
    const id = `p_${i + 1}`;
    ids.push(id);
    lobby.players[id] = createPlayerState(
      id,
      i,
      i === 0 ? 'Gemini Aria' : `Bot ${i + 1}`,
      PLAYER_COLORS[i],
      i === 0,
      true,
      i === 0 ? 'llm' : 'smart',
    );
  }
  return startGameState(lobby, ids, `${seed}-deck`, 0, false).state;
}

describe('LLM Bot Menu & Zero-Choice Fast-Paths (@catan/shared/bot/llmMenu)', () => {
  it('skips LLM calls on zero-choice actions (rollDice without knight, claimAll, single victim, empty endTurn, unaffordable trade)', () => {
    let state = makeGame('llm-zero-1', 3);
    const [b1, b2] = state.turnOrder;

    // Fast-forward setup
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // 1. Pending claims -> claimAll
    state.players[b1].pendingClaims.ore = 2;
    expect(getZeroChoiceBotAction(redactState(state, b1), b1)).toEqual({ type: 'claimAll' });
    state.players[b1].pendingClaims.ore = 0;

    // 2. Roll phase without playable knight -> rollDice
    state.turnIndex = 0;
    state.phase = 'roll';
    state.players[b1].devCards = [];
    expect(getZeroChoiceBotAction(redactState(state, b1), b1)).toEqual({ type: 'rollDice' });

    // With playable knight -> needs LLM decision (null!)
    state.turnNumber = 4;
    state.players[b1].devCards = [{ id: 'k1', type: 'knight', boughtTurn: 1 }];
    expect(getZeroChoiceBotAction(redactState(state, b1), b1)).toBeNull();
    state.players[b1].devCards = [];

    // 3. Single robber candidate -> immediate stealCard
    state.phase = 'robber_steal';
    state.robberCandidates = [b2];
    expect(getZeroChoiceBotAction(redactState(state, b1), b1)).toEqual({
      type: 'stealCard',
      victimId: b2,
    });

    // 4. Main phase with empty hand -> immediate endTurn (0 LLM calls!)
    state.phase = 'main';
    state.players[b1].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
    expect(getZeroChoiceBotAction(redactState(state, b1), b1)).toEqual({ type: 'endTurn' });

    // 5. Unaffordable incoming trade -> immediate declineTrade (0 LLM calls!)
    state.turnIndex = 1;
    state.tradeOffers = [
      {
        id: 't_unaff',
        fromPlayerId: b2,
        toPlayerIds: null,
        give: { ore: 1 },
        get: { grain: 2 },
        declinedBy: [],
        interestedBy: [],
        createdAt: 1,
      },
    ];
    expect(getZeroChoiceBotAction(redactState(state, b1), b1)).toEqual({
      type: 'declineTrade',
      offerId: 't_unaff',
    });

    // 6. Discard with only 1 resource type -> uniquely forced!
    state.tradeOffers = [];
    state.phase = 'discard';
    state.discardRequired = { [b1]: 4 };
    state.players[b1].resources = { lumber: 8, brick: 0, wool: 0, grain: 0, ore: 0 };
    expect(getZeroChoiceBotAction(redactState(state, b1), b1)).toEqual({
      type: 'discardCards',
      resources: { lumber: 4 },
    });
  });

  it('builds 100% legal menus across setup, robber, discard, and 2-step Trade->City macros with proper tiering', () => {
    let state = makeGame('llm-macro-1', 3);
    const [b1, b2] = state.turnOrder;

    // Setup prompt must be DEEP tier and every menu action must be legal!
    const setupPrompt = buildLlmDecisionPrompt(redactState(state, b1), b1)!;
    expect(setupPrompt).toBeTruthy();
    expect(setupPrompt.tier).toBe('deep');
    expect(setupPrompt.options.length).toBeGreaterThanOrEqual(5);
    for (const opt of setupPrompt.options) {
      const check = applyAction(state, b1, opt.actions[0]);
      expect('state' in check).toBe(true);
    }

    // Complete setup
    while (state.phase === 'setup') {
      const active = getActivePlayerId(state)!;
      const act = chooseSmartBotAction(redactState(state, active), active)!;
      const res = applyAction(state, active, act);
      if ('error' in res) throw new Error(res.error);
      state = res.state;
    }

    // Main phase with 4 lumber + 2 grain + 2 ore -> should expose a 2-step MACRO: 4:1 Wood->Ore then Build City!
    state.turnIndex = 0;
    state.turnNumber = 6;
    state.phase = 'main';
    state.players[b1].resources = { lumber: 4, brick: 0, wool: 0, grain: 2, ore: 2 };
    // Put secret hidden resources & VP dev cards on opponent b2 to verify zero leaks in prompt!
    state.players[b2].resources = { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 5 };
    state.players[b2].devCards = [{ id: 'secret_vp', type: 'vp', boughtTurn: 1 }];

    const mainPrompt = buildLlmDecisionPrompt(redactState(state, b1), b1, { allowBanter: true })!;
    expect(mainPrompt.tier).toBe('tactical');
    expect(mainPrompt.allowEndTurnAfter).toBe(true);

    // Verify 2-step macro exists and executes legally step-by-step!
    const cityMacro = mainPrompt.options.find(
      (o) =>
        o.actions.length === 2 &&
        o.actions[0].type === 'maritimeTrade' &&
        o.actions[1].type === 'buildCity',
    );
    expect(cityMacro).toBeTruthy();
    const step1 = applyAction(state, b1, cityMacro!.actions[0]);
    expect('state' in step1).toBe(true);
    if ('state' in step1) {
      const step2 = applyAction(step1.state, b1, cityMacro!.actions[1]);
      expect('state' in step2).toBe(true);
    }

    // Zero hidden-info leak check: prompt must NOT contain opponent's secret dev card ID or exact resource breakdown
    expect(mainPrompt.userPrompt).not.toContain('secret_vp');
    expect(mainPrompt.userPrompt).not.toContain('5 Ore');

    // Endgame tier escalates to DEEP when at >= targetVP - 3 (e.g., 7 VP!)
    state.longestRoadHolder = b1;
    state.longestRoadLength = 5;
    state.largestArmyHolder = b1;
    state.largestArmyCount = 3;
    state.players[b1].devCards = [{ id: 'my_vp', type: 'vp', boughtTurn: 1 }];
    expect(classifyDecisionTier(redactState(state, b1), b1)).toBe('deep');

    // Discard menu produces valid exact-sum discard actions
    state.phase = 'discard';
    state.discardRequired = { [b1]: 4 };
    state.players[b1].resources = { lumber: 2, brick: 2, wool: 2, grain: 2, ore: 1 };
    const discardPrompt = buildLlmDecisionPrompt(redactState(state, b1), b1)!;
    expect(discardPrompt.options.length).toBeGreaterThanOrEqual(2);
    for (const opt of discardPrompt.options) {
      const res = applyAction(state, b1, opt.actions[0]);
      expect('state' in res).toBe(true);
    }
  });
});
