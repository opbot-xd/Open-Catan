import type { VoicePeerInfo } from '@catan/shared';
import { wsClient } from '../net/wsClient.js';
import { useGameStore } from '../store/gameStore.js';

interface PeerEntry {
  pc: RTCPeerConnection;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  audioEl: HTMLAudioElement;
  gainNode: GainNode | null;
  analyser: AnalyserNode | null;
  sourceNode: MediaStreamAudioSourceNode | null;
  remoteStream: MediaStream | null;
  lastSpokeAt: number;
}

type RtcSignalPayload =
  | { description: RTCSessionDescriptionInit }
  | { candidate: RTCIceCandidateInit };

function mungeOpusSdp(sdp: string): string {
  const lines = sdp.split('\r\n');
  let opusPayload: string | null = null;
  for (const line of lines) {
    const m = /^a=rtpmap:(\d+)\s+opus\/48000/i.exec(line);
    if (m) {
      opusPayload = m[1];
      break;
    }
  }
  if (!opusPayload) return sdp;

  const out: string[] = [];
  let addedPtime = false;
  for (const line of lines) {
    if (line.startsWith(`a=fmtp:${opusPayload} `)) {
      let updated = line;
      const params: Record<string, string> = {
        maxaveragebitrate: '32000',
        usedtx: '1',
        stereo: '0',
        'sprop-stereo': '0',
      };
      for (const [k, v] of Object.entries(params)) {
        if (!updated.includes(`${k}=`)) updated += `;${k}=${v}`;
      }
      out.push(updated);
    } else {
      out.push(line);
      if (line.startsWith('m=audio ') && !addedPtime) {
        out.push('a=ptime:20');
        addedPtime = true;
      }
    }
  }
  return out.join('\r\n');
}

class VoiceManager {
  private localStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private localLastSpokeAt = 0;
  private readonly peers = new Map<string, PeerEntry>();
  private inputDeviceId = '';
  private outputDeviceId = '';
  private monitorRaf = 0;
  private statsTimer: number | null = null;
  private micLevelListeners = new Set<(level: number) => void>();
  private gestureUnlockBound = false;

  private readonly onUserGesture = () => {
    this.resumeRemoteAudio();
  };

  constructor() {
    wsClient.setRtcListener((fromId, payload) => {
      void this.handleSignal(fromId, payload as RtcSignalPayload);
    });
    wsClient.setReconnectVoiceHook(() => {
      const s = useGameStore.getState();
      if (s.voiceJoined) {
        wsClient.send({
          type: 'voiceState',
          joined: true,
          muted: s.voiceMuted,
          deafened: s.voiceDeafened,
        });
      }
    });
  }

  onMicLevel(cb: (level: number) => void): () => void {
    this.micLevelListeners.add(cb);
    return () => this.micLevelListeners.delete(cb);
  }

  async join(): Promise<void> {
    const store = useGameStore.getState();
    if (store.voiceJoined) return;

    try {
      await this.acquireMic();
      store.setVoiceLocal({ voiceJoined: true });
      this.syncLocalTrackEnabled();
      wsClient.send({
        type: 'voiceState',
        joined: true,
        muted: store.voiceMuted,
        deafened: store.voiceDeafened,
      });
      this.bindGestureUnlock();
      this.startLoops();
      this.syncPeers(useGameStore.getState().voicePeers);
    } catch (err) {
      store.addToast(
        err instanceof Error ? `Mic access failed: ${err.message}` : 'Microphone access denied (HTTPS required).',
        'error',
      );
    }
  }

