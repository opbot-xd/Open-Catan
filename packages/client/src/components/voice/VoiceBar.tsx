import React, { useEffect, useState } from 'react';
import { useGameStore } from '../../store/gameStore.js';
import { voiceManager } from '../../voice/voiceManager.js';
import { COLOR_HEX } from '../board/CatanBoard.js';

export const VoiceBar: React.FC = () => {
  const voiceJoined = useGameStore((s) => s.voiceJoined);
  const voiceMuted = useGameStore((s) => s.voiceMuted);
  const voiceDeafened = useGameStore((s) => s.voiceDeafened);
  const voicePttEnabled = useGameStore((s) => s.voicePttEnabled);
  const voicePttActive = useGameStore((s) => s.voicePttActive);
  const voicePeers = useGameStore((s) => s.voicePeers);

  const [showDevices, setShowDevices] = useState(false);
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
            className="btn"
            style={{ padding: '4px 7px', fontSize: 11 }}
            onClick={() => setShowDevices((s) => !s)}
            title="Audio devices & mic test"
          >
            🎚️
          </button>
        </>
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

export const VoiceTabPanel: React.FC = () => {
  const gameState = useGameStore((s) => s.gameState);
  const selfId = useGameStore((s) => s.selfId);
  const voiceJoined = useGameStore((s) => s.voiceJoined);
  const voiceMuted = useGameStore((s) => s.voiceMuted);
  const voicePttEnabled = useGameStore((s) => s.voicePttEnabled);
  const voicePttActive = useGameStore((s) => s.voicePttActive);
  const voicePeers = useGameStore((s) => s.voicePeers);
  const speakingPeers = useGameStore((s) => s.speakingPeers);
  const peerVolumes = useGameStore((s) => s.peerVolumes);
  const peerStats = useGameStore((s) => s.peerStats);

  if (!gameState) return null;

  const setOpenMic = () => {
    if (voiceMuted) voiceManager.toggleMute();
    if (voicePttEnabled) voiceManager.togglePttMode();
  };

  const setPttMode = () => {
    if (voiceMuted) voiceManager.toggleMute();
    if (!voicePttEnabled) voiceManager.togglePttMode();
  };

  const setMutedMode = () => {
    if (!voiceMuted) voiceManager.toggleMute();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {!voiceJoined ? (
        <button
          className="btn btn-primary"
          style={{ width: '100%', padding: '7px 10px', fontSize: 12 }}
          onClick={() => void voiceManager.join()}
        >
          🎙️ Join Voice
        </button>
      ) : (
        <div
          style={{
            padding: 8,
            borderRadius: 8,
            background: 'rgba(0,0,0,0.25)',
            border: '1px solid rgba(255,255,255,0.1)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--parchment)' }}>
            Mic Mode
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
            <button
              className={`btn ${!voiceMuted && !voicePttEnabled ? 'btn-success' : ''}`}
              style={{ padding: '4px 4px', fontSize: 11 }}
              onClick={setOpenMic}
            >
              🎤 Open Mic
            </button>
            <button
              className={`btn ${!voiceMuted && voicePttEnabled ? 'btn-primary' : ''}`}
              style={{ padding: '4px 4px', fontSize: 11 }}
              onClick={setPttMode}
            >
              PTT (V)
            </button>
            <button
              className={`btn ${voiceMuted ? 'btn-danger' : ''}`}
              style={{ padding: '4px 4px', fontSize: 11 }}
              onClick={setMutedMode}
            >
              🔇 Muted
            </button>
          </div>
          {voicePttEnabled && !voiceMuted && (
            <button
              className={`btn ${voicePttActive ? 'btn-success' : 'btn-primary'}`}
              style={{ width: '100%', padding: '7px 10px', fontSize: 12 }}
              onPointerDown={() => voiceManager.setPttActive(true)}
              onPointerUp={() => voiceManager.setPttActive(false)}
              onPointerLeave={() => voiceManager.setPttActive(false)}
            >
              {voicePttActive ? '🎙️ Transmitting… (Release to Mute)' : 'Hold Here or Hold V to Talk'}
            </button>
          )}
        </div>
      )}

      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--parchment)' }}>
        In Voice ({voicePeers.length})
      </div>
      {voicePeers.length === 0 && (
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          Nobody is in voice yet. Click Join Voice above to talk with the table.
        </div>
      )}
      {voicePeers.map((vp) => {
        const p = gameState.players[vp.playerId];
        if (!p) return null;
        const isMe = vp.playerId === selfId;
        const speaking = !!speakingPeers[vp.playerId];
        const stats = peerStats[vp.playerId];
        const vol = peerVolumes[vp.playerId] ?? 1;

        return (
          <div
            key={vp.playerId}
            style={{
              padding: 8,
              borderRadius: 8,
              background: 'rgba(0,0,0,0.25)',
              border: `1px solid ${speaking ? '#22c55e' : 'rgba(255,255,255,0.1)'}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    background: COLOR_HEX[p.color].fill,
                  }}
                />
                <strong>{p.name}{isMe ? ' (You)' : ''}</strong>
              </div>
              <span>
                {vp.muted ? '🔇' : '🎤'} {vp.deafened ? '🔕' : ''}
              </span>
            </div>
            {!isMe && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Vol</span>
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
                {stats && (
                  <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    RTT: {stats.rttMs} ms · Loss: {stats.packetLossPct}%
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
};
