/**
 * Carga de CV en PDF a la matriz de Selección (paso 1, Filtrado inicial).
 * Puro (sin base ni IA): lo usan la API (lib/seleccion/cv.ts) y la pantalla
 * (components/rrhh/seleccion/CargarCV.tsx). Chequeo: node scripts/check-seleccion.cjs
 */
import type { Candidato } from "./tipos";

/** Tope de cada PDF. */
export const MAX_CV_BYTES = 10 * 1024 * 1024;

/** Cuántos PDF lee la pantalla a la vez. */
export const CV_EN_PARALELO = 2;

export type LecturaCV = {
  es_cv: boolean;
  nombre: string;
  telefono: string;
  correo: string;
  cedula: string;
  ciudad: string;
  resumen: string;
};

const corto = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** "JOSÉ RODRÍGUEZ" o "josé rodríguez" → "José Rodríguez"; lo que ya viene mezclado queda igual. */
export function nombrePropio(s: string): string {
  const t = corto(s, 160);
  if (t !== t.toUpperCase() && t !== t.toLowerCase()) return t;
  return t
    .toLowerCase()
    .split(" ")
    .map((p) => (["de", "del", "la", "las", "los", "y"].includes(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(" ");
}

/** Lo que devolvió la IA, limpio y con los topes de las columnas. */
export function limpiarLectura(x: any): LecturaCV {
  const correo = corto(x?.correo, 160).toLowerCase().replace(/^mailto:/, "");
  return {
    es_cv: x?.es_cv !== false,
    nombre: nombrePropio(x?.nombre),
    telefono: corto(x?.telefono, 40),
    correo: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) ? correo : "",
    cedula: corto(x?.cedula, 20),
    ciudad: corto(x?.ciudad, 80),
    resumen: corto(x?.resumen, 400),
  };
}

/** Los primeros bytes de un PDF son "%PDF-". */
export function esPdf(bytes: Uint8Array): boolean {
  return bytes.length > 5 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-";
}

/** "CV_Jose-Rodriguez (2).pdf" → "Jose Rodriguez": por si la IA no encuentra el nombre. */
export function nombreDesdeArchivo(archivo: string): string {
  const base = archivo
    .replace(/\.[^.]+$/, "")
    .replace(/\(\d+\)/g, " ")
    .replace(/[_\-.]+/g, " ")
    .replace(/\b(cv|curriculum|curr[ií]culum vitae|hoja de vida|resume|resumen)\b/gi, " ");
  return nombrePropio(base.replace(/\d+/g, " "));
}

/** Notas del candidato con lo demás que se leyó del CV. */
export function notasDeCV(l: Pick<LecturaCV, "cedula" | "ciudad" | "resumen">): string {
  const partes = [l.cedula && `Cédula: ${l.cedula}`, l.ciudad && `Ciudad: ${l.ciudad}`].filter(Boolean).join(" · ");
  return [partes, l.resumen && `Del CV: ${l.resumen}`].filter(Boolean).join("\n");
}

const soloDigitos = (s: string) => s.replace(/\D/g, "");
const sinAcentos = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/**
 * ¿Ya está este candidato? Mismo correo, mismo teléfono (los últimos 10
 * dígitos: 0414… y +58 414… son el mismo) o el mismo nombre completo.
 */
export function yaEsta(
  l: { nombre: string; telefono: string; correo: string },
  candidatos: Pick<Candidato, "nombre" | "telefono" | "correo">[],
): Pick<Candidato, "nombre" | "telefono" | "correo"> | null {
  const correo = l.correo.trim().toLowerCase();
  const tel = soloDigitos(l.telefono).slice(-10);
  const nombre = sinAcentos(l.nombre);
  return (
    candidatos.find(
      (c) =>
        (correo && c.correo.trim().toLowerCase() === correo) ||
        (tel.length >= 7 && soloDigitos(c.telefono).slice(-10) === tel) ||
        (nombre.includes(" ") && sinAcentos(c.nombre) === nombre),
    ) ?? null
  );
}
