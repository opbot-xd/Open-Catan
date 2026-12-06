import React, { useState } from 'react';
import { Maximize2, Minimize2, Settings } from 'lucide-react';
import type { ClientGameState } from '@catan/shared';
import type { UiSettings } from '../../store/types.js';
import { isFullscreenSupported, toggleAppFullscreen } from '../../utils/fullscreen.js';
import { BankPanel } from '../dock/BankPanel.js';
import { TradeDragProvider } from '../dock/TradeDragContext.js';
import { TradePanel } from '../dock/TradePanel.js';
import { HandAndBuildBar } from '../hand/HandAndBuildBar.js';
import { TableSettingsPopover } from './TableSettingsPopover.js';

interface GameDockProps {
  gameState: ClientGameState;
  selfId: string;
  rttMs: number | null;
  isFullscreen: boolean;
  dockTab: 'trade' | 'bank';
  setDockTab: (tab: 'trade' | 'bank') => void;
  tradeTabEnabled: boolean;
  bankTabEnabled: boolean;
  incomingOfferCount: number;
  uiSettings: UiSettings;
  updateUiSettings: (partial: Partial<UiSettings>) => void;
}

export const GameDock: React.FC<GameDockProps> = ({
  gameState,
  selfId,
  rttMs,
  isFullscreen,
  dockTab,
  setDockTab,
  tradeTabEnabled,
  bankTabEnabled,
  incomingOfferCount,
  uiSettings,
  updateUiSettings,
}) => {
  const [showSettings, setShowSettings] = useState(false);

  return (
    <TradeDragProvider>
      <aside className="game-dock wood-panel" aria-label="Player hand and actions" style={{ position: 'relative' }}>
        {/* 1. Compact Header: Title + Ping + Settings */}
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 6,
            padding: '8px 10px',
            borderBottom: '1px solid rgba(212, 168, 92, 0.2)',
          }}
        >
          <span style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--parchment)' }}>
            Your Hand &amp; Actions
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {rttMs !== null && (
              <span style={{ fontSize: 10.5, color: rttMs < 80 ? '#4ade80' : '#facc15' }}>
                {rttMs}ms
              </span>
            )}
            {isFullscreenSupported() && (
              <button
                type="button"
                className="btn"
                style={{ padding: '5px 8px' }}
                onClick={toggleAppFullscreen}
                aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              >
                {isFullscreen ? (
                  <Minimize2 size={14} aria-hidden="true" />
                ) : (
                  <Maximize2 size={14} aria-hidden="true" />
                )}
              </button>
            )}
            <button
              type="button"
              className="btn"
              style={{ padding: '5px 8px' }}
              onClick={() => setShowSettings((s) => !s)}
              aria-label="Table Settings"
              aria-expanded={showSettings}
              title="Table Settings"
            >
              <Settings size={14} aria-hidden="true" />
            </button>
          </div>
        </header>

        {showSettings && (
          <TableSettingsPopover
            self={gameState.self}
            isHost={!!gameState.players[selfId]?.isHost}
            uiSettings={uiSettings}
            updateUiSettings={updateUiSettings}
            onClose={() => setShowSettings(false)}
          />
        )}

        {/* 2. Your Hand & Build Controls */}
        <HandAndBuildBar gameState={gameState} selfId={selfId} />

        {/* 3. Dock Tabs (Trade / Bank) */}
        <nav
          aria-label="Trade and bank panels"
          role="tablist"
          style={{
            display: 'flex',
            borderBottom: '1px solid rgba(212, 168, 92, 0.2)',
            padding: '6px 10px',
            gap: 6,
          }}
        >
          {(['trade', 'bank'] as const).map((tab) => {
            const enabled = tab === 'trade' ? tradeTabEnabled : bankTabEnabled;
            const isActive = enabled && dockTab === tab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`btn ${isActive ? 'btn-primary' : ''}`}
                style={{ flex: 1, padding: '7px 10px', fontSize: 13, textTransform: 'capitalize' }}
                disabled={!enabled}
                title={
                  enabled
                    ? undefined
                    : tab === 'trade'
                      ? 'Wait for your turn to propose trades'
                      : 'Wait for your turn to trade with the bank'
                }
                onClick={() => enabled && setDockTab(tab)}
              >
                <span>{tab}</span>
                {tab === 'trade' && incomingOfferCount > 0 && (
                  <span
                    style={{
                      marginLeft: 5,
                      background: '#ef4444',
                      color: '#fff',
                      borderRadius: 4,
                      fontSize: 10.5,
                      padding: '0 5px',
                    }}
                  >
                    {incomingOfferCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 14 }}>
          {dockTab === 'trade' && <TradePanel gameState={gameState} selfId={selfId} />}
          {dockTab === 'bank' && <BankPanel gameState={gameState} selfId={selfId} />}
        </div>
      </aside>
    </TradeDragProvider>
  );
};
