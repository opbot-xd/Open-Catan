import { z } from 'zod';

const ResourceSchema = z.enum(['lumber', 'brick', 'wool', 'grain', 'ore']);
const BoardSizeSchema = z.enum(['standard', 'large']);
const BotKindSchema = z.enum(['smart', 'llm']);
const PlayerColorSchema = z.enum([
  'red',
  'blue',
  'orange',
  'white',
  'green',
  'brown',
  'purple',
  'pink',
  'teal',
  'black',
]);
const ResourcePartialSchema = z.object({
  lumber: z.number().int().min(0).optional(),
  brick: z.number().int().min(0).optional(),
  wool: z.number().int().min(0).optional(),
  grain: z.number().int().min(0).optional(),
  ore: z.number().int().min(0).optional(),
});

export const GameActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('placeSetupSettlement'), vertexId: z.string() }),
  z.object({ type: z.literal('placeSetupRoad'), edgeId: z.string() }),
  z.object({ type: z.literal('rollDice') }),
  z.object({ type: z.literal('claimResource'), resource: ResourceSchema }),
  z.object({ type: z.literal('claimAll') }),
  z.object({ type: z.literal('discardCards'), resources: ResourcePartialSchema }),
  z.object({ type: z.literal('moveRobber'), hexId: z.string() }),
  z.object({ type: z.literal('stealCard'), victimId: z.string() }),
  z.object({ type: z.literal('buildRoad'), edgeId: z.string() }),
  z.object({ type: z.literal('buildSettlement'), vertexId: z.string() }),
  z.object({ type: z.literal('buildCity'), vertexId: z.string() }),
  z.object({ type: z.literal('buyDevCard') }),
  z.object({ type: z.literal('playKnight') }),
  z.object({ type: z.literal('playRoadBuilding') }),
  z.object({ type: z.literal('placeFreeRoad'), edgeId: z.string() }),
  z.object({
    type: z.literal('playYearOfPlenty'),
    resources: z.tuple([ResourceSchema, ResourceSchema]),
  }),
  z.object({ type: z.literal('playMonopoly'), resource: ResourceSchema }),
  z.object({
    type: z.literal('maritimeTrade'),
    giveResource: ResourceSchema,
    giveAmount: z.number().int().min(2).max(4),
    getResource: ResourceSchema,
  }),
  z.object({
    type: z.literal('offerTrade'),
    toPlayerIds: z.array(z.string()).nullable(),
    give: ResourcePartialSchema,
    get: ResourcePartialSchema,
  }),
  z.object({ type: z.literal('acceptTrade'), offerId: z.string() }),
  z.object({ type: z.literal('declineTrade'), offerId: z.string() }),
  z.object({ type: z.literal('cancelTrade'), offerId: z.string() }),
  z.object({ type: z.literal('markTradeInterested'), offerId: z.string() }),
  z.object({ type: z.literal('endTurn') }),
  z.object({ type: z.literal('passSbp') }),
]);

export const ClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    roomCode: z.string(),
    playerToken: z.string().optional(),
    name: z.string().max(24).optional(),
    /** Join the room as a read-only spectator instead of taking a seat. */
    spectate: z.boolean().optional(),
  }),
  z.object({ type: z.literal('setName'), name: z.string().trim().min(1).max(24) }),
  z.object({
    type: z.literal('setColor'),
    color: PlayerColorSchema,
    seatId: z.string().optional(),
  }),
  z.object({ type: z.literal('ready'), ready: z.boolean() }),
  z.object({
    type: z.literal('addBot'),
    name: z.string().trim().min(1).max(24).optional(),
    botKind: BotKindSchema.optional(),
  }),
  z.object({ type: z.literal('removeBot'), seatId: z.string() }),
  z.object({
    type: z.literal('lobbySettings'),
    settings: z.object({
      targetVP: z.number().int().min(8).max(12).optional(),
      sbpEnabled: z.boolean().optional(),
      sbpDurationSec: z.number().int().min(10).max(90).optional(),
      sbpAllowMaritime: z.boolean().optional(),
      sbpAllowPlayDevCards: z.boolean().optional(),
      turnTimerSec: z.union([z.literal(0), z.literal(60), z.literal(90), z.literal(120)]).optional(),
      balancedBoard: z.boolean().optional(),
      boardSize: BoardSizeSchema.optional(),
      boardSeed: z.string().min(1).max(64).optional(),
      showBankStats: z.boolean().optional(),
    }),
  }),
  z.object({ type: z.literal('rerollBoard'), seed: z.string().max(64).optional() }),
  z.object({ type: z.literal('startGame') }),
  z.object({ type: z.literal('rematch') }),
  z.object({ type: z.literal('resetToLobby') }),
  z.object({
    type: z.literal('claimSeat'),
    roomCode: z.string(),
    seatId: z.string(),
    seatName: z.string(),
  }),
  z.object({ type: z.literal('kickSeat'), seatId: z.string() }),
  z.object({ type: z.literal('skipTurn') }),
  z.object({ type: z.literal('setAutoCollect'), autoCollect: z.boolean() }),
  z.object({
    type: z.literal('action'),
    clientSeq: z.number().int().min(0),
    action: GameActionSchema,
  }),
  z.object({ type: z.literal('chat'), text: z.string().trim().min(1).max(300) }),
  z.object({ type: z.literal('emoji'), emoji: z.string().min(1).max(8) }),
  z.object({ type: z.literal('ping'), t: z.number() }),
  z.object({ type: z.literal('requestSnapshot') }),
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;

export interface ChatItem {
  id: string;
  playerId: string;
  name: string;
  color: z.infer<typeof PlayerColorSchema>;
  text: string;
  ts: number;
}

export type ServerMessage =
  | {
      type: 'welcome';
      role: 'player' | 'spectator';
      playerId: string | null;
      playerToken: string | null;
      state: import('./types.js').ClientGameState;
      chatHistory: ChatItem[];
      spectatorCount: number;
      llmBotsAvailable?: boolean;
      maxLlmBots?: number;
    }
  | {
      type: 'authError';
      reason: string;
      disconnectedSeats?: Array<{ id: string; name: string; color: z.infer<typeof PlayerColorSchema> }>;
    }
  | {
      type: 'snapshot';
      state: import('./types.js').ClientGameState;
      turnDeadline: number | null;
      sbpDeadline: number | null;
    }
  | {
      type: 'events';
      stateVersion: number;
      events: import('./types.js').GameEvent[];
      patch: import('./rules/redact.js').ClientStatePatch;
      turnDeadline: number | null;
      sbpDeadline: number | null;
      clientSeqAck?: { playerId: string; clientSeq: number };
    }
  | {
      type: 'actionRejected';
      clientSeq: number;
      reason: string;
    }
  | {
      type: 'presence';
      players: Record<string, import('./types.js').PublicPlayerState>;
      stateVersion: number;
      spectatorCount: number;
    }
  | { type: 'chat'; message: ChatItem }
  | { type: 'emoji'; playerId: string; emoji: string; ts: number }
  | {
      type: 'botStatus';
      botId: string;
      thinking: boolean;
      banter?: string;
    }
  | { type: 'pong'; t: number; serverTime: number };
