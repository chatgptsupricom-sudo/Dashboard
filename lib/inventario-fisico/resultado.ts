import { db } from "@/lib/db";
import { resumenResultado, type ResumenResultado } from "@/lib/inventario-fisico/tipos";
import { filas, leerJornada, type Jornada } from "@/lib/inventario-fisico/datos";
import { resultadosJornada, sinOdooReal, type ResultadoProducto } from "@/lib/inventario-fisico/tareas";

/**
 * Resultado final de una jornada (decidido el 8-dic-2026: no se pasa a Odoo,
 * se ve en el panel y se baja en Excel). Es lo mismo que el monitor, producto
 * por producto, más la categoría, la unidad y el costo de Odoo guardados en el
 * corte (`inv_catalogo`), y el resumen (`resumenResultado` de tipos.ts).
 *
 * El costo solo lo ve el SuperAdmin; para los demás sale null y el resumen no
 * trae valores. Un costo en 0 también sale null («sin costo en Odoo»).
 */

export type FilaResultado = Omit<ResultadoProducto, "odoo_real"> & {
  categoria: string | null;
  unidad: string | null;
  costo: number | null;
};

export type ResultadoFinal = {
  jornada: Jornada;
  con_costo: boolean;
  resumen: ResumenResultado;
  filas: FilaResultado[];
};

export async function resultadoFinal(jornadaId: number, conCosto: boolean): Promise<ResultadoFinal | null> {
  const jornada = await leerJornada(jornadaId);
  if (!jornada) return null;
  const [productos, catalogo] = await Promise.all([
    resultadosJornada(jornadaId),
    filas(db, "SELECT product_id, categoria, unidad, costo FROM inv_catalogo WHERE jornada_id = ?", [jornadaId]),
  ]);
  const deCatalogo = new Map(catalogo.map((c) => [Number(c.product_id), c]));
  const lista: FilaResultado[] = sinOdooReal(productos).map((p) => {
    const c = p.product_id !== null ? deCatalogo.get(p.product_id) : undefined;
    // Un costo en 0 es que Odoo no lo tiene (ej. un producto sin existencia): cuenta como «sin costo».
    const costo = conCosto && c?.costo !== null && c?.costo !== undefined ? Number(c.costo) : NaN;
    return { ...p, categoria: c?.categoria ?? null, unidad: c?.unidad ?? null, costo: Number.isFinite(costo) && costo > 0 ? costo : null };
  });
  return { jornada, con_costo: conCosto, resumen: resumenResultado(lista), filas: lista };
}
