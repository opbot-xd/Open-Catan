import React from 'react';
import { ScrollText, Trophy } from 'lucide-react';
import { RESOURCES, type ClientGameState, type PublicPlayerState } from '@catan/shared';
import type { BankTradeAnnouncement, LogEntry, TurnPlayerActions } from '../../store/types.js';
import { COLOR_HEX } from '../../utils/playerColors.js';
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
  eventFeed: LogEntry[];
}

const PlayerSummaryRow: React.FC<{ player: PublicPlayerState; text: string }> = ({
  player,
  text,
}) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'flex-start',
      gap: 6,
      padding: '4px 7px',
      borderRadius: 5,
      background: 'rgba(0, 0, 0, 0.28)',
      border: '1px solid rgba(255, 255, 255, 0.08)',
      fontSize: 12,
      lineHeight: 1.35,
    }}
  >
    <span style={{ marginTop: 4, display: 'inline-flex', flexShrink: 0 }}>
      <PlayerColorDot color={player.color} size={8} />
    </span>
    <span style={{ minWidth: 0 }}>
      <strong style={{ color: 'var(--parchment)' }}>{player.name}: </strong>
      <span style={{ color: '#e2e8f0' }}>{text}</span>
    </span>
  </div>
);

function getPhaseTag(gameState: ClientGameState): string {
  switch (gameState.phase) {
    case 'order_roll':
      return 'Roll-Off';
    case 'setup':
      return gameState.setup ? `Setup R${gameState.setup.round}` : 'Setup';
    case 'sbp':
      return `Turn ${gameState.turnNumber} · SBP`;
    case 'gameover':
      return 'Final';
    default:
      return `Turn ${gameState.turnNumber}`;
  }
}

export const TurnAnnouncements: React.FC<TurnAnnouncementsProps> = ({
  gameState,
  showTurnReveal,
  orderRollWinner,
  diceVisualSettled,
  bankTradeAnnouncement,
  turnCollections,
  turnActions,
  eventFeed,
}) => {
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

  const recentEvents = eventFeed.slice(-10).reverse();

  return (
    <section
      aria-label="Current turn log"
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        borderBottom: '1px solid rgba(212, 168, 92, 0.24)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '7px 11px',
          borderBottom: '1px solid rgba(212, 168, 92, 0.16)',
          background: 'rgba(0, 0, 0, 0.18)',
          flexShrink: 0,
        }}
      >
        <span
          style={{
            fontSize: 12.5,
            fontWeight: 700,
            color: 'var(--parchment)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <ScrollText size={13} color="var(--gold)" aria-hidden="true" />
          <span>Current Turn</span>
        </span>
        <span
          style={{
            fontSize: 10.5,
            fontWeight: 700,
            color: 'var(--gold-bright)',
            padding: '1px 7px',
            borderRadius: 4,
            background: 'rgba(234, 179, 8, 0.14)',
            border: '1px solid rgba(212, 168, 92, 0.28)',
          }}
        >
          {getPhaseTag(gameState)}
        </span>
      </div>

      <div
        role="log"
        aria-live="polite"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '8px 11px',
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
        }}
      >
        {showTurnReveal && (
          <div
            style={{
              padding: '7px 9px',
              borderRadius: 6,
              background: 'rgba(234, 179, 8, 0.14)',
              border: '1px solid rgba(234, 179, 8, 0.5)',
              fontSize: 12,
              fontWeight: 700,
              color: 'var(--parchment)',
              display: 'flex',
              alignItems: 'flex-start',
              gap: 6,
            }}
          >
            {orderRollWinner && (
              <Trophy
                size={14}
                color="var(--gold-bright)"
                aria-hidden="true"
                style={{ flexShrink: 0, marginTop: 2 }}
              />
            )}
            <span>
              {orderRollWinner
                ? `${gameState.players[orderRollWinner.winnerId]?.name ?? 'Player'} won the roll-off (${orderRollWinner.total})! Order: ${gameState.turnOrder.map((id) => gameState.players[id]?.name).join(' → ')}`
                : `Turn Order: ${gameState.turnOrder.map((id) => gameState.players[id]?.name).join(' → ')}`}
            </span>
          </div>
        )}

        {bankTradeAnnouncement && trader && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ fontSize: 10.5, fontWeight: 800, color: '#fde047', letterSpacing: 0.4 }}>
              BANK TRADE
            </div>
            <PlayerSummaryRow
              player={trader}
              text={`${bankTradeAnnouncement.giveAmount} ${RESOURCE_LABEL[bankTradeAnnouncement.giveResource]} → 1 ${RESOURCE_LABEL[bankTradeAnnouncement.getResource]} (${bankSource})`}
            />
          </div>
        )}

        {hasCollected && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ fontSize: 10.5, fontWeight: 800, color: '#86efac', letterSpacing: 0.4 }}>
              COLLECTED
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {collectedEntries.map(({ playerId, player, summary }) => (
                <PlayerSummaryRow key={playerId} player={player} text={summary} />
              ))}
            </div>
          </div>
        )}

        {actionEntries.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ fontSize: 10.5, fontWeight: 800, color: '#fde047', letterSpacing: 0.4 }}>
              BUILT &amp; PLAYED
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {actionEntries.map(({ playerId, player, summary }) => (
                <PlayerSummaryRow key={playerId} player={player} text={summary} />
              ))}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: 10.5, fontWeight: 800, color: 'var(--text-muted)', letterSpacing: 0.4 }}>
            RECENT ACTIVITY
          </div>
          {recentEvents.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '2px 0' }}>
              Waiting for turn activity…
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {recentEvents.map((ev) => (
                <div
                  key={ev.id}
                  style={{
                    padding: '4px 8px',
                    borderRadius: 5,
                    background: 'rgba(0, 0, 0, 0.24)',
                    borderLeft: `3px solid ${ev.color ? COLOR_HEX[ev.color].fill : '#eab308'}`,
                    fontSize: 11.5,
                    lineHeight: 1.35,
                    color: 'var(--text-main)',
                  }}
                >
                  {ev.text}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
