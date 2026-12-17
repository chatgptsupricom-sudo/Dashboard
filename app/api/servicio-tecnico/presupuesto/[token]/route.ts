import { aplicarLimites } from "@/lib/servicio-tecnico/limites";
import {
  ErrorPresupuesto,
  casoPorToken,
  presupuestoPublico,
  presupuestosDelCaso,
  responderPresupuesto,
} from "@/lib/rma/presupuesto/datos";
import { avisarRespuestaRma } from "@/lib/rma/presupuesto/correo";
import { validarRespuesta } from "@/lib/rma/presupuesto/tipos";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET/POST /api/servicio-tecnico/presupuesto/[token]
 *
 * Portal público, sin sesión: el cliente ve el presupuesto previo de su caso
 * en su enlace de seguimiento y lo acepta o lo rechaza (lib/rma/presupuesto).
 * Autentica por tracking_token, como ticket/[token] y entrega/[token]. Solo se
 * ve el último presupuesto enviado o respondido; sin datos internos.
 *
 *   GET  → { presupuesto | null }
 *   POST {id, respuesta: "aceptar"|"rechazar", nombre, motivo?}
 */
const NO_ENCONTRADO = "No encontramos ese reporte";
const tokenValido = (t: string) => !!t && t.length >= 16 && t.length <= 64;

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const bloqueo = aplicarLimites(request, "presupuesto-token", [{ max: 20, ventanaSegundos: 60 }]);
  if (bloqueo) return bloqueo;
  const { token } = await params;
  if (!tokenValido(token)) return NextResponse.json({ error: NO_ENCONTRADO }, { status: 404 });
  try {
    const caso = await casoPorToken(token);
    if (!caso) return NextResponse.json({ error: NO_ENCONTRADO }, { status: 404 });
    return NextResponse.json({ success: true, presupuesto: await presupuestoPublico(caso.id) });
  } catch (e: any) {
    console.error("[presupuesto-token] GET:", e?.message);
    return NextResponse.json({ error: NO_ENCONTRADO }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  // Escribe: más estricto que el GET. Un cliente responde una vez.
  const bloqueo = aplicarLimites(request, "presupuesto-responder", [{ max: 10, ventanaSegundos: 3600 }]);
  if (bloqueo) return bloqueo;
  const { token } = await params;
  if (!tokenValido(token)) return NextResponse.json({ error: NO_ENCONTRADO }, { status: 404 });
  const b = await request.json().catch(() => null);
  if (!b) return NextResponse.json({ error: "Petición inválida" }, { status: 400 });
  const v = validarRespuesta(b);
  if ("error" in v && v.error) return NextResponse.json({ error: v.error }, { status: 400 });
  const r = v as Exclude<typeof v, { error: string }>;
  try {
    const caso = await casoPorToken(token);
    if (!caso) return NextResponse.json({ error: NO_ENCONTRADO }, { status: 404 });
    const vigente = await presupuestoPublico(caso.id);
    if (!vigente || vigente.id !== Number(b.id)) {
      return NextResponse.json({ error: "Este presupuesto ya no está vigente. Recarga la página." }, { status: 409 });
    }
    if (vigente.estado !== "enviado") {
      // Ya respondió (doble clic o el enlace abierto en dos lugares): se devuelve lo que hay.
      return NextResponse.json({ success: true, yaRespondido: true, presupuesto: vigente });
    }
    await responderPresupuesto(caso.id, vigente.id, { ...r, via: "enlace" });
    const guardado = (await presupuestosDelCaso(caso.id)).find((p) => p.id === vigente.id);
    if (guardado) {
      avisarRespuestaRma(caso.id, guardado).catch((e) => console.error(`[rma/presupuesto] aviso a RMA, caso ${caso.case_number}:`, e?.message));
    }
    return NextResponse.json({ success: true, presupuesto: await presupuestoPublico(caso.id) });
  } catch (e: any) {
    if (e instanceof ErrorPresupuesto) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[presupuesto-token] POST:", e?.message);
    return NextResponse.json({ error: "No pudimos guardar tu respuesta. Intenta de nuevo." }, { status: 500 });
  }
}
