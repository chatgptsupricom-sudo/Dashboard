import { ArchivoIlegible, hayIA } from "@/lib/administracion/binance";
import { requireRoles } from "@/lib/auth/roles";
import { CVInvalido, cvDeCandidato, subirCV } from "@/lib/seleccion/cv";
import { MAX_CV_BYTES } from "@/lib/seleccion/cvTipos";
import { ROLES_SELECCION } from "@/lib/seleccion/tipos";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST (multipart, campo `archivo`): lee un CV en PDF con la IA y lo guarda
 * sin candidato -> { cv_id, lectura }. La pantalla lo muestra para revisar y
 * crea el candidato con `cv_id` (POST /api/rrhh/seleccion/candidatos).
 */
export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_SELECCION);
  if (auth.error) return auth.error;
  if (!hayIA()) return NextResponse.json({ error: "La lectura de CV con IA no está configurada en el servidor." }, { status: 503 });

  let archivo: File | null = null;
  try {
    const f = (await request.formData()).get("archivo");
    archivo = f instanceof File ? f : null;
  } catch {
    archivo = null;
  }
  if (!archivo) return NextResponse.json({ error: "Falta el PDF." }, { status: 400 });
  if (archivo.size > MAX_CV_BYTES) return NextResponse.json({ error: "El PDF pesa más de 10 MB." }, { status: 400 });

  try {
    const buf = Buffer.from(await archivo.arrayBuffer());
    const r = await subirCV(buf, archivo.name || "cv.pdf", String(auth.payload?.email ?? ""));
    return NextResponse.json(r);
  } catch (e: any) {
    if (e instanceof CVInvalido || e instanceof ArchivoIlegible) return NextResponse.json({ error: e.message }, { status: 422 });
    const limite = e?.status === 429;
    console.error("[seleccion/cv] POST", e?.message || e);
    return NextResponse.json(
      { error: limite ? "La IA está ocupada, reintenta en un momento." : "No se pudo leer el PDF." },
      { status: limite ? 429 : 500 },
    );
  }
}

/** GET ?candidato=<id>: el CV del candidato, para verlo en otra pestaña. */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_SELECCION);
  if (auth.error) return auth.error;
  const id = Number(request.nextUrl.searchParams.get("candidato"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Falta el candidato." }, { status: 400 });
  const cv = await cvDeCandidato(id);
  if (!cv) return NextResponse.json({ error: "Ese candidato no tiene CV cargado." }, { status: 404 });
  const nombre = cv.nombre.replace(/[^\w.\- ]+/g, "_");
  return new NextResponse(new Uint8Array(cv.datos), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${nombre}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
