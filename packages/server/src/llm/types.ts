import type { LlmDecisionPrompt } from '@catan/shared';

export interface LlmChoiceResult {
  choiceIndex: number;
  endTurnAfter: boolean;
  banter?: string;
  modelUsed: string;
  thoughts?: string;
  rawResponse?: string;
  latencyMs?: number;
}

export interface LlmProviderDiagnostics {
  recentRpmCount: number;
  rpmLimit: number;
  keyCount: number;
  activeCooldowns: Array<{ keyIndex: number; model: string; remainingSec: number }>;
  rateLimits429: number;
  discoveredModels?: string[];
  lastError?: string;
}

export interface LlmDecisionProvider {
  isAvailable(): boolean;
  chooseOption(
    prompt: LlmDecisionPrompt,
    signal?: AbortSignal,
  ): Promise<LlmChoiceResult | null>;
  getDiagnostics?: () => LlmProviderDiagnostics;
}
