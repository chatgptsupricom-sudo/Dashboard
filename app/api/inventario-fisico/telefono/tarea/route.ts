import { NextRequest, NextResponse } from "next/server";
import { idValido, requireTelefono, respuestaError } from "@/lib/inventario-fisico/acceso";
import { ErrorInventario } from "@/lib/inventario-fisico/datos";
import { entradasParaTelefono } from "@/lib/inventario-fisico/tareas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?id= → lo anotado en un producto que la persona tiene tomado (o terminó). */
export async function GET(request: NextRequest) {
  const { ctx, error } = await requireTelefono(request);
  if (error) return error;
  try {
    const id = idValido(request.nextUrl.searchParams.get("id"));
    if (!id) throw new ErrorInventario("Falta el producto");
    return NextResponse.json({ entradas: await entradasParaTelefono(ctx!, id) });
  } catch (e) {
    return respuestaError(e, "GET tarea");
  }
}
