import type { ServerMessage, VoicePeerInfo } from '@catan/shared';

export class VoiceSignaling {
  private readonly peers = new Map<string, VoicePeerInfo>();

  listPeers(): VoicePeerInfo[] {
    return Array.from(this.peers.values());
  }

  updateState(
    playerId: string,
    joined: boolean,
    muted: boolean,
    deafened: boolean,
  ): VoicePeerInfo[] {
    if (!joined) {
      this.peers.delete(playerId);
    } else {
      this.peers.set(playerId, { playerId, muted, deafened });
    }
    return this.listPeers();
  }

  removePeer(playerId: string): boolean {
    return this.peers.delete(playerId);
  }

  buildPeersMessage(): ServerMessage {
    return {
      type: 'rtcPeers',
      peers: this.listPeers(),
    };
  }
}
