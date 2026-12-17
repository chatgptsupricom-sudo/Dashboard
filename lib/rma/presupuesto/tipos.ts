/**
 * Tabulador y presupuesto previo de RMA (ticket #5 del panel, dic-2026).
 *
 * Un equipo que se repara con costo (fuera de garantía, o falla que la garantía
 * no cubre) no pasa a reparación sin que el cliente acepte el presupuesto:
 *
 *   borrador  → RMA lo arma con el tabulador de su sede (o a mano)
 *   enviado   → el cliente lo ve en su enlace de seguimiento y lo acepta o lo
 *               rechaza (o RMA anota lo que el cliente dijo por teléfono)
 *   aceptado / rechazado
 *   anulado   → RMA lo quita (con motivo) para hacer otro
 *
 * Mientras se espera al cliente, el plazo de 7 días hábiles del taller se
 * detiene (lib/rma/plazos.ts). El cliente tiene PLAZO_RESPUESTA días hábiles:
 * al 2.º le llega un recordatorio y al 3.º RMA lo ve vencido y decide.
 * Si lo rechaza, RMA decide en cada presupuesto si se cobra el diagnóstico.
 * Nada se escribe en Odoo.
 *
 * Sin dependencias del servidor: lo usan las APIs, las pantallas y
 * scripts/check-rma-presupuesto.cjs.
 */

export const TIPOS_LINEA = ["diagnostico", "mano_obra", "repuesto", "otro"] as const;
export type TipoLinea = (typeof TIPOS_LINEA)[number];

export const ETIQUETA_TIPO: Record<TipoLinea, string> = {
  diagnostico: "Diagnóstico",
  mano_obra: "Mano de obra",
  repuesto: "Repuesto",
  otro: "Otro",
};

export const ESTADOS_PRESUPUESTO = ["borrador", "enviado", "aceptado", "rechazado", "anulado"] as const;
export type EstadoPresupuesto = (typeof ESTADOS_PRESUPUESTO)[number];

/** Cómo lo ve RMA en el panel. */
export const ETIQUETA_ESTADO: Record<EstadoPresupuesto, string> = {
  borrador: "Borrador",
  enviado: "Esperando al cliente",
  aceptado: "Aceptado",
  rechazado: "Rechazado",
  anulado: "Anulado",
};

/** Días hábiles que tiene el cliente para responder: recordatorio al `aviso`, vencido al `limite`. */
export const PLAZO_RESPUESTA = { aviso: 2, limite: 3 } as const;

export const MONEDA = "USD";
export const MAX_LINEAS = 40;
export const MAX_CONCEPTO = 160;
export const MAX_NOTA = 1000;
export const MAX_MOTIVO = 500;
export const MAX_PRECIO = 1_000_000;

export type LineaPresupuesto = {
  tipo: TipoLinea;
  concepto: string;
  cantidad: number;
  precio: number;
  /** Producto del envío al que corresponde (rma_case_items.id), si aplica. */
  item_id: number | null;
  /** De qué renglón del tabulador salió, si salió de ahí. */
  tabulador_id: number | null;
};

export const esTipoLinea = (v: unknown): v is TipoLinea => TIPOS_LINEA.includes(v as TipoLinea);

export const redondear = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const numero = (v: unknown): number => {
  if (typeof v === "number") return v;
  const s = String(v ?? "").trim().replace(/\s/g, "");
  if (!s) return NaN;
  // "1.234,50" o "1234,5" → coma decimal; "1,234.50" → punto decimal.
  const coma = s.lastIndexOf(",");
  const punto = s.lastIndexOf(".");
  const normal = coma > punto ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  return Number(normal);
};

export const subtotal = (l: Pick<LineaPresupuesto, "cantidad" | "precio">) => redondear(l.cantidad * l.precio);

export function totalDe(lineas: Pick<LineaPresupuesto, "cantidad" | "precio">[]): number {
  return redondear(lineas.reduce((s, l) => s + subtotal(l), 0));
}

/** Lo que paga el cliente si rechaza: las líneas de diagnóstico, si RMA lo marcó. */
export function montoSiRechaza(lineas: Pick<LineaPresupuesto, "tipo" | "cantidad" | "precio">[], cobraDiagnostico: boolean): number {
  if (!cobraDiagnostico) return 0;
  return totalDe(lineas.filter((l) => l.tipo === "diagnostico"));
}

