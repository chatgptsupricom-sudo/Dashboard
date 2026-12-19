import { db } from "@/lib/db";
import {
  aFechaOdoo,
  nivelSegunJornada,
  normalizarSerial,
  resumenChequeo,
  nombreAlmacen,
  sedeDeJornada,
  type ItemChequeo,
  type NivelChequeo,
} from "@/lib/inventario-fisico/tipos";
import { filas, listarUnidades, type Jornada } from "@/lib/inventario-fisico/datos";
import { estadoRegistro } from "@/lib/inventario-fisico/registro";
import {
  ajustesAMedias,
  estadoPickings,
  leerQuants,
  movimientosDesde,
  productosPorId,
  reservasSinExistencia,
  transferenciasPendientes,
  ubicacionesAlcance,
  type ProductoOdoo,
} from "@/lib/inventario-fisico/odoo";

/**
 * Chequeo previo al corte: lo que en Odoo o en el panel haría que el conteo
 * no se pueda comparar con la foto. `bloquea` no deja cortar; `aviso` deja,
 * pero quien corta confirma que lo revisó (queda guardado en la jornada).
 *
 * En una jornada de práctica lo de Odoo y el panel solo avisa; lo
 * estructural (registro y grupos) bloquea siempre: sin eso no hay quién
 * cuente.
 */

export type ResultadoChequeo = {
  items: ItemChequeo[];
  bloqueos: number;
  avisos: number;
  puedeCortar: boolean;
  revisado_at: string;
};

const MAX_LISTA = 60;

function lista(l: string[]): string[] | undefined {
  if (!l.length) return undefined;
  return l.length > MAX_LISTA ? [...l.slice(0, MAX_LISTA), `… y ${l.length - MAX_LISTA} más`] : l;
}

const fmt = (n: number) => n.toLocaleString("es-VE", { maximumFractionDigits: 2 });
const etiquetaProducto = (p: ProductoOdoo | undefined, id: number) =>
  p ? `${p.codigo ? `[${p.codigo}] ` : ""}${p.nombre}` : `Producto ${id}`;

/** Papel bond / resmas: se cuentan en bultos, hace falta la nota. */
const ES_PAPEL = /\b(papel|resmas?|bond)\b/i;

