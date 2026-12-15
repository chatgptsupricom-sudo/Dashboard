import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROL_BI } from "@/lib/auth/inteligenciaNegocio";
import { esRolMarketingElectro } from "@/lib/auth/marketingElectro";
import { abrirSubida, activarVersion, guardarVersion, listarVersiones, MAX_HTML } from "@/lib/inteligencia-negocio/comercial/datos";
import { errorTablero } from "@/lib/inteligencia-negocio/comercial/puente";

export const dynamic = "force-dynamic";

const MAX_SUBIDA = 12 * 1024 * 1024;

/**
 * Versiones del tablero de Inteligencia Comercial (lib/inteligencia-negocio/comercial).
 * GET: las guardadas y si quien entra puede subir.
 * POST (cuerpo = el HTML en gzip) ?archivo=&nota=: sube una versión y la deja como la que se ve.
 * PATCH {activar}: vuelve a una anterior.
 * Escriben Inteligencia de Negocio y el SuperAdmin (`escribeBI`).
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, [ROL_BI]);
  if (auth.error) return auth.error;
  try {
    return NextResponse.json({ versiones: await listarVersiones(), puedeSubir: !esRolMarketingElectro(auth.payload?.role) });
  } catch (e: any) {
    console.error("[comercial GET]", e?.message);
    return NextResponse.json({ error: "No se pudieron leer las versiones del tablero." }, { status: 502 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, [ROL_BI], { escribeBI: true });
  if (auth.error) return auth.error;
  const cuerpo = Buffer.from(await request.arrayBuffer());
  if (!cuerpo.length) return NextResponse.json({ error: "Elige el archivo HTML del tablero." }, { status: 400 });
  if (cuerpo.length > MAX_SUBIDA) return NextResponse.json({ error: "El archivo es demasiado grande." }, { status: 413 });
  const html = await abrirSubida(cuerpo);
  if (html === null) {
    return NextResponse.json({ error: `No se pudo abrir el archivo (máximo ${MAX_HTML / 1024 / 1024} MB).` }, { status: 400 });
  }
  const mal = errorTablero(html);
  if (mal) return NextResponse.json({ error: mal }, { status: 400 });
  const p = request.nextUrl.searchParams;
  try {
    const id = await guardarVersion(html, p.get("archivo") || "", (p.get("nota") || "").trim(), auth.payload?.email);
    return NextResponse.json({ success: true, id });
  } catch (e: any) {
    console.error("[comercial POST]", e?.message);
    return NextResponse.json({ error: "No se pudo guardar el tablero." }, { status: 502 });
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireRoles(request, [ROL_BI], { escribeBI: true });
  if (auth.error) return auth.error;
  const id = Number((await request.json().catch(() => null))?.activar);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Elige la versión." }, { status: 400 });
  try {
    if (!(await activarVersion(id))) return NextResponse.json({ error: "Esa versión ya no está guardada." }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (e: any) {
    console.error("[comercial PATCH]", e?.message);
    return NextResponse.json({ error: "No se pudo cambiar la versión." }, { status: 502 });
  }
}
