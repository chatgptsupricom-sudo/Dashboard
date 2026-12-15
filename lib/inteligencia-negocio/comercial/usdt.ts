import { textoTasas } from "./puente";

/**
 * Tasa USDT (Binance P2P) y BCV del día para la brecha cambiaria del tablero,
 * de la misma página pública que leía en claude.ai. La dirección es fija: el
 * tablero no puede pedir otra.
 */
const PAGINA = "https://acuanto.app/tasa-usdt-hoy";
const TTL_MS = 10 * 60_000;
let guardada: { hasta: number; texto: string } | null = null;

export async function leerTasas(): Promise<string> {
  if (guardada && guardada.hasta > Date.now()) return guardada.texto;
  const r = await fetch(PAGINA, { headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "es" }, signal: AbortSignal.timeout(15_000), cache: "no-store" });
  if (!r.ok) throw new Error(`la página de referencia respondió ${r.status}`);
  const texto = textoTasas(await r.text());
  if (!texto) throw new Error("no se reconocieron las tasas en la página de referencia");
  guardada = { hasta: Date.now() + TTL_MS, texto };
  return texto;
}
