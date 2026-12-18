import { createReadStream, promises as fs } from "fs";
import path from "path";
import { Readable } from "stream";
import { NextRequest, NextResponse } from "next/server";
import { requireSupervisor } from "@/lib/inventario-fisico/acceso";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Video de inducción del inventario físico (cómo se dirige una jornada de
 * principio a fin). Solo para quien entra a la sección (`requireSupervisor`):
 * por eso no vive en `public/` sino en `privado/videos/` (el Dockerfile copia
 * esa carpeta a la imagen). Responde por partes (Range), como pide el
 * reproductor del navegador para poder adelantar.
 */
const ARCHIVO = path.join(process.cwd(), "privado", "videos", "induccion-inventario-fisico.mp4");

export async function GET(request: NextRequest) {
  const { error } = await requireSupervisor(request);
  if (error) return error;
  let tam: number;
  try {
    tam = (await fs.stat(ARCHIVO)).size;
  } catch {
    return NextResponse.json({ error: "El video no está disponible" }, { status: 404 });
  }
  const cabeceras: Record<string, string> = {
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
  };
  const rango = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") || "");
  if (!rango) {
    const cuerpo = Readable.toWeb(createReadStream(ARCHIVO)) as ReadableStream;
    return new NextResponse(cuerpo, { status: 200, headers: { ...cabeceras, "Content-Length": String(tam) } });
  }
  let ini = rango[1] ? Number(rango[1]) : tam - Number(rango[2] || 0);
  let fin = rango[1] && rango[2] ? Number(rango[2]) : tam - 1;
  if (!rango[1] && !rango[2]) { ini = 0; fin = tam - 1; }
  fin = Math.min(fin, tam - 1);
  if (!(ini >= 0 && ini <= fin)) {
    return new NextResponse(null, { status: 416, headers: { ...cabeceras, "Content-Range": `bytes */${tam}` } });
  }
  const cuerpo = Readable.toWeb(createReadStream(ARCHIVO, { start: ini, end: fin })) as ReadableStream;
  return new NextResponse(cuerpo, {
    status: 206,
    headers: { ...cabeceras, "Content-Length": String(fin - ini + 1), "Content-Range": `bytes ${ini}-${fin}/${tam}` },
  });
}
