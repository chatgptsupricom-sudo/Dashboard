import { createHmac, timingSafeEqual } from "crypto";

/**
 * Enlace firmado para abrir la demo desde el panel real sin escribir la clave
 * de la demo. Los dos deploys comparten `DEMO_ENLACE_SECRETO` (≥ 24
 * caracteres); el panel real lo firma y la demo lo verifica. Vale 15 minutos.
 */

const VIGENCIA_MS = 15 * 60_000;

function secreto(): string | null {
  const s = process.env.DEMO_ENLACE_SECRETO || "";
  return s.length >= 24 ? s : null;
}

function firma(texto: string, clave: string): string {
  return createHmac("sha256", clave).update(`demo-enlace|${texto}`).digest("base64url");
}

export function crearEnlaceDemo(): string | null {
  const clave = secreto();
  if (!clave) return null;
  const vence = String(Date.now() + VIGENCIA_MS);
  return `${vence}.${firma(vence, clave)}`;
}

export function enlaceDemoValido(token: unknown): boolean {
  const clave = secreto();
  if (!clave || typeof token !== "string") return false;
  const [vence, f] = token.split(".");
  if (!vence || !f || !/^\d+$/.test(vence) || Number(vence) < Date.now()) return false;
  const esperada = Buffer.from(firma(vence, clave));
  const recibida = Buffer.from(f);
  return esperada.length === recibida.length && timingSafeEqual(esperada, recibida);
}

/** Compara la clave de la demo (`DEMO_CLAVE`) sin filtrar por tiempo cuánto acierta. */
export function claveDemoValida(clave: unknown): boolean {
  const esperada = process.env.DEMO_CLAVE || "";
  if (!esperada || typeof clave !== "string") return false;
  const a = createHmac("sha256", "demo").update(esperada).digest();
  const b = createHmac("sha256", "demo").update(clave).digest();
  return timingSafeEqual(a, b);
}
