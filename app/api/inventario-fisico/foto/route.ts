import { NextRequest, NextResponse } from "next/server";
import { idValido, jornadaDeSesion, requireSupervisor, requireTelefono, respuestaError } from "@/lib/inventario-fisico/acceso";
import { CABECERA_TELEFONO } from "@/lib/inventario-fisico/tipos";
import { ErrorInventario } from "@/lib/inventario-fisico/datos";
import { MAX_FOTO_BYTES, guardarFoto, leerFoto } from "@/lib/inventario-fisico/tareas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Fotos de lo dañado.
 * POST multipart {entrada_uuid, foto} → desde el teléfono que anotó la entrada
 * GET ?jornada=&id=                   → la foto (quien dirige, o el teléfono que la subió)
 */
export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const id = idValido(sp.get("id"));
    if (!id) throw new ErrorInventario("Falta la foto");
    let jornada: number | null;
    let persona: number | null = null;
    if (request.headers.get(CABECERA_TELEFONO)) {
      const t = await requireTelefono(request);
      if (t.error) return t.error;
      jornada = t.ctx!.jornada.id;
      persona = t.ctx!.persona.id;
    } else {
      const s = await requireSupervisor(request);
      if (s.error) return s.error;
      jornada = idValido(sp.get("jornada"));
      if (jornada) await jornadaDeSesion(s.sesion!, jornada);
    }
    if (!jornada) throw new ErrorInventario("Falta la jornada");
    const f = await leerFoto(jornada, id, persona);
    if (!f) return NextResponse.json({ error: "La foto no existe" }, { status: 404 });
    return new NextResponse(new Uint8Array(f.datos), {
      headers: { "Content-Type": f.mime, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
    });
  } catch (e) {
    return respuestaError(e, "GET foto");
  }
}

export async function POST(request: NextRequest) {
  const { ctx, error } = await requireTelefono(request);
  if (error) return error;
  try {
    const form = await request.formData().catch(() => null);
    if (!form) throw new ErrorInventario("Falta la foto");
    const archivo = form.get("foto");
    const uuid = String(form.get("entrada_uuid") || "");
    if (!archivo || typeof archivo === "string") throw new ErrorInventario("Falta la foto");
    if (archivo.size > MAX_FOTO_BYTES) throw new ErrorInventario("La foto pesa demasiado (máximo 6 MB)");
    const buf = Buffer.from(await archivo.arrayBuffer());
    const id = await guardarFoto(ctx!, uuid, buf);
    return NextResponse.json({ ok: true, id });
  } catch (e) {
    return respuestaError(e, "POST foto");
  }
}
