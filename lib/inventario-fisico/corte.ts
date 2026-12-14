import { db } from "@/lib/db";
import {
  INTENTOS_CORTE,
  SILENCIO_CORTE_SEG,
  SIN_MARCA,
  aFechaOdoo,
  pesoProducto,
  nombreAlmacen,
  repartirProductos,
  sedeDeJornada,
  texto,
  type CargaGrupo,
  type ProductoReparto,
} from "@/lib/inventario-fisico/tipos";
import {
  ErrorInventario,
  ahoraSql,
  avisar,
  conTransaccion,
  filas,
  leerJornada,
  registrarEvento,
} from "@/lib/inventario-fisico/datos";
import { chequeoPrevio } from "@/lib/inventario-fisico/chequeo";
import {
  leerCatalogo,
  leerQuants,
  movimientosDesde,
  ubicacionesAlcance,
  type MovimientoOdoo,
  type ProductoOdoo,
  type QuantOdoo,
} from "@/lib/inventario-fisico/odoo";

/**
 * El corte: la foto de la existencia de Odoo en el almacén de la sede contra la que se
 * compara el conteo. Corre en segundo plano (son ~12.000 quants y ~4.000
 * productos) y la pantalla sigue el avance por el estado de la jornada.
 *
 * Para que la foto sea la existencia de un instante exacto (`corte_at`):
 *   1. se toma la hora, 2. se leen los quants y el catálogo, 3. se buscan
 *   movimientos hechos que tocaron ese almacén desde 2 minutos antes de esa
 *   hora hasta después de leer. Si hay alguno, la foto puede tener una mitad
 *   de antes y otra de después: se espera y se vuelve a leer, hasta
 *   INTENTOS_CORTE veces. En una práctica se acepta igual y se anota.
 * Los 2 minutos de antes cubren una validación larga que empezó antes del
 * corte y se guardó después (su `write_date` es de cuando empezó).
 *
 * En la misma transacción que guarda la foto se reparten entre los grupos
 * los productos con existencia, por marca (`repartirProductos` de tipos.ts):
 * cada uno queda como una tarea de conteo del grupo que le tocó.
 */

const ESPERA_ENTRE_INTENTOS_MS = 30_000;

const enCurso: Set<number> = ((globalThis as any).__inventarioCortes ??= new Set<number>());