  leave(): void {
    const store = useGameStore.getState();
    store.setVoiceLocal({ voiceJoined: false, voicePttActive: false });
    wsClient.send({
      type: 'voiceState',
      joined: false,
      muted: store.voiceMuted,
      deafened: store.voiceDeafened,
    });
    this.unbindGestureUnlock();
    this.stopLoops();
    for (const id of Array.from(this.peers.keys())) {
      this.closePeer(id);
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    if (store.selfId) store.setSpeakingPeer(store.selfId, false);
  }

  toggleMute(): void {
    const s = useGameStore.getState();
    const next = !s.voiceMuted;
    s.setVoiceLocal({ voiceMuted: next });
    this.syncLocalTrackEnabled();
    if (s.voiceJoined) {
      wsClient.send({ type: 'voiceState', joined: true, muted: next, deafened: s.voiceDeafened });
    }
  }

  toggleDeafen(): void {
    const s = useGameStore.getState();
    const next = !s.voiceDeafened;
    s.setVoiceLocal({ voiceDeafened: next });
    for (const entry of this.peers.values()) {
      entry.audioEl.muted = next;
    }
    if (s.voiceJoined) {
      wsClient.send({ type: 'voiceState', joined: true, muted: s.voiceMuted, deafened: next });
    }
  }

  togglePttMode(): void {
    const s = useGameStore.getState();
    s.setVoiceLocal({ voicePttEnabled: !s.voicePttEnabled, voicePttActive: false });
    this.syncLocalTrackEnabled();
  }

  setPttActive(active: boolean): void {
    const s = useGameStore.getState();
    if (!s.voicePttEnabled || s.voicePttActive === active) return;
    s.setVoiceLocal({ voicePttActive: active });
    this.syncLocalTrackEnabled();
  }

  setPeerVolume(peerId: string, volume: number): void {
    useGameStore.getState().setPeerVolume(peerId, volume);
    const entry = this.peers.get(peerId);
    if (entry) {
      entry.audioEl.volume = Math.max(0, Math.min(1, volume));
    }
  }

  async setInputDevice(deviceId: string): Promise<void> {
    this.inputDeviceId = deviceId;
    if (useGameStore.getState().voiceJoined) {
      await this.acquireMic();
      const track = this.localStream?.getAudioTracks()[0];
      if (track) {
        for (const entry of this.peers.values()) {
          const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'audio');
          if (sender) await sender.replaceTrack(track);
        }
      }
      this.syncLocalTrackEnabled();
    }
  }

  async setOutputDevice(deviceId: string): Promise<void> {
    this.outputDeviceId = deviceId;
    for (const entry of this.peers.values()) {
      const el = entry.audioEl as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      if (el.setSinkId) {
        try {
          await el.setSinkId(deviceId);
        } catch {
          // ignore unsupported sink
        }
      }
    }
  }

