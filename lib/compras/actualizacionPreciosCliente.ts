import * as XLSX from "xlsx";

/**
 * Lo que comparten en el navegador la pantalla de Actualización de precios y
 * su «Cambio de precio / Wilker» (`components/compras/CambioPrecioBI.tsx`):
 * países y sus listas, formatos y la lectura del Excel de asignación por sede
 * (CODIGO … PRECIO DEFINITIVO).
 */

export interface PrecioActual {
  codigo: string;
  productoId: number | null;
  nombreOdoo: string;
  valencia: number | null;
  caracas: number | null;
  panama: number | null;
  error?: string;
}

/** En qué listas se aplica: Venezuela = Valencia y Caracas con el mismo precio; Panamá = la suya. */
export type Pais = "ve" | "pa";
export const PAISES: { id: Pais; nombre: string; listas: string; columnas: { clave: "valencia" | "caracas" | "panama"; titulo: string }[] }[] = [
  {
    id: "ve",
    nombre: "Venezuela",
    listas: "la lista de Valencia («Lista de Precios») y la de Caracas («Lista de Precios O»)",
    columnas: [{ clave: "valencia", titulo: "Precio Valencia" }, { clave: "caracas", titulo: "Precio Caracas" }],
  },
  {
    id: "pa",
    nombre: "Panamá",
    listas: "la lista de Panamá («Supricom S.A - Lista USD»)",
    columnas: [{ clave: "panama", titulo: "Precio Panamá" }],
  },
];
export const paisDe = (id: Pais) => PAISES.find((p) => p.id === id) || PAISES[0];

export const usd = (v: number | null) =>
  v == null ? "—" : `$${v.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const distinto = (a: number | null, b: number | null) => a == null || b == null || Math.abs(a - b) > 0.005;

/** Fila del Excel de asignación por sede (CODIGO | DESCRIPCION | … | PRECIO DEFINITIVO). */
export interface FilaExcel {
  codigo: string;
  descripcion: string;
  precio: number | null;
}

export const norm = (v: unknown) =>
  String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();

export function numero(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v ?? "").replace(/[^0-9.,-]/g, "");
  if (!s) return null;
  // "1.015,50" → 1015.50; "1,015.50" → 1015.50; "9,95" → 9.95
  const t = s.includes(",") && s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Busca la fila de encabezados en la primera hoja y lee los renglones con código. */
export function leerExcel(buf: ArrayBuffer, nombreArchivo: string): { filas: FilaExcel[]; factura: string } {
  const wb = XLSX.read(buf, { type: "array" });
  const filas: unknown[][] = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
  const h = filas.findIndex((f) => f.some((c) => norm(c).startsWith("CODIGO")) && f.some((c) => norm(c).includes("PRECIO DEFINITIVO")));
  if (h < 0) throw new Error("No encontré las columnas CODIGO y PRECIO DEFINITIVO");
  const cab = filas[h].map(norm);
  const iCod = cab.findIndex((c) => c.startsWith("CODIGO"));
  const iDesc = cab.findIndex((c) => c.startsWith("DESCRIP"));
  const iPrecio = cab.findIndex((c) => c.includes("PRECIO DEFINITIVO"));

  const salida: FilaExcel[] = [];
  for (const f of filas.slice(h + 1)) {
    const codigo = String(f[iCod] ?? "").trim();
    if (!codigo) continue;
    salida.push({ codigo, descripcion: iDesc >= 0 ? String(f[iDesc] ?? "").trim() : "", precio: numero(f[iPrecio]) });
  }
  // La factura (ej. INV00965) va arriba del encabezado; si no, en el nombre de la hoja o del archivo.
  const inv = (t: unknown) => String(t ?? "").match(/INV\d+/i)?.[0];
  const factura =
    filas.slice(0, h).flat().map(inv).find(Boolean) ?? inv(wb.SheetNames[0]) ?? inv(nombreArchivo) ?? nombreArchivo.replace(/\.[^.]+$/, "");
  return { filas: salida, factura: factura.trim().toUpperCase() };
}