export function corteEnCurso(jornadaId: number): boolean {
  return enCurso.has(jornadaId);
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Pide el corte. Revisa el chequeo previo en el servidor (no se confía en lo
 * que mostró la pantalla): con bloqueos no corta; con avisos, solo si quien
 * corta confirma que los revisó.
 */
export async function pedirCorte(jornadaId: number, por: string, confirmoAvisos: boolean): Promise<void> {
  const j = await leerJornada(jornadaId);
  if (!j) throw new ErrorInventario("La jornada no existe", 404);
  const reintento = j.estado === "corte";
  if (reintento && corteEnCurso(jornadaId)) throw new ErrorInventario("La foto ya se está tomando", 409, "corte_en_curso");
  if (!reintento && j.estado !== "preparacion") {
    throw new ErrorInventario("El corte se hace desde la preparación", 409, "estado_jornada");
  }
  if (!j.grupos_armados_at) throw new ErrorInventario("Primero termina el registro y arma los grupos", 409, "sin_grupos");

  const chequeo = await chequeoPrevio(j);
  if (!chequeo.puedeCortar) {
    throw new ErrorInventario("Hay puntos del chequeo que no dejan cortar", 409, "chequeo_bloquea", {
      bloqueos: chequeo.items.filter((i) => i.nivel === "bloquea").map((i) => i.titulo),
    });
  }
  const avisos = chequeo.items.filter((i) => i.nivel === "aviso").map((i) => i.titulo);
  if (avisos.length && !confirmoAvisos) {
    throw new ErrorInventario("Confirma que revisaste los avisos del chequeo", 409, "confirmar_avisos", { avisos });
  }

  const n = await conTransaccion(async (conn) => {
    const [r] = await conn.execute(
      `UPDATE inv_jornadas
          SET estado = 'corte', corte_iniciado_at = ?, corte_iniciado_por = ?, corte_intentos = 0,
              corte_error = NULL, corte_avisos_json = ?, version = version + 1
        WHERE id = ? AND estado = ?`,
      [ahoraSql(), por, JSON.stringify(avisos), jornadaId, j.estado],
    );
    const cambiadas = Number((r as any).affectedRows || 0);
    if (cambiadas === 1) {
      await registrarEvento(conn, jornadaId, reintento ? "corte_reintentado" : "corte_pedido", { avisos_confirmados: avisos }, por);
    }
    return cambiadas;
  });
  if (n !== 1) throw new ErrorInventario("La jornada cambió mientras tanto: recarga", 409, "carrera");
  avisar({ jornada_id: jornadaId, tipo: "corte" });

  // En segundo plano: la respuesta no espera la lectura de Odoo.
  void tomarFoto(jornadaId, j.company_id, por, j.es_prueba);
}

async function tomarFoto(jornadaId: number, companyId: number, por: string, esPrueba: boolean): Promise<void> {
  if (enCurso.has(jornadaId)) return;
  enCurso.add(jornadaId);
  let ultimoError = "";
  try {
    const sede = sedeDeJornada({ company_id: companyId });
    const almacen = nombreAlmacen(companyId);
    const ubicaciones = await ubicacionesAlcance(sede);
    const ids = new Set(ubicaciones.map((u) => u.id));
    for (let intento = 1; intento <= INTENTOS_CORTE; intento++) {
      await db.execute("UPDATE inv_jornadas SET corte_intentos = ? WHERE id = ? AND estado = 'corte'", [intento, jornadaId]);
      const corte = new Date();
      const corteSql = aFechaOdoo(corte);
      const desde = aFechaOdoo(new Date(corte.getTime() - SILENCIO_CORTE_SEG * 1000));

      const quants = await leerQuants(sede);
      const catalogo = await leerCatalogo(sede, quants.filter((q) => q.cantidad > 0).map((q) => q.product_id));
      const movidos = await movimientosDesde(sede, desde, 50, ids);

      if (movidos.length && !esPrueba) {
        ultimoError =
          `Hubo ${movidos.length}${movidos.length === 50 ? " o más" : ""} movimientos en el ${almacen} durante la foto ` +
          `(o en los 2 minutos de antes): ${resumenMovs(movidos)}. Para todo movimiento del ${almacen} en Odoo y vuelve a intentar.`;
        await registrarEvento(db, jornadaId, "corte_movimientos", { intento, movimientos: movidos.slice(0, 20) }, null);
        if (intento < INTENTOS_CORTE) await dormir(ESPERA_ENTRE_INTENTOS_MS);
        continue;
      }

      await guardarFoto(jornadaId, por, corteSql, ubicaciones.map((u) => u.id), quants, catalogo, movidos);
      return;
    }
    await fallar(jornadaId, ultimoError || "No se pudo tomar la foto");
  } catch (e: any) {
    console.error("[inventario] falló la foto de Odoo:", e?.message);
    await fallar(jornadaId, `Odoo no respondió bien al tomar la foto: ${e?.message || e}`);
  } finally {
    enCurso.delete(jornadaId);
  }
}

function resumenMovs(movs: MovimientoOdoo[]): string {
  const refs = [...new Set(movs.map((m) => m.referencia).filter(Boolean))].slice(0, 5);
  return refs.length ? refs.join(", ") : "sin referencia";
}

async function fallar(jornadaId: number, mensaje: string): Promise<void> {
  try {
    await db.execute(
      "UPDATE inv_jornadas SET estado = 'preparacion', corte_error = ?, version = version + 1 WHERE id = ? AND estado = 'corte'",
      [texto(mensaje, 2000), jornadaId],
    );
    await registrarEvento(db, jornadaId, "corte_fallido", { error: texto(mensaje, 2000) }, null);
  } catch (e: any) {
    console.error("[inventario] no se pudo marcar el corte fallido:", e?.message);
  }
  avisar({ jornada_id: jornadaId, tipo: "corte" });
}

const corta = (v: string | null | undefined, max: number) => (v ? String(v).slice(0, max) : null);

async function guardarFoto(
  jornadaId: number,
  por: string,
  corteSql: string,
  ubicaciones: number[],
  quants: QuantOdoo[],
  catalogo: ProductoOdoo[],
  movidosEnPractica: MovimientoOdoo[],
): Promise<void> {
  const unidades = quants.reduce((s, q) => s + q.cantidad, 0);
  const productosConExistencia = new Set(quants.filter((q) => q.cantidad > 0).map((q) => q.product_id)).size;

  await conTransaccion(async (conn) => {
    await conn.execute("DELETE FROM inv_foto_quants WHERE jornada_id = ?", [jornadaId]);
    await conn.execute("DELETE FROM inv_catalogo WHERE jornada_id = ?", [jornadaId]);
    for (let i = 0; i < quants.length; i += 500) {
      const filasQ = quants
        .slice(i, i + 500)
        .map((q) => [jornadaId, q.id, q.product_id, q.location_id, q.lot_id, corta(q.lote, 150), q.cantidad, q.reservado]);
      await conn.query(
        "INSERT INTO inv_foto_quants (jornada_id, quant_id, product_id, location_id, lot_id, lote, cantidad, reservado) VALUES ?",
        [filasQ],
      );
    }
    for (let i = 0; i < catalogo.length; i += 500) {
      const filasC = catalogo
        .slice(i, i + 500)
        .map((p) => [
          jornadaId,
          p.id,
          corta(p.codigo, 100),
          corta(p.nombre || `Producto ${p.id}`, 400),
          corta(p.barras, 100),
          p.seguimiento,
          p.activo ? 1 : 0,
          corta(p.unidad, 60),
          corta(p.categoria, 250),
          corta(p.marca, 120),
          p.marca_id,
          p.costo,
        ]);
      await conn.query(
        `INSERT INTO inv_catalogo (jornada_id, product_id, codigo, nombre, barras, seguimiento, activo, unidad, categoria, marca, marca_id, costo) VALUES ?`,
        [filasC],
      );
    }
    const reparto = await crearTareas(conn, jornadaId, quants, catalogo);
    const [r] = await conn.execute(
      `UPDATE inv_jornadas
          SET estado = 'conteo', corte_at = ?, corte_por = ?, corte_error = NULL, ubicaciones_json = ?,
              foto_quants = ?, foto_productos = ?, foto_unidades = ?, reparto_json = ?, registro_abierto = 0,
              catalogo_version = catalogo_version + 1, version = version + 1
        WHERE id = ? AND estado = 'corte'`,
      [corteSql, por, JSON.stringify(ubicaciones), quants.length, productosConExistencia, unidades, JSON.stringify(reparto), jornadaId],
    );
    if (Number((r as any).affectedRows || 0) !== 1) throw new Error("La jornada dejó de estar en corte");
    await registrarEvento(
      conn,
      jornadaId,
      "corte_hecho",
      {
        corte_at: corteSql,
        quants: quants.length,
        productos_con_existencia: productosConExistencia,
        unidades,
        catalogo: catalogo.length,
        movimientos_durante_practica: movidosEnPractica.length,
        reparto: reparto.map((c) => ({ grupo: c.numero, productos: c.productos, peso: c.peso, bloques: c.bloques.length })),
      },
      por,
    );
  });
  avisar({ jornada_id: jornadaId, tipo: "corte" });
}

export type RepartoGrupo = CargaGrupo & { numero: number };

/**
 * Una tarea de conteo por producto con existencia (suma de sus quants > 0),
 * repartidas por marca entre los grupos. La cantidad de Odoo queda en la
 * tarea para comparar al final; el teléfono nunca la ve.
 */
async function crearTareas(conn: any, jornadaId: number, quants: QuantOdoo[], catalogo: ProductoOdoo[]): Promise<RepartoGrupo[]> {
  const grupos = await filas(conn, "SELECT id, numero FROM inv_grupos WHERE jornada_id = ? ORDER BY numero", [jornadaId]);
  if (!grupos.length) throw new Error("La jornada no tiene grupos");
  const existencia = new Map<number, number>();
  for (const q of quants) existencia.set(q.product_id, (existencia.get(q.product_id) || 0) + q.cantidad);
  const porId = new Map(catalogo.map((p) => [p.id, p]));
  const productos: ProductoReparto[] = [];
  for (const [id, cantidad] of existencia) {
    if (!(cantidad > 0)) continue;
    const p = porId.get(id);
    productos.push({
      product_id: id,
      codigo: p?.codigo || `#${id}`,
      marca: p?.marca || SIN_MARCA,
      categoria: p?.categoria || "",
      peso: pesoProducto(cantidad),
    });
  }
  const ids = grupos.map((g) => Number(g.id));
  const { asignacion, cargas } = repartirProductos(productos, ids);

  await conn.execute("DELETE FROM inv_tareas WHERE jornada_id = ?", [jornadaId]);
  // Orden dentro de cada grupo: por bloque (marca · categoría) y código.
  const filasT = productos
    .map((p) => ({ p, a: asignacion.get(p.product_id)! }))
    .sort(
      (x, y) =>
        x.a.grupo_id - y.a.grupo_id ||
        x.a.bloque.localeCompare(y.a.bloque, "es") ||
        x.p.codigo.localeCompare(y.p.codigo, "es", { numeric: true, sensitivity: "base" }),
    )
    .map(({ p, a }, i) => [jornadaId, a.grupo_id, "conteo", p.product_id, corta(a.bloque, 200), i + 1, existencia.get(p.product_id) || 0, p.peso, ahoraSql()]);
  for (let i = 0; i < filasT.length; i += 500) {
    await conn.query(
      "INSERT INTO inv_tareas (jornada_id, grupo_id, tipo, product_id, bloque, orden, odoo_cantidad, peso, creada_at) VALUES ?",
      [filasT.slice(i, i + 500)],
    );
  }
  const numero = new Map(grupos.map((g) => [Number(g.id), Number(g.numero)]));
  return cargas.map((c) => ({ ...c, numero: numero.get(c.grupo_id) || 0 }));
}
