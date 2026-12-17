/**
 * Tope de unidades por factura en servicio técnico (ticket #15, dic-2026): no
 * se abren más casos de un producto sin serial que unidades facturadas. Lo usan
 * el portal, «Mi cuenta» de la tienda web y el caso nuevo de RMA.
 *
 * Con serial no hace falta contar (cada unidad es su serial). Sin él, una
 * unidad está ocupada mientras su caso siga abierto o si terminó en nota de
 * crédito; reparada o devuelta sin reparar vuelve a estar libre, porque al
 * cliente se le puede dañar otra vez.
 *
 * Puro, sin base ni Odoo. Chequeo: node scripts/check-tope-facturado.cjs
 */

/** Un producto de un caso de RMA abierto con la misma factura. */
export interface CasoDeFactura {
  serial: string;
  productoId: number | null;
  codigo: string;
  caso: string;
  estado: string;
  despachado: boolean;
  /** El caso es de la misma sede que la factura: dos sedes pueden repetir un número. */
  mismaSede: boolean;
}

interface ItemConUnidades {
  producto_id: number;
  codigo: string;
  nombre: string;
  serial: string;
  cantidad: number;
  ya_reportado: boolean;
  rma_case_number: string | null;
  unidades_facturadas: number;
  unidades_disponibles: number;
  agotado: boolean;
}

const TERMINADOS = ["reparado", "no_procesado"];
const norm = (s: string) => (s || "").replace(/\s/g, "").toUpperCase();

/** Si el caso todavía tiene tomada una de las unidades facturadas. */
export const ocupaUnidad = (c: Pick<CasoDeFactura, "estado" | "despachado">): boolean =>
  c.estado === "nota_credito" || !(c.despachado || TERMINADOS.includes(c.estado));

const mismoProducto = (
  a: { producto_id: number; codigo: string },
  b: { producto_id: number | null; codigo: string },
) => (a.producto_id > 0 && a.producto_id === b.producto_id) || (norm(a.codigo) !== "" && norm(a.codigo) === norm(b.codigo));

/**
 * Cruza los productos de la factura con sus casos de RMA y marca, in place:
 *   - `ya_reportado` / `rma_case_number`: ya hubo un caso. Con serial, del
 *     mismo serial; sin él, del mismo producto.
 *   - solo sin serial: cuántas unidades se facturaron, cuántas quedan sin caso
 *     y `agotado` si no queda ninguna. Un caso con un serial escrito a mano que
 *     la factura no tiene también ocupa una.
 */
export function marcarUnidades(items: ItemConUnidades[], casos: CasoDeFactura[]): void {
  const porSerial = new Map(casos.filter((c) => c.serial).map((c) => [c.serial, c.caso]));
  for (const item of items) {
    if (item.serial) {
      item.unidades_facturadas = item.unidades_disponibles = item.cantidad;
      const caso = porSerial.get(item.serial);
      if (caso) {
        item.ya_reportado = true;
        item.rma_case_number = caso;
      }
      continue;
    }
    const iguales = items.filter((i) => mismoProducto(i, item));
    const seriales = new Set(iguales.map((i) => norm(i.serial)).filter(Boolean));
    const suyos = casos.filter(
      (c) => mismoProducto(item, { producto_id: c.productoId, codigo: c.codigo }) && !seriales.has(norm(c.serial)),
    );
    const abiertos = suyos.filter((c) => c.mismaSede && ocupaUnidad(c));
    item.unidades_facturadas = iguales.filter((i) => !i.serial).reduce((s, i) => s + i.cantidad, 0) || item.cantidad;
    item.unidades_disponibles = Math.max(0, item.unidades_facturadas - abiertos.length);
    item.agotado = abiertos.length > 0 && item.unidades_disponibles < 1;
    const ultimo = abiertos[abiertos.length - 1] ?? suyos[suyos.length - 1];
    if (ultimo) {
      item.ya_reportado = true;
      item.rma_case_number = ultimo.caso;
    }
  }
}

/** Lo que se le dice a quien pide más unidades de las que tiene la factura. */
export function textoTope(i: Pick<ItemConUnidades, "nombre" | "unidades_facturadas" | "unidades_disponibles" | "rma_case_number">): string {
  const n = i.unidades_facturadas;
  const facturadas = `La cantidad solicitada supera las unidades disponibles en la factura: de ${i.nombre} se ${n === 1 ? "facturó 1 unidad" : `facturaron ${n} unidades`}`;
  if (i.unidades_disponibles >= 1) return `${facturadas} y ${i.unidades_disponibles === 1 ? "queda 1" : `quedan ${i.unidades_disponibles}`} sin reportar.`;
  return `${facturadas} y ya ${n === 1 ? "está en el caso" : "están en casos de RMA, el último"} ${i.rma_case_number ?? ""}`.trim() + ".";
}

/** El primer producto sin serial que se pide más veces de las que quedan, o null. */
export function pideDeMas<T extends ItemConUnidades>(elegidos: T[]): T | null {
  for (const e of elegidos) {
    if (e.serial) continue;
    if (e.agotado) return e;
    const veces = elegidos.filter((x) => !x.serial && mismoProducto(x, e)).length;
    if (veces > Math.max(1, e.unidades_disponibles)) return e;
  }
  return null;
}
