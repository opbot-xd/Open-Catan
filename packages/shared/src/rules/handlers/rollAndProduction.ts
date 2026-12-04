import { RESOURCES, TERRAIN_TO_RESOURCE } from '../../board/config.js';
import type { ActionRngContext, GameEvent, GameState, Resource, ResourceCounts } from '../../types.js';
import { claimPlayerResource, type ActionResult } from '../helpers.js';
import { getAllOccupiedVertices, sumResources } from '../queries.js';

export function handleRollDice(
  state: GameState,
  playerId: string,
  rngCtx: ActionRngContext,
  events: GameEvent[],
): ActionResult {
  // 1. Return any unclaimed pending claims from previous turns back to the bank
  const expiredClaims: Record<string, Partial<ResourceCounts>> = {};
  for (const [pId, p] of Object.entries(state.players)) {
    let hadAny = false;
    const pExp: Partial<ResourceCounts> = {};
    for (const r of RESOURCES) {
      const amt = p.pendingClaims[r];
      if (amt > 0) {
        state.bank[r] += amt;
        p.pendingClaims[r] = 0;
        pExp[r] = amt;
        hadAny = true;
      }
    }
    p.pendingClaimSources = {};
    if (hadAny) expiredClaims[pId] = pExp;
  }

  // 2. Roll dice
  const rolled = rngCtx.rollDice
    ? rngCtx.rollDice()
    : { d1: 3, d2: 4, seed: `roll-${state.turnNumber}`, rollId: `r-${state.turnNumber}` };
  const total = rolled.d1 + rolled.d2;
  const rollInfo = {
    rollId: rolled.rollId,
    seed: rolled.seed,
    d1: rolled.d1,
    d2: rolled.d2,
    total,
    rollerId: playerId,
  };
  state.lastRoll = rollInfo;
  state.stats.rollHistogram[total] = (state.stats.rollHistogram[total] ?? 0) + 1;
  events.push({
    type: 'diceRolled',
    roll: rollInfo,
    expiredClaims: Object.keys(expiredClaims).length > 0 ? expiredClaims : undefined,
  });

  if (total === 7) {
    const required: Record<string, number> = {};
    for (const pId of state.turnOrder) {
      const count = sumResources(state.players[pId].resources);
      if (count > 7) {
        required[pId] = Math.floor(count / 2);
      }
    }
    state.returnPhase = 'main';
    if (Object.keys(required).length > 0) {
      state.discardRequired = required;
      state.phase = 'discard';
      events.push({ type: 'discardRequired', required: { ...required } });
    } else {
      state.phase = 'robber_move';
    }
    state.stateVersion++;
    return { state, events };
  }

  // Non-7 production: compute entitlements per player & per hex
  const owedByResPlayer: Record<Resource, Record<string, number>> = {
    lumber: {},
    brick: {},
    wool: {},
    grain: {},
    ore: {},
  };
  const owedByResPlayerHex: Record<Resource, Record<string, Record<string, number>>> = {
    lumber: {},
    brick: {},
    wool: {},
    grain: {},
    ore: {},
  };

  const occupiedVerts = getAllOccupiedVertices(state);
  for (const hId of state.board.hexOrder) {
    if (hId === state.robberHexId) continue;
    const hex = state.board.hexes[hId];
    if (hex.numberToken !== total) continue;
    const res = TERRAIN_TO_RESOURCE[hex.terrain];
    if (!res) continue;

    for (const vId of state.board.hexToVertices[hId] ?? []) {
      const occ = occupiedVerts.get(vId);
      if (!occ) continue;
      const yieldAmt = occ.kind === 'city' ? 2 : 1;
      owedByResPlayer[res][occ.playerId] = (owedByResPlayer[res][occ.playerId] ?? 0) + yieldAmt;
      if (!owedByResPlayerHex[res][occ.playerId]) owedByResPlayerHex[res][occ.playerId] = {};
      owedByResPlayerHex[res][occ.playerId][hId] =
        (owedByResPlayerHex[res][occ.playerId][hId] ?? 0) + yieldAmt;
    }
  }

  const entitlements: Record<string, Partial<ResourceCounts>> = {};
  const shortages: Resource[] = [];

  for (const res of RESOURCES) {
    const playerMap = owedByResPlayer[res];
    const owedPlayers = Object.keys(playerMap).filter((id) => playerMap[id] > 0);
    if (owedPlayers.length === 0) continue;

    const totalOwed = owedPlayers.reduce((sum, id) => sum + playerMap[id], 0);
    const stock = state.bank[res];

    if (totalOwed <= stock) {
      state.bank[res] -= totalOwed;
      for (const pId of owedPlayers) {
        const amt = playerMap[pId];
        state.players[pId].pendingClaims[res] += amt;
        if (!entitlements[pId]) entitlements[pId] = {};
        entitlements[pId][res] = amt;
        state.stats.resourcesProduced[pId][res] += amt;
        for (const [hId, hAmt] of Object.entries(owedByResPlayerHex[res][pId] ?? {})) {
          if (!state.players[pId].pendingClaimSources[hId]) {
            state.players[pId].pendingClaimSources[hId] = {};
          }
          state.players[pId].pendingClaimSources[hId][res] =
            (state.players[pId].pendingClaimSources[hId][res] ?? 0) + hAmt;
        }
      }
    } else {
      shortages.push(res);
      // Bank shortage rule: only 1 player owed -> gets whatever is left; >1 owed -> nobody gets any
      if (owedPlayers.length === 1 && stock > 0) {
        const soleId = owedPlayers[0];
        state.bank[res] = 0;
        state.players[soleId].pendingClaims[res] += stock;
        if (!entitlements[soleId]) entitlements[soleId] = {};
        entitlements[soleId][res] = stock;
        state.stats.resourcesProduced[soleId][res] += stock;

        let remainingToAllocate = stock;
        for (const [hId, hAmt] of Object.entries(owedByResPlayerHex[res][soleId] ?? {})) {
          if (remainingToAllocate <= 0) break;
          const take = Math.min(remainingToAllocate, hAmt);
          if (!state.players[soleId].pendingClaimSources[hId]) {
            state.players[soleId].pendingClaimSources[hId] = {};
          }
          state.players[soleId].pendingClaimSources[hId][res] =
            (state.players[soleId].pendingClaimSources[hId][res] ?? 0) + take;
          remainingToAllocate -= take;
        }
      }
    }
  }

  events.push({ type: 'productionReserved', entitlements, shortages });

  // Auto-collect for players who opted in
  for (const pId of state.turnOrder) {
    if (state.players[pId].autoCollect) {
      for (const r of RESOURCES) {
        claimPlayerResource(state, pId, r, events, true);
      }
    }
  }

  state.phase = 'main';
  state.stateVersion++;
  return { state, events };
}
