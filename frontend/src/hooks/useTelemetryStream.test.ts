import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEEPALIVE_MS, useTelemetryStream } from './useTelemetryStream';
import { MockWebSocket, mockWebSocketFactory } from '../test/mockWebSocket';

function renderStream() {
  return renderHook(() =>
    useTelemetryStream({ url: 'ws://localhost/ws/telemetry', WebSocketImpl: mockWebSocketFactory() }),
  );
}

describe('useTelemetryStream keepalive', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.reset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends one frame per interval while the socket is open', () => {
    const { result } = renderStream();
    const socket = MockWebSocket.last;

    act(() => socket.emitOpen());
    expect(result.current.status).toBe('live');
    expect(socket.sent).toHaveLength(0);

    act(() => {
      vi.advanceTimersByTime(KEEPALIVE_MS * 3);
    });
    expect(socket.sent).toEqual(Array(3).fill('{"type":"PING"}'));
  });

  it('does not send anything before the socket opens', () => {
    renderStream();
    const socket = MockWebSocket.last;

    act(() => {
      vi.advanceTimersByTime(KEEPALIVE_MS * 2);
    });
    expect(socket.sent).toHaveLength(0);
  });

  it('stops the interval once the socket closes', () => {
    renderStream();
    const socket = MockWebSocket.last;

    act(() => socket.emitOpen());
    act(() => {
      vi.advanceTimersByTime(KEEPALIVE_MS);
    });
    expect(socket.sent).toHaveLength(1);

    act(() => socket.emitClose());
    act(() => {
      vi.advanceTimersByTime(KEEPALIVE_MS * 3);
    });
    expect(socket.sent).toHaveLength(1);
  });

  it('clears the interval on unmount', () => {
    const { unmount } = renderStream();
    const socket = MockWebSocket.last;

    act(() => socket.emitOpen());
    act(() => unmount());
    act(() => {
      vi.advanceTimersByTime(KEEPALIVE_MS * 3);
    });
    expect(socket.sent).toHaveLength(0);
  });
});
