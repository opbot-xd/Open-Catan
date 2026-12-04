import React, { useState } from 'react';
import { assetManager } from '../assets/assetManager.js';
import { wsClient } from '../net/wsClient.js';
import { useGameStore } from '../store/gameStore.js';
import { requestAppFullscreen } from '../utils/fullscreen.js';
import { COLOR_HEX } from '../utils/playerColors.js';

export const GateScreen: React.FC = () => {
  const [roomCode, setRoomCode] = useState(() => wsClient.getSavedRoomCode());
  const [name, setName] = useState(() => wsClient.getSavedName());
  const [claimSeatId, setClaimSeatId] = useState<string>('');
  const [claimName, setClaimName] = useState('');
  const wsStatus = useGameStore((s) => s.wsStatus);
  const authError = useGameStore((s) => s.authError);
  const disconnectedSeats = useGameStore((s) => s.disconnectedSeats);

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomCode.trim()) return;
    requestAppFullscreen();
    wsClient.connect(roomCode.trim(), name.trim() || undefined);
  };

  const handleClaim = (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomCode.trim() || !claimSeatId || !claimName.trim()) return;
    requestAppFullscreen();
    wsClient.claimSeat(roomCode.trim(), claimSeatId, claimName.trim());
  };

  return (
    <div
      style={{
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div className="wood-panel" style={{ width: '100%', maxWidth: 440, padding: 28 }}>
        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <img
            src={assetManager.getUrl('logo')}
            alt="Catan"
            style={{ maxHeight: 72, objectFit: 'contain', marginBottom: 8 }}
          />
          <h1 style={{ margin: 0, fontSize: 22, color: 'var(--parchment)' }}>
            Private Catan (Up to 8 Players)
          </h1>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
            Enter your group&apos;s room code to join the table.
          </p>
        </div>

        <form onSubmit={handleJoin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
            <span>Room Code</span>
            <input
              className="input"
              type="password"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              placeholder="Enter room code..."
              autoFocus
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
            <span>Your Name (editable anytime in lobby)</span>
            <input
              className="input"
              value={name}
              maxLength={24}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Alex"
            />
          </label>

          {authError && (
            <div
              style={{
                background: 'rgba(127, 29, 29, 0.6)',
                border: '1px solid #ef4444',
                borderRadius: 8,
                padding: '8px 12px',
                fontSize: 13,
                color: '#fecaca',
              }}
            >
              {authError}
            </div>
          )}

          <button
            className="btn btn-primary"
            type="submit"
            disabled={!roomCode.trim() || wsStatus === 'connecting'}
            style={{ padding: '10px 16px', fontSize: 14, marginTop: 4 }}
          >
            {wsStatus === 'connecting' ? 'Connecting…' : 'Enter Table'}
          </button>
        </form>

        {disconnectedSeats.length > 0 && (
          <form
            onSubmit={handleClaim}
            style={{
              marginTop: 20,
              paddingTop: 16,
              borderTop: '1px solid rgba(212, 168, 92, 0.2)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--gold-bright)' }}>
              Lost your browser session? Reclaim a disconnected seat:
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {disconnectedSeats.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="btn"
                  onClick={() => setClaimSeatId(s.id)}
                  style={{
                    borderColor: claimSeatId === s.id ? 'var(--gold)' : undefined,
                    background: claimSeatId === s.id ? 'rgba(234, 179, 8, 0.2)' : undefined,
                  }}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      background: COLOR_HEX[s.color].fill,
                    }}
                  />
                  {s.name}
                </button>
              ))}
            </div>
            {claimSeatId && (
              <>
                <input
                  className="input"
                  value={claimName}
                  onChange={(e) => setClaimName(e.target.value)}
                  placeholder="Type that seat's exact name to verify"
                />
                <button className="btn btn-success" type="submit">
                  Reclaim Seat
                </button>
              </>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
