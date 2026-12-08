import {
  canAffordAnySbpAction,
  getActivePlayerId,
  sumResources,
  type GameEvent,
  type GameState,
} from '@catan/shared';
import type { ServerConfig } from '../config.js';

export interface PhaseTimerCallbacks {
  onSbpTimeout: () => void;
  onSbpAutoSkip: (sbpPlayerId: string) => void;
  onTurnTimeout: () => void;
}

export interface SyncPhaseTimersOptions {
  events?: readonly GameEvent[];
  forceReset?: boolean;
}

const TIMER_RESET_EVENTS: ReadonlySet<GameEvent['type']> = new Set<GameEvent['type']>([
  'roadBuilt',
  'settlementBuilt',
  'cityBuilt',
  'devCardPlayed',
  'maritimeTraded',
  'tradeAccepted',
]);

export function shouldResetActiveTimer(events: readonly GameEvent[]): boolean {
  return events.some((ev) => TIMER_RESET_EVENTS.has(ev.type));
}

interface TimerContext {
  kind: 'sbp' | 'turn';
  phase: GameState['phase'];
  activePlayerId: string;
  turnNumber: number;
  sbpIndex: number;
  durationMs: number;
}

export class RoomTimers {
  private turnTimer: NodeJS.Timeout | null = null;
  private turnDeadline: number | null = null;
  private sbpTimer: NodeJS.Timeout | null = null;
  private sbpAutoSkipTimer: NodeJS.Timeout | null = null;
  private sbpDeadline: number | null = null;
  private activeContext: TimerContext | null = null;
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

  private clearTurnTimer(): void {
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    this.turnDeadline = null;
  }

  private clearSbpTimers(): void {
    if (this.sbpTimer) {
      clearTimeout(this.sbpTimer);
      this.sbpTimer = null;
    }
    if (this.sbpAutoSkipTimer) {
      clearTimeout(this.sbpAutoSkipTimer);
      this.sbpAutoSkipTimer = null;
    }
    this.sbpDeadline = null;
  }

  private clearAllPhaseTimers(): void {
    this.clearTurnTimer();
    this.clearSbpTimers();
    this.activeContext = null;
  }

  syncPhaseTimers(
    state: GameState,
    config: ServerConfig,
    callbacks: PhaseTimerCallbacks,
    options: SyncPhaseTimersOptions = {},
  ): void {
    if (state.phase === 'lobby' || state.phase === 'gameover') {
      this.clearAllPhaseTimers();
      return;
    }

    // SBP countdown + auto-skip if no legal SBP action & no pending claims
    if (state.phase === 'sbp') {
      this.clearTurnTimer();

      const sbpId = getActivePlayerId(state);
      const ms = state.settings.sbpDurationSec * 1000;
      const sameContext =
        this.activeContext !== null &&
        this.activeContext.kind === 'sbp' &&
        this.activeContext.phase === state.phase &&
        this.activeContext.activePlayerId === (sbpId ?? '') &&
        this.activeContext.turnNumber === state.turnNumber &&
        this.activeContext.sbpIndex === state.sbpIndex &&
        this.activeContext.durationMs === ms;
      const shouldReset =
        Boolean(options.forceReset) ||
        !sameContext ||
        this.sbpTimer === null ||
        shouldResetActiveTimer(options.events ?? []);

      if (shouldReset) {
        this.clearSbpTimers();
        this.sbpDeadline = Date.now() + ms;
        this.sbpTimer = setTimeout(() => {
          this.sbpTimer = null;
          this.sbpDeadline = null;
          callbacks.onSbpTimeout();
        }, ms);
        this.activeContext = {
          kind: 'sbp',
          phase: state.phase,
          activePlayerId: sbpId ?? '',
          turnNumber: state.turnNumber,
          sbpIndex: state.sbpIndex,
          durationMs: ms,
        };
      }

      const p = sbpId ? state.players[sbpId] : undefined;
      const hasPending = p ? sumResources(p.pendingClaims) > 0 : false;
      const shouldAutoSkip = Boolean(
        sbpId && p && (!p.connected || (!hasPending && !canAffordAnySbpAction(state, sbpId))),
      );

      if (!shouldAutoSkip) {
        if (this.sbpAutoSkipTimer) {
          clearTimeout(this.sbpAutoSkipTimer);
          this.sbpAutoSkipTimer = null;
        }
      } else if (!this.sbpAutoSkipTimer && sbpId) {
        this.sbpAutoSkipTimer = setTimeout(() => {
          this.sbpAutoSkipTimer = null;
          callbacks.onSbpAutoSkip(sbpId);
        }, config.sbpAutoSkipMs);
      }
      return;
    }

    // Optional turn timer
    this.clearSbpTimers();
    if (
      state.settings.turnTimerSec > 0 &&
      state.phase !== 'setup' &&
      state.phase !== 'order_roll'
    ) {
      const activeId = getActivePlayerId(state);
      if (activeId) {
        const ms = state.settings.turnTimerSec * 1000;
        const sameContext =
          this.activeContext !== null &&
          this.activeContext.kind === 'turn' &&
          this.activeContext.phase === state.phase &&
          this.activeContext.activePlayerId === activeId &&
          this.activeContext.turnNumber === state.turnNumber &&
          this.activeContext.durationMs === ms;
        const shouldReset =
          Boolean(options.forceReset) ||
          !sameContext ||
          this.turnTimer === null ||
          shouldResetActiveTimer(options.events ?? []);

        if (shouldReset) {
          this.clearTurnTimer();
          this.turnDeadline = Date.now() + ms;
          this.turnTimer = setTimeout(() => {
            this.turnTimer = null;
            this.turnDeadline = null;
            callbacks.onTurnTimeout();
          }, ms);
          this.activeContext = {
            kind: 'turn',
            phase: state.phase,
            activePlayerId: activeId,
            turnNumber: state.turnNumber,
            sbpIndex: state.sbpIndex,
            durationMs: ms,
          };
        }
        return;
      }
    }

    this.clearTurnTimer();
    this.activeContext = null;
  }

  dispose(): void {
    this.clearAllPhaseTimers();
    this.clearAllDiscardTimers();
  }
}
