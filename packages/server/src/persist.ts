import fs from 'node:fs/promises';
import path from 'node:path';
import type { ChatItem, GameState } from '@catan/shared';

export interface PersistedRoomSnapshot {
  version: 1;
  savedAt: number;
  state: GameState;
  tokensByPlayerId: Record<string, string>;
  chatHistory: ChatItem[];
}

export class RoomPersistence {
  private readonly filePath: string;
  private readonly tmpPath: string;
  private timer: NodeJS.Timeout | null = null;
  private writing = false;
  private pendingProvider: (() => PersistedRoomSnapshot) | null = null;

  constructor(
    private readonly dataDir: string,
    private readonly debounceMs = 120,
  ) {
    this.filePath = path.join(dataDir, 'room.json');
    this.tmpPath = path.join(dataDir, 'room.json.tmp');
  }

  async load(): Promise<PersistedRoomSnapshot | null> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as PersistedRoomSnapshot;
      if (parsed && parsed.version === 1 && parsed.state) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  scheduleSave(provider: () => PersistedRoomSnapshot): void {
    this.pendingProvider = provider;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flushNow();
    }, this.debounceMs);
  }

  async flushNow(snapshotOverride?: PersistedRoomSnapshot): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const snap = snapshotOverride ?? (this.pendingProvider ? this.pendingProvider() : null);
    this.pendingProvider = null;
    if (!snap) return;

    if (this.writing) {
      // Re-schedule right after current write finishes
      this.pendingProvider = () => snap;
      return;
    }

    this.writing = true;
    try {
      await fs.mkdir(this.dataDir, { recursive: true });
      await fs.writeFile(this.tmpPath, JSON.stringify(snap), 'utf8');
      await fs.rename(this.tmpPath, this.filePath);
    } catch (err) {
      console.error('[persist] Failed to save snapshot:', err);
    } finally {
      this.writing = false;
      const queued = this.pendingProvider as (() => PersistedRoomSnapshot) | null;
      if (queued) {
        this.pendingProvider = null;
        await this.flushNow(queued());
      }
    }
  }
}
