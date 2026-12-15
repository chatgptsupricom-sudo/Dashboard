import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROL_BI } from "@/lib/auth/inteligenciaNegocio";
import { borrarDoc, guardarDoc, leerDocs } from "@/lib/inteligencia-negocio/comercial/datos";
import { esColeccion } from "@/lib/inteligencia-negocio/comercial/puente";

export const dynamic = "force-dynamic";

const MAX_DOC = 4 * 1024 * 1024;
const malo = (message: string) => NextResponse.json({ error: { code: "invalid_argument", message } }, { status: 400 });
const idValido = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 190;

/**
 * Data compartida del tablero: listas cargadas, cruces revisados a mano, tasas.
 * GET ?coleccion=  ·  PUT {coleccion, id, datos}  ·  DELETE ?coleccion=&id=
 * Escriben Inteligencia de Negocio y el SuperAdmin; Marketing y Electrodomésticos solo lee.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, [ROL_BI]);
  if (auth.error) return auth.error;
  const c = request.nextUrl.searchParams.get("coleccion");
  if (!esColeccion(c)) return malo("colección inválida");
  try {
    return NextResponse.json({ valor: await leerDocs(c) });
  } catch (e: any) {
    console.error("[comercial docs GET]", c, e?.message);
    return NextResponse.json({ error: { code: "server_unavailable", message: "No se pudo leer la data compartida." } }, { status: 502 });
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireRoles(request, [ROL_BI], { escribeBI: true });
  if (auth.error) return auth.error;
  const texto = await request.text();
  if (texto.length > MAX_DOC) return NextResponse.json({ error: { code: "quota_exceeded", message: "El documento es demasiado grande." } }, { status: 413 });
  let b: any = null;
  try {
    b = JSON.parse(texto);
  } catch {}
  if (!esColeccion(b?.coleccion) || !idValido(b?.id) || !b.datos || typeof b.datos !== "object" || Array.isArray(b.datos)) return malo("datos inválidos");
  try {
    await guardarDoc(b.coleccion, b.id, b.datos, auth.payload?.email);
    return NextResponse.json({ valor: true });
  } catch (e: any) {
    console.error("[comercial docs PUT]", b.coleccion, e?.message);
    return NextResponse.json({ error: { code: "server_unavailable", message: "No se pudo guardar en el panel." } }, { status: 502 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireRoles(request, [ROL_BI], { escribeBI: true });
  if (auth.error) return auth.error;
  const c = request.nextUrl.searchParams.get("coleccion");
  const id = request.nextUrl.searchParams.get("id");
  if (!esColeccion(c) || !idValido(id)) return malo("datos inválidos");
  try {
    await borrarDoc(c, id);
    return NextResponse.json({ valor: true });
  } catch (e: any) {
    console.error("[comercial docs DELETE]", c, e?.message);
    return NextResponse.json({ error: { code: "server_unavailable", message: "No se pudo borrar en el panel." } }, { status: 502 });
  }
}
