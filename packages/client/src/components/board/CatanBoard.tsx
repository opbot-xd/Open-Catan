import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getLegalCityVertices,
  getLegalRoadEdges,
  getLegalSettlementVertices,
  hexCornerPoint,
  HEX_SIZE,
  type ClientGameState,
  type PlayerColor,
  type Resource,
} from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { wsClient } from '../../net/wsClient.js';
import { useGameStore } from '../../store/gameStore.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';

export const COLOR_HEX: Record<PlayerColor, { fill: string; stroke: string; text: string; pattern: string }> = {
  red: { fill: '#dc2626', stroke: '#7f1d1d', text: '#ffffff', pattern: '▲' },
  blue: { fill: '#2563eb', stroke: '#1e3a8a', text: '#ffffff', pattern: '●' },
  orange: { fill: '#ea580c', stroke: '#7c2d12', text: '#ffffff', pattern: '◆' },
  white: { fill: '#f1f5f9', stroke: '#334155', text: '#0f172a', pattern: '■' },
  green: { fill: '#16a34a', stroke: '#14532d', text: '#ffffff', pattern: '✚' },
  brown: { fill: '#92400e', stroke: '#451a03', text: '#ffffff', pattern: '★' },
  purple: { fill: '#9333ea', stroke: '#4c1d95', text: '#ffffff', pattern: '✦' },
  pink: { fill: '#ec4899', stroke: '#831843', text: '#ffffff', pattern: '♥' },
  teal: { fill: '#0d9488', stroke: '#134e4a', text: '#ffffff', pattern: '⬡' },
  black: { fill: '#1f2937', stroke: '#cbd5e1', text: '#ffffff', pattern: '⬢' },
};

const RESOURCE_COLOR: Record<Resource, string> = {
  lumber: '#15803d',
  brick: '#b45309',
  wool: '#65a30d',
  grain: '#ca8a04',
  ore: '#475569',
};

