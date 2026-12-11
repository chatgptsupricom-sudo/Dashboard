import { NextRequest, NextResponse } from "next/server";
import { OdooUnreachableError } from "@/lib/odoo";
import { alcanceRotacion } from "@/lib/rotacion-inventario/alcance";
import { ErrorPromocion, leerArchivoPromo } from "@/lib/rotacion-inventario/promociones";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_BYTES = 15 * 1024 * 1024;

/**
 * POST /api/rotacion-inventario/promociones/leer (multipart: archivo) — lee el
 * Excel/CSV (por sus columnas, sin IA) o el PDF/foto (con IA) de una
 * promoción y devuelve cada SKU con su producto de Odoo. No guarda nada: la
 * pantalla lo muestra para revisar antes de guardar. Solo SuperAdmin y Oscar
 * de Compras.
 */
export async function POST(request: NextRequest) {
  const a = await alcanceRotacion(request, { soloEdita: true });
  if (a.error) return a.error;
  try {
    const form = await request.formData();
    const archivo = form.get("archivo");
    if (!(archivo instanceof File) || archivo.size === 0) return NextResponse.json({ error: "Falta el archivo" }, { status: 400 });
    if (archivo.size > MAX_BYTES) return NextResponse.json({ error: "El archivo pesa más de 15 MB" }, { status: 413 });
    const lectura = await leerArchivoPromo(archivo.name, archivo.type, Buffer.from(await archivo.arrayBuffer()));
    return NextResponse.json(lectura);
  } catch (e: any) {
    if (e instanceof ErrorPromocion) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("[rotacion-inventario/promociones/leer]", e?.message);
    return NextResponse.json(
      { error: "No se pudo leer el archivo.", odooCaido: e instanceof OdooUnreachableError },
      { status: 502 },
    );
  }
}
