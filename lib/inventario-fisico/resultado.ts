import { db } from "@/lib/db";
import {
  efectoMovimientos,
  nombreResponsable,
  resumenResultado,
  ventanaMovidos,
  type MovidoEnOdoo,
  type ResumenResultado,
  sedeDeJornada,
} from "@/lib/inventario-fisico/tipos";
import { filas, leerJornada, type Jornada } from "@/lib/inventario-fisico/datos";
import { movimientosEntre } from "@/lib/inventario-fisico/odoo";
import { resultadosJornada, sinOdooReal, type ResultadoProducto } from "@/lib/inventario-fisico/tareas";

/**
 * Resultado final de una jornada (decidido el 8-dic-2026: no se pasa a Odoo,
 * se ve en el panel y se baja en Excel). Es lo mismo que el monitor, producto
 * por producto, más la categoría, la unidad y el costo de Odoo guardados en el
 * corte (`inv_catalogo`), el resumen (`resumenResultado` de tipos.ts) y quiénes
 * participaron (para el acta).
 *
 * El costo solo lo ve el SuperAdmin; para los demás sale null y el resumen no
 * trae valores. Un costo en 0 también sale null («sin costo en Odoo»).
 */

export type FilaResultado = Omit<ResultadoProducto, "odoo_real"> & {
  categoria: string | null;
  unidad: string | null;
  costo: number | null;
};

export type Participante = { grupo: number | null; nombre: string; rol: "almacenista" | "contador" };

export type ResultadoFinal = {
  jornada: Jornada;
  con_costo: boolean;
  resumen: ResumenResultado;
  filas: FilaResultado[];
  /** Los que pusieron su nombre y no se sacaron, por grupo (almacenista primero). */
  participantes: Participante[];
  /** Quién lo está mirando, sin correo (sale en el pie del acta). */
  quien_mira: string;
};

export async function resultadoFinal(jornadaId: number, conCosto: boolean, quienMira: string): Promise<ResultadoFinal | null> {
  const jornada = await leerJornada(jornadaId);
  if (!jornada) return null;
  const [productos, catalogo, personas] = await Promise.all([
    resultadosJornada(jornadaId),
    filas(db, "SELECT product_id, categoria, unidad, costo FROM inv_catalogo WHERE jornada_id = ?", [jornadaId]),
    filas(
      db,
      `SELECT p.nombre, p.rol, g.numero AS grupo
         FROM inv_personas p
         LEFT JOIN inv_grupos g ON g.id = p.grupo_id
        WHERE p.jornada_id = ? AND p.sacada_at IS NULL AND p.nombre IS NOT NULL AND p.nombre <> ''
        ORDER BY g.numero IS NULL, g.numero, p.rol = 'almacenista' DESC, p.nombre`,
      [jornadaId],
    ),
  ]);
  const deCatalogo = new Map(catalogo.map((c) => [Number(c.product_id), c]));
  const lista: FilaResultado[] = sinOdooReal(productos).map((p) => {
    const c = p.product_id !== null ? deCatalogo.get(p.product_id) : undefined;
    // Un costo en 0 es que Odoo no lo tiene (ej. un producto sin existencia): cuenta como «sin costo».
    const costo = conCosto && c?.costo !== null && c?.costo !== undefined ? Number(c.costo) : NaN;
    return { ...p, categoria: c?.categoria ?? null, unidad: c?.unidad ?? null, costo: Number.isFinite(costo) && costo > 0 ? costo : null };
  });
  const participantes: Participante[] = personas.map((p) => ({
    grupo: p.grupo === null || p.grupo === undefined ? null : Number(p.grupo),
    nombre: String(p.nombre),
    rol: p.rol === "almacenista" ? "almacenista" : "contador",
  }));
  return { jornada, con_costo: conCosto, resumen: resumenResultado(lista), filas: lista, participantes, quien_mira: nombreResponsable(quienMira) };
}

// ─── Movidos en Odoo durante el conteo (solo se lee Odoo) ────────────────

export type MovidosDurante = {
  /** ISO UTC: del corte al fin del conteo (hasta = null mientras se cuenta). */
  desde: string;
  hasta: string | null;
  /** Por product_id: lo que cambió en Odoo en el almacén de la sede. */
  productos: Record<number, MovidoEnOdoo>;
};

const cacheMovidos = new Map<number, { at: number; clave: string; datos: MovidosDurante }>();

const aSqlUtc = (iso: string) => iso.replace("T", " ").replace(/Z$/, "").slice(0, 19);

/**
 * Qué productos se movieron en Odoo en el almacén entre el corte y el fin del
 * conteo. Con la ventana cerrada se guarda 10 min en memoria; mientras se
 * cuenta, 1 min. Null si la jornada no tiene corte.
 */
export async function movidosDurante(jornada: Jornada, refrescar = false): Promise<MovidosDurante | null> {
  const v = ventanaMovidos(jornada);
  if (!v) return null;
  const clave = `${v.desde}|${v.hasta ?? ""}`;
  const c = cacheMovidos.get(jornada.id);
  const vida = v.hasta ? 10 * 60_000 : 60_000;
  if (!refrescar && c && c.clave === clave && Date.now() - c.at < vida) return c.datos;
  const movs = await movimientosEntre(sedeDeJornada(jornada), aSqlUtc(v.desde), v.hasta ? aSqlUtc(v.hasta) : null);
  const datos: MovidosDurante = { desde: v.desde, hasta: v.hasta, productos: efectoMovimientos(movs, jornada.ubicaciones) };
  cacheMovidos.set(jornada.id, { at: Date.now(), clave, datos });
  return datos;
}