export async function chequeoPrevio(j: Jornada): Promise<ResultadoChequeo> {
  const items: ItemChequeo[] = [];
  const odoo = (nivel: NivelChequeo) => nivelSegunJornada(nivel, j.es_prueba);

  // ─── Estructura (bloquea siempre) ─────────────────────────────────────
  const [registro, unidades] = await Promise.all([estadoRegistro(j), listarUnidades(j.id)]);
  if (!registro.armados) {
    items.push({
      id: "grupos",
      titulo: "Grupos",
      nivel: "bloquea",
      detalle: "Todavía no están armados: termina el registro por QR y arma los grupos.",
    });
  } else {
    const sinAlmacenista = registro.grupos.filter((g) => !g.almacenista).map((g) => `Grupo ${g.numero}`);
    const sinContador = registro.grupos.filter((g) => !g.contadores.length).map((g) => `Grupo ${g.numero}`);
    items.push(
      sinContador.length
        ? {
            id: "grupos",
            titulo: "Grupos",
            nivel: "bloquea",
            detalle: "Estos grupos no tienen ningún contador (sacaron a alguien después de armarlos).",
            lista: sinContador,
          }
        : {
            id: "grupos",
            titulo: "Grupos",
            nivel: "ok",
            detalle: `${registro.grupos.length} grupo${registro.grupos.length === 1 ? "" : "s"}, ${registro.grupos.reduce((s, g) => s + g.contadores.length, 0)} contadores.`,
          },
    );
    if (sinAlmacenista.length) {
      items.push({
        id: "grupos_sin_almacenista",
        titulo: "Grupos sin almacenista",
        nivel: "aviso",
        detalle: "Estos grupos se quedaron sin almacenista que los guíe.",
        lista: sinAlmacenista,
      });
    }
    if (registro.sin_grupo) {
      items.push({
        id: "personas_sin_grupo",
        titulo: "Personas sin grupo",
        nivel: "aviso",
        detalle: `${registro.sin_grupo} persona${registro.sin_grupo === 1 ? " está" : "s están"} sin grupo: ponle${registro.sin_grupo === 1 ? "" : "s"} uno en «Grupos» o no podrá${registro.sin_grupo === 1 ? "" : "n"} contar.`,
      });
    }
  }

  // ─── Odoo ─────────────────────────────────────────────────────────────
  const sede = sedeDeJornada(j);
  const almacen = nombreAlmacen(j.company_id);
  const [ubicaciones, quants, fantasmas, aMedias, pendientes] = await Promise.all([
    ubicacionesAlcance(sede),
    leerQuants(sede),
    reservasSinExistencia(sede),
    ajustesAMedias(sede),
    transferenciasPendientes(sede),
  ]);
  const productos = new Map(
    (await productosPorId(sede, [...quants.map((q) => q.product_id), ...aMedias.map((q) => q.product_id)])).map((p) => [p.id, p]),
  );
  const nombreUbicacion = new Map(ubicaciones.map((u) => [u.id, u.nombre]));
  const p = (id: number) => etiquetaProducto(productos.get(id), id);

  // Mercancía fuera de Existencia (la Entrada): tiene que quedar vacía.
  // En Panamá (dic-2026) solo avisa: cortan con mercancía en la Entrada. La
  // foto lee la Entrada también (está en `raices`) y suma por producto, así
  // que lo que está ahí se compara con lo que se cuente.
  const entradaSoloAvisa = j.company_id === 7;
  const fuera = quants.filter((q) => q.location_id !== sede.existencia && q.cantidad > 0);
  if (fuera.length) {
    const porProducto = new Map<string, number>();
    for (const q of fuera) {
      const k = `${nombreUbicacion.get(q.location_id) ?? q.location_id} · ${p(q.product_id)}`;
      porProducto.set(k, (porProducto.get(k) ?? 0) + q.cantidad);
    }
    items.push({
      id: "entrada",
      titulo: "Mercancía en la Entrada",
      nivel: entradaSoloAvisa ? "aviso" : odoo("bloquea"),
      detalle: entradaSoloAvisa
        ? "Hay mercancía en Odoo en la Entrada (sin pasar a Existencia). Deja cortar: la foto la incluye y se compara con lo que se cuente, así que cuéntala donde esté. Lo que Odoo tiene en la Entrada y no está en el galpón saldrá como faltante."
        : "Hay mercancía en Odoo en la Entrada (sin pasar a Existencia). Antes del corte, pásala a Existencia en Odoo (o devuélvela si no está): así la foto y el galpón dicen lo mismo.",
      lista: lista([...porProducto].map(([k, v]) => `${k}: ${fmt(v)}`)),
    });
  } else {
    items.push({ id: "entrada", titulo: "Entrada vacía", nivel: "ok", detalle: "No hay mercancía sin ubicar en la Entrada." });
  }

  const negativos = quants.filter((q) => q.cantidad < 0);
  if (negativos.length) {
    items.push({
      id: "negativos",
      titulo: "Existencia negativa",
      nivel: odoo("aviso"),
      detalle: "Odoo tiene existencia en negativo: se salió algo que nunca entró. Conviene corregirlo antes.",
      lista: lista(negativos.map((q) => `${p(q.product_id)}${q.lote ? ` (${q.lote})` : ""}: ${fmt(q.cantidad)}`)),
    });
  }

  if (aMedias.length) {
    items.push({
      id: "ajustes_a_medias",
      titulo: "Conteos a medias en Odoo",
      nivel: odoo("aviso"),
      detalle:
        "En Odoo (Inventario › Ajustes físicos) hay cantidades contadas sin aplicar. Aplícalas o descártalas antes del corte para que no se mezclen con este inventario.",
      lista: lista(aMedias.map((q) => `${p(q.product_id)}${q.lote ? ` (${q.lote})` : ""}: contado ${fmt(q.contado)}`)),
    });
  }

  // Seriales: sin número, con cantidad distinta de 1 y repetidos.
  const conSerial = quants.filter((q) => productos.get(q.product_id)?.seguimiento === "serial" && q.cantidad > 0);
  const sinNumero = conSerial.filter((q) => !q.lot_id);
  if (sinNumero.length) {
    items.push({
      id: "seriales_sin_numero",
      titulo: "Equipos con serial sin número en Odoo",
      nivel: odoo("aviso"),
      detalle: "Odoo tiene unidades de productos con serial sin número de serie. Se cuentan igual por cantidad.",
      lista: lista(sinNumero.map((q) => `${p(q.product_id)}: ${fmt(q.cantidad)}`)),
    });
  }
  const serialRaro = conSerial.filter((q) => q.lot_id && q.cantidad !== 1);
  const grupos2 = new Map<string, number>();
  for (const q of conSerial) {
    if (!q.lote) continue;
    const k = `${q.product_id}|${normalizarSerial(q.lote)}`;
    grupos2.set(k, (grupos2.get(k) ?? 0) + q.cantidad);
  }
  const repetidos = [...grupos2].filter(([, v]) => v > 1);
  if (serialRaro.length || repetidos.length) {
    items.push({
      id: "seriales_raros",
      titulo: "Seriales repetidos o con cantidad distinta de 1",
      nivel: odoo("aviso"),
      detalle: "Un serial es una sola unidad. Estos salen más de una vez en Odoo (o con espacios/guiones que los hacen parecer distintos).",
      lista: lista([
        ...serialRaro.map((q) => `${p(q.product_id)} · ${q.lote}: ${fmt(q.cantidad)}`),
        ...repetidos.map(([k, v]) => `${p(Number(k.split("|")[0]))} · ${k.split("|")[1]}: ${fmt(v)} veces`),
      ]),
    });
  }

  if (fantasmas.length) {
    items.push({
      id: "reservas_fantasma",
      titulo: "Reservas sin existencia",
      nivel: "info",
      detalle: `Hay pedidos reservando unidades que Odoo no tiene en el ${almacen}. No cambian el conteo; se arreglan aparte.`,
      lista: lista(fantasmas.map((q) => `${p(q.product_id)}: reservado ${fmt(q.reservado)}`)),
    });
  }

  const conExistencia = [...new Set(quants.filter((q) => q.cantidad > 0).map((q) => q.product_id))];
  const archivados = conExistencia.filter((id) => productos.get(id) && !productos.get(id)!.activo);
  if (archivados.length) {
    items.push({
      id: "archivados",
      titulo: "Productos archivados con existencia",
      nivel: "info",
      detalle: "Están archivados en Odoo pero tienen existencia: el teléfono los muestra igual (marcados «archivado»).",
      lista: lista(archivados.map(p)),
    });
  }
  const otraUnidad = conExistencia.filter((id) => {
    const u = productos.get(id)?.unidad || "";
    return u && !/^unidad/i.test(u);
  });
  if (otraUnidad.length) {
    items.push({
      id: "otra_unidad",
      titulo: "Productos con otra unidad de medida",
      nivel: "info",
      detalle: "Se cuentan en la unidad de Odoo. Si hace falta, explica cómo en «Cómo se cuenta».",
      lista: lista(otraUnidad.map((id) => `${p(id)} — ${productos.get(id)?.unidad}`)),
    });
  }
  const conNota = new Set(unidades.map((u) => u.product_id));
  const papelSinNota = conExistencia.filter((id) => {
    const pr = productos.get(id);
    return pr && (ES_PAPEL.test(pr.nombre) || ES_PAPEL.test(pr.categoria)) && !conNota.has(id);
  });
  if (papelSinNota.length) {
    items.push({
      id: "papel_sin_nota",
      titulo: "Papel sin «cómo se cuenta»",
      nivel: "aviso",
      // Que 1 unidad de papel sea un bulto es la costumbre de Valencia (recepción); en las otras
      // sedes no se sabe: que lo confirmen antes de contar.
      detalle:
        j.company_id === 9
          ? "En Odoo el papel va por bulto (1 bulto = 10 resmas). Escribe la nota para que nadie cuente resmas u hojas."
          : "En Odoo estos productos dicen «Unidades», pero no dice si 1 unidad es un bulto, una resma o un paquete. Confírmalo con quien recibe el papel en la sede y escríbelo en la nota, para que nadie cuente distinto.",
      lista: lista(papelSinNota.map(p)),
    });
  }

  // Transferencias sin validar: no cambian la foto, pero lo que salga o entre
  // físicamente sin validarse en Odoo se cuenta mal.
  if (pendientes.length) {
    const listas = pendientes.filter((t) => t.estado === "assigned" && t.tipo === "outgoing");
    const entradas = pendientes.filter((t) => t.tipo === "incoming");
    items.push({
      id: "transferencias",
      titulo: "Transferencias sin validar en Odoo",
      nivel: "info",
      detalle:
        `${pendientes.length} transferencias del ${almacen} siguen sin validar (${listas.length} despachos listos, ${entradas.length} recepciones). ` +
        "Lo que ya salió físicamente tiene que estar validado antes del corte; lo que no salió no se mueve hasta terminar el conteo.",
      lista: lista(
        [...listas, ...entradas.filter((t) => t.estado === "assigned")].map(
          (t) => `${t.nombre} · ${t.tipo === "incoming" ? "recepción" : "despacho"} · ${t.origen ?? ""}`.trim(),
        ),
      ),
    });
  }

  const haceUnaHora = aFechaOdoo(new Date(Date.now() - 3600_000));
  const recientes = await movimientosDesde(sede, haceUnaHora, 30, new Set(ubicaciones.map((u) => u.id)));
  items.push(
    recientes.length
      ? {
          id: "movimientos",
          titulo: "Movimientos en la última hora",
          nivel: "info",
          detalle: `${recientes.length}${recientes.length === 30 ? " o más" : ""} movimientos tocaron el ${almacen} en la última hora. El corte pide 2 minutos sin movimientos.`,
          lista: recientes.map((m) => `${m.referencia || "—"} · ${m.producto ?? ""} · ${m.entra ? "+" : "−"}${fmt(m.cantidad)}`),
        }
      : { id: "movimientos", titulo: `${almacen} quieto`, nivel: "ok", detalle: "Ningún movimiento en la última hora." },
  );

  // ─── Panel ────────────────────────────────────────────────────────────
  try {
    const recepciones = await filas(
      db,
      `SELECT id, referencia, proveedor, contenedor, etapa, odoo_estado FROM recepcion_packing
        WHERE cids = ? AND (etapa = 'descargando'
           OR (etapa = 'cerrado' AND odoo_estado IN ('error', 'sin_oc', 'acumulado', 'cargando')))
        ORDER BY id`,
      [j.company_id],
    );
    if (recepciones.length) {
      items.push({
        id: "recepciones_panel",
        titulo: "Recepciones del panel sin cargar en Odoo",
        nivel: odoo("aviso"),
        detalle:
          "Esta mercancía ya está (o se está descargando) en el galpón y Odoo todavía no la tiene: el conteo saldría de más. Termina de cargarlas en Odoo o sepárala y no la cuentes.",
        lista: lista(
          recepciones.map(
            (r) =>
              `${r.referencia}${r.contenedor ? ` · ${r.contenedor}` : ""} · ${r.proveedor} · ${
                r.etapa === "descargando" ? "descargando" : `cerrada, Odoo: ${r.odoo_estado}`
              }`,
          ),
        ),
      });
    }
  } catch (e: any) {
    items.push({ id: "recepciones_panel", titulo: "Recepciones del panel", nivel: "info", detalle: `No se pudieron revisar: ${e?.message}` });
  }

  try {
    const egresos = await filas(
      db,
      `SELECT id, odoo_picking_id, odoo_picking_name, contraparte, etapa FROM seguridad_mercancia
        WHERE tipo = 'egreso' AND cids = ? AND etapa IS NOT NULL AND etapa NOT IN ('cerrado', 'por_calificar')
        ORDER BY id`,
      [j.company_id],
    );
    if (egresos.length) {
      const estados = await estadoPickings(sede, egresos.map((e) => Number(e.odoo_picking_id)).filter(Boolean));
      const enPorton = egresos.filter((e) => estados.get(Number(e.odoo_picking_id))?.estado === "done");
      items.push({
        id: "egresos_panel",
        titulo: "Despachos del panel en curso",
        nivel: odoo("aviso"),
        detalle:
          `${egresos.length} despachos están armándose o esperando en el portón. ` +
          (enPorton.length
            ? `${enPorton.length} ya están validados en Odoo (Odoo los dio por salidos): esos no se cuentan. `
            : "") +
          "Lo armado que no se validó en Odoo se cuenta, donde esté.",
        lista: lista(
          egresos.map((e) => {
            const enOdoo = estados.get(Number(e.odoo_picking_id));
            return `${e.odoo_picking_name || `Egreso ${e.id}`} · ${e.contraparte || ""} · ${e.etapa}${
              enOdoo?.estado === "done" ? " · validado en Odoo: no contar" : ""
            }`;
          }),
        ),
      });
    }
  } catch (e: any) {
    items.push({ id: "egresos_panel", titulo: "Despachos del panel", nivel: "info", detalle: `No se pudieron revisar: ${e?.message}` });
  }

  items.push({
    id: "congelamiento",
    titulo: j.es_prueba ? `Práctica: el ${almacen} sigue funcionando` : `Congelamiento del ${almacen}`,
    nivel: "info",
    detalle: j.es_prueba
      ? "Una práctica no congela nada ni cambia Odoo."
      : `Desde el corte y hasta terminar, el panel no carga en Odoo recepciones que entran al ${almacen}, no valida ni deja salir despachos del ${almacen} (tampoco «salió con novedades») y el Agente IA no cambia inventario de la sede. Se puede apagar con motivo. En Odoo directo no hay candado: que nadie mueva el ${almacen}.`,
  });

  return { items, ...resumenChequeo(items), revisado_at: new Date().toISOString() };
}
