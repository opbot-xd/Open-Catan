import React from 'react';
import { Trophy } from 'lucide-react';
import { RESOURCES, type ClientGameState, type PublicPlayerState } from '@catan/shared';
import type { BankTradeAnnouncement, TurnPlayerActions } from '../../store/types.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';

interface TurnAnnouncementsProps {
  gameState: ClientGameState;
  showTurnReveal: boolean;
  orderRollWinner: { winnerId: string; total: number } | null;
  diceVisualSettled: boolean;
  bankTradeAnnouncement: BankTradeAnnouncement | null;
  turnCollections: Record<string, Partial<Record<(typeof RESOURCES)[number], number>>>;
  turnActions: Record<string, TurnPlayerActions>;
}

const PlayerSummaryPill: React.FC<{ player: PublicPlayerState; text: string }> = ({
  player,
  text,
}) => (
  <span
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      padding: '2px 8px',
      borderRadius: 6,
      background: 'rgba(0, 0, 0, 0.3)',
      border: '1px solid rgba(255, 255, 255, 0.12)',
    }}
  >
    <PlayerColorDot color={player.color} size={8} />
    <strong>{player.name}:</strong>
    <span style={{ color: '#e2e8f0' }}>{text}</span>
  </span>
);

export const TurnAnnouncements: React.FC<TurnAnnouncementsProps> = ({
  gameState,
  showTurnReveal,
  orderRollWinner,
  diceVisualSettled,
  bankTradeAnnouncement,
  turnCollections,
  turnActions,
}) => {
  if (showTurnReveal) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="wood-panel"
        style={{
          position: 'absolute',
          bottom: 16,
          left: '50%',
          transform: 'translateX(-50%)',
          padding: '10px 18px',
          fontSize: 14,
          fontWeight: 700,
          borderColor: 'var(--gold)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {orderRollWinner && <Trophy size={16} color="var(--gold-bright)" aria-hidden="true" />}
        <span>
          {orderRollWinner
            ? `${gameState.players[orderRollWinner.winnerId]?.name ?? 'Player'} won the roll-off (${orderRollWinner.total})! Turn Order: ${gameState.turnOrder.map((id) => gameState.players[id]?.name).join(' → ')}`
            : `Turn Order: ${gameState.turnOrder.map((id) => gameState.players[id]?.name).join(' → ')}`}
        </span>
      </div>
    );
  }

  if (
    gameState.phase === 'order_roll' ||
    gameState.phase === 'setup' ||
    gameState.phase === 'lobby'
  ) {
    return null;
  }

  const collectedEntries = gameState.turnOrder
    .map((pId) => {
      const player = gameState.players[pId];
      const col = turnCollections[pId];
      if (!player || !col) return null;
      const items = RESOURCES.filter((r) => (col[r] ?? 0) > 0).map(
        (r) => `+${col[r]} ${RESOURCE_LABEL[r]}`,
      );
      if (items.length === 0) return null;
      return { playerId: pId, player, summary: items.join(', ') };
    })
    .filter((x): x is { playerId: string; player: PublicPlayerState; summary: string } => x !== null);

  const actionEntries = gameState.turnOrder
    .map((pId) => {
      const player = gameState.players[pId];
      const act = turnActions[pId];
      if (!player || !act) return null;
      const parts: string[] = [];
      if (act.roads > 0) parts.push(act.roads === 1 ? '1 Road' : `${act.roads} Roads`);
      if (act.settlements > 0)
        parts.push(act.settlements === 1 ? '1 Settlement' : `${act.settlements} Settlements`);
      if (act.cities > 0) parts.push(act.cities === 1 ? '1 City' : `${act.cities} Cities`);
      if (act.devBought > 0)
        parts.push(act.devBought === 1 ? 'Bought Dev Card' : `Bought ${act.devBought} Dev Cards`);
      parts.push(...act.devPlayed);
      if (parts.length === 0) return null;
      return { playerId: pId, player, summary: parts.join(', ') };
    })
    .filter((x): x is { playerId: string; player: PublicPlayerState; summary: string } => x !== null);

  const hasCollected = diceVisualSettled && collectedEntries.length > 0;
  if (!bankTradeAnnouncement && actionEntries.length === 0 && !hasCollected) {
    return null;
  }

  const trader = bankTradeAnnouncement
    ? gameState.players[bankTradeAnnouncement.playerId]
    : undefined;
  const bankSource = bankTradeAnnouncement
    ? bankTradeAnnouncement.giveAmount === 2
      ? '2:1 Port'
      : bankTradeAnnouncement.giveAmount === 3
        ? '3:1 Port'
        : 'Bank'
    : '';

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'absolute',
        bottom: 12,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 25,
        maxWidth: 'calc(100% - 520px)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 6,
        pointerEvents: 'none',
      }}
    >
      {bankTradeAnnouncement && trader && (
        <div
          className="wood-panel"
          style={{
            padding: '7px 14px',
            borderColor: 'rgba(234, 179, 8, 0.55)',
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: 8,
            fontSize: 13,
          }}
        >
          <span style={{ fontWeight: 700, color: '#fde047' }}>Bank Trade:</span>
          <PlayerSummaryPill
            player={trader}
            text={`${bankTradeAnnouncement.giveAmount} ${RESOURCE_LABEL[bankTradeAnnouncement.giveResource]} → 1 ${RESOURCE_LABEL[bankTradeAnnouncement.getResource]} (${bankSource})`}
          />
        </div>
      )}

      {actionEntries.length > 0 && (
        <div
          className="wood-panel"
          style={{
            padding: '7px 14px',
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: 8,
            fontSize: 13,
          }}
        >
          <span style={{ fontWeight: 700, color: '#fde047' }}>This Turn:</span>
          {actionEntries.map(({ playerId, player, summary }) => (
            <PlayerSummaryPill key={playerId} player={player} text={summary} />
          ))}
        </div>
      )}

      {hasCollected && (
        <div
          className="wood-panel"
          style={{
            padding: '7px 14px',
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: 8,
            fontSize: 13,
          }}
        >
          <span style={{ fontWeight: 700, color: '#fde047' }}>Collected:</span>
          {collectedEntries.map(({ playerId, player, summary }) => (
            <PlayerSummaryPill key={playerId} player={player} text={summary} />
          ))}
        </div>
      )}
    </div>
  );
};
