import { DurableObject } from "cloudflare:workers";

export interface Env {
  UPDATE_HUB: DurableObjectNamespace<UpdateHub>;
  PUBLISH_SECRET: string;
}

export interface ReleaseInfo {
  version: string;
  zipUrl: string;
  sha256?: string;
  notes?: string;
  features?: string[];
  publishedAt: string;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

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
    if (url.pathname === "/ws") {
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
      if (!this.isAuthorized(request)) {
        return jsonResponse({ ok: false, error: "Nao autorizado" }, 401);
      }

      const body = (await request.json()) as Partial<ReleaseInfo>;
      if (!body.version || !body.zipUrl) {
        return jsonResponse({ ok: false, error: "Campos obrigatorios: version e zipUrl" }, 400);
      }

      const release: ReleaseInfo = {
        version: String(body.version).replace(/^v/i, ""),
        zipUrl: String(body.zipUrl),
        sha256: body.sha256 ? String(body.sha256) : "",
        notes: body.notes ? String(body.notes) : "",
        features: Array.isArray(body.features) ? body.features.map(String) : undefined,
        publishedAt: body.publishedAt || new Date().toISOString(),
      };

      await this.ctx.storage.put(this.STORAGE_KEY, release);
      const notifiedClients = this.broadcast({ type: "update_available", release });

      return jsonResponse({ ok: true, notifiedClients, release });
    }

    // 5. Aviso ao vivo opcional para todos os paineis abertos
    if (url.pathname === "/announce" && request.method === "POST") {
      if (!this.isAuthorized(request)) {
        return jsonResponse({ ok: false, error: "Nao autorizado" }, 401);
      }
      const body = (await request.json()) as { title?: string; message?: string };
      if (!body.message) {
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
      const text = typeof message === "string" ? message : new TextDecoder().decode(message);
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
    ws.close(code, reason);
  }

  private isAuthorized(request: Request): boolean {
    const secret = this.env.PUBLISH_SECRET;
    if (!secret) return false;
    const auth = request.headers.get("Authorization") || "";
    return auth === `Bearer ${secret}`;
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
