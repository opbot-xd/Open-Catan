import { useMemo } from 'react';
import {
  clientStateToRuleState,
  getActivePlayerId,
  getLegalCityVertices,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  type ClientGameState,
} from '@catan/shared';
import type { GameStore } from '../../store/types.js';

export interface LegalPlacements {
  activeId: string | null;
  isMyTurn: boolean;
  legalVertices: Set<string>;
  legalEdges: Set<string>;
  legalCities: Set<string>;
  canMoveRobber: boolean;
}

const EMPTY_PLACEMENTS = (activeId: string | null, isMyTurn: boolean): LegalPlacements => ({
  activeId,
  isMyTurn,
  legalVertices: new Set<string>(),
  legalEdges: new Set<string>(),
  legalCities: new Set<string>(),
  canMoveRobber: false,
});

export function useLegalPlacements(
  gameState: ClientGameState,
  selfId: string | null,
  buildMode: GameStore['buildMode'],
  previewOnly: boolean,
): LegalPlacements {
  return useMemo(() => {
    const activeId = getActivePlayerId(gameState);
    const isMyTurn = !previewOnly && selfId !== null && activeId === selfId;

    if (previewOnly || !selfId || !isMyTurn) {
      return EMPTY_PLACEMENTS(activeId, isMyTurn);
    }

    const ruleState = clientStateToRuleState(gameState);

    if (gameState.phase === 'setup' && gameState.setup) {
      if (gameState.setup.step === 'settlement') {
        return {
          ...EMPTY_PLACEMENTS(activeId, isMyTurn),
          legalVertices: new Set(getLegalSettlementVertices(ruleState, selfId, true)),
        };
      }
      return {
        ...EMPTY_PLACEMENTS(activeId, isMyTurn),
        legalEdges: new Set(
          getLegalRoadEdges(ruleState, selfId, gameState.setup.lastSettlementVertexId),
        ),
      };
    }

    if (gameState.phase === 'road_building') {
      return {
        ...EMPTY_PLACEMENTS(activeId, isMyTurn),
        legalEdges: new Set(getLegalRoadEdges(ruleState, selfId)),
      };
    }

    if (gameState.phase === 'robber_move') {
      return {
        ...EMPTY_PLACEMENTS(activeId, isMyTurn),
        canMoveRobber: true,
      };
    }

    if (gameState.phase === 'main' || gameState.phase === 'sbp') {
      if (buildMode === 'settlement') {
        return {
          ...EMPTY_PLACEMENTS(activeId, isMyTurn),
          legalVertices: new Set(getLegalSettlementVertices(ruleState, selfId, false)),
        };
      }
      if (buildMode === 'road') {
        return {
          ...EMPTY_PLACEMENTS(activeId, isMyTurn),
          legalEdges: new Set(getLegalRoadEdges(ruleState, selfId)),
        };
      }
      if (buildMode === 'city') {
        return {
          ...EMPTY_PLACEMENTS(activeId, isMyTurn),
          legalCities: new Set(getLegalCityVertices(ruleState, selfId)),
        };
      }
    }

    return EMPTY_PLACEMENTS(activeId, isMyTurn);
  }, [previewOnly, selfId, gameState, buildMode]);
}
