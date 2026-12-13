(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PremiereHubCloudSocket = factory();
})(this, function () {
  "use strict";

  function createUpdateSocket(options) {
    options = options || {};
    var WebSocketImpl = options.WebSocket || (typeof WebSocket !== "undefined" ? WebSocket : null);
    var setTimer = options.setTimeout || setTimeout;
    var clearTimer = options.clearTimeout || clearTimeout;
    var setRepeater = options.setInterval || setInterval;
    var clearRepeater = options.clearInterval || clearInterval;
    var socket = null, retryTimer = null, pingTimer = null, pongTimer = null;
    var retryMs = 5000, closed = false;

    function state(value) { if (options.onState) options.onState(value); }
    function stopTimers() {
      if (retryTimer !== null) clearTimer(retryTimer);
      if (pingTimer !== null) clearRepeater(pingTimer);
      if (pongTimer !== null) clearTimer(pongTimer);
      retryTimer = pingTimer = pongTimer = null;
    }
    function reconnect() {
      if (closed || retryTimer !== null) return;
      retryMs = Math.min(60000, Math.round(retryMs * 1.6));
      state("Desconectado; tentando reconectar");
      retryTimer = setTimer(function () { retryTimer = null; connect(); }, retryMs);
    }
    function connect() {
      if (closed) return;
      if (!WebSocketImpl) { state("WebSocket indisponível neste runtime"); return; }
      stopTimers();
      try {
        socket = new WebSocketImpl(options.url);
        socket.onopen = function () {
          retryMs = 5000;
          state("Conectado");
          try { socket.send(JSON.stringify({ type: "hello", version: options.version })); } catch (e) { socket.close(); return; }
          pingTimer = setRepeater(function () {
            if (!socket || socket.readyState !== 1) return;
            try { socket.send(JSON.stringify({ type: "ping", ts: Date.now() })); }
            catch (e) { try { socket.close(); } catch (_) {} return; }
            if (pongTimer !== null) clearTimer(pongTimer);
            pongTimer = setTimer(function () {
              pongTimer = null;
              state("Sem heartbeat; reconectando");
              try { if (socket) socket.close(); } catch (e) { reconnect(); }
            }, 15000);
          }, 25000);
        };
        socket.onmessage = function (event) {
          if (!event || typeof event.data !== "string" || event.data.length > 32768) return;
          try {
            var message = JSON.parse(event.data);
            if (message.type === "pong") {
              if (pongTimer !== null) clearTimer(pongTimer);
              pongTimer = null;
              state("Conectado");
            } else if ((message.type === "latest" || message.type === "update_available") && message.release) {
              if (options.onRelease) options.onRelease(message.release);
            } else if (message.type === "announcement" && message.message && options.onAnnouncement) {
              options.onAnnouncement(message.title || "Premiere Hub", message.message);
            }
          } catch (e) {}
        };
        socket.onclose = function () { stopTimers(); socket = null; reconnect(); };
        socket.onerror = function () { state("Erro de conexão"); try { socket.close(); } catch (e) { stopTimers(); socket = null; reconnect(); } };
      } catch (e) { state("Falha ao abrir conexão"); reconnect(); }
    }
    function close() {
      closed = true;
      stopTimers();
      var current = socket;
      socket = null;
      if (current) { current.onclose = null; try { current.close(); } catch (e) {} }
      state("Desconectado");
    }
    return { connect: connect, close: close };
  }

  return { createUpdateSocket: createUpdateSocket };
});
