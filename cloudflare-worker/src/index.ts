import { DurableObject } from "cloudflare:workers";

export interface Env {
  UPDATE_HUB: DurableObjectNamespace<UpdateHub>;
  PUBLISH_SECRET: string;
}

export interface ReleaseInfo {
  version: string;
  zipUrl: string;
  sha256: string;
  signatureFormat: string;
  signature: string;
  notes: string;
  features: string[];
  publishedAt: string;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

async function readLimitedJson(request: Request): Promise<unknown> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type") || "") || !request.body) throw new Error();
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 32768) { await reader.cancel(); throw new Error(); }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

export class UpdateHub extends DurableObject<Env> {
  private readonly STORAGE_KEY = "latest_release";

  async fetch(request: Request): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    // 1. Conexao WebSocket em tempo real (Hibernation API — plano Free)
    if (url.pathname === "/ws" && request.method === "GET") {
      if (this.ctx.getWebSockets().length >= 256) return jsonResponse({ ok: false }, 503);
      if (request.headers.get("Upgrade") !== "websocket") {
        return jsonResponse({ ok: false, error: "Expected Upgrade: websocket" }, 426);
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      this.ctx.acceptWebSocket(server);

      // Envia imediatamente a ultima versao salva para o cliente recem-conectado
      const latest = await this.ctx.storage.get<ReleaseInfo>(this.STORAGE_KEY);
      if (latest) {
        server.send(JSON.stringify({ type: "latest", release: latest }));
      }

      return new Response(null, { status: 101, webSocket: client });
    }

    // 2. Endpoint HTTP leve (tambem usado pela Engine como checagem rapida)
    if (url.pathname === "/latest.json" && request.method === "GET") {
      const latest = await this.ctx.storage.get<ReleaseInfo>(this.STORAGE_KEY);
      if (!latest) {
        return jsonResponse({ ok: false, error: "Nenhuma versao publicada ainda." }, 404);
      }
      return jsonResponse(latest, 200);
    }

    // 3. Healthcheck + total de Premiere Hubs conectados ao vivo
    if (url.pathname === "/health" && request.method === "GET") {
      const latest = await this.ctx.storage.get<ReleaseInfo>(this.STORAGE_KEY);
      const sockets = this.ctx.getWebSockets();
      return jsonResponse({
        ok: true,
        service: "premiere-hub-updates",
        onlineClients: sockets.length,
        latestVersion: latest?.version ?? null,
      });
    }

    // 4. Publicar nova versao (chamado pelo GitHub Actions) + broadcast ao vivo
    if (url.pathname === "/publish" && request.method === "POST") {
      if (!(await this.isAuthorized(request))) {
        return jsonResponse({ ok: false, error: "Nao autorizado" }, 401);
      }

      let body: Partial<ReleaseInfo>;
      try { body = (await readLimitedJson(request)) as Partial<ReleaseInfo>; }
      catch { return jsonResponse({ ok: false, error: "JSON invalido ou acima do limite" }, 400); }
      if (!body || typeof body.version !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(body.version) ||
          body.zipUrl !== `https://github.com/gabrieltulioBR/premiere-hub/releases/download/v${body.version}/premiere-hub-v${body.version}.zip` ||
          typeof body.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(body.sha256) ||
          body.signatureFormat !== "premiere-hub-release-v2" ||
          typeof body.signature !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(body.signature) ||
          typeof body.notes !== "string" || body.notes.length > 10000 || !Array.isArray(body.features) ||
          body.features.length > 64 || body.features.some((feature) => typeof feature !== "string" || feature.length > 500) ||
          typeof body.publishedAt !== "string" || !Number.isFinite(Date.parse(body.publishedAt))) {
        return jsonResponse({ ok: false, error: "Versao, origem do pacote ou SHA-256 invalido" }, 400);
      }

      const release: ReleaseInfo = {
        version: String(body.version).replace(/^v/i, ""),
        zipUrl: String(body.zipUrl),
        sha256: body.sha256.toLowerCase(),
        signatureFormat: body.signatureFormat,
        signature: body.signature,
        notes: body.notes,
        features: body.features,
        publishedAt: body.publishedAt,
      };

      await this.ctx.storage.put(this.STORAGE_KEY, release);
      const notifiedClients = this.broadcast({ type: "update_available", release });

      return jsonResponse({ ok: true, notifiedClients, release });
    }

    // 5. Aviso ao vivo opcional para todos os paineis abertos
    if (url.pathname === "/announce" && request.method === "POST") {
      if (!(await this.isAuthorized(request))) {
        return jsonResponse({ ok: false, error: "Nao autorizado" }, 401);
      }
      let body: { title?: string; message?: string };
      try { body = (await readLimitedJson(request)) as typeof body; }
      catch { return jsonResponse({ ok: false, error: "JSON invalido ou acima do limite" }, 400); }
      if (!body || typeof body.message !== "string" || !body.message || body.message.length > 2000 ||
          (body.title !== undefined && (typeof body.title !== "string" || body.title.length > 120))) {
        return jsonResponse({ ok: false, error: "Campo obrigatorio: message" }, 400);
      }
      const notifiedClients = this.broadcast({
        type: "announcement",
        title: body.title || "Premiere Hub",
        message: body.message,
      });
      return jsonResponse({ ok: true, notifiedClients });
    }

    return jsonResponse({ ok: false, error: "Rota nao encontrada" }, 404);
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    try {
      if (typeof message !== "string" || message.length > 1024) {
        ws.close(1008, "Invalid message");
        return;
      }
      const text = message;
      const data = JSON.parse(text) as { type?: string };
      if (data.type === "ping") {
        ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
      } else if (data.type === "hello") {
        const latest = await this.ctx.storage.get<ReleaseInfo>(this.STORAGE_KEY);
        if (latest) {
          ws.send(JSON.stringify({ type: "latest", release: latest }));
        }
      }
    } catch {
      // Ignora mensagens malformadas
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    // With the 2025 compatibility date, acknowledge the peer's close frame.
    // Never echo reserved status codes or send another frame after closure.
    if (ws.readyState === WebSocket.CLOSED || code === 1006 || code === 1015) return;
    if (code === 1005) ws.close();
    else ws.close(code, reason);
  }

  private async isAuthorized(request: Request): Promise<boolean> {
    const secret = this.env.PUBLISH_SECRET;
    const actual = request.headers.get("Authorization");
    if (!secret || !actual || actual.length > 4096) return false;
    const encoder = new TextEncoder();
    const [expected, received] = await Promise.all([
      crypto.subtle.digest("SHA-256", encoder.encode(`Bearer ${secret}`)),
      crypto.subtle.digest("SHA-256", encoder.encode(actual)),
    ]);
    return crypto.subtle.timingSafeEqual(expected, received);
  }

  private broadcast(payload: unknown): number {
    const raw = JSON.stringify(payload);
    const sockets = this.ctx.getWebSockets();
    let sent = 0;
    for (const ws of sockets) {
      try {
        ws.send(raw);
        sent++;
      } catch {
        try { ws.close(1011, "Send failed"); } catch {}
      }
    }
    return sent;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const id = env.UPDATE_HUB.idFromName("global");
    const stub = env.UPDATE_HUB.get(id);
    return stub.fetch(request);
  },
};
