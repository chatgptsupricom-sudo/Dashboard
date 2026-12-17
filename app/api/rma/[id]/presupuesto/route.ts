import { query } from "@/lib/db";
import { requireRoles } from "@/lib/auth/roles";
import { casoDeOtraSede } from "@/lib/rma/sedeSesion";
import {
  ErrorPresupuesto,
  anularPresupuesto,
  enviarPresupuesto,
  guardarBorrador,
  itemsDelCaso,
  listarTabulador,
  presupuestosDelCaso,
  responderPresupuesto,
} from "@/lib/rma/presupuesto/datos";
import { avisarPresupuestoCliente } from "@/lib/rma/presupuesto/correo";
import { validarLineas, validarRespuesta, MAX_NOTA } from "@/lib/rma/presupuesto/tipos";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Presupuesto previo de un caso de RMA (lib/rma/presupuesto).
 *
 *   GET   → { presupuestos, tabulador (activos de la sede del caso), productos, enlace, conCosto }
 *   POST {accion}:
 *     guardar   {id?, lineas, cobra_diagnostico, nota_cliente}   crea o reescribe el borrador
 *     enviar    {id}                                            borrador → enviado (+ correo al cliente)
 *     responder {id, respuesta, nombre, motivo?}                RMA anota lo que dijo el cliente
 *     anular    {id, motivo}
 */
async function datosCaso(caseId: number) {
  const r = await query(`SELECT * FROM rma_cases WHERE id = ? LIMIT 1`, [caseId]);
  return (r.rows as any[])[0] || null;
}

export async function GET(request: NextRequest, { params }: Ctx) {
  const auth = await requireRoles(request, ["rma"]);
  if (auth.error) return auth.error;
  const caseId = parseInt((await params).id, 10);
  const otra = await casoDeOtraSede(auth.payload, caseId);
  if (otra) return otra;
  try {
    const caso = await datosCaso(caseId);
    if (!caso) return NextResponse.json({ error: "Caso no encontrado" }, { status: 404 });
    const [presupuestos, tabulador, productos] = await Promise.all([
      presupuestosDelCaso(caseId),
      caso.company_id ? listarTabulador(Number(caso.company_id), true) : Promise.resolve([]),
      query(`SELECT id, model, hardware, serial FROM rma_case_items WHERE case_id = ? ORDER BY id`, [caseId])
        .then((r) => (r.rows as any[]).map((x) => ({ id: x.id, nombre: x.model || x.hardware || "Producto", serial: x.serial || null })))
        .catch(() => []),
    ]);
    return NextResponse.json({
      success: true,
      presupuestos,
      tabulador,
      productos,
      // Con enlace de seguimiento el cliente responde solo; si no, lo anota RMA.
      enlace: caso.origen === "portal" && !!caso.tracking_token,
      conCosto: Number(caso.servicio_con_costo) === 1,
    });
  } catch (e: any) {
    console.error("GET /api/rma/[id]/presupuesto:", e?.message);
    return NextResponse.json({ error: "No se pudo leer el presupuesto" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const auth = await requireRoles(request, ["rma"]);
  if (auth.error) return auth.error;
  const caseId = parseInt((await params).id, 10);
  const otra = await casoDeOtraSede(auth.payload, caseId);
  if (otra) return otra;
  const b = await request.json().catch(() => ({}));
  const usuario = auth.payload?.name || auth.payload?.email || "RMA";
  const id = Number.isInteger(b?.id) && b.id > 0 ? (b.id as number) : null;

  try {
    const caso = await datosCaso(caseId);
    if (!caso) return NextResponse.json({ error: "Caso no encontrado" }, { status: 404 });
    if (caso.despachado_at) {
      return NextResponse.json({ error: "El equipo ya salió: no se le puede hacer presupuesto." }, { status: 409 });
    }

    switch (b?.accion) {
      case "guardar": {
        const v = validarLineas(b.lineas, await itemsDelCaso(caseId));
        if (v.error) return NextResponse.json({ error: v.error }, { status: 400 });
        const nota = String(b.nota_cliente ?? "").trim().slice(0, MAX_NOTA) || null;
        const nuevo = await guardarBorrador(caseId, { id, lineas: v.lineas!, cobra_diagnostico: !!b.cobra_diagnostico, nota_cliente: nota }, usuario);
        return NextResponse.json({ success: true, id: nuevo });
      }
      case "enviar": {
        if (!id) return NextResponse.json({ error: "Falta el presupuesto" }, { status: 400 });
        await enviarPresupuesto(caseId, id, usuario);
        // El correo no frena el envío: si falla, el cliente igual lo ve en su enlace.
        const correo = await avisarPresupuestoCliente(caseId, "enviado").catch((e) => {
          console.error(`[rma/presupuesto] correo del caso ${caseId}:`, e?.message);
          return false;
        });
        return NextResponse.json({ success: true, correo });
      }
      case "responder": {
        if (!id) return NextResponse.json({ error: "Falta el presupuesto" }, { status: 400 });
        const v = validarRespuesta(b);
        if ("error" in v && v.error) return NextResponse.json({ error: v.error }, { status: 400 });
        const r = v as Exclude<typeof v, { error: string }>;
        await responderPresupuesto(caseId, id, { ...r, via: "rma", registradoPor: usuario });
        return NextResponse.json({ success: true });
      }
      case "anular": {
        if (!id) return NextResponse.json({ error: "Falta el presupuesto" }, { status: 400 });
        const motivo = String(b.motivo ?? "").trim();
        if (motivo.length < 5) return NextResponse.json({ error: "Escribe por qué lo anulas." }, { status: 400 });
        await anularPresupuesto(caseId, id, motivo, usuario);
        return NextResponse.json({ success: true });
      }
      default:
        return NextResponse.json({ error: "Acción inválida" }, { status: 400 });
    }
  } catch (e: any) {
    if (e instanceof ErrorPresupuesto) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("POST /api/rma/[id]/presupuesto:", e?.message);
    return NextResponse.json({ error: "No se pudo guardar el presupuesto" }, { status: 500 });
  }
}
