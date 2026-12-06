import { Howl, Howler } from 'howler';
import { registerDiceSoundListener } from '../components/dice/diceSoundBus.js';
import { wsClient } from '../net/wsClient.js';
import { registerEventSoundHook, useGameStore } from '../store/gameStore.js';

type SoundKey =
  | 'diceThrow'
  | 'diceBounce'
  | 'diceSettle'
  | 'diceHot'
  | 'robberSting'
  | 'pieceThunk'
  | 'cardWhoosh'
  | 'cardSnap'
  | 'buildChime'
  | 'tradeOffer'
  | 'tradeAccept'
  | 'turnPing'
  | 'victory'
  | 'error';

function encodeWavDataUri(samples: Float32Array, sampleRate = 22050): string {
  const numSamples = samples.length;
  const buf = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buf);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:audio/wav;base64,${btoa(bin)}`;
}

function synthTone(
  durationSec: number,
  fn: (t: number, i: number) => number,
  sampleRate = 22050,
): string {
  const n = Math.floor(durationSec * sampleRate);
  const arr = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    arr[i] = fn(i / sampleRate, i);
  }
  return encodeWavDataUri(arr, sampleRate);
}

function createSounds(): Record<SoundKey, Howl> {
  const make = (uri: string, volume = 0.5) =>
    new Howl({ src: [uri], format: ['wav'], volume });

  return {
    diceThrow: make(
      synthTone(0.18, (t) => (Math.random() * 2 - 1) * Math.exp(-t * 16) * 0.35),
      0.45,
    ),
    diceBounce: make(
      synthTone(0.05, (t) => Math.sin(2 * Math.PI * 360 * t) * Math.exp(-t * 60) * 0.4),
      0.35,
    ),
    diceSettle: make(
      synthTone(0.08, (t) => Math.sin(2 * Math.PI * 520 * t) * Math.exp(-t * 35) * 0.3),
      0.3,
    ),
    diceHot: make(
      synthTone(
        0.22,
        (t) =>
          (Math.sin(2 * Math.PI * 587.33 * t) + 0.65 * Math.sin(2 * Math.PI * 880 * t)) *
          Math.exp(-t * 11) *
          0.26,
      ),
      0.38,
    ),
    robberSting: make(
      synthTone(
        0.45,
        (t) =>
          (Math.sin(2 * Math.PI * 155 * t) + 0.5 * Math.sin(2 * Math.PI * 220 * t)) *
          Math.exp(-t * 5) *
          0.4,
      ),
      0.55,
    ),
    pieceThunk: make(
      synthTone(0.11, (t) => Math.sin(2 * Math.PI * (140 - t * 400) * t) * Math.exp(-t * 28) * 0.6),
      0.55,
    ),
    cardWhoosh: make(
      synthTone(0.14, (t) => (Math.random() * 2 - 1) * Math.sin((Math.PI * t) / 0.14) * 0.25),
      0.4,
    ),
    cardSnap: make(
      synthTone(
        0.08,
        (t) =>
          (Math.sin(2 * Math.PI * (420 - t * 1800) * t) * 0.45 + (Math.random() * 2 - 1) * 0.15) *
          Math.exp(-t * 42),
      ),
      0.42,
    ),
    buildChime: make(
      synthTone(
        0.24,
        (t) =>
          (Math.sin(2 * Math.PI * 523.25 * t) + Math.sin(2 * Math.PI * 659.25 * t)) *
          0.25 *
          Math.exp(-t * 9),
      ),
      0.45,
    ),
    tradeOffer: make(
      synthTone(0.22, (t) => Math.sin(2 * Math.PI * (t < 0.1 ? 440 : 587.3) * t) * Math.exp(-t * 8) * 0.35),
      0.4,
    ),
    tradeAccept: make(
      synthTone(
        0.28,
        (t) =>
          Math.sin(2 * Math.PI * (t < 0.12 ? 523.25 : 783.99) * t) *
          Math.exp(-t * 7) *
          0.38,
      ),
      0.45,
    ),
    turnPing: make(
      synthTone(0.32, (t) => Math.sin(2 * Math.PI * 660 * t) * Math.exp(-t * 7) * 0.35),
      0.45,
    ),
    victory: make(
      synthTone(0.65, (t) => {
        const freq = t < 0.16 ? 523.25 : t < 0.32 ? 659.25 : t < 0.48 ? 783.99 : 1046.5;
        return Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 3) * 0.38;
      }),
      0.55,
    ),
    error: make(
      synthTone(0.16, (t) => Math.sin(2 * Math.PI * 160 * t) * Math.exp(-t * 14) * 0.35),
      0.4,
    ),
  };
}

class SoundEngine {
  private sounds: Record<SoundKey, Howl> | null = null;
  private initialized = false;

  init(): void {
    if (this.initialized) return;
    this.initialized = true;
    try {
      this.sounds = createSounds();
    } catch {
      this.sounds = null;
    }

    const s = useGameStore.getState().uiSettings;
    this.applySettings(s.soundMuted, s.soundVolume);

    registerDiceSoundListener((cue) => {
      if (cue === 'throw') this.play('diceThrow');
      else if (cue === 'bounce') this.play('diceBounce');
      else if (cue === 'settle') this.play('diceSettle');
      else if (cue === 'seven') this.play('robberSting');
      else if (cue === 'red') this.play('diceHot');
    });

    wsClient.setErrorSoundHook(() => this.play('error'));

    registerEventSoundHook((ev, selfId) => {
      switch (ev.type) {
        case 'setupSettlementPlaced':
        case 'setupRoadPlaced':
        case 'roadBuilt':
          this.play('pieceThunk');
          break;
        case 'settlementBuilt':
        case 'cityBuilt':
          this.play('pieceThunk');
          this.play('buildChime');
          break;
        case 'resourceClaimed':
        case 'devCardBought':
          if (ev.playerId === selfId) this.play('cardWhoosh');
          break;
        case 'robberMoved':
          this.play('robberSting');
          break;
        case 'cardStolen':
          if (ev.thiefId === selfId || ev.victimId === selfId) this.play('cardWhoosh');
          break;
        case 'tradeOffered':
          if (ev.offer.fromPlayerId !== selfId) this.play('tradeOffer');
          break;
        case 'tradeAccepted':
          this.play('tradeAccept');
          break;
        case 'turnStarted':
          if (ev.playerId === selfId) this.play('turnPing');
          break;
        case 'sbpAdvanced':
          if (ev.playerId === selfId) this.play('turnPing');
          break;
        case 'gameWon':
          this.play('victory');
          break;
      }
    });
  }

  applySettings(muted: boolean, volume: number): void {
    Howler.mute(muted);
    Howler.volume(Math.max(0, Math.min(1, volume)));
  }

  play(key: SoundKey): void {
    const ui = useGameStore.getState().uiSettings;
    if (ui.soundMuted) return;
    this.sounds?.[key]?.play();
  }
}

export const soundEngine = new SoundEngine();
