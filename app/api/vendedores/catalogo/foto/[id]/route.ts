import { requireSession } from "@/lib/auth/roles";
import { sedeDelCatalogo } from "@/lib/catalogo/sede";
import { fotosCatalogo } from "@/lib/catalogo/catalogoVentas";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

// Foto de un producto para la pantalla Catálogo: JPEG cuadrado de 320 px (la misma del PDF, 30 min en memoria).
// Antes la lista traía la foto de 1024 px de cada producto adentro: dic-2026, 121 MB para 993 productos de
// Valencia, y la pantalla quedaba en «Error al cargar el catálogo». 404 = el producto no tiene foto en Odoo.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireSession(request);
  if (auth.error) return auth.error;
  const cid = sedeDelCatalogo(auth.payload);
  if (!cid) return NextResponse.json({ error: "Tu usuario no tiene sede" }, { status: 403 });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Producto inválido" }, { status: 400 });
  try {
    const foto = (await fotosCatalogo(cid, [id])).get(id);
    if (!foto) return new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, max-age=1800" } });
    return new NextResponse(new Uint8Array(foto), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=1800" },
    });
  } catch {
    return new NextResponse(null, { status: 502 });
  }
}
