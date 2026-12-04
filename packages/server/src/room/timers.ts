import {
  canAffordAnySbpAction,
  getActivePlayerId,
  sumResources,
  type GameState,
} from '@catan/shared';
import type { ServerConfig } from '../config.js';

export interface PhaseTimerCallbacks {
  onSbpTimeout: () => void;
  onSbpAutoSkip: (sbpPlayerId: string) => void;
  onTurnTimeout: () => void;
}

export class RoomTimers {
  private turnTimer: NodeJS.Timeout | null = null;
  private turnDeadline: number | null = null;
  private sbpTimer: NodeJS.Timeout | null = null;
  private sbpAutoSkipTimer: NodeJS.Timeout | null = null;
  private sbpDeadline: number | null = null;
  private readonly discardTimers = new Map<string, NodeJS.Timeout>();

  getDeadlines(): { turnDeadline: number | null; sbpDeadline: number | null } {
    return { turnDeadline: this.turnDeadline, sbpDeadline: this.sbpDeadline };
  }

  scheduleAutoDiscard(playerId: string, delayMs: number, onFire: () => void): void {
    if (this.discardTimers.has(playerId)) return;
    const t = setTimeout(() => {
      this.discardTimers.delete(playerId);
      onFire();
    }, delayMs);
    this.discardTimers.set(playerId, t);
  }

  clearDiscardTimer(playerId: string): void {
    const t = this.discardTimers.get(playerId);
    if (t) {
      clearTimeout(t);
      this.discardTimers.delete(playerId);
    }
  }

  clearAllDiscardTimers(): void {
    for (const t of this.discardTimers.values()) clearTimeout(t);
    this.discardTimers.clear();
  }

  syncPhaseTimers(
    state: GameState,
    config: ServerConfig,
    callbacks: PhaseTimerCallbacks,
  ): void {
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    if (this.sbpTimer) {
      clearTimeout(this.sbpTimer);
      this.sbpTimer = null;
    }
    if (this.sbpAutoSkipTimer) {
      clearTimeout(this.sbpAutoSkipTimer);
      this.sbpAutoSkipTimer = null;
    }
    this.turnDeadline = null;
    this.sbpDeadline = null;

    if (state.phase === 'lobby' || state.phase === 'gameover') return;

    // SBP countdown + auto-skip if no legal SBP action & no pending claims
    if (state.phase === 'sbp') {
      const sbpId = getActivePlayerId(state);
      const ms = state.settings.sbpDurationSec * 1000;
      this.sbpDeadline = Date.now() + ms;
      this.sbpTimer = setTimeout(callbacks.onSbpTimeout, ms);

      if (sbpId) {
        const p = state.players[sbpId];
        const hasPending = p ? sumResources(p.pendingClaims) > 0 : false;
        if (p && (!p.connected || (!hasPending && !canAffordAnySbpAction(state, sbpId)))) {
          this.sbpAutoSkipTimer = setTimeout(
            () => callbacks.onSbpAutoSkip(sbpId),
            config.sbpAutoSkipMs,
          );
        }
      }
      return;
    }

    // Optional turn timer
    if (
      state.settings.turnTimerSec > 0 &&
      state.phase !== 'setup' &&
      state.phase !== 'order_roll'
    ) {
      const activeId = getActivePlayerId(state);
      if (activeId) {
        const ms = state.settings.turnTimerSec * 1000;
        this.turnDeadline = Date.now() + ms;
        this.turnTimer = setTimeout(callbacks.onTurnTimeout, ms);
      }
    }
  }

  dispose(): void {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.sbpTimer) clearTimeout(this.sbpTimer);
    if (this.sbpAutoSkipTimer) clearTimeout(this.sbpAutoSkipTimer);
    this.turnTimer = null;
    this.sbpTimer = null;
    this.sbpAutoSkipTimer = null;
    this.clearAllDiscardTimers();
  }
}
