import { useEffect, useRef, useCallback } from 'react';
import { getWsUrl } from './api';

export function useWebSocket(onEvent) {
  const ws = useRef(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const connect = useCallback(async () => {
    if (ws.current?.readyState === WebSocket.OPEN) return;

    const socket = new WebSocket(await getWsUrl());

    socket.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        onEventRef.current?.(data);
      } catch {}
    };

    socket.onclose = () => {
      setTimeout(connect, 3000);
    };

    ws.current = socket;
  }, []);

  useEffect(() => {
    connect();
    return () => {
      ws.current?.close();
    };
  }, [connect]);
}
