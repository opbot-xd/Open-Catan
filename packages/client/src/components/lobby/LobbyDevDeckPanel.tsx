import React from 'react';
import { getBoardConfig, type BoardSize, type DevCardType } from '@catan/shared';
import { assetManager } from '../../assets/assetManager.js';

const LOBBY_DEV_DECK_ITEMS: Array<{ type: DevCardType; label: string }> = [
  { type: 'knight', label: 'Knight' },
  { type: 'vp', label: 'Victory Point' },
  { type: 'roadBuilding', label: 'Road Building' },
  { type: 'yearOfPlenty', label: 'Year of Plenty' },
  { type: 'monopoly', label: 'Monopoly' },
];

interface LobbyDevDeckPanelProps {
  boardSize: BoardSize;
}

export const LobbyDevDeckPanel: React.FC<LobbyDevDeckPanelProps> = ({ boardSize }) => {
  const deckComposition = getBoardConfig(boardSize).devDeckComposition;
  const totalDevCards = LOBBY_DEV_DECK_ITEMS.reduce(
    (sum, item) => sum + deckComposition[item.type],
    0,
  );

  return (
    <div
      className="wood-panel"
      style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 17, color: 'var(--parchment)' }}>
          Development Deck
        </h3>
        <span
          style={{
            fontSize: 13,
            fontWeight: 700,
            padding: '2px 8px',
            borderRadius: 5,
            background: 'rgba(234, 179, 8, 0.14)',
            border: '1px solid rgba(234, 179, 8, 0.35)',
            color: '#fde047',
          }}
        >
          {totalDevCards} cards
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        {LOBBY_DEV_DECK_ITEMS.map((item) => (
          <div
            key={item.type}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              padding: '5px 8px',
              borderRadius: 7,
              background: 'rgba(0, 0, 0, 0.25)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              fontSize: 14,
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <img
                src={assetManager.getUrl(`dev_${item.type}`)}
                alt={item.label}
                style={{
                  width: 18,
                  height: 25,
                  objectFit: 'cover',
                  borderRadius: 3,
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {item.label}
              </span>
            </span>
            <strong style={{ color: '#fde047', flexShrink: 0 }}>
              ×{deckComposition[item.type]}
            </strong>
          </div>
        ))}
      </div>
    </div>
  );
};
