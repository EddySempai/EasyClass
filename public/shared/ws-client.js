/**
 * Reconnecting WebSocket helper for phone broadcaster & TV viewer.
 */
export function createRoomSocket({ role, room = 'mama', onOpen, onClose, onJson, onBinary }) {
  let ws = null;
  let closedManually = false;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let attempt = 0;

  function buildWsUrl() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({ role, room });
    return `${proto}//${window.location.host}/ws?${params.toString()}`;
  }

  function connect() {
    if (closedManually) return;
    clearTimeout(reconnectTimer);

    ws = new WebSocket(buildWsUrl());
    ws.binaryType = 'arraybuffer';

    ws.addEventListener('open', () => {
      attempt = 0;
      clearInterval(heartbeatTimer);
      heartbeatTimer = setInterval(() => {
        sendJson({ type: 'ping', t: Date.now() });
      }, 10000);
      onOpen?.();
    });

    ws.addEventListener('message', (event) => {
      if (typeof event.data === 'string') {
        try {
          const parsed = JSON.parse(event.data);
          onJson?.(parsed);
        } catch {
          // ignore malformed messages
        }
      } else if (event.data instanceof ArrayBuffer) {
        onBinary?.(event.data);
      }
    });

    ws.addEventListener('close', (event) => {
      clearInterval(heartbeatTimer);
      onClose?.(event);
      if (!closedManually && event.code !== 4001 && event.code !== 4002) {
        const delay = Math.min(4000, 500 * Math.pow(1.4, attempt++));
        reconnectTimer = setTimeout(connect, delay);
      }
    });

    ws.addEventListener('error', () => {
      // close event handles reconnect
    });
  }

  function sendJson(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  function sendBinary(buffer) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(buffer);
      return true;
    }
    return false;
  }

  function getBufferedAmount() {
    return ws ? ws.bufferedAmount : 0;
  }

  function close() {
    closedManually = true;
    clearTimeout(reconnectTimer);
    clearInterval(heartbeatTimer);
    ws?.close();
  }

  connect();

  return {
    sendJson,
    sendBinary,
    getBufferedAmount,
    isOpen: () => Boolean(ws && ws.readyState === WebSocket.OPEN),
    close,
  };
}
