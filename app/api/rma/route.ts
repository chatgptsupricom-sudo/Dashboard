import { query } from "@/lib/db";
import { errorTopeFactura } from "@/lib/rma/topeFactura";
import { requireRoles } from "@/lib/auth/roles";
import { sedeRma } from "@/lib/rma/sedeSesion";
import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { crearProductos, hayTablaProductos } from "@/lib/rma/items";
import { estadoInicial } from "@/lib/rma/flujo";
import { filtroProcedencia, hayColumnaExterno, leerProcedencia } from "@/lib/rma/procedencia";

export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ["rma"]);
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search") || "";
    const status = searchParams.get("status") || "";
    const sede = sedeRma(auth.payload, searchParams.get("company_id"));
    if (sede.error) return sede.error;
    const companyId = sede.companyId;
    const origen = searchParams.get("origen") || "";
    // supricom = vendido por Supricom, externo = no comprado en Supricom.
    const procedencia = leerProcedencia(searchParams.get("procedencia"));
    const page = parseInt(searchParams.get("page") || "1", 10);
    const limit = parseInt(searchParams.get("limit") || "20", 10);
    const offset = (page - 1) * limit;

    let where = "WHERE 1=1";
    const params: any[] = [];
    // Envíos con varios productos (issue #331): la búsqueda mira también los
    // productos que no son el primero, y la lista dice cuántos trae.
    const conProductos = await hayTablaProductos();

    if (search) {
      const s = `%${search}%`;
      where += " AND (c.case_number LIKE ? OR c.client_name LIKE ? OR c.product_code LIKE ? OR c.hardware LIKE ? OR c.brand LIKE ? OR c.model LIKE ? OR c.serial_quantity LIKE ?";
      params.push(s, s, s, s, s, s, s);
      if (conProductos) {
        where += ` OR EXISTS (SELECT 1 FROM rma_case_items i WHERE i.case_id = c.id
                    AND (i.product_code LIKE ? OR i.hardware LIKE ? OR i.brand LIKE ? OR i.model LIKE ? OR i.serial LIKE ?))`;
        params.push(s, s, s, s, s);
      }
      where += ")";
    }

    if (status) {
      where += " AND c.status = ?";
      params.push(status);
    }

    if (companyId) {
      where += " AND c.company_id = ?";
      params.push(companyId);
    }

    if (origen) {
      where += " AND c.origen = ?";
      params.push(origen);
    }

    where += filtroProcedencia(procedencia, await hayColumnaExterno(), "c");

    // Grupos de las tarjetas del Dashboard de RMA (app/api/rma/stats).
    const grupo = searchParams.get("grupo") || "";
    if (grupo === "pendientes") {
      // En el taller sin resolver; "por llegar" todavía no entró.
      where += " AND c.status IN ('recibido','en_diagnostico','en_reparacion','reingresado','nc_revision')";
    } else if (grupo === "diagnostico") {
      // "Recibido" (casos de antes) y "reingresado" también esperan diagnóstico.
      where += " AND c.status IN ('en_diagnostico','recibido','reingresado')";
    } else if (grupo === "completados_mes") {
      where += ` AND c.status IN ('reparado','nota_credito','no_procesado') AND EXISTS (
                   SELECT 1 FROM rma_history h
                    WHERE h.case_id = c.id AND h.to_status = c.status
                      AND h.created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01'))`;
    }
    if (searchParams.get("mes") === "1") {
      where += " AND c.created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')";
    }

    const countResult = await query(`SELECT COUNT(*) as total FROM rma_cases c ${where}`, params);
    const total = countResult.rows[0]?.total || 0;

    const casesResult = await query(
      `SELECT c.*${conProductos ? ", (SELECT COUNT(*) FROM rma_case_items i WHERE i.case_id = c.id) AS productos_count" : ""}
         FROM rma_cases c ${where} ORDER BY c.created_at DESC LIMIT ${limit} OFFSET ${offset}`,
      params
    );

    return NextResponse.json({
      success: true,
      cases: casesResult.rows,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error: any) {
    console.error("Error fetching RMA cases:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, ["rma"]);
  if (auth.error) return auth.error;

  try {
    const body = await request.json();
    const {
      product_code,
      hardware,
      brand,
      model,
      invoice_number,
      client_name,
      client_phone,
      serial_quantity,
      reported_fault,
      company_id,
      notes,
      // Opcional: crear el caso con origen='portal' (con su propio
      // tracking_token) en vez del default interno. Sirve para armar
      // casos sinteticos de prueba del flujo publico de entrega
      // (issue #121) sin depender de un ticket real creado por un
      // cliente real -- nunca se toca account.move ni res.partner de
      // Odoo con esto, todo el caso es freeform.
      origen,
    } = body;
    const origenFinal = origen === "portal" ? "portal" : undefined;
    const trackingToken = origenFinal === "portal" ? randomBytes(32).toString("hex") : null;

    // Quién crea el caso sale de la sesión, no de lo que mande la pantalla
    // (el historial es la constancia de quién hizo cada cosa).
    const created_by = String(auth.payload?.name || auth.payload?.email || body.created_by || "").trim();

    if (!client_name || !reported_fault || !created_by) {
      return NextResponse.json(
        { error: "Faltan campos obligatorios: client_name, reported_fault, created_by" },
        { status: 400 }
      );
    }

    // La sede del caso es la del usuario (su cids): el formulario de /rma/nuevo
    // no la manda y la columna no acepta null. Solo el SuperAdmin, que no tiene
    // sede, la puede indicar en el body.
    const rol = String(auth.payload?.role || "").toLowerCase().trim();
    const cidsUsuario = Number(auth.payload?.cids);
    const sedeCaso =
      rol !== "superadmin" && Number.isFinite(cidsUsuario) && cidsUsuario > 0
        ? cidsUsuario
        : Number(company_id) || null;
    if (!sedeCaso) {
      return NextResponse.json(
        {
          error:
            rol === "superadmin"
              ? "Elige la sede del caso arriba (Valencia, Caracas o Panamá) antes de crearlo"
              : "No se pudo determinar la sede del caso: el usuario no tiene sede asignada",
        },
        { status: 400 }
      );
    }

    // Sin serial no se abren más casos que unidades facturadas (ticket #15).
    const tope = await errorTopeFactura({
      factura: invoice_number,
      sede: sedeCaso,
      codigo: product_code,
      productoId: body.odoo_product_id,
      serial: serial_quantity,
    });
    if (tope) return NextResponse.json({ error: tope }, { status: 409 });

    // Generate sequential case number
    const lastCase = await query(
      `SELECT case_number FROM rma_cases ORDER BY id DESC LIMIT 1`
    );

    let nextNum = 1;
    if (lastCase.rows.length > 0) {
      const lastNum = parseInt(lastCase.rows[0].case_number, 10);
      if (!isNaN(lastNum)) {
        nextNum = lastNum + 1;
      }
    }
    const case_number = String(nextNum).padStart(4, "0");

    // RMA abre el caso con el equipo en la mano: entra directo a diagnóstico.
    // El de prueba del portal (origen 'portal') espera el equipo como uno real.
    const estado = await estadoInicial(origenFinal !== "portal");

    const columnasOrigen = origenFinal ? ", origen, tracking_token" : "";
    const placeholdersOrigen = origenFinal ? ", ?, ?" : "";
    const valoresOrigen = origenFinal ? [origenFinal, trackingToken] : [];

    const result = await query(
      `INSERT INTO rma_cases (case_number, product_code, hardware, brand, model, invoice_number, client_name, client_phone, serial_quantity, reported_fault, status, notes, company_id, created_by${columnasOrigen})
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${placeholdersOrigen})`,
      [
        case_number,
        product_code || null,
        hardware || null,
        brand || null,
        model || null,
        invoice_number || null,
        client_name,
        client_phone || null,
        serial_quantity || null,
        reported_fault,
        estado,
        notes || null,
        sedeCaso,
        created_by,
        ...valoresOrigen,
      ]
    );

    const caseId = (result.rows as any).insertId;

    await query(
      `INSERT INTO rma_history (case_id, from_status, to_status, changed_by, notes)
       VALUES (?, NULL, ?, ?, 'Caso creado')`,
      [caseId, estado, created_by]
    );

    // El producto del envío (issue #331): el caso interno trae uno solo.
    await crearProductos(caseId, [
      {
        product_code: product_code || null,
        hardware: hardware || null,
        brand: brand || null,
        model: model || null,
        serial: serial_quantity || null,
        reported_fault,
      },
    ], undefined, estado);

    return NextResponse.json({ success: true, id: caseId, case_number, tracking_token: trackingToken }, { status: 201 });
  } catch (error: any) {
    console.error("Error creating RMA case:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
