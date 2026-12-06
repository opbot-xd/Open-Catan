import React, { useState } from 'react';
import { wsClient } from '../../net/wsClient.js';
import { useGameStore } from '../../store/gameStore.js';
import { COLOR_HEX } from '../../utils/playerColors.js';

export const EventLogPanel: React.FC = () => {
  const eventFeed = useGameStore((s) => s.eventFeed);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
      {eventFeed.length === 0 && (
        <div style={{ color: 'var(--text-muted)' }}>No events yet.</div>
      )}
      {eventFeed
        .slice()
        .reverse()
        .map((ev) => (
          <div
            key={ev.id}
            style={{
              padding: '5px 8px',
              borderRadius: 6,
              background: 'rgba(0,0,0,0.24)',
              borderLeft: `3px solid ${ev.color ? COLOR_HEX[ev.color].fill : '#eab308'}`,
            }}
          >
            {ev.text}
          </div>
        ))}
    </div>
  );
};

const QUICK_EMOJIS = ['👍', '🤝', '🔥', '😂', '😱', '🎲'];

export const ChatPanel: React.FC = () => {
  const chatMessages = useGameStore((s) => s.chatMessages);
  const [text, setText] = useState('');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    wsClient.send({ type: 'chat', text: text.trim() });
    setText('');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: 8 }}>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        {QUICK_EMOJIS.map((em) => (
          <button
            key={em}
            type="button"
            className="btn"
            aria-label={`Send ${em} reaction`}
            style={{ padding: '4px 8px', fontSize: 14 }}
            onClick={() => wsClient.send({ type: 'emoji', emoji: em })}
          >
            {em}
          </button>
        ))}
      </div>

      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {chatMessages.map((m) => (
          <div
            key={m.id}
            style={{
              padding: '6px 8px',
              borderRadius: 8,
              background: 'rgba(0,0,0,0.28)',
              fontSize: 12,
            }}
          >
            <strong style={{ color: COLOR_HEX[m.color].fill }}>{m.name}: </strong>
            <span>{m.text}</span>
          </div>
        ))}
      </div>

      <form onSubmit={submit} style={{ display: 'flex', gap: 6 }}>
        <input
          className="input"
          aria-label="Message table"
          style={{ flex: 1, padding: '6px 8px', fontSize: 12 }}
          value={text}
          maxLength={300}
          placeholder="Message table…"
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn btn-primary" type="submit" style={{ padding: '6px 10px', fontSize: 12 }}>
          Send
        </button>
      </form>
    </div>
  );
};