const RESOURCE_HEX_ART: Record<Resource, string> = {
  lumber: 'hex_forest',
  brick: 'hex_hills',
  wool: 'hex_pasture',
  grain: 'hex_fields',
  ore: 'hex_mountains',
};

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

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; panX: number; panY: number; moved: boolean }>({
    active: false,
    startX: 0,
    startY: 0,
    panX: 0,
    panY: 0,
    moved: false,
  });
  const pinchDistRef = useRef<number | null>(null);
  const [hoverVertex, setHoverVertex] = useState<string | null>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);

  useEffect(() => {
    if (boardShakeTrigger > 0) {
      setShaking(true);
      const t = setTimeout(() => setShaking(false), 380);
      return () => clearTimeout(t);
    }
  }, [boardShakeTrigger]);

  // Compute bounding box for auto-fit
  const bounds = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const v of Object.values(board.vertices)) {
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
    const pad = 104;
    return {
      x: minX - pad,
      y: minY - pad,
      w: maxX - minX + pad * 2,
      h: maxY - minY + pad * 2,
    };
  }, [board]);

  const activeId = useMemo(() => {
    if (gameState.phase === 'setup' && gameState.setup) {
      return gameState.turnOrder[gameState.setup.orderIndex] ?? null;
    }
    if (gameState.phase === 'sbp' || gameState.returnPhase === 'sbp') {
      return gameState.sbpQueue[gameState.sbpIndex] ?? null;
    }
    if (gameState.phase === 'lobby' || gameState.phase === 'gameover') return null;
    return gameState.turnOrder[gameState.turnIndex] ?? null;
  }, [gameState]);

  const isMyTurn = !previewOnly && selfId !== null && activeId === selfId;

  // Compute legal placements using shared helpers (reconstructing minimal state view)
  const { legalVertices, legalEdges, legalCities, canMoveRobber } = useMemo(() => {
    if (previewOnly || !selfId || !isMyTurn) {
      return {
        legalVertices: new Set<string>(),
        legalEdges: new Set<string>(),
        legalCities: new Set<string>(),
        canMoveRobber: false,
      };
    }

    // Build synthetic PlayerState map with pieces for shared geometry checks
    const synthPlayers: Record<string, any> = {};
    for (const [id, p] of Object.entries(gameState.players)) {
      synthPlayers[id] = { ...p, resources: gameState.self?.id === id ? gameState.self.resources : { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 }, devCards: [], pendingClaims: { lumber: 0, brick: 0, wool: 0, grain: 0, ore: 0 }, pendingClaimSources: {} };
    }
    const synthState: any = { ...gameState, players: synthPlayers, devDeck: [] };

    if (gameState.phase === 'setup' && gameState.setup) {
      if (gameState.setup.step === 'settlement') {
        return {
          legalVertices: new Set(getLegalSettlementVertices(synthState, selfId, true)),
          legalEdges: new Set<string>(),
          legalCities: new Set<string>(),
          canMoveRobber: false,
        };
      }
      return {
        legalVertices: new Set<string>(),
        legalEdges: new Set(getLegalRoadEdges(synthState, selfId, gameState.setup.lastSettlementVertexId)),
        legalCities: new Set<string>(),
        canMoveRobber: false,
      };
    }

    if (gameState.phase === 'road_building') {
      return {
        legalVertices: new Set<string>(),
        legalEdges: new Set(getLegalRoadEdges(synthState, selfId)),
        legalCities: new Set<string>(),
        canMoveRobber: false,
      };
    }

    if (gameState.phase === 'robber_move') {
      return {
        legalVertices: new Set<string>(),
        legalEdges: new Set<string>(),
        legalCities: new Set<string>(),
        canMoveRobber: true,
      };
    }

    if (gameState.phase === 'main' || gameState.phase === 'sbp') {
      if (buildMode === 'settlement') {
        return {
          legalVertices: new Set(getLegalSettlementVertices(synthState, selfId, false)),
          legalEdges: new Set<string>(),
          legalCities: new Set<string>(),
          canMoveRobber: false,
        };
      }
      if (buildMode === 'road') {
        return {
          legalVertices: new Set<string>(),
          legalEdges: new Set(getLegalRoadEdges(synthState, selfId)),
          legalCities: new Set<string>(),
          canMoveRobber: false,
        };
      }
      if (buildMode === 'city') {
        return {
          legalVertices: new Set<string>(),
          legalEdges: new Set<string>(),
          legalCities: new Set(getLegalCityVertices(synthState, selfId)),
          canMoveRobber: false,
        };
      }
    }

    return {
      legalVertices: new Set<string>(),
      legalEdges: new Set<string>(),
      legalCities: new Set<string>(),
      canMoveRobber: false,
    };
  }, [previewOnly, selfId, isMyTurn, gameState, buildMode]);

  const recenter = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const clientToSvgCoords = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const rect = svg.getBoundingClientRect();
      const vbW = bounds.w / zoom;
      const vbH = bounds.h / zoom;
      const vbX = bounds.x + (bounds.w - vbW) / 2 - pan.x;
      const vbY = bounds.y + (bounds.h - vbH) / 2 - pan.y;
      const scaleX = rect.width / vbW;
      const scaleY = rect.height / vbH;
      const scale = Math.min(scaleX, scaleY);
      const renderedW = vbW * scale;
      const renderedH = vbH * scale;
      const offsetX = rect.left + (rect.width - renderedW) / 2;
      const offsetY = rect.top + (rect.height - renderedH) / 2;
      return {
        x: vbX + (clientX - offsetX) / scale,
        y: vbY + (clientY - offsetY) / scale,
      };
    },
    [bounds, zoom, pan],
  );

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (previewOnly) return;
    if (e.button !== 0) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      panX: pan.x,
      panY: pan.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (previewOnly) return;
    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 4) {
        dragRef.current.moved = true;
        const svg = svgRef.current;
        if (svg) {
          const rect = svg.getBoundingClientRect();
          const factor = (bounds.w / zoom) / Math.max(1, rect.width);
          setPan({
            x: dragRef.current.panX + dx * factor,
            y: dragRef.current.panY + dy * factor,
          });
        }
      }
      return;
    }

    // Snap radius hover detection for vertices/edges
    if (legalVertices.size > 0 || legalCities.size > 0) {
      const pt = clientToSvgCoords(e.clientX, e.clientY);
      const pool = legalVertices.size > 0 ? legalVertices : legalCities;
      let bestId: string | null = null;
      let bestDist = 26;
      for (const vId of pool) {
        const v = board.vertices[vId];
        const d = Math.hypot(pt.x - v.x, pt.y - v.y);
        if (d < bestDist) {
          bestDist = d;
          bestId = vId;
        }
      }
      setHoverVertex(bestId);
      setHoverEdge(null);
    } else if (legalEdges.size > 0) {
      const pt = clientToSvgCoords(e.clientX, e.clientY);
      let bestId: string | null = null;
      let bestDist = 24;
      for (const eId of legalEdges) {
        const [v1Id, v2Id] = board.edgeToVertices[eId];
        const v1 = board.vertices[v1Id];
        const v2 = board.vertices[v2Id];
        const mx = (v1.x + v2.x) / 2;
        const my = (v1.y + v2.y) / 2;
        const d = Math.hypot(pt.x - mx, pt.y - my);
        if (d < bestDist) {
          bestDist = d;
          bestId = eId;
        }
      }
      setHoverEdge(bestId);
      setHoverVertex(null);
    } else {
      if (hoverVertex) setHoverVertex(null);
      if (hoverEdge) setHoverEdge(null);
    }
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (previewOnly) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.04 : 1 / 1.04;
    setZoom((z) => Math.max(0.75, Math.min(3.2, z * factor)));
  };

  const handleTouchMove = (e: React.TouchEvent<SVGSVGElement>) => {
    if (previewOnly || e.touches.length !== 2) return;
    const d = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY,
    );
    if (pinchDistRef.current !== null) {
      const ratio = d / pinchDistRef.current;
      setZoom((z) => Math.max(0.75, Math.min(3.2, z * ratio)));
    }
    pinchDistRef.current = d;
  };

  const handleTouchEnd = () => {
    pinchDistRef.current = null;
  };

  const handleVertexClick = (vId: string) => {
    if (dragRef.current.moved || previewOnly) return;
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
    if (dragRef.current.moved || previewOnly) return;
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
    if (dragRef.current.moved || previewOnly) return;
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

  const vbW = bounds.w / zoom;
  const vbH = bounds.h / zoom;
  const vbX = bounds.x + (bounds.w - vbW) / 2 - pan.x;
  const vbY = bounds.y + (bounds.h - vbH) / 2 - pan.y;

  const selfClaimsByHex = diceVisualSettled ? gameState.self?.pendingClaimSources ?? {} : {};
  const lastRollTotal = diceVisualSettled ? gameState.lastRoll?.total ?? null : null;
  const lastRollId = diceVisualSettled ? gameState.lastRoll?.rollId ?? null : null;
  const showShimmer = longestRoadShimmerUntil > Date.now();
  const longestHolder = gameState.longestRoadHolder;

  const myColor = selfId ? gameState.players[selfId]?.color ?? 'red' : 'red';
  const myPalette = COLOR_HEX[myColor];

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }} className={shaking ? 'board-shake' : ''}>
      <svg
        ref={svgRef}
        viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
        style={{ width: '100%', height: '100%', display: 'block', touchAction: 'none', cursor: dragRef.current.active ? 'grabbing' : 'grab' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onWheel={handleWheel}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onDoubleClick={() => !previewOnly && recenter()}
      >
        <defs>
          {board.hexOrder.map((hId) => {
            const hex = board.hexes[hId];
            const pts = Array.from({ length: 6 }, (_, i) => {
              const p = hexCornerPoint(hex.center, i, HEX_SIZE + 0.5);
              return `${p.x},${p.y}`;
            }).join(' ');
            return (
              <clipPath key={`clip-${hId}`} id={`hex-clip-${hId}`}>
                <polygon points={pts} />
              </clipPath>
            );
          })}
          <filter id="glow-gold" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="5.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="glow-white" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="6" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="token-shadow" x="-25%" y="-25%" width="150%" height="150%">
            <feDropShadow dx="0" dy="2" stdDeviation="2.2" floodColor="#000000" floodOpacity="0.65" />
          </filter>
          <clipPath id="port-circle-clip">
            <circle cx="0" cy="0" r="23" />
          </clipPath>
        </defs>

        {/* Thick Island Coastline Boundary */}
        <g pointerEvents="none">
          {board.coastalEdges.map((eId) => {
            const [v1Id, v2Id] = board.edgeToVertices[eId];
            const v1 = board.vertices[v1Id];
            const v2 = board.vertices[v2Id];
            return (
              <line
                key={`coast-outer-${eId}`}
                x1={v1.x}
                y1={v1.y}
                x2={v2.x}
                y2={v2.y}
                stroke="#2a1a0e"
                strokeWidth={22}
                strokeLinecap="round"
              />
            );
          })}
          {board.coastalEdges.map((eId) => {
            const [v1Id, v2Id] = board.edgeToVertices[eId];
            const v1 = board.vertices[v1Id];
            const v2 = board.vertices[v2Id];
            return (
              <line
                key={`coast-sand-${eId}`}
                x1={v1.x}
                y1={v1.y}
                x2={v2.x}
                y2={v2.y}
                stroke="#e9d2a2"
                strokeWidth={14}
                strokeLinecap="round"
              />
            );
          })}
          {board.coastalEdges.map((eId) => {
            const [v1Id, v2Id] = board.edgeToVertices[eId];
            const v1 = board.vertices[v1Id];
            const v2 = board.vertices[v2Id];
            return (
              <line
                key={`coast-trim-${eId}`}
                x1={v1.x}
                y1={v1.y}
                x2={v2.x}
                y2={v2.y}
                stroke="#a67432"
                strokeWidth={8}
                strokeLinecap="round"
              />
            );
          })}
        </g>

        {/* Harbors */}
        {board.harbors.map((h) => {
          const v1 = board.vertices[h.v1];
          const v2 = board.vertices[h.v2];
          const midX = (v1.x + v2.x) / 2;
          const midY = (v1.y + v2.y) / 2;
          const cx = midX + h.outwardNormal.x * 26;
          const cy = midY + h.outwardNormal.y * 26;
          const ox = midX + h.outwardNormal.x * 69;
          const oy = midY + h.outwardNormal.y * 69;
          const isGeneric = h.type === 'generic';
          const sailColor = isGeneric ? '#334155' : RESOURCE_COLOR[h.type as Resource];

          return (
            <g key={h.id} filter="url(#token-shadow)">
              <line x1={v1.x} y1={v1.y} x2={cx} y2={cy} stroke="#78350f" strokeWidth={5.5} strokeLinecap="round" />
              <line x1={v2.x} y1={v2.y} x2={cx} y2={cy} stroke="#78350f" strokeWidth={5.5} strokeLinecap="round" />
              <line x1={v1.x} y1={v1.y} x2={cx} y2={cy} stroke="#d97706" strokeWidth={2.4} strokeLinecap="round" />
              <line x1={v2.x} y1={v2.y} x2={cx} y2={cy} stroke="#d97706" strokeWidth={2.4} strokeLinecap="round" />

              {/* Classic parchment ship circle + high-contrast dark rate pill */}
              <g transform={`translate(${cx}, ${cy})`}>
                <circle cx={0} cy={0} r={18} fill="#fef3c7" stroke="#78350f" strokeWidth={2.8} />
                <path d="M-11,2 L11,2 L7,9 L-7,9 Z" fill="#78350f" />
                <path d="M-1,-13 L-1,1 L10,-3 Z" fill={sailColor} />
                <rect x={-14} y={9} width={28} height={13} rx={6.5} fill="#0f172a" stroke="#fbbf24" strokeWidth={1.4} />
                <text
                  x={0}
                  y={18.8}
                  textAnchor="middle"
                  fill="#fde047"
                  fontFamily="system-ui, sans-serif"
                  fontWeight={900}
                  fontSize={9.5}
                >
                  {isGeneric ? '3:1' : '2:1'}
                </text>
              </g>

              {/* Circular central resource medallion (or ? medallion for 3:1) outside the ship circle */}
              {isGeneric ? (
                <g transform={`translate(${ox}, ${oy})`}>
                  <circle cx={0} cy={0} r={23} fill="#0f172a" stroke="#fbbf24" strokeWidth={3} />
                  <text
                    x={0}
                    y={10}
                    textAnchor="middle"
                    fill="#fde047"
                    fontFamily="system-ui, sans-serif"
                    fontWeight={900}
                    fontSize={28}
                  >
                    ?
                  </text>
                </g>
              ) : (
                <g transform={`translate(${ox}, ${oy})`}>
                  <circle cx={0} cy={0} r={23} fill="#1c1308" />
                  <image
                    href={assetManager.getUrl(RESOURCE_HEX_ART[h.type as Resource])}
                    x={-34}
                    y={-38}
                    width={68}
                    height={76}
                    preserveAspectRatio="xMidYMid slice"
                    clipPath="url(#port-circle-clip)"
                  />
                  <circle cx={0} cy={0} r={23} fill="none" stroke="#fbbf24" strokeWidth={3} />
                </g>
              )}
            </g>
          );
        })}

        {/* Land Hexes */}
        {board.hexOrder.map((hId) => {
          const hex = board.hexes[hId];
          const pts = Array.from({ length: 6 }, (_, i) => {
            const p = hexCornerPoint(hex.center, i, HEX_SIZE);
            return `${p.x},${p.y}`;
          }).join(' ');
          const isRobbed = gameState.robberHexId === hId;
          const isProducing =
            lastRollTotal !== null &&
            hex.numberToken === lastRollTotal &&
            !isRobbed &&
            gameState.phase !== 'setup' &&
            gameState.phase !== 'order_roll' &&
            gameState.phase !== 'lobby';
          const canClickRobber = canMoveRobber && !isRobbed;
          const hexClaims = !previewOnly ? selfClaimsByHex[hId] : undefined;
          const hasHexClaim =
            !!hexClaims && Object.values(hexClaims).some((amt) => (amt ?? 0) > 0);
          const claimTooltip =
            hasHexClaim && hexClaims
              ? `Click to collect ${Object.entries(hexClaims)
                  .filter(([, amt]) => (amt ?? 0) > 0)
                  .map(([r, amt]) => `+${amt} ${RESOURCE_LABEL[r as Resource]}`)
                  .join(', ')}`
              : undefined;

          return (
            <g
              key={hId}
              onClick={() => handleHexClick(hId)}
              style={{ cursor: canClickRobber || hasHexClaim ? 'pointer' : undefined }}
            >
              {claimTooltip && <title>{claimTooltip}</title>}
              <image
                href={assetManager.getUrl(`hex_${hex.terrain}`)}
                x={hex.center.x - HEX_SIZE * 0.92}
                y={hex.center.y - HEX_SIZE * 1.04}
                width={HEX_SIZE * 1.84}
                height={HEX_SIZE * 2.08}
                preserveAspectRatio="xMidYMid slice"
                clipPath={`url(#hex-clip-${hId})`}
              />
              <polygon
                points={pts}
                fill={isRobbed ? 'rgba(0,0,0,0.35)' : 'transparent'}
                stroke={canClickRobber ? '#f87171' : hasHexClaim ? '#0f172a' : '#2f1f12'}
                strokeWidth={canClickRobber ? 3.8 : hasHexClaim ? 6 : 3.6}
                strokeDasharray={canClickRobber ? '6 4' : undefined}
              />

              {/* Pulsing Luminous White Glow for Claimable Hex */}
              {hasHexClaim && (
                <polygon
                  className="hex-claim-glow"
                  points={pts}
                  fill="rgba(255, 255, 255, 0.48)"
                  stroke="#ffffff"
                  strokeWidth={5.5}
                  filter="url(#glow-white)"
                  pointerEvents="none"
                />
              )}

              {/* 2-Flash Luminous White Glow on Rolled Number */}
              {isProducing && lastRollId && !hasHexClaim && (
                <polygon
                  key={`flash-${hId}-${lastRollId}`}
                  className="hex-roll-flash"
                  points={pts}
                  fill="rgba(255, 255, 255, 0.72)"
                  stroke="#ffffff"
                  strokeWidth={6.5}
                  filter="url(#glow-white)"
                  pointerEvents="none"
                />
              )}

              {/* Number token */}
              {hex.numberToken !== null && (
                <image
                  key={`token-${hId}-${isProducing && lastRollId ? lastRollId : 'idle'}`}
                  className={isProducing && lastRollId ? 'token-roll-pulse' : undefined}
                  href={assetManager.getUrl(`token_${hex.numberToken}`)}
                  x={hex.center.x - 27}
                  y={hex.center.y - 27}
                  width={54}
                  height={54}
                  opacity={isRobbed ? 0.45 : 1}
                  filter="url(#token-shadow)"
                />
              )}

              {/* Robber */}
              {isRobbed && (
                <image
                  key={`robber-${hId}`}
                  className="robber-hop"
                  href={assetManager.getUrl('robber')}
                  x={hex.center.x - 27}
                  y={hex.center.y - 31}
                  width={54}
                  height={58}
                  filter="url(#token-shadow)"
                />
              )}
            </g>
          );
        })}

        {/* Roads */}
        {Object.values(gameState.players).flatMap((p) => {
          const pal = COLOR_HEX[p.color];
          const isLongest = showShimmer && longestHolder === p.id;
          return p.pieces.roads.map((eId) => {
            const [v1Id, v2Id] = board.edgeToVertices[eId];
            const v1 = board.vertices[v1Id];
            const v2 = board.vertices[v2Id];
            return (
              <g key={`road-${eId}`}>
                <line
                  x1={v1.x}
                  y1={v1.y}
                  x2={v2.x}
                  y2={v2.y}
                  stroke={pal.stroke}
                  strokeWidth={11}
                  strokeLinecap="round"
                />
                <line
                  x1={v1.x}
                  y1={v1.y}
                  x2={v2.x}
                  y2={v2.y}
                  stroke={pal.fill}
                  strokeWidth={7}
                  strokeLinecap="round"
                />
                {isLongest && (
                  <line
                    x1={v1.x}
                    y1={v1.y}
                    x2={v2.x}
                    y2={v2.y}
                    stroke="#fde047"
                    strokeWidth={4}
                    strokeLinecap="round"
                    className="longest-road-shimmer"
                  />
                )}
              </g>
            );
          });
        })}

        {/* Legal Road Ghosts */}
        {!previewOnly &&
          Array.from(legalEdges).map((eId) => {
            const [v1Id, v2Id] = board.edgeToVertices[eId];
            const v1 = board.vertices[v1Id];
            const v2 = board.vertices[v2Id];
            const isHot = hoverEdge === eId;
            return (
              <g
                key={`legal-e-${eId}`}
                onClick={() => handleEdgeClick(eId)}
                onMouseEnter={() => setHoverEdge(eId)}
                onMouseLeave={() => setHoverEdge((cur) => (cur === eId ? null : cur))}
                style={{ cursor: 'pointer' }}
              >
                <line
                  x1={v1.x}
                  y1={v1.y}
                  x2={v2.x}
                  y2={v2.y}
                  stroke="transparent"
                  strokeWidth={22}
                />
                {isHot ? (
                  <>
                    <line
                      x1={v1.x}
                      y1={v1.y}
                      x2={v2.x}
                      y2={v2.y}
                      stroke="#fde047"
                      strokeWidth={14}
                      strokeLinecap="round"
                      opacity={0.35}
                      pointerEvents="none"
                    />
                    <line
                      x1={v1.x}
                      y1={v1.y}
                      x2={v2.x}
                      y2={v2.y}
                      stroke={myPalette.stroke}
                      strokeWidth={11}
                      strokeLinecap="round"
                      opacity={0.78}
                      pointerEvents="none"
                    />
                    <line
                      x1={v1.x}
                      y1={v1.y}
                      x2={v2.x}
                      y2={v2.y}
                      stroke={myPalette.fill}
                      strokeWidth={7}
                      strokeLinecap="round"
                      opacity={0.88}
                      pointerEvents="none"
                    />
                  </>
                ) : (
                  <line
                    x1={v1.x}
                    y1={v1.y}
                    x2={v2.x}
                    y2={v2.y}
                    stroke="#fde047"
                    strokeWidth={6}
                    strokeLinecap="round"
                    strokeDasharray="5 5"
                    opacity={0.6}
                  />
                )}
              </g>
            );
          })}

        {/* Settlements & Cities */}
        {Object.values(gameState.players).flatMap((p) => {
          const pal = COLOR_HEX[p.color];
          return [
            ...p.pieces.settlements.map((vId) => {
              const v = board.vertices[vId];
              return (
                <g key={`set-${vId}`} transform={`translate(${v.x}, ${v.y})`}>
                  <circle cx={0} cy={0} r={6} fill="none" stroke="#f5e9d0" className="dust-ring" />
                  <g className="piece-drop">
                    <image
                      href={assetManager.getUrl(`piece_settlement_${p.color}`)}
                      x={-17}
                      y={-18}
                      width={34}
                      height={34}
                    />
                  </g>
                  {uiSettings.colorblindMode && (
                    <text
                      x={0}
                      y={5}
                      textAnchor="middle"
                      fontSize={10}
                      fontWeight={900}
                      fill={pal.text}
                      stroke="#000"
                      strokeWidth={0.6}
                    >
                      {pal.pattern}
                    </text>
                  )}
                </g>
              );
            }),
            ...p.pieces.cities.map((vId) => {
              const v = board.vertices[vId];
              return (
                <g key={`city-${vId}`} transform={`translate(${v.x}, ${v.y})`}>
                  <circle cx={0} cy={0} r={8} fill="none" stroke="#fde047" className="dust-ring" />
                  <g className="piece-drop">
                    <image
                      href={assetManager.getUrl(`piece_city_${p.color}`)}
                      x={-20}
                      y={-21}
                      width={40}
                      height={40}
                    />
                  </g>
                  {uiSettings.colorblindMode && (
                    <text
                      x={0}
                      y={6}
                      textAnchor="middle"
                      fontSize={11}
                      fontWeight={900}
                      fill={pal.text}
                      stroke="#000"
                      strokeWidth={0.6}
                    >
                      {pal.pattern}
                    </text>
                  )}
                </g>
              );
            }),
          ];
        })}

        {/* Legal Settlement / City Ghosts */}
        {!previewOnly &&
          Array.from(legalVertices).map((vId) => {
            const v = board.vertices[vId];
            const isHot = hoverVertex === vId;
            return (
              <g
                key={`legal-v-${vId}`}
                transform={`translate(${v.x}, ${v.y})`}
                onClick={() => handleVertexClick(vId)}
                onMouseEnter={() => setHoverVertex(vId)}
                onMouseLeave={() => setHoverVertex((cur) => (cur === vId ? null : cur))}
                style={{ cursor: 'pointer' }}
              >
                <circle r={18} fill="transparent" />
                {isHot ? (
                  <>
                    <circle r={15} fill="rgba(253, 224, 71, 0.25)" stroke="#fde047" strokeWidth={2} pointerEvents="none" />
                    <image
                      href={assetManager.getUrl(`piece_settlement_${myColor}`)}
                      x={-17}
                      y={-18}
                      width={34}
                      height={34}
                      opacity={0.78}
                      pointerEvents="none"
                    />
                  </>
                ) : (
                  <circle
                    r={7}
                    fill="rgba(250, 204, 21, 0.35)"
                    stroke="#fde047"
                    strokeWidth={2.5}
                  />
                )}
              </g>
            );
          })}

        {!previewOnly &&
          Array.from(legalCities).map((vId) => {
            const v = board.vertices[vId];
            const isHot = hoverVertex === vId;
            return (
              <g
                key={`legal-c-${vId}`}
                transform={`translate(${v.x}, ${v.y})`}
                onClick={() => handleVertexClick(vId)}
                onMouseEnter={() => setHoverVertex(vId)}
                onMouseLeave={() => setHoverVertex((cur) => (cur === vId ? null : cur))}
                style={{ cursor: 'pointer' }}
              >
                <circle
                  r={isHot ? 18 : 15}
                  fill={isHot ? 'rgba(253, 224, 71, 0.28)' : 'rgba(250, 204, 21, 0.2)'}
                  stroke="#fde047"
                  strokeWidth={2.5}
                  strokeDasharray="4 3"
                />
                {isHot && (
                  <image
                    href={assetManager.getUrl(`piece_city_${myColor}`)}
                    x={-20}
                    y={-21}
                    width={40}
                    height={40}
                    opacity={0.82}
                    pointerEvents="none"
                  />
                )}
              </g>
            );
          })}
      </svg>

      {/* Zoom / Recenter controls */}
      {!previewOnly && (
        <div
          style={{
            position: 'absolute',
            top: 10,
            right: 10,
            display: 'flex',
            gap: 4,
          }}
        >
          <button className="btn" onClick={() => setZoom((z) => Math.min(2.6, z * 1.06))} title="Zoom in">
            +
          </button>
          <button className="btn" onClick={() => setZoom((z) => Math.max(0.75, z / 1.06))} title="Zoom out">
            −
          </button>
          <button className="btn" onClick={recenter} title="Double-click board to recenter">
            Center
          </button>
        </div>
      )}

      {/* Brief Confirm mini-popup for City & Road Building */}
      {!previewOnly && confirmTarget && (
        <div
          className="wood-panel"
          style={{
            position: 'absolute',
            top: 12,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '8px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            zIndex: 30,
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            {confirmTarget.kind === 'city' ? 'Upgrade settlement to City?' : 'Place free road here?'}
          </span>
          <button
            className="btn btn-primary"
            onClick={() => {
              if (confirmTarget.kind === 'city') {
                wsClient.sendAction({ type: 'buildCity', vertexId: confirmTarget.id });
              } else {
                wsClient.sendAction({ type: 'placeFreeRoad', edgeId: confirmTarget.id });
              }
              setConfirmTarget(null);
            }}
          >
            Confirm
          </button>
          <button className="btn" onClick={() => setConfirmTarget(null)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
});
