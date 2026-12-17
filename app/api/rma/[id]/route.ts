import { query } from "@/lib/db";
import { requireRoles } from "@/lib/auth/roles";
import { casoDeOtraSede } from "@/lib/rma/sedeSesion";
import { NextRequest, NextResponse } from "next/server";
import { enviarCorreoReparado } from "@/lib/rma/emailReparado";
import { getPublicOrigin } from "@/lib/publicOrigin";
import {
  espejarEnProductoUnico,
  hayTablaProductos,
  leerProductos,
  limpiarDespachoProductos,
  marcarProductosDespachados,
  sincronizarEnvio,
} from "@/lib/rma/items";
import { enviarCorreoActualizacion } from "@/lib/rma/emailActualizacion";
import { errorEstadoNotaCredito } from "@/lib/rma/notaCredito";
import { errorNotaEnCurso } from "@/lib/notas-credito/rma";
import { errorEstadoFlujo } from "@/lib/rma/flujo";
import { estadoPresupuestoDelCaso } from "@/lib/rma/presupuesto/datos";
import { errorEstadoPorPresupuesto } from "@/lib/rma/presupuesto/tipos";
import { asegurarColumnaCedula } from "@/lib/seguridad/columnaCedula";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRoles(request, ["rma"]);
  if (auth.error) return auth.error;

  try {
    const { id } = await params;
    const otraSede = await casoDeOtraSede(auth.payload, id);
    if (otraSede) return otraSede;

    const caseResult = await query(
      `SELECT * FROM rma_cases WHERE id = ? OR case_number = ?`,
      [id, id]
    );

    if (caseResult.rows.length === 0) {
      return NextResponse.json({ error: "Caso no encontrado" }, { status: 404 });
    }

    const caseData = caseResult.rows[0];

    const historyResult = await query(
      `SELECT * FROM rma_history WHERE case_id = ? ORDER BY created_at ASC`,
      [caseData.id]
    );

    let adjuntos: any[] = [];
    try {
      // Idempotente -- si ya existe, el error se traga (mismo patron que
      // el resto del modulo). Sin esto, un `SELECT ... tipo` contra una
      // base que todavia no tiene la columna (nadie subio una guia
      // todavia) tira TODOS los adjuntos del caso al catch de abajo, no
      // solo los de tipo guia -- se perderian tambien las fotos del
      // reporte original.
      await query(`ALTER TABLE rma_ticket_adjuntos ADD COLUMN tipo VARCHAR(30) DEFAULT 'reporte'`).catch((e: any) => {
        if (!e.message?.includes("Duplicate") && !e.message?.includes("exists")) throw e;
      });

      // item_id (de qué producto es la foto) llega con la misma migración que
      // rma_case_items: sin ella, la columna no existe.
      const conProducto = await hayTablaProductos();
      const adjuntosResult = await query(
        `SELECT id, filename, mime, size, created_at, tracking_token, tipo${conProducto ? ", item_id" : ""}
         FROM rma_ticket_adjuntos
         WHERE ticket_id = ?
         ORDER BY created_at ASC`,
        [caseData.id]
      );
      adjuntos = adjuntosResult.rows.map((row: any) => ({
        id: row.id,
        filename: row.filename,
        mime: row.mime,
        size: row.size,
        created_at: row.created_at,
        // Casos viejos no tienen la columna `tipo` poblada -- se asume
        // "reporte" (foto que el cliente subio al reportar la falla), que
        // es lo unico que existia antes de que hubiera guias de agencia.
        tipo: row.tipo || "reporte",
        item_id: row.item_id ?? null,
        url: row.tracking_token
          ? `/api/servicio-tecnico/ticket/adjuntos/${row.tracking_token}/${row.id}`
          : null,
      }));
    } catch (adjErr: any) {
      console.warn("rma_ticket_adjuntos no disponible:", adjErr?.message);
      adjuntos = [];
    }

    // Productos del envío (issue #331). Aditivo: el panel todavía lee los
    // campos del caso; [] si no se corrió la migración.
    let items: any[] = [];
    try {
      items = await leerProductos(caseData.id);
    } catch (e: any) {
      console.warn("rma_case_items no disponible:", e?.message);
    }

    // Actas de recepción y entrega del caso. En una sede sin Seguridad
    // (lib/rma/sedesSeguridad.ts) las registra RMA desde esta pantalla.
    let actas: { ingresos: any[]; despachos: any[] } = { ingresos: [], despachos: [] };
    try {
      await asegurarColumnaCedula();
      const [ing, des] = await Promise.all([
        query(
          `SELECT id, nd_numero, fecha_entrega, recibido_rma_nombre, created_at
             FROM seguridad_ingresos WHERE rma_case_id = ? ORDER BY id`,
          [caseData.id],
        ),
        query(
          `SELECT id, nd_numero, fecha_despacho, cliente_retira, cedula_retira, almacenista_nombre, created_at
             FROM seguridad_despachos WHERE rma_case_id = ? ORDER BY id`,
          [caseData.id],
        ),
      ]);
      actas = { ingresos: ing.rows as any[], despachos: des.rows as any[] };
    } catch (e: any) {
      console.warn("actas de Seguridad no disponibles:", e?.message);
    }

    return NextResponse.json({
      success: true,
      case: caseData,
      history: historyResult.rows,
      adjuntos,
      items,
      actas,
    });
  } catch (error: any) {
    console.error("Error fetching RMA case:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRoles(request, ["rma"]);
  if (auth.error) return auth.error;

  try {
    const { id } = await params;
    const otraSede = await casoDeOtraSede(auth.payload, id);
    if (otraSede) return otraSede;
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
      status,
      diagnosis,
      notes,
      company_id,
      change_notes,
    } = body;
    // El autor del historial sale de la sesión: antes la pantalla mandaba el
    // texto fijo "Usuario Actual" y eso quedaba como autor del cambio.
    const changedBy = String(auth.payload?.name || auth.payload?.email || "Sistema");

    const existing = await query(
      `SELECT id, status, case_number, origen, company_id, odoo_partner_id,
              tracking_token, model, hardware, client_name, diagnosis, notes
       FROM rma_cases WHERE id = ?`,
      [id],
    );
    if (existing.rows.length === 0) {
      return NextResponse.json({ error: "Caso no encontrado" }, { status: 404 });
    }

    const casoActual = existing.rows[0];
    const oldStatus = casoActual.status;

    // Marcar que el cliente ya se llevo el equipo (issue #122). Mismo campo
    // que ya usa app/api/seguridad/despacho/route.ts para los despachos
    // formales de Seguridad -- `despachado_at` es independiente de `status`
    // (un caso reparado, con nota de credito, o no procesado igual se
    // "entrega"), asi que esto NO toca status. `IS NULL` evita que un
    // segundo click mueva la fecha de la primera entrega. Peticion
    // aparte de la edicion general de campos: no se mezcla con `updates`.
    if (body.marcar_entregado === true && Array.isArray(body.item_ids)) {
      // Devolución parcial (issue #331): salen solo esos productos. El caso
      // queda entregado cuando sale el último.
      const ids = body.item_ids.map((x: unknown) => parseInt(String(x), 10)).filter((n: number) => n > 0);
      if (!ids.length) {
        return NextResponse.json({ error: "Elige qué productos se entregan" }, { status: 400 });
      }
      await marcarProductosDespachados(casoActual.id, undefined, ids);
      await sincronizarEnvio(casoActual.id, {
        changedBy,
        origenPeticion: getPublicOrigin(request),
      });
      return NextResponse.json({ success: true });
    }

    if (body.marcar_entregado === true) {
      await query(
        `UPDATE rma_cases SET despachado_at = CURDATE() WHERE id = ? AND despachado_at IS NULL`,
        [id],
      );
      await marcarProductosDespachados(casoActual.id);
      return NextResponse.json({ success: true });
    }

    // Correccion manual: deshace una eleccion de entrega y/o una entrega
    // marcada por error (ej. un caso de prueba real que se toco sin
    // querer). Tambien limpia client_email -- se popula solo al enviar el
    // correo de "reparado" (issue #119), asi que si se llego hasta aca fue
    // por el mismo error. No hay botón para esto en la UI a proposito --
    // es un escape hatch para casos excepcionales, no un flujo normal.
    // Requiere el mismo rol "rma" que el resto de este endpoint.
    if (body.reset_entrega === true) {
      await query(
        `UPDATE rma_cases SET
           despachado_at = NULL,
           entrega_metodo = NULL,
           entrega_ciudad = NULL,
           entrega_ruta_id = NULL,
           entrega_agencia = NULL,
           entrega_datos = NULL,
           entrega_elegida_at = NULL,
           client_email = NULL
         WHERE id = ?`,
        [id],
      );
      await limpiarDespachoProductos(casoActual.id);
      return NextResponse.json({ success: true });
    }

    // La nota de crédito no se pone a mano (lib/rma/notaCredito.ts), y
    // mientras el flujo la decide (lib/notas-credito) el estado no se toca.
    const errorNota =
      errorEstadoNotaCredito(oldStatus, status) ||
      (status && status !== oldStatus ? await errorNotaEnCurso(casoActual.id, null, oldStatus) : null);
    if (errorNota) return NextResponse.json({ error: errorNota }, { status: 400 });
    const errorFlujo = await errorEstadoFlujo(status);
    if (errorFlujo) return NextResponse.json({ error: errorFlujo }, { status: 400 });
    // Con un presupuesto previo abierto o rechazado, el equipo no pasa a reparación.
    if (status && status !== oldStatus) {
      const errorPresupuesto = errorEstadoPorPresupuesto(await estadoPresupuestoDelCaso(casoActual.id), status);
      if (errorPresupuesto) return NextResponse.json({ error: errorPresupuesto }, { status: 400 });
    }

    // Con varios productos, cada uno tiene su estado y el del caso se calcula
    // (PUT /api/rma/[id]/items/[itemId]). Cambiarlo acá lo dejaría
    // contradiciendo a sus productos.
    if (status && status !== oldStatus) {
      const productos = await leerProductos(casoActual.id);
      if (productos.length > 1) {
        return NextResponse.json(
          { error: "Este envío tiene varios productos: cambia el estado de cada uno." },
          { status: 400 },
        );
      }
    }

    const updates: string[] = [];
    const values: any[] = [];

    if (product_code !== undefined) { updates.push("product_code = ?"); values.push(product_code); }
    if (hardware !== undefined) { updates.push("hardware = ?"); values.push(hardware); }
    if (brand !== undefined) { updates.push("brand = ?"); values.push(brand); }
    if (model !== undefined) { updates.push("model = ?"); values.push(model); }
    if (invoice_number !== undefined) { updates.push("invoice_number = ?"); values.push(invoice_number); }
    if (client_name !== undefined) { updates.push("client_name = ?"); values.push(client_name); }
    if (client_phone !== undefined) { updates.push("client_phone = ?"); values.push(client_phone); }
    if (serial_quantity !== undefined) { updates.push("serial_quantity = ?"); values.push(serial_quantity); }
    if (reported_fault !== undefined) { updates.push("reported_fault = ?"); values.push(reported_fault); }
    if (diagnosis !== undefined) { updates.push("diagnosis = ?"); values.push(diagnosis); }
    if (notes !== undefined) { updates.push("notes = ?"); values.push(notes); }
    // Solo el SuperAdmin pasa un caso a otra sede.
    const esSuperAdmin = String(auth.payload?.role || "").toLowerCase().trim() === "superadmin";
    if (company_id !== undefined && esSuperAdmin) { updates.push("company_id = ?"); values.push(company_id); }

    if (status && status !== oldStatus) {
      updates.push("status = ?");
      values.push(status);

      await query(
        `INSERT INTO rma_history (case_id, from_status, to_status, changed_by, notes)
         VALUES (?, ?, ?, ?, ?)`,
        [id, oldStatus, status, changedBy, change_notes || null]
      );
    }

    if (updates.length === 0) {
      return NextResponse.json({ error: "No hay campos para actualizar" }, { status: 400 });
    }

    values.push(id);
    await query(`UPDATE rma_cases SET ${updates.join(", ")} WHERE id = ?`, values);

    // Con un solo producto en el envío, el caso y el producto son lo mismo:
    // lo editado se copia al producto (issue #331).
    await espejarEnProductoUnico(casoActual.id, {
      product_code,
      hardware,
      brand,
      model,
      serial_quantity,
      reported_fault,
      status: status && status !== oldStatus ? status : undefined,
      diagnosis,
      notes,
    });

    // Aviso al cliente de "tu equipo esta reparado" (issue #119). Solo en
    // la TRANSICION hacia reparado -- si el caso ya estaba reparado (ej. se
    // edito otro campo sin tocar el estado), no se reenvia. Fire-and-forget:
    // el estado ya quedo guardado arriba, un fallo aca no debe tumbar esta
    // respuesta.
    if (status === "reparado" && oldStatus !== "reparado") {
      enviarCorreoReparado(
        {
          id: casoActual.id,
          case_number: casoActual.case_number,
          origen: casoActual.origen,
          company_id: casoActual.company_id,
          odoo_partner_id: casoActual.odoo_partner_id,
          tracking_token: casoActual.tracking_token,
          model: model !== undefined ? model : casoActual.model,
          hardware: hardware !== undefined ? hardware : casoActual.hardware,
          client_name: client_name !== undefined ? client_name : casoActual.client_name,
        },
        getPublicOrigin(request),
      );
    } else {
      // Cualquier otro avance (cambio de estado, o diagnóstico/notas nuevos):
      // aviso al cliente de cómo va su servicio técnico. Reparado ya tiene su
      // propio correo, arriba.
      const cambiaEstado = !!status && status !== oldStatus;
      const cambiaInfo = ([["diagnosis", diagnosis], ["notes", notes]] as const).some(
        ([c, v]) => v !== undefined && String(v ?? "").trim() !== "" && String(v ?? "").trim() !== String(casoActual[c] ?? "").trim(),
      );
      if (cambiaEstado || cambiaInfo) {
        enviarCorreoActualizacion(
          casoActual.id,
          {
            producto: (model !== undefined ? model : casoActual.model) || casoActual.hardware || "",
            estado_anterior: cambiaEstado ? oldStatus : null,
            estado_nuevo: cambiaEstado ? status : oldStatus,
            tipo: cambiaEstado ? "estado" : "informacion",
          },
          getPublicOrigin(request),
        );
      }
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("Error updating RMA case:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRoles(request, ["rma"]);
  if (auth.error) return auth.error;

  try {
    const { id } = await params;
    const otraSede = await casoDeOtraSede(auth.payload, id);
    if (otraSede) return otraSede;

    const existing = await query("SELECT id FROM rma_cases WHERE id = ?", [id]);
    if (existing.rows.length === 0) {
      return NextResponse.json({ error: "Caso no encontrado" }, { status: 404 });
    }

    await query("DELETE FROM rma_cases WHERE id = ?", [id]);

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("Error deleting RMA case:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
