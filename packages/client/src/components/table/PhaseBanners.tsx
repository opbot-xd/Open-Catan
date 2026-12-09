import React from 'react';
import { ArrowRight, Dices, Hammer } from 'lucide-react';
import type { ClientGameState, PublicPlayerState } from '@catan/shared';
import { wsClient } from '../../net/wsClient.js';
import { PlayerColorDot } from '../common/PlayerColorDot.js';

interface PhaseBannersProps {
  gameState: ClientGameState;
  selfId: string | null;
  activeId: string | null;
  activePlayer: PublicPlayerState | null;
  isMe: boolean;
  remainingSec: number | null;
  sbpNoBuildsNudge: boolean;
}

export const PhaseBanners: React.FC<PhaseBannersProps> = ({
  gameState,
  selfId,
  activeId,
  activePlayer,
  isMe,
  remainingSec,
  sbpNoBuildsNudge,
}) => (
  <>
    {gameState.phase === 'order_roll' && gameState.orderRoll && (() => {
      const orderRoll = gameState.orderRoll;
      const maxSoFar = Math.max(
        0,
        ...orderRoll.contenders.map((cId) => orderRoll.rolls[cId]?.total ?? 0),
      );
      return (
        <div
          role="status"
          aria-live="polite"
          className="wood-panel"
          style={{
            position: 'absolute',
            top: 12,
            left: '50%',
            transform: 'translateX(-50%)',
            minWidth: 320,
            maxWidth: 460,
            padding: '12px 16px',
            borderColor: isMe ? 'var(--gold)' : undefined,
            boxShadow: '0 8px 28px rgba(0,0,0,0.65)',
            zIndex: 35,
            pointerEvents: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span
              style={{
                fontSize: 16,
                fontWeight: 800,
                color: 'var(--parchment)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Dices size={16} color="var(--gold)" aria-hidden="true" />
              <span>
                {orderRoll.round === 1
                  ? 'Roll for Turn Order'
                  : `Tie-Breaker Roll (Round ${orderRoll.round})`}
              </span>
            </span>
            <span style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 600 }}>
              Highest goes 1st
            </span>
          </div>

          {orderRoll.lastTiedTotal !== null && (
            <div style={{ fontSize: 14, fontWeight: 700, color: '#fde047' }}>
              Tied at {orderRoll.lastTiedTotal} — re-roll to break the tie!
            </div>
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              fontSize: 14.5,
            }}
          >
            <span style={{ color: isMe ? '#fde047' : 'var(--text-main)', fontWeight: 700 }}>
              {isMe
                ? 'Your turn to roll!'
                : `Waiting for ${activePlayer?.name ?? 'player'} to roll…`}
            </span>
            {isMe && (
              <button
                type="button"
                className="btn btn-primary"
                style={{ padding: '5px 12px', fontSize: 14.5 }}
                onClick={() => wsClient.sendAction({ type: 'rollDice' })}
              >
                <Dices size={13} aria-hidden="true" />
                <span>Roll Dice</span>
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {orderRoll.contenders.map((cId) => {
              const cp = gameState.players[cId];
              if (!cp) return null;
              const entry = orderRoll.rolls[cId];
              const isRoller = cId === activeId;
              const isHigh = !!entry && entry.total === maxSoFar && maxSoFar > 0;
              return (
                <div
                  key={cId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '4px 8px',
                    borderRadius: 6,
                    border: `1px solid ${isRoller ? '#fde047' : 'rgba(255,255,255,0.08)'}`,
                    background: isRoller ? 'rgba(234, 179, 8, 0.14)' : 'rgba(0,0,0,0.22)',
                    fontSize: 14.5,
                  }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                    <PlayerColorDot color={cp.color} size={9} />
                    <span>
                      {cp.name}
                      {cId === selfId ? ' (You)' : ''}
                    </span>
                  </span>
                  <span
                    style={{
                      fontWeight: entry ? 800 : 600,
                      color: isHigh ? '#fde047' : entry ? '#e2e8f0' : 'var(--text-muted)',
                    }}
                  >
                    {entry
                      ? `${entry.d1} + ${entry.d2} = ${entry.total}`
                      : isRoller
                        ? 'Rolling…'
                        : 'Waiting'}
                  </span>
                </div>
              );
            })}
          </div>

          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            Highest roll places first, then clockwise seat order.
          </div>
        </div>
      );
    })()}

    {gameState.phase === 'setup' && gameState.setup && (
      <div
        role="status"
        aria-live="polite"
        className="wood-panel"
        style={{
          position: 'absolute',
          top: 12,
          left: '50%',
          transform: 'translateX(-50%)',
          padding: '8px 16px',
          fontSize: 15.5,
          fontWeight: 600,
          borderColor: isMe ? 'var(--gold)' : undefined,
          zIndex: 35,
          pointerEvents: 'auto',
        }}
      >
        {isMe
          ? `Your Setup (Round ${gameState.setup.round}): Place a ${gameState.setup.step}`
          : `Waiting for ${activePlayer?.name ?? 'player'} to place ${gameState.setup.step}…`}
      </div>
    )}

    {gameState.phase === 'sbp' && (
      <div
        role="status"
        aria-live="polite"
        className="wood-panel"
        style={{
          position: 'absolute',
          top: 12,
          left: '50%',
          transform: 'translateX(-50%)',
          padding: '10px 18px',
          fontSize: 15,
          fontWeight: 700,
          borderColor: '#eab308',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          zIndex: 35,
          pointerEvents: 'auto',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Hammer size={15} color="var(--gold)" aria-hidden="true" />
          <span>
            Special Building Phase:{' '}
            <strong style={{ color: '#fde047' }}>
              {isMe ? 'YOUR WINDOW' : activePlayer?.name ?? 'Player'}
            </strong>
            {remainingSec !== null ? ` (${remainingSec}s)` : ''}
          </span>
        </span>
        {sbpNoBuildsNudge && (
          <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            No builds possible — auto-skipping…
          </span>
        )}
        {isMe && (
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: '5px 12px', fontSize: 14 }}
            onClick={() => wsClient.sendAction({ type: 'passSbp' })}
          >
            <span>Pass SBP</span>
            <ArrowRight size={13} aria-hidden="true" />
          </button>
        )}
      </div>
    )}

    {gameState.phase === 'robber_move' && (
      <div
        role="status"
        aria-live="polite"
        className="wood-panel"
        style={{
          position: 'absolute',
          top: 12,
          left: '50%',
          transform: 'translateX(-50%)',
          padding: '8px 16px',
          fontSize: 15,
          fontWeight: 700,
          borderColor: '#ef4444',
          color: '#fecaca',
          pointerEvents: 'auto',
        }}
      >
        {isMe
          ? 'Click any other hex to move the Robber!'
          : `${activePlayer?.name ?? 'Player'} is moving the Robber…`}
      </div>
    )}

    {gameState.phase === 'road_building' && (
      <div
        role="status"
        aria-live="polite"
        className="wood-panel"
        style={{
          position: 'absolute',
          top: 12,
          left: '50%',
          transform: 'translateX(-50%)',
          padding: '8px 16px',
          fontSize: 15,
          fontWeight: 700,
          borderColor: 'var(--gold)',
          pointerEvents: 'auto',
        }}
      >
        {isMe
          ? `Road Building: Place ${gameState.roadBuildingRemaining} free road(s)`
          : `${activePlayer?.name ?? 'Player'} is placing free roads…`}
      </div>
    )}
  </>
);
