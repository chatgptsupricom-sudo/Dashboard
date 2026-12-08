import { NextRequest, NextResponse } from "next/server";
import { requireTelefono, respuestaError } from "@/lib/inventario-fisico/acceso";
import { sincronizar } from "@/lib/inventario-fisico/tareas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST {ops: [...]} → lo que el teléfono tenía en cola (entradas y anulaciones), en orden. */
export async function POST(request: NextRequest) {
  const { ctx, error } = await requireTelefono(request);
  if (error) return error;
  try {
    const body = await request.json().catch(() => ({}));
    return NextResponse.json({ resultados: await sincronizar(ctx!, body?.ops) });
  } catch (e) {
    return respuestaError(e, "POST sync");
  }
}