  playTestTone(): void {
    const ctx = this.ensureAudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, ctx.currentTime);
    osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.32);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.34);
  }

  syncPeers(peersList: VoicePeerInfo[]): void {
    const s = useGameStore.getState();
    if (!s.voiceJoined || !s.selfId) return;

    const activeIds = new Set(
      peersList.map((p) => p.playerId).filter((id) => id !== s.selfId),
    );

    for (const existingId of Array.from(this.peers.keys())) {
      if (!activeIds.has(existingId)) {
        this.closePeer(existingId);
      }
    }

    for (const peerId of activeIds) {
      if (!this.peers.has(peerId)) {
        this.createPeer(peerId);
      }
    }
  }

  private ensureAudioContext(): AudioContext {
    if (!this.audioCtx) {
      this.audioCtx = new AudioContext();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  private async acquireMic(): Promise<void> {
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
    }
    const audioConstraint: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
      ...(this.inputDeviceId ? { deviceId: { exact: this.inputDeviceId } } : {}),
    };
    this.localStream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraint,
      video: false,
    });

    const ctx = this.ensureAudioContext();
    const src = ctx.createMediaStreamSource(this.localStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    this.localAnalyser = analyser;
  }

  private syncLocalTrackEnabled(): void {
    const s = useGameStore.getState();
    const enabled =
      s.voiceJoined && !s.voiceMuted && (!s.voicePttEnabled || s.voicePttActive);
    if (this.localStream) {
      for (const t of this.localStream.getAudioTracks()) {
        t.enabled = enabled;
      }
    }
  }

  private bindGestureUnlock(): void {
    if (this.gestureUnlockBound || typeof window === 'undefined') return;
    this.gestureUnlockBound = true;
    window.addEventListener('pointerdown', this.onUserGesture, true);
    window.addEventListener('keydown', this.onUserGesture, true);
  }

  private unbindGestureUnlock(): void {
    if (!this.gestureUnlockBound || typeof window === 'undefined') return;
    this.gestureUnlockBound = false;
    window.removeEventListener('pointerdown', this.onUserGesture, true);
    window.removeEventListener('keydown', this.onUserGesture, true);
  }

  private resumeRemoteAudio(): void {
    if (this.audioCtx?.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    for (const entry of this.peers.values()) {
      if (entry.remoteStream && entry.audioEl.paused) {
        void entry.audioEl.play().catch(() => {});
      }
    }
  }

  private createPeer(peerId: string): PeerEntry {
    const s = useGameStore.getState();
    const pc = new RTCPeerConnection({ iceServers: s.iceServers });
    const audioEl = new Audio();
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.style.display = 'none';
    audioEl.muted = s.voiceDeafened;
    audioEl.volume = s.peerVolumes[peerId] ?? 1;
    document.body?.appendChild(audioEl);
    if (this.outputDeviceId) {
      const el = audioEl as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      void el.setSinkId?.(this.outputDeviceId).catch(() => {});
    }

    const entry: PeerEntry = {
      pc,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      pendingCandidates: [],
      audioEl,
      gainNode: null,
      analyser: null,
      sourceNode: null,
      remoteStream: null,
      lastSpokeAt: 0,
    };
    this.peers.set(peerId, entry);

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.ontrack = (ev) => {
      const cur = useGameStore.getState();
      const stream = ev.streams[0] ?? new MediaStream([ev.track]);
      entry.remoteStream = stream;
      entry.audioEl.muted = cur.voiceDeafened;
      entry.audioEl.volume = cur.peerVolumes[peerId] ?? 1;
      entry.audioEl.srcObject = stream;
      void entry.audioEl.play().catch(() => {});

      try {
        const ctx = this.ensureAudioContext();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        entry.sourceNode = src;
        entry.analyser = analyser;
      } catch {
        // ignore WebAudio analyser errors
      }
    };

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        wsClient.send({
          type: 'rtc',
          targetId: peerId,
          payload: { candidate: candidate.toJSON() },
        });
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        pc.restartIce();
      }
    };

    pc.onnegotiationneeded = async () => {
      try {
        entry.makingOffer = true;
        const offer = await pc.createOffer();
        if (offer.sdp) offer.sdp = mungeOpusSdp(offer.sdp);
        await pc.setLocalDescription(offer);
        wsClient.send({
          type: 'rtc',
          targetId: peerId,
          payload: { description: pc.localDescription },
        });
      } catch {
        // ignore negotiation collision
      } finally {
        entry.makingOffer = false;
      }
    };

    return entry;
  }

  private async handleSignal(fromId: string, payload: RtcSignalPayload): Promise<void> {
    const s = useGameStore.getState();
    if (!s.voiceJoined || !s.selfId) return;
    const entry = this.peers.get(fromId) ?? this.createPeer(fromId);
    const polite = s.selfId < fromId;
    const pc = entry.pc;

    try {
      if ('description' in payload && payload.description) {
        const description = payload.description;
        const readyForOffer =
          !entry.makingOffer &&
          (pc.signalingState === 'stable' || entry.isSettingRemoteAnswerPending);
        const offerCollision = description.type === 'offer' && !readyForOffer;
        entry.ignoreOffer = !polite && offerCollision;
        if (entry.ignoreOffer) return;

        if (offerCollision && polite && pc.signalingState !== 'stable') {
          await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
        }

        entry.isSettingRemoteAnswerPending = description.type === 'answer';
        await pc.setRemoteDescription(description);
        entry.isSettingRemoteAnswerPending = false;

        if (entry.pendingCandidates.length > 0) {
          const queued = entry.pendingCandidates.splice(0);
          for (const cand of queued) {
            await pc.addIceCandidate(cand).catch(() => {});
          }
        }

        if (description.type === 'offer') {
          const answer = await pc.createAnswer();
          if (answer.sdp) answer.sdp = mungeOpusSdp(answer.sdp);
          await pc.setLocalDescription(answer);
          wsClient.send({
            type: 'rtc',
            targetId: fromId,
            payload: { description: pc.localDescription },
          });
        }
      } else if ('candidate' in payload && payload.candidate) {
        if (!pc.remoteDescription) {
          entry.pendingCandidates.push(payload.candidate);
          return;
        }
        try {
          await pc.addIceCandidate(payload.candidate);
        } catch (err) {
          if (!entry.ignoreOffer) throw err;
        }
      }
    } catch {
      // ignore transient signaling races
    }
  }

  private closePeer(peerId: string): void {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    entry.pc.close();
    entry.audioEl.pause();
    entry.audioEl.srcObject = null;
    entry.audioEl.remove();
    entry.sourceNode?.disconnect();
    this.peers.delete(peerId);
    useGameStore.getState().setSpeakingPeer(peerId, false);
  }

  private computeRms(analyser: AnalyserNode): number {
    const buf = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / buf.length);
  }

  private startLoops(): void {
    if (!this.monitorRaf) {
      const tick = () => {
        const now = performance.now();
        const store = useGameStore.getState();
        if (this.localAnalyser && store.selfId) {
          const rms = this.computeRms(this.localAnalyser);
          for (const cb of this.micLevelListeners) cb(Math.min(1, rms * 6));
          const active =
            !store.voiceMuted && (!store.voicePttEnabled || store.voicePttActive) && rms > 0.03;
          if (active) this.localLastSpokeAt = now;
          store.setSpeakingPeer(store.selfId, now - this.localLastSpokeAt < 380);
        }

        for (const [pId, entry] of this.peers.entries()) {
          if (entry.analyser) {
            const rms = this.computeRms(entry.analyser);
            if (rms > 0.025) entry.lastSpokeAt = now;
            store.setSpeakingPeer(pId, now - entry.lastSpokeAt < 380);
          }
        }
        this.monitorRaf = requestAnimationFrame(tick);
      };
      this.monitorRaf = requestAnimationFrame(tick);
    }

    if (this.statsTimer === null) {
      this.statsTimer = window.setInterval(async () => {
        const store = useGameStore.getState();
        for (const [pId, entry] of this.peers.entries()) {
          try {
            const stats = await entry.pc.getStats();
            let rttMs = 0;
            let lost = 0;
            let rec = 0;
            stats.forEach((rep) => {
              if (rep.type === 'candidate-pair' && rep.nominated && typeof rep.currentRoundTripTime === 'number') {
                rttMs = Math.round(rep.currentRoundTripTime * 1000);
              }
              if (rep.type === 'inbound-rtp' && rep.kind === 'audio') {
                lost = rep.packetsLost ?? 0;
                rec = rep.packetsReceived ?? 0;
              }
            });
            const total = lost + rec;
            const packetLossPct = total > 0 ? Math.round((lost / total) * 1000) / 10 : 0;
            store.setPeerStats(pId, { rttMs, packetLossPct });
          } catch {
            // ignore
          }
        }
      }, 2000);
    }
  }

  private stopLoops(): void {
    if (this.monitorRaf) {
      cancelAnimationFrame(this.monitorRaf);
      this.monitorRaf = 0;
    }
    if (this.statsTimer !== null) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }
}

export const voiceManager = new VoiceManager();
