import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { assetManager } from '../assets/assetManager.js';
import { wsClient } from '../net/wsClient.js';
import { useGameStore } from '../store/gameStore.js';
import { requestAppFullscreen } from '../utils/fullscreen.js';
import { PlayerColorDot } from './common/PlayerColorDot.js';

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

  const handleSpectate = () => {
    if (!roomCode.trim()) return;
    requestAppFullscreen();
    wsClient.spectate(roomCode.trim());
  };

  const handleClaim = (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomCode.trim() || !claimSeatId || !claimName.trim()) return;
    requestAppFullscreen();
    wsClient.claimSeat(roomCode.trim(), claimSeatId, claimName.trim());
  };

  return (
    <main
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
          <h1 style={{ margin: 0, fontSize: 25, color: 'var(--parchment)' }}>
            Private Catan (Up to 8 Players)
          </h1>
          <p style={{ margin: '6px 0 0', fontSize: 15, color: 'var(--text-muted)' }}>
            Enter your group&apos;s room code to join the table.
          </p>
        </div>

        <form onSubmit={handleJoin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 15 }}>
            <span>Room Code</span>
            <input
              className="input"
              type="password"
              autoComplete="off"
              aria-invalid={!!authError}
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              placeholder="Enter room code..."
              autoFocus
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 15 }}>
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
              role="alert"
              style={{
                background: 'rgba(127, 29, 29, 0.6)',
                border: '1px solid #ef4444',
                borderRadius: 8,
                padding: '8px 12px',
                fontSize: 15,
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
            style={{ padding: '10px 16px', fontSize: 16, marginTop: 4 }}
          >
            {wsStatus === 'connecting' ? 'Connecting…' : 'Enter Table'}
          </button>
          <button
            className="btn"
            type="button"
            onClick={handleSpectate}
            disabled={!roomCode.trim() || wsStatus === 'connecting'}
            style={{ padding: '9px 16px', fontSize: 15 }}
            title="Watch the game live without taking a seat"
          >
            Watch as Spectator
          </button>
          <p
            style={{
              margin: 0,
              fontSize: 13.5,
              color: 'var(--text-muted)',
              textAlign: 'center',
            }}
          >
            Spectators see the public table only — hidden hands and dev cards stay secret.
          </p>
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
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--gold-bright)' }}>
              Lost your browser session? Reclaim a disconnected seat:
            </div>
            <div
              role="group"
              aria-label="Disconnected seats"
              style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}
            >
              {disconnectedSeats.map((s) => {
                const selected = claimSeatId === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    className="btn"
                    aria-pressed={selected}
                    onClick={() => setClaimSeatId(s.id)}
                    style={{
                      borderColor: selected ? 'var(--gold)' : undefined,
                      background: selected ? 'rgba(234, 179, 8, 0.2)' : undefined,
                    }}
                  >
                    <PlayerColorDot color={s.color} size={10} />
                    <span>{s.name}</span>
                    {selected && <Check size={12} strokeWidth={2.75} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
            {claimSeatId && (
              <>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 14.5 }}>
                  <span>Verify Seat Name</span>
                  <input
                    className="input"
                    aria-label="Verify disconnected seat name"
                    value={claimName}
                    onChange={(e) => setClaimName(e.target.value)}
                    placeholder="Type that seat's exact name to verify"
                  />
                </label>
                <button className="btn btn-success" type="submit">
                  Reclaim Seat
                </button>
              </>
            )}
          </form>
        )}
      </div>
    </main>
  );
};
