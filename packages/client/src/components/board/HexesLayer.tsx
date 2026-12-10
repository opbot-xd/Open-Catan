import React from 'react';
import {
  hexCornerPoint,
  HEX_SIZE,
  type BoardData,
  type GamePhase,
  type Resource,
  type ResourceCounts,
} from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';

interface HexesLayerProps {
  board: BoardData;
  phase: GamePhase;
  robberHexId: string;
  confirmRobberHexId?: string | null;
  lastRollTotal: number | null;
  lastRollId: string | null;
  canMoveRobber: boolean;
  previewOnly: boolean;
  selfClaimsByHex: Record<string, Partial<ResourceCounts>>;
  onHexClick: (hexId: string) => void;
}

export const HexesLayer: React.FC<HexesLayerProps> = React.memo(({
  board,
  phase,
  robberHexId,
  confirmRobberHexId = null,
  lastRollTotal,
  lastRollId,
  canMoveRobber,
  previewOnly,
  selfClaimsByHex,
  onHexClick,
}) => (
  <>
    {board.hexOrder.map((hId) => {
      const hex = board.hexes[hId];
      const pts = Array.from({ length: 6 }, (_, i) => {
        const p = hexCornerPoint(hex.center, i, HEX_SIZE);
        return `${p.x},${p.y}`;
      }).join(' ');
      const isRobbed = robberHexId === hId;
      const isConfirmRobber = confirmRobberHexId === hId && !isRobbed;
      const isProducing =
        lastRollTotal !== null &&
        hex.numberToken === lastRollTotal &&
        !isRobbed &&
        phase !== 'setup' &&
        phase !== 'order_roll' &&
        phase !== 'lobby';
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
          onClick={() => onHexClick(hId)}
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
            style={{ filter: 'brightness(0.88) saturate(0.82)' }}
          />
          <polygon
            points={pts}
            fill={isRobbed ? 'rgba(0, 0, 0, 0.42)' : isConfirmRobber ? 'rgba(253, 224, 71, 0.16)' : 'rgba(14, 10, 6, 0.12)'}
            stroke={isConfirmRobber ? '#fde047' : canClickRobber ? '#f87171' : hasHexClaim ? '#0f172a' : 'rgba(34, 23, 14, 0.72)'}
            strokeWidth={isConfirmRobber ? 5 : canClickRobber ? 3.8 : hasHexClaim ? 6 : 2.8}
            strokeDasharray={!isConfirmRobber && canClickRobber ? '6 4' : undefined}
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
          {isConfirmRobber && (
            <image
              href={assetManager.getUrl('robber')}
              x={hex.center.x - 27}
              y={hex.center.y - 31}
              width={54}
              height={58}
              opacity={0.78}
              filter="url(#token-shadow)"
              pointerEvents="none"
            />
          )}
        </g>
      );
    })}
  </>
));
