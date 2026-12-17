/**
 * Textos y formatos de la sección Spiff (sin dependencias de servidor: lo
 * usan la pantalla, el Excel y la hoja impresa del soporte).
 */
import type { DetalleSpiff, FacturaSpiff, SpiffVendedor } from "@/lib/spiff/calculo";

export type { DetalleSpiff, FacturaSpiff, SpiffVendedor };

export interface ReglaSede {
  id: number;
  company_id: number;
  brand_name: string;
  tipo: string;
  product_name: string | null;
  product_id: number | null;
  categ_id?: number | null;
  categ_name?: string | null;
  target_amount: number;
  spiff_amount: number;
  modo: string;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  active: number;
  created_at?: string;
}

export const SEDES = [
  { id: 9, nombre: "Valencia" },
  { id: 10, nombre: "Caracas" },
  { id: 7, nombre: "Panamá" },
];
export const nombreSede = (id: number | null | undefined) => SEDES.find((s) => s.id === id)?.nombre || "";

export const usd = (n: number, dec = 2) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("es-VE", { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
export const num = (n: number) => new Intl.NumberFormat("es-VE", { maximumFractionDigits: 2 }).format(n);
/** Monto o unidades, según cómo mide la regla. */
export const enModo = (modo: string, n: number, dec = 2) =>
  modo === "cantidad" ? `${num(n)} ${Math.abs(n) === 1 ? "unidad" : "unidades"}` : usd(n, dec);

export const mesActual = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
export const moverMes = (mes: string, delta: number) => {
  const [y, m] = mes.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
export const etiquetaMes = (mes: string) => {
  const [y, m] = mes.split("-").map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString("es-VE", { month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
export const fechaCorta = (f: string | null | undefined) => (f ? String(f).slice(0, 10).split("-").reverse().join("/") : "");
export const fechaLarga = (f: string | null | undefined) => {
  if (!f) return "";
  const [y, m, d] = String(f).slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("es-VE", { day: "numeric", month: "short", year: "numeric" });
};

export const nombreRegla = (marca: string, producto: string | null | undefined) => {
  const m = marca?.trim() || "Todas las marcas"; // vacío = regla por categoría de todas las marcas
  return producto ? `${m} · ${producto}` : m;
};
export const nombreDeRegla = (r: Pick<ReglaSede, "brand_name" | "tipo" | "product_name" | "categ_name">) =>
  nombreRegla(r.brand_name, r.tipo === "producto" ? r.product_name : r.tipo === "categoria" ? r.categ_name ?? null : null);
/** Qué cuenta la regla, en palabras. */
export const etiquetaTipo = (tipo: string | null | undefined) =>
  tipo === "producto" ? "Un producto" : tipo === "categoria" ? "Una categoría" : "Toda la marca";

/** "Cada $5.000 vendidos sin IVA → $50" en una frase. */
export function fraseRegla(r: { modo: string; target_amount: number; spiff_amount: number }): string {
  return r.modo === "cantidad"
    ? `Cada ${num(r.target_amount)} unidades vendidas → ${usd(r.spiff_amount, 0)} para el vendedor`
    : `Cada ${usd(r.target_amount, 0)} vendidos (sin IVA) → ${usd(r.spiff_amount, 0)} para el vendedor`;
}

export function vigenciaRegla(r: { fecha_inicio: string | null; fecha_fin: string | null }): string {
  if (!r.fecha_inicio && !r.fecha_fin) return "Sin fechas: aplica siempre";
  if (!r.fecha_fin) return `Desde el ${fechaLarga(r.fecha_inicio)}, sin fecha de fin`;
  if (!r.fecha_inicio) return `Hasta el ${fechaLarga(r.fecha_fin)}`;
  return `Del ${fechaLarga(r.fecha_inicio)} al ${fechaLarga(r.fecha_fin)}`;
}

export type EstadoRegla = "vigente" | "proxima" | "vencida" | "inactiva";
export const hoyISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export function estadoRegla(r: { active: number; fecha_inicio: string | null; fecha_fin: string | null }, hoy = hoyISO()): EstadoRegla {
  if (r.fecha_fin && r.fecha_fin < hoy) return "vencida";
  if (!r.active) return "inactiva";
  if (r.fecha_inicio && r.fecha_inicio > hoy) return "proxima";
  return "vigente";
}
export const ETIQUETA_ESTADO: Record<EstadoRegla, string> = {
  vigente: "Vigente",
  proxima: "Empieza pronto",
  vencida: "Vencida",
  inactiva: "Pausada",
};

/** Si la regla aplica a algún día del mes `YYYY-MM`. */
export function reglaAplicaEnMes(r: { fecha_inicio: string | null; fecha_fin: string | null }, mes: string): boolean {
  const ini = r.fecha_inicio ? r.fecha_inicio.slice(0, 7) : null;
  const fin = r.fecha_fin ? r.fecha_fin.slice(0, 7) : null;
  return (!ini || mes >= ini) && (!fin || mes <= fin);
}

/** "Cerca de cobrar": sin meta completa, pero con este tanto de una. */
export const UMBRAL_CERCA = 0.75;

/** Lo que lleva del bloque en curso hacia la próxima meta y lo que le falta. */
export function avance(d: { vendido: number; meta: number }) {
  if (d.meta <= 0 || d.vendido <= 0) return { parte: 0, falta: d.meta };
  const resto = d.vendido % d.meta;
  return { parte: resto / d.meta, falta: d.meta - resto };
}

/** Cómo se llegó al spiff de una regla, en una frase. */
export function explicacion(d: DetalleSpiff): string {
  const vendido = enModo(d.modo, d.vendido);
  const facturas = d.facturas?.length ?? 0;
  const enFacturas = facturas > 0 ? ` en ${facturas} ${facturas === 1 ? "documento" : "documentos"}` : "";
  if (d.metasCumplidas > 0) {
    return `Vendió ${vendido}${d.modo === "monto" ? " sin IVA" : ""}${enFacturas}: ${d.metasCumplidas} ${d.metasCumplidas === 1 ? "meta completa" : "metas completas"} de ${enModo(d.modo, d.meta, 0)} × ${usd(d.spiffPorMeta, 0)} = ${usd(d.spiff)}.`;
  }
  return `Vendió ${vendido}${d.modo === "monto" ? " sin IVA" : ""}${enFacturas}: no completó la meta de ${enModo(d.modo, d.meta, 0)} (le faltaron ${enModo(d.modo, avance(d).falta, 0)}).`;
}

export const ESTADO_PAGO: Record<string, { texto: string; clase: string }> = {
  paid: { texto: "Cobrada", clase: "bg-emerald-50 text-emerald-700" },
  in_payment: { texto: "En proceso", clase: "bg-sky-50 text-sky-700" },
  partial: { texto: "Cobro parcial", clase: "bg-amber-50 text-amber-700" },
  not_paid: { texto: "Por cobrar", clase: "bg-slate-100 text-slate-600" },
  reversed: { texto: "Revertida", clase: "bg-rose-50 text-rose-700" },
};
export const estadoPagoTexto = (e: string) => ESTADO_PAGO[e]?.texto || "—";

const ODOO_URL = (process.env.NEXT_PUBLIC_ODOO_URL || "https://supricom2.odoo.com").replace(/\/+$/, "");
export const enlaceFacturaOdoo = (id: number) => `${ODOO_URL}/web#id=${id}&model=account.move&view_type=form`;

/** Documentos distintos (facturas y NC) que soportan los spiff de estos vendedores. */
export function documentosDe(vendedores: SpiffVendedor[]): number {
  const ids = new Set<number>();
  vendedores.forEach((v) => v.detalle.forEach((d) => d.facturas?.forEach((f) => ids.add(f.id))));
  return ids.size;
}
