import React, { useEffect, useState } from 'react';
import { useGameStore } from '../../store/gameStore.js';
import { voiceManager } from '../../voice/voiceManager.js';
import { COLOR_HEX } from '../board/CatanBoard.js';

export const VoiceBar: React.FC = () => {
  const gameState = useGameStore((s) => s.gameState);
  const selfId = useGameStore((s) => s.selfId);
  const voiceJoined = useGameStore((s) => s.voiceJoined);
  const voiceMuted = useGameStore((s) => s.voiceMuted);
  const voiceDeafened = useGameStore((s) => s.voiceDeafened);
  const voicePttEnabled = useGameStore((s) => s.voicePttEnabled);
  const voicePttActive = useGameStore((s) => s.voicePttActive);
  const voicePeers = useGameStore((s) => s.voicePeers);
  const speakingPeers = useGameStore((s) => s.speakingPeers);
  const peerVolumes = useGameStore((s) => s.peerVolumes);

  const [showDevices, setShowDevices] = useState(false);
  const [showRoster, setShowRoster] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [micLevel, setMicLevel] = useState(0);

  useEffect(() => {
    voiceManager.syncPeers(voicePeers);
  }, [voicePeers, voiceJoined]);

  useEffect(() => {
    if (!voiceJoined) setShowDevices(false);
  }, [voiceJoined]);

  useEffect(() => {
    if (!showDevices) return;
    void navigator.mediaDevices?.enumerateDevices().then(setDevices).catch(() => {});
    return voiceManager.onMicLevel(setMicLevel);
  }, [showDevices]);

  const inputs = devices.filter((d) => d.kind === 'audioinput');
  const outputs = devices.filter((d) => d.kind === 'audiooutput');

  return (
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 4, position: 'relative' }}>
      <button
        className={`btn ${voiceJoined ? 'btn-success' : ''}`}
        style={{ padding: '4px 8px', fontSize: 11 }}
        onClick={() => (voiceJoined ? voiceManager.leave() : void voiceManager.join())}
        title={voiceJoined ? 'Leave voice chat' : 'Join voice chat'}
      >
        {voiceJoined ? `🎙️ Leave (${voicePeers.length})` : '🎙️ Join Voice'}
      </button>

      <button
        className={`btn ${showRoster ? 'btn-primary' : ''}`}
        style={{ padding: '4px 7px', fontSize: 11 }}
        onClick={() => {
          setShowRoster((r) => !r);
          setShowDevices(false);
        }}
        title="People in Voice"
      >
        👥 {voicePeers.length}
      </button>

      {voiceJoined && (
        <>
          <button
            className={`btn ${voiceMuted ? 'btn-danger' : ''}`}
            style={{ padding: '4px 7px', fontSize: 11 }}
            onClick={() => voiceManager.toggleMute()}
            title={voiceMuted ? 'Unmute microphone' : 'Mute microphone'}
          >
            {voiceMuted ? '🔇 Muted' : '🎤 Mic'}
          </button>

          <button
            className={`btn ${voicePttEnabled ? (voicePttActive ? 'btn-success' : 'btn-primary') : ''}`}
            style={{ padding: '4px 7px', fontSize: 11 }}
            onClick={() => voiceManager.togglePttMode()}
            title="Toggle Push-to-Talk mode (hold V to speak)"
          >
            {voicePttEnabled ? (voicePttActive ? 'PTT: LIVE' : 'PTT: V') : 'PTT'}
          </button>

          <button
            className={`btn ${voiceDeafened ? 'btn-danger' : ''}`}
            style={{ padding: '4px 7px', fontSize: 11 }}
            onClick={() => voiceManager.toggleDeafen()}
            title="Deafen audio"
          >
            {voiceDeafened ? '🔕' : '🎧'}
          </button>
          <button
            className={`btn ${showDevices ? 'btn-primary' : ''}`}
            style={{ padding: '4px 7px', fontSize: 11 }}
            onClick={() => {
              setShowDevices((s) => !s);
              setShowRoster(false);
            }}
            title="Audio devices & mic test"
          >
            🎚️
          </button>
        </>
      )}

      {showRoster && (
        <div
          className="wood-panel"
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            marginTop: 6,
            width: 245,
            maxWidth: 'calc(100vw - 24px)',
            padding: 10,
            zIndex: 120,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            fontSize: 12,
          }}
        >
          <div style={{ fontWeight: 700, color: 'var(--parchment)' }}>
            In Voice ({voicePeers.length})
          </div>
          {voicePeers.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Nobody is in voice yet.
            </div>
          ) : (
            voicePeers.map((vp) => {
              const p = gameState?.players[vp.playerId];
              if (!p) return null;
              const isMe = vp.playerId === selfId;
              const speaking = !!speakingPeers[vp.playerId];
              const vol = peerVolumes[vp.playerId] ?? 1;

              return (
                <div
                  key={vp.playerId}
                  style={{
                    padding: '6px 8px',
                    borderRadius: 7,
                    background: 'rgba(0,0,0,0.28)',
                    border: `1px solid ${speaking ? '#22c55e' : 'rgba(255,255,255,0.1)'}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: '50%',
                          background: COLOR_HEX[p.color].fill,
                          flexShrink: 0,
                        }}
                      />
                      <span
                        style={{
                          fontWeight: 700,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {p.name}{isMe ? ' (You)' : ''}
                      </span>
                    </div>
                    <span style={{ flexShrink: 0 }}>
                      {vp.muted ? '🔇' : '🎤'} {vp.deafened ? '🔕' : ''}
                    </span>
                  </div>
                  {!isMe && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Vol</span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={vol}
                        onChange={(e) => voiceManager.setPeerVolume(vp.playerId, Number(e.target.value))}
                        style={{ flex: 1 }}
                      />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {showDevices && (
        <div
          className="wood-panel"
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            marginTop: 6,
            width: 260,
            maxWidth: 'calc(100vw - 24px)',
            padding: 12,
            zIndex: 120,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            fontSize: 12,
          }}
        >
          <div style={{ fontWeight: 700, color: 'var(--parchment)' }}>Voice Devices</div>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span>Microphone</span>
            <select
              className="input"
              style={{ fontSize: 11, padding: '4px 6px' }}
              onChange={(e) => void voiceManager.setInputDevice(e.target.value)}
            >
              {inputs.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Mic ${i + 1}`}
                </option>
              ))}
            </select>
          </label>
          {outputs.length > 0 && (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span>Speaker</span>
              <select
                className="input"
                style={{ fontSize: 11, padding: '4px 6px' }}
                onChange={(e) => void voiceManager.setOutputDevice(e.target.value)}
              >
                {outputs.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `Speaker ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div>
            <div style={{ fontSize: 11, marginBottom: 3 }}>Mic Level</div>
            <div style={{ width: '100%', height: 8, background: 'rgba(255,255,255,0.1)', borderRadius: 4, overflow: 'hidden' }}>
              <div style={{ width: `${Math.round(micLevel * 100)}%`, height: '100%', background: '#22c55e', transition: 'width 0.05s' }} />
            </div>
          </div>
          <button className="btn" style={{ fontSize: 11 }} onClick={() => voiceManager.playTestTone()}>
            🔔 Play Test Tone
          </button>
        </div>
      )}
    </div>
  );
};
