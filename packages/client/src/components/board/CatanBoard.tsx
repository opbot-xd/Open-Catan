import React, { useEffect, useState } from 'react';
import type { ClientGameState, Resource } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { useGameStore } from '../../store/gameStore.js';
import { BoardControls } from './BoardControls.js';
import { BoardDefsAndCoast } from './BoardDefsAndCoast.js';
import { HarborsLayer } from './HarborsLayer.js';
import { HexesLayer } from './HexesLayer.js';
import { PiecesLayer } from './PiecesLayer.js';
import { PlacementGhostsLayer } from './PlacementGhostsLayer.js';
import { useBoardViewport } from './useBoardViewport.js';
import { useLegalPlacements } from './useLegalPlacements.js';

export { COLOR_HEX } from '../../utils/playerColors.js';

interface CatanBoardProps {
  gameState: ClientGameState;
  selfId: string | null;
  previewOnly?: boolean;
}

export const CatanBoard: React.FC<CatanBoardProps> = React.memo(({
  gameState,
  selfId,
  previewOnly = false,
}) => {
  const board = gameState.board;
  const buildMode = useGameStore((s) => s.buildMode);
  const confirmTarget = useGameStore((s) => s.confirmTarget);
  const setConfirmTarget = useGameStore((s) => s.setConfirmTarget);
  const uiSettings = useGameStore((s) => s.uiSettings);
  const diceVisualSettled = useGameStore((s) => s.diceVisualSettled);
  const boardShakeTrigger = useGameStore((s) => s.boardShakeTrigger);
  const longestRoadShimmerUntil = useGameStore((s) => s.longestRoadShimmerUntil);

  const [shaking, setShaking] = useState(false);

  useEffect(() => {
    if (boardShakeTrigger > 0) {
      setShaking(true);
      const t = setTimeout(() => setShaking(false), 380);
      return () => clearTimeout(t);
    }
  }, [boardShakeTrigger]);

  const { legalVertices, legalEdges, legalCities, canMoveRobber } = useLegalPlacements(
    gameState,
    selfId,
    buildMode,
    previewOnly,
  );

  const viewport = useBoardViewport({
    board,
    previewOnly,
    legalVertices,
    legalCities,
    legalEdges,
  });

  const selfClaimsByHex = diceVisualSettled ? gameState.self?.pendingClaimSources ?? {} : {};
  const lastRollTotal = diceVisualSettled ? gameState.lastRoll?.total ?? null : null;
  const lastRollId = diceVisualSettled ? gameState.lastRoll?.rollId ?? null : null;
  const showShimmer = longestRoadShimmerUntil > Date.now();
  const longestHolder = gameState.longestRoadHolder;
  const myColor = selfId ? gameState.players[selfId]?.color ?? 'red' : 'red';

  const handleVertexClick = (vId: string) => {
    if (viewport.dragRef.current.moved || previewOnly) return;
    if (gameState.phase === 'setup') {
      wsClient.sendAction({ type: 'placeSetupSettlement', vertexId: vId });
      return;
    }
    if (legalCities.has(vId)) {
      if (uiSettings.confirmCitiesAndRoads) {
        setConfirmTarget({ kind: 'city', id: vId });
      } else {
        wsClient.sendAction({ type: 'buildCity', vertexId: vId });
      }
      return;
    }
    if (legalVertices.has(vId)) {
      wsClient.sendAction({ type: 'buildSettlement', vertexId: vId });
    }
  };

  const handleEdgeClick = (eId: string) => {
    if (viewport.dragRef.current.moved || previewOnly) return;
    if (gameState.phase === 'setup') {
      wsClient.sendAction({ type: 'placeSetupRoad', edgeId: eId });
      return;
    }
    if (gameState.phase === 'road_building') {
      if (uiSettings.confirmCitiesAndRoads) {
        setConfirmTarget({ kind: 'freeRoad', id: eId });
      } else {
        wsClient.sendAction({ type: 'placeFreeRoad', edgeId: eId });
      }
      return;
    }
    if (legalEdges.has(eId)) {
      wsClient.sendAction({ type: 'buildRoad', edgeId: eId });
    }
  };

  const handleHexClick = (hexId: string) => {
    if (viewport.dragRef.current.moved || previewOnly) return;
    if (canMoveRobber && hexId !== gameState.robberHexId) {
      wsClient.sendAction({ type: 'moveRobber', hexId });
      return;
    }
    const claims = selfClaimsByHex[hexId];
    if (claims) {
      for (const res of Object.keys(claims) as Resource[]) {
        if ((claims[res] ?? 0) > 0) {
          wsClient.sendAction({ type: 'claimResource', resource: res });
        }
      }
    }
  };

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }} className={shaking ? 'board-shake' : ''}>
      <svg
        ref={viewport.svgRef}
        viewBox={`${viewport.vbX} ${viewport.vbY} ${viewport.vbW} ${viewport.vbH}`}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          touchAction: 'none',
          cursor: viewport.dragRef.current.active ? 'grabbing' : 'grab',
        }}
        onPointerDown={viewport.handlePointerDown}
        onPointerMove={viewport.handlePointerMove}
        onPointerUp={viewport.handlePointerUp}
        onPointerLeave={viewport.handlePointerUp}
        onWheel={viewport.handleWheel}
        onTouchMove={viewport.handleTouchMove}
        onTouchEnd={viewport.handleTouchEnd}
        onDoubleClick={() => !previewOnly && viewport.recenter()}
      >
        <BoardDefsAndCoast board={board} />
        <HarborsLayer board={board} />
        <HexesLayer
          board={board}
          phase={gameState.phase}
          robberHexId={gameState.robberHexId}
          lastRollTotal={lastRollTotal}
          lastRollId={lastRollId}
          canMoveRobber={canMoveRobber}
          previewOnly={previewOnly}
          selfClaimsByHex={selfClaimsByHex}
          onHexClick={handleHexClick}
        />
        <PiecesLayer
          board={board}
          players={gameState.players}
          longestHolder={longestHolder}
          showShimmer={showShimmer}
          colorblindMode={uiSettings.colorblindMode}
        />
        {!previewOnly && (
          <PlacementGhostsLayer
            board={board}
            myColor={myColor}
            legalEdges={legalEdges}
            legalVertices={legalVertices}
            legalCities={legalCities}
            hoverEdge={viewport.hoverEdge}
            hoverVertex={viewport.hoverVertex}
            setHoverEdge={viewport.setHoverEdge}
            setHoverVertex={viewport.setHoverVertex}
            onEdgeClick={handleEdgeClick}
            onVertexClick={handleVertexClick}
          />
        )}
      </svg>

      {!previewOnly && (
        <BoardControls
          confirmTarget={confirmTarget}
          setConfirmTarget={setConfirmTarget}
          onZoomIn={() => viewport.setZoom((z) => Math.min(2.6, z * 1.06))}
          onZoomOut={() => viewport.setZoom((z) => Math.max(0.75, z / 1.06))}
          onRecenter={viewport.recenter}
        />
      )}
    </div>
  );
});