/** Valida lo que manda la pantalla. `items` = ids de los productos del caso. */
export function validarLineas(
  crudas: unknown,
  items: number[] = [],
): { lineas: LineaPresupuesto[]; error?: undefined } | { lineas?: undefined; error: string } {
  if (!Array.isArray(crudas) || !crudas.length) return { error: "Agrega al menos una línea al presupuesto." };
  if (crudas.length > MAX_LINEAS) return { error: `El presupuesto no puede tener más de ${MAX_LINEAS} líneas.` };
  const lineas: LineaPresupuesto[] = [];
  for (let i = 0; i < crudas.length; i++) {
    const c = (crudas[i] || {}) as Record<string, unknown>;
    const n = i + 1;
    if (!esTipoLinea(c.tipo)) return { error: `Línea ${n}: elige el tipo.` };
    const concepto = String(c.concepto ?? "").trim().replace(/\s+/g, " ");
    if (concepto.length < 2) return { error: `Línea ${n}: escribe el concepto.` };
    if (concepto.length > MAX_CONCEPTO) return { error: `Línea ${n}: el concepto es muy largo.` };
    const cantidad = numero(c.cantidad ?? 1);
    if (!Number.isFinite(cantidad) || cantidad <= 0 || cantidad > 1000) return { error: `Línea ${n}: la cantidad no es válida.` };
    const precio = numero(c.precio);
    if (!Number.isFinite(precio) || precio < 0 || precio > MAX_PRECIO) return { error: `Línea ${n}: el precio no es válido.` };
    const itemId = c.item_id == null || c.item_id === "" ? null : Number(c.item_id);
    if (itemId != null && !items.includes(itemId)) return { error: `Línea ${n}: el producto no es de este caso.` };
    const tabId = c.tabulador_id == null || c.tabulador_id === "" ? null : Number(c.tabulador_id);
    lineas.push({
      tipo: c.tipo,
      concepto,
      cantidad: redondear(cantidad),
      precio: redondear(precio),
      item_id: itemId,
      tabulador_id: Number.isInteger(tabId) && (tabId as number) > 0 ? tabId : null,
    });
  }
  if (totalDe(lineas) <= 0) return { error: "El total del presupuesto tiene que ser mayor que cero." };
  return { lineas };
}

export type RenglonTabulador = {
  tipo: TipoLinea;
  concepto: string;
  detalle: string | null;
  precio: number;
  activo: boolean;
};

export function validarRenglon(c: Record<string, unknown>): { renglon: RenglonTabulador; error?: undefined } | { renglon?: undefined; error: string } {
  if (!esTipoLinea(c.tipo)) return { error: "Elige el tipo." };
  const concepto = String(c.concepto ?? "").trim().replace(/\s+/g, " ");
  if (concepto.length < 2) return { error: "Escribe el concepto." };
  if (concepto.length > MAX_CONCEPTO) return { error: "El concepto es muy largo." };
  const detalle = String(c.detalle ?? "").trim().slice(0, 400) || null;
  const precio = numero(c.precio);
  if (!Number.isFinite(precio) || precio < 0 || precio > MAX_PRECIO) return { error: "El precio no es válido." };
  return { renglon: { tipo: c.tipo, concepto, detalle, precio: redondear(precio), activo: c.activo === undefined ? true : !!c.activo } };
}

/** Respuesta del cliente (o la que anota RMA). */
export function validarRespuesta(
  c: Record<string, unknown>,
): { respuesta: "aceptado" | "rechazado"; nombre: string; motivo: string | null; error?: undefined } | { error: string } {
  const r = String(c.respuesta ?? "");
  const respuesta = r === "aceptar" || r === "aceptado" ? "aceptado" : r === "rechazar" || r === "rechazado" ? "rechazado" : null;
  if (!respuesta) return { error: "Respuesta inválida." };
  const nombre = String(c.nombre ?? "").trim().replace(/\s+/g, " ");
  if (nombre.length < 3) return { error: "Escribe el nombre de quien responde." };
  if (nombre.length > 120) return { error: "El nombre es muy largo." };
  const motivo = String(c.motivo ?? "").trim().slice(0, MAX_MOTIVO) || null;
  return { respuesta, nombre, motivo };
}

/**
 * Si el presupuesto deja pasar el producto a ese estado. Reparación y reparado
 * necesitan el presupuesto aceptado cuando hay uno abierto o rechazado.
 */
export function errorEstadoPorPresupuesto(estadoPresupuesto: EstadoPresupuesto | null, nuevoEstado: string | undefined): string | null {
  if (!nuevoEstado || !estadoPresupuesto) return null;
  if (nuevoEstado !== "en_reparacion" && nuevoEstado !== "reparado") return null;
  if (estadoPresupuesto === "borrador") return "Este caso tiene un presupuesto sin enviar: envíaselo al cliente (o anúlalo) antes de pasarlo a reparación.";
  if (estadoPresupuesto === "enviado") return "El cliente todavía no acepta el presupuesto: no se puede pasar a reparación.";
  if (estadoPresupuesto === "rechazado") return "El cliente rechazó el presupuesto: no se puede reparar. Haz otro presupuesto si el cliente lo pide.";
  return null;
}
