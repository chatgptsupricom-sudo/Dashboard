import { query } from "@/lib/db";
import {
  insertarContenedores,
  insertarItems,
  validarCabeceraEItems,
} from "@/lib/recepcion/validacion";
import { emitirRecepcion, errorSucursalPackingList, puedeComo, requireRecepcion } from "@/lib/recepcion/servidor";
import { asegurarColumnasOdoo } from "@/lib/recepcion/columnasOdoo";
import { guardarReparto } from "@/lib/recepcion/conteo";
import { ErrorRecepcion, guardarOcElegida, packingListRepetido, validarOcYSkus } from "@/lib/recepcion/odoo";
import { avisarMaterialFaltante } from "@/lib/recepcion/avisoMaterial";
import { getPublicOrigin } from "@/lib/publicOrigin";
import { puedeRepartirse } from "@/lib/recepcion/repartoSedes";
import { cambiarActivo, resumenesReparto } from "@/lib/recepcion/repartoSedesDatos";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET  /api/recepcion         listado (Almacen: su sucursal; Compras: todas, o ?cids=)
 * POST /api/recepcion         Compras carga un packing list nuevo
 */

export async function GET(request: NextRequest) {
  try {
    const { sesion, error } = await requireRecepcion(request);
    if (error) return error;

    const sp = new URL(request.url).searchParams;
    const where: string[] = [];
    const params: any[] = [];

    // Almacen: siempre su sucursal. Compras/superadmin: todas, o la que pida.
    const cidsPedido = Number(sp.get("cids"));
    const cids = sesion!.cids ?? (Number.isFinite(cidsPedido) && cidsPedido > 0 ? cidsPedido : null);
    if (cids !== null) {
      where.push("r.cids = ?");
      params.push(cids);
    }

    let conOdoo = true;
    try {
      await asegurarColumnasOdoo();
    } catch {
      conOdoo = false;
    }
    // Los descartados (recibidos por fuera del panel) solo los ve el
    // SuperAdmin, en su pestana, para poder restaurarlos.
    if (conOdoo && sesion!.rol !== "superadmin") where.push("r.descartado_at IS NULL");
    const res = await query(
      `SELECT r.id, r.cids, r.proveedor, r.referencia, r.contenedor, r.oc_referencia,
              ${conOdoo ? "r.origen, r.odoo_estado, r.odoo_oc_nombre, r.odoo_purchase_order_id, r.purchase_order_id, r.descartado_at, r.descartado_por, r.descartado_motivo," : ""}
              r.fecha_estimada, r.etapa, r.resultado, r.precinto_coincide,
              r.creado_por, r.created_at, r.llegada_at, r.cerrado_at,
              (SELECT COUNT(*) FROM recepcion_packing_items i WHERE i.recepcion_id = r.id) AS total_items,
              (SELECT COUNT(*) FROM recepcion_packing_items i
                WHERE i.recepcion_id = r.id AND i.cantidad_recibida IS NOT NULL) AS items_contados,
              (SELECT COUNT(*) FROM recepcion_packing_contenedores c
                WHERE c.recepcion_id = r.id) AS contenedores_total,
              (SELECT COUNT(*) FROM recepcion_packing_contenedores c
                WHERE c.recepcion_id = r.id AND c.etapa <> 'por_llegar') AS contenedores_llegados,
              (SELECT GROUP_CONCAT(c.numero ORDER BY c.id SEPARATOR ', ')
                 FROM recepcion_packing_contenedores c WHERE c.recepcion_id = r.id) AS contenedores,
              -- Por que quedo "con novedades" (las mismas reglas del cierre, en
              -- app/api/recepcion/[id]/etapa): faltantes, sobrantes, cajas en
              -- mal estado y precintos que no coinciden.
              (SELECT COUNT(*) FROM recepcion_packing_items i
                WHERE i.recepcion_id = r.id AND i.cantidad_recibida < i.cantidad_esperada) AS renglones_faltantes,
              (SELECT COALESCE(SUM(i.cantidad_esperada - i.cantidad_recibida), 0) FROM recepcion_packing_items i
                WHERE i.recepcion_id = r.id AND i.cantidad_recibida < i.cantidad_esperada) AS unidades_faltantes,
              (SELECT COUNT(*) FROM recepcion_packing_items i
                WHERE i.recepcion_id = r.id AND i.cantidad_recibida > i.cantidad_esperada) AS renglones_sobrantes,
              (SELECT COALESCE(SUM(i.cantidad_recibida - i.cantidad_esperada), 0) FROM recepcion_packing_items i
                WHERE i.recepcion_id = r.id AND i.cantidad_recibida > i.cantidad_esperada) AS unidades_sobrantes,
              (SELECT COUNT(*) FROM recepcion_packing_items i
                WHERE i.recepcion_id = r.id AND i.golpeado = 1) AS renglones_golpeados,
              (SELECT COUNT(*) FROM recepcion_packing_contenedores c
                WHERE c.recepcion_id = r.id AND c.precinto_coincide = 0) AS precintos_distintos,
              -- Inicio del tiempo de recepcion: la primera foto del contenedor al llegar.
              (SELECT MIN(a.created_at) FROM recepcion_packing_archivos a
                WHERE a.recepcion_id = r.id AND a.tipo = 'foto_llegada') AS inicio_at
         FROM recepcion_packing r
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        -- Abiertos primero, por fecha estimada; los cerrados, el más reciente
        -- primero: antes iban del más viejo al más nuevo y, con el LIMIT, los
        -- últimos cerrados eran los que desaparecían de la lista.
        ORDER BY (r.etapa = 'cerrado') ASC,
                 IF(r.etapa = 'cerrado', NULL, COALESCE(r.fecha_estimada, DATE(r.created_at))) ASC,
                 r.cerrado_at DESC, r.id DESC
        LIMIT 200`,
      params,
    );
    // Reparto entre sedes (Valencia / Caracas) de cada packing list que se
    // reparte. Si falla, la lista sale igual, sin el reparto.
    const filas = res.rows as any[];
    let repartos = new Map<number, unknown>();
    try {
      repartos = await resumenesReparto(filas.map((f) => Number(f.id)));
    } catch (e: any) {
      console.warn("[recepcion] no se leyo el reparto entre sedes de la lista:", e?.message || e);
    }
    const recepciones = filas.map((f) => ({ ...f, reparto_sedes: repartos.get(Number(f.id)) ?? null }));
    return NextResponse.json({ success: true, recepciones });
  } catch (e: any) {
    console.error("Error listando recepciones:", e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { sesion, error } = await requireRecepcion(request);
    if (error) return error;
    if (!puedeComo(sesion!, "compras")) {
      return NextResponse.json(
        { error: "El packing list lo carga Compras" },
        { status: 403 },
      );
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Body invalido" }, { status: 400 });
    }

    const validado = validarCabeceraEItems(body);
    if ("error" in validado) {
      return NextResponse.json({ error: validado.error }, { status: 400 });
    }
    const { cab, items, contenedores } = validado;
    // Packing list solo en Valencia o Panama, segun la sede de quien lo carga.
    const errorSede = errorSucursalPackingList(sesion!, cab.cids);
    if (errorSede) return NextResponse.json({ error: errorSede }, { status: 400 });
    // El mismo packing list dos veces cargaria la misma mercancia dos veces en Odoo.
    const repetido = await packingListRepetido(cab.cids, cab.referencia);
    if (repetido) {
      return NextResponse.json(
        { error: `El packing list ${cab.referencia} ya esta cargado en esa sucursal (#${repetido})`, id: repetido },
        { status: 409 },
      );
    }
    // La OC de Odoo donde se carga lo contado al cerrar: obligatoria, y los
    // SKU del packing list tienen que ser los suyos (lib/recepcion/skuOc.ts).
    let oc;
    try {
      oc = await validarOcYSkus(cab.cids, body?.odoo_purchase_order_id, items);
    } catch (e: any) {
      if (e instanceof ErrorRecepcion) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }

    const res = await query(
      `INSERT INTO recepcion_packing
         (cids, proveedor, referencia, contenedor, precinto_esperado,
          purchase_order_id, oc_referencia, fecha_estimada, observaciones, creado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        cab.cids,
        cab.proveedor,
        cab.referencia,
        cab.contenedor,
        cab.precinto_esperado,
        cab.purchase_order_id,
        cab.oc_referencia,
        cab.fecha_estimada,
        cab.observaciones,
        sesion!.nombre,
      ],
    );
    const id = Number((res.rows as any)?.insertId);
    await insertarItems(id, items);
    await insertarContenedores(id, contenedores);
    // Lo que trae cada contenedor, si el packing list lo dice.
    await guardarReparto(id, items.map((i) => i.reparto));
    if (oc) await guardarOcElegida(id, oc, sesion!.nombre);

    emitirRecepcion({
      accion: "creado",
      id,
      cids: cab.cids,
      referencia: cab.referencia,
      proveedor: cab.proveedor,
    });
    // Productos sin imagen en Odoo o sin flyer: correo a los adminLeads.
    avisarMaterialFaltante(id, getPublicOrigin(request));

    // Reparto entre sedes: se calcula al final; si falla, el packing list
    // queda creado igual y se reintenta desde el detalle.
    let repartoSedesError: string | undefined;
    if (body?.repartir_sedes === true && puedeRepartirse(cab.cids, "packing_list")) {
      try {
        await cambiarActivo(
          id,
          true,
          { nombre: sesion!.nombre, email: sesion!.payload?.email ? String(sesion!.payload.email) : null },
          { motivo: "Al cargar el packing list" },
        );
      } catch (e: any) {
        repartoSedesError = String(e?.message || e);
        console.error(`[recepcion] no se calculo el reparto entre sedes de #${id}:`, repartoSedesError);
      }
    }

    return NextResponse.json(
      { success: true, id, ...(repartoSedesError ? { reparto_sedes_error: repartoSedesError } : {}) },
      { status: 201 },
    );
  } catch (e: any) {
    console.error("Error creando recepcion:", e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
