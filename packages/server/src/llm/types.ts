import type { LlmDecisionPrompt } from '@catan/shared';

export interface LlmChoiceResult {
  choiceIndex: number;
  endTurnAfter: boolean;
  banter?: string;
  modelUsed: string;
}

export interface LlmDecisionProvider {
  isAvailable(): boolean;
  chooseOption(
    prompt: LlmDecisionPrompt,
    signal?: AbortSignal,
  ): Promise<LlmChoiceResult | null>;
}
