export type DiceSoundCue = 'throw' | 'bounce' | 'settle' | 'seven' | 'red';

let diceSoundListener: ((cue: DiceSoundCue) => void) | null = null;

export function registerDiceSoundListener(cb: (cue: DiceSoundCue) => void): void {
  diceSoundListener = cb;
}

export function emitDiceSound(cue: DiceSoundCue): void {
  diceSoundListener?.(cue);
}
