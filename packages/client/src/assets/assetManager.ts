import { getFallbackAssetUri } from './fallbacks.js';

export interface AssetProgress {
  loaded: number;
  total: number;
  ready: boolean;
}

class AssetManager {
  private manifest: Record<string, string> = {};
  private loaded = false;

  async preloadAll(onProgress?: (p: AssetProgress) => void): Promise<void> {
    if (this.loaded) {
      onProgress?.({ loaded: 1, total: 1, ready: true });
      return;
    }

    try {
      const resp = await fetch('/assets/manifest.json');
      if (resp.ok) {
        this.manifest = (await resp.json()) as Record<string, string>;
      }
    } catch {
      this.manifest = {};
    }

    const entries = Object.entries(this.manifest);
    const total = Math.max(1, entries.length);
    let done = 0;

    onProgress?.({ loaded: 0, total, ready: false });

    await Promise.all(
      entries.map(
        ([, url]) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
              done++;
              onProgress?.({ loaded: done, total, ready: done >= total });
              resolve();
            };
            img.onerror = () => {
              done++;
              onProgress?.({ loaded: done, total, ready: done >= total });
              resolve();
            };
            img.src = url;
          }),
      ),
    );

    this.loaded = true;
    onProgress?.({ loaded: total, total, ready: true });
  }

  getUrl(logicalName: string): string {
    return this.manifest[logicalName] ?? getFallbackAssetUri(logicalName);
  }
}

export const assetManager = new AssetManager();
