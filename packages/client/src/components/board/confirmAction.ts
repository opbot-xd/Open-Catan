import { wsClient } from '../../net/wsClient.js';
import type { ConfirmTarget } from '../../store/types.js';

export function getConfirmPrompt(target: ConfirmTarget): string {
  switch (target.kind) {
    case 'setupSettlement':
      return 'Place starting settlement here?';
    case 'settlement':
      return 'Build settlement here?';
    case 'city':
      return 'Upgrade settlement to City?';
    case 'freeRoad':
      return 'Place free road here?';
    case 'robber':
      return 'Move robber here?';
  }
}

export function dispatchConfirmTarget(target: ConfirmTarget): void {
  switch (target.kind) {
    case 'setupSettlement':
      wsClient.sendAction({ type: 'placeSetupSettlement', vertexId: target.id });
      return;
    case 'settlement':
      wsClient.sendAction({ type: 'buildSettlement', vertexId: target.id });
      return;
    case 'city':
      wsClient.sendAction({ type: 'buildCity', vertexId: target.id });
      return;
    case 'freeRoad':
      wsClient.sendAction({ type: 'placeFreeRoad', edgeId: target.id });
      return;
    case 'robber':
      wsClient.sendAction({ type: 'moveRobber', hexId: target.id });
      return;
  }
}
