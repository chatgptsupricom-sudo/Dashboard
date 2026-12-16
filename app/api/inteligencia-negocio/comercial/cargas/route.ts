import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROL_BI } from "@/lib/auth/inteligenciaNegocio";
import { MAX_ARCHIVO, validarCarga } from "@/lib/inteligencia-negocio/comercial/cargasTipos";
import { guardarCarga, listarCargas, originalDeCarga, renglonesDeCarga } from "@/lib/inteligencia-negocio/comercial/datos";

export const dynamic = "force-dynamic";

const error = (code: string, message: string, status: number) => NextResponse.json({ error: { code, message } }, { status });

/**
 * Historial de lo que se carga en el tablero de Inteligencia Comercial.
 * GET: la lista · ?id=&que=original: el archivo como se subió · ?id=&que=renglones: los precios que quedaron.
 * POST (formulario): `datos` (JSON, lib/inteligencia-negocio/comercial/cargasTipos.ts) y `archivo`, el original.
 * Escriben Inteligencia de Negocio y el SuperAdmin; Marketing y Electrodomésticos solo lee.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, [ROL_BI]);
  if (auth.error) return auth.error;
  const p = request.nextUrl.searchParams;
  try {
    if (!p.has("id")) return NextResponse.json({ valor: await listarCargas() });
    const id = Number(p.get("id"));
    if (!Number.isInteger(id) || id <= 0) return error("invalid_argument", "Elige la carga.", 400);
    if (p.get("que") === "original") {
      const a = await originalDeCarga(id);
      if (!a) return error("not_found", "Ese archivo no está guardado.", 404);
      // Siempre como descarga: el archivo lo subió una persona y no se abre en el panel.
      return new NextResponse(new Uint8Array(a.datos), {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(a.nombre)}`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
        },
      });
    }
    const valor = await renglonesDeCarga(id);
    return valor ? NextResponse.json({ valor }) : error("not_found", "Esa carga no está guardada.", 404);
  } catch (e: any) {
    console.error("[comercial cargas GET]", e?.message);
    return error("server_unavailable", "No se pudo leer el historial de cargas.", 502);
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, [ROL_BI], { escribeBI: true });
  if (auth.error) return auth.error;
  let datos: ReturnType<typeof validarCarga>;
  let original: Buffer | null = null;
  try {
    const f = await request.formData();
    const a = f.get("archivo");
    if (a instanceof Blob && a.size) {
      if (a.size > MAX_ARCHIVO) return error("quota_exceeded", `El archivo pasa de ${MAX_ARCHIVO / 1024 / 1024} MB.`, 413);
      original = Buffer.from(await a.arrayBuffer());
    }
    datos = validarCarga(JSON.parse(String(f.get("datos") ?? "null")));
  } catch {
    return error("invalid_argument", "No se pudo leer la carga.", 400);
  }
  if (typeof datos === "string") return error("invalid_argument", datos, 400);
  try {
    return NextResponse.json({ valor: await guardarCarga(datos, original, auth.payload?.email) });
  } catch (e: any) {
    console.error("[comercial cargas POST]", e?.message);
    return error("server_unavailable", "No se pudo guardar el historial de la carga.", 502);
  }
}
