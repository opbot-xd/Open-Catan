import crypto from 'node:crypto';
import type http from 'node:http';
import type { ServerConfig } from '../config.js';

export type AuthLimiterConfig = Pick<
  ServerConfig,
  'authMaxFailures' | 'authWindowMs' | 'authLockoutMs' | 'authGlobalMaxFailures'
>;

interface FailureBucket {
  timestamps: number[];
  lockedUntil: number;
}

const MAX_TRACKED_IPS = 10_000;

/** Constant-time equality check via SHA-256 digests so comparison avoids length/prefix leaks. */
export function secretsEqual(a: string, b: string): boolean {
  const da = crypto.createHash('sha256').update(a).digest();
  const db = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(da, db);
}

/** Extracts the client IP, honoring the rightmost X-Forwarded-For hop only when TRUST_PROXY is enabled. */
export function getClientIp(req: http.IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    const raw = Array.isArray(xff) ? xff.join(',') : xff;
    if (raw) {
      const parts = raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        return parts[parts.length - 1];
      }
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

export function formatRetryAfter(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s >= 60) {
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
  }
  return `${s}s`;
}

export class AuthRateLimiter {
  private readonly perIp = new Map<string, FailureBucket>();
  private readonly global: FailureBucket = { timestamps: [], lockedUntil: 0 };

  constructor(private readonly config: AuthLimiterConfig) {}

  private pruneTimestamps(timestamps: number[], cutoff: number): number[] {
    let idx = 0;
    while (idx < timestamps.length && timestamps[idx] <= cutoff) idx++;
    return idx > 0 ? timestamps.slice(idx) : timestamps;
  }

  checkAllowed(
    ip: string,
    now = Date.now(),
  ): { allowed: true } | { allowed: false; retryAfterSec: number } {
    const globalRemainingMs = this.global.lockedUntil - now;
    const ipBucket = this.perIp.get(ip);
    const ipRemainingMs = ipBucket ? ipBucket.lockedUntil - now : 0;
    const maxRemainingMs = Math.max(globalRemainingMs, ipRemainingMs);
    if (maxRemainingMs > 0) {
      return { allowed: false, retryAfterSec: Math.ceil(maxRemainingMs / 1000) };
    }
    return { allowed: true };
  }

  recordFailure(
    ip: string,
    now = Date.now(),
  ): { locked: boolean; retryAfterSec: number; remaining: number } {
    const cutoff = now - this.config.authWindowMs;

    let bucket = this.perIp.get(ip);
    if (!bucket) {
      if (this.perIp.size >= MAX_TRACKED_IPS) {
        this.sweep(now);
        if (this.perIp.size >= MAX_TRACKED_IPS) {
          const oldestKey = this.perIp.keys().next().value;
          if (oldestKey !== undefined) this.perIp.delete(oldestKey);
        }
      }
      bucket = { timestamps: [], lockedUntil: 0 };
      this.perIp.set(ip, bucket);
    } else {
      bucket.timestamps = this.pruneTimestamps(bucket.timestamps, cutoff);
    }
    bucket.timestamps.push(now);

    this.global.timestamps = this.pruneTimestamps(this.global.timestamps, cutoff);
    this.global.timestamps.push(now);

    let lockedUntil = 0;
    if (bucket.timestamps.length >= this.config.authMaxFailures) {
      bucket.lockedUntil = Math.max(bucket.lockedUntil, now + this.config.authLockoutMs);
      bucket.timestamps = [];
      lockedUntil = Math.max(lockedUntil, bucket.lockedUntil);
    }
    if (this.global.timestamps.length >= this.config.authGlobalMaxFailures) {
      this.global.lockedUntil = Math.max(this.global.lockedUntil, now + this.config.authLockoutMs);
      this.global.timestamps = [];
      lockedUntil = Math.max(lockedUntil, this.global.lockedUntil);
    }

    if (lockedUntil > now) {
      return {
        locked: true,
        retryAfterSec: Math.ceil((lockedUntil - now) / 1000),
        remaining: 0,
      };
    }

    return {
      locked: false,
      retryAfterSec: 0,
      remaining: Math.max(0, this.config.authMaxFailures - bucket.timestamps.length),
    };
  }

  recordSuccess(ip: string): void {
    const bucket = this.perIp.get(ip);
    if (bucket && bucket.lockedUntil <= Date.now()) {
      this.perIp.delete(ip);
    }
  }

  sweep(now = Date.now()): void {
    const cutoff = now - this.config.authWindowMs;
    this.global.timestamps = this.pruneTimestamps(this.global.timestamps, cutoff);
    if (this.global.lockedUntil <= now) {
      this.global.lockedUntil = 0;
    }

    for (const [ip, bucket] of this.perIp.entries()) {
      bucket.timestamps = this.pruneTimestamps(bucket.timestamps, cutoff);
      if (bucket.lockedUntil <= now && bucket.timestamps.length === 0) {
        this.perIp.delete(ip);
      }
    }
  }
}
