import { tokenMcp, urlMcp } from "@/lib/agenteia/mcpOauth";
import { esDemo } from "@/lib/demo/modo";

/**
 * SQL de solo lectura a Odoo por su MCP (rag_odoo_mcp_server), el mismo que usa
 * el Agente IA: misma URL y mismo token (`ODOO_MCP_TOKEN` o la sesión OAuth que
 * autorizó el SuperAdmin). Solo recibe consultas ya revisadas por
 * `consultaPermitida` (consultas.ts).
 */

/** Error con los nombres que entiende el tablero (`code`, `retryable`). */
export class ErrorOdoo extends Error {
  constructor(
    message: string,
    public code: string,
    public retryable = false,
  ) {
    super(message);
  }
}

type Respuesta = { content: { type: "text"; text: string }[] };

const TTL_MS = 10 * 60_000;
const ESPERA_MS = 120_000;
const VERSION = "2025-03-26";
const guardadas = new Map<string, { hasta: number; promesa: Promise<Respuesta> }>();

let sesion: { token: string; id: string | null; version: string } | null = null;
let numero = 0;

async function enviar(url: string, token: string, cuerpo: any, s?: { id: string | null; version: string }) {
  return fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
      ...(s?.id && { "Mcp-Session-Id": s.id }),
      ...(s && { "MCP-Protocol-Version": s.version }),
    },
    body: JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(ESPERA_MS),
    cache: "no-store",
  }).catch((e) => {
    console.error("[comercial] el MCP de Odoo no respondió:", e?.message);
    throw new ErrorOdoo("Odoo no respondió a tiempo.", "server_unavailable", true);
  });
}

/** La respuesta JSON-RPC, venga como JSON o como eventos (SSE). */
export function leerRpc(texto: string, id: number): any {
  const mensajes = /^\s*[[{]/.test(texto)
    ? [JSON.parse(texto)].flat()
    : texto
        .split(/\r?\n\r?\n/)
        .map((ev) => ev.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n"))
        .filter(Boolean)
        .flatMap((d) => {
          try {
            return [JSON.parse(d)].flat();
          } catch {
            return [];
          }
        });
  return mensajes.find((m) => m?.id === id) ?? null;
}

async function abrir(url: string, token: string) {
  const id = ++numero;
  const r = await enviar(url, token, {
    jsonrpc: "2.0",
    id,
    method: "initialize",
    params: { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: "panel", version: "1.0" } },
  });
  if (!r.ok) throw new ErrorOdoo(`El conector de Odoo respondió ${r.status}.`, r.status === 401 ? "not_connected" : "server_unavailable", r.status >= 500);
  const j = leerRpc(await r.text(), id);
  const s = { token, id: r.headers.get("mcp-session-id"), version: String(j?.result?.protocolVersion || VERSION) };
  await enviar(url, token, { jsonrpc: "2.0", method: "notifications/initialized" }, s).then((x) => x.text()).catch(() => null);
  return s;
}

async function ejecutar(sql: string): Promise<Respuesta> {
  if (esDemo()) throw new ErrorOdoo("En la demo no hay conexión con Odoo.", "server_unavailable");
  const url = urlMcp();
  const token = process.env.ODOO_MCP_TOKEN || (await tokenMcp());
  if (!url || !token) {
    throw new ErrorOdoo("El panel no está conectado al SQL de Odoo: el SuperAdmin lo conecta desde Agente IA.", "not_connected");
  }
  for (let intento = 0; ; intento++) {
    if (!sesion || sesion.token !== token) sesion = await abrir(url, token);
    const id = ++numero;
    const r = await enviar(
      url,
      token,
      { jsonrpc: "2.0", id, method: "tools/call", params: { name: "run_readonly_query", arguments: { query: sql, max_rows: 1 } } },
      sesion,
    );
    const texto = await r.text();
    if (!r.ok) {
      // Sesión vencida (404/400) o token cambiado (401): se abre otra una sola vez.
      sesion = null;
      if (intento === 0 && [400, 401, 404].includes(r.status)) continue;
      throw new ErrorOdoo(`El conector de Odoo respondió ${r.status}.`, r.status === 401 ? "not_connected" : "server_unavailable", r.status >= 500);
    }
    const j = leerRpc(texto, id);
    const contenido = (j?.result?.content || []).filter((c: any) => typeof c?.text === "string");
    const detalle = j?.error?.message || (j?.result?.isError ? contenido.map((c: any) => c.text).join(" ") : "");
    if (!j || detalle) {
      console.error("[comercial] Odoo rechazó la consulta:", String(detalle || texto).slice(0, 500));
      throw new ErrorOdoo("no se pudo leer la consulta.", "tool_error");
    }
    const todo = contenido.map((c: any) => c.text).join("") || JSON.stringify(j.result?.structuredContent ?? "");
    if (!/<<<[\s\S]*>>>/.test(todo)) {
      console.error("[comercial] respuesta de Odoo sin datos:", todo.slice(0, 500));
      throw new ErrorOdoo("la respuesta llegó incompleta.", "tool_error");
    }
    return { content: [{ type: "text", text: todo }] };
  }
}

/** Resultado de una consulta permitida; 10 min en memoria y una sola vez aunque la pidan varios a la vez. */
export function consultarOdoo(sql: string): Promise<Respuesta> {
  const ahora = Date.now();
  const g = guardadas.get(sql);
  if (g && g.hasta > ahora) return g.promesa;
  for (const [k, v] of guardadas) if (v.hasta <= ahora) guardadas.delete(k);
  const promesa = ejecutar(sql);
  guardadas.set(sql, { hasta: ahora + TTL_MS, promesa });
  promesa.catch(() => {
    if (guardadas.get(sql)?.promesa === promesa) guardadas.delete(sql);
  });
  return promesa;
}
