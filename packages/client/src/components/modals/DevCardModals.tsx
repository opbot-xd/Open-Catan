import React, { useEffect, useState } from 'react';
import { RESOURCES, type ClientGameState, type Resource } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';
import { wsClient } from '../../net/wsClient.js';
import { useGameStore } from '../../store/gameStore.js';
import { getDevCardAssetKey, getDevCardLabel } from '../../utils/devCards.js';
import { RESOURCE_LABEL } from '../../utils/resourceLabels.js';

export const DevCardModals: React.FC<{ gameState: ClientGameState }> = ({ gameState }) => {
  const devModal = useGameStore((s) => s.devModal);
  const setDevModal = useGameStore((s) => s.setDevModal);
  const boughtDevReveal = useGameStore((s) => s.boughtDevReveal);
  const clearBoughtDevReveal = useGameStore((s) => s.clearBoughtDevReveal);
  const monopolyBanner = useGameStore((s) => s.monopolyBanner);
  const clearMonopolyBanner = useGameStore((s) => s.clearMonopolyBanner);

  const [yop1, setYop1] = useState<Resource>('lumber');
  const [yop2, setYop2] = useState<Resource>('ore');

  useEffect(() => {
    if (!boughtDevReveal) return;
    const t = setTimeout(() => clearBoughtDevReveal(), 2800);
    return () => clearTimeout(t);
  }, [boughtDevReveal, clearBoughtDevReveal]);

  useEffect(() => {
    if (!monopolyBanner) return;
    const t = setTimeout(() => clearMonopolyBanner(), 3200);
    return () => clearTimeout(t);
  }, [monopolyBanner, clearMonopolyBanner]);

  return (
    <>
      {/* Year of Plenty Picker */}
      {devModal === 'yearOfPlenty' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 8100,
          }}
        >
          <div className="wood-panel" style={{ width: 340, padding: 18 }}>
            <h3 style={{ margin: '0 0 8px', color: 'var(--parchment)' }}>Year of Plenty</h3>
            <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-muted)' }}>
              Pick any 2 resources from the bank.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <select className="input" value={yop1} onChange={(e) => setYop1(e.target.value as Resource)}>
                {RESOURCES.map((r) => (
                  <option key={r} value={r} disabled={gameState.bank[r] <= 0}>
                    1st: {RESOURCE_LABEL[r]} ({gameState.bank[r]} in bank)
                  </option>
                ))}
              </select>
              <select className="input" value={yop2} onChange={(e) => setYop2(e.target.value as Resource)}>
                {RESOURCES.map((r) => (
                  <option key={r} value={r} disabled={gameState.bank[r] <= 0}>
                    2nd: {RESOURCE_LABEL[r]} ({gameState.bank[r]} in bank)
                  </option>
                ))}
              </select>
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  onClick={() => {
                    wsClient.sendAction({ type: 'playYearOfPlenty', resources: [yop1, yop2] });
                    setDevModal('none');
                  }}
                >
                  Take Resources
                </button>
                <button className="btn" onClick={() => setDevModal('none')}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Monopoly Picker */}
      {devModal === 'monopoly' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 8100,
          }}
        >
          <div className="wood-panel" style={{ width: 340, padding: 18 }}>
            <h3 style={{ margin: '0 0 8px', color: 'var(--parchment)' }}>Monopoly</h3>
            <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-muted)' }}>
              Claim all cards of one resource from every opponent!
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {RESOURCES.map((r) => (
                <button
                  key={r}
                  className="btn"
                  onClick={() => {
                    wsClient.sendAction({ type: 'playMonopoly', resource: r });
                    setDevModal('none');
                  }}
                >
                  {RESOURCE_LABEL[r]}
                </button>
              ))}
            </div>
            <button
              className="btn"
              style={{ width: '100%', marginTop: 10 }}
              onClick={() => setDevModal('none')}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Private Dev Card Reveal */}
      {boughtDevReveal && (
        <div
          className="wood-panel"
          style={{
            position: 'fixed',
            bottom: 110,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: 12,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            zIndex: 7500,
            borderColor: 'var(--gold)',
          }}
        >
          <img
            src={assetManager.getUrl(getDevCardAssetKey(boughtDevReveal))}
            alt={getDevCardLabel(boughtDevReveal)}
            style={{ width: 48, height: 68, borderRadius: 6 }}
          />
          <div style={{ fontSize: 13 }}>
            <div style={{ fontWeight: 700, color: 'var(--gold-bright)' }}>You drew a Development Card!</div>
            <div>{getDevCardLabel(boughtDevReveal)}</div>
          </div>
        </div>
      )}

      {/* Monopoly Celebration Banner */}
      {monopolyBanner && (
        <div
          className="wood-panel"
          style={{
            position: 'fixed',
            top: 86,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '10px 18px',
            zIndex: 7500,
            borderColor: '#a855f7',
            fontSize: 14,
            fontWeight: 800,
          }}
        >
          💰 {gameState.players[monopolyBanner.playerId]?.name ?? 'Player'} monopolized{' '}
          <span style={{ textTransform: 'uppercase', color: '#fde047' }}>
            {RESOURCE_LABEL[monopolyBanner.resource]}
          </span>{' '}
          and took {monopolyBanner.totalTaken} cards!
        </div>
      )}
    </>
  );
};
