import { requireSession } from "@/lib/auth/roles";
import { sedePedidaCatalogo } from "@/lib/catalogo/sede";
import { pdfCatalogo } from "@/lib/catalogo/catalogoPdf";
import { agruparCatalogo, leerOpciones, nombreArchivo, nombreCategoria } from "@/lib/catalogo/catalogoTipos";
import { asesorDe, filtrosCatalogo, fotosCatalogo, NOMBRE_SEDE, productosCatalogo } from "@/lib/catalogo/catalogoVentas";
import { readFile } from "fs/promises";
import { NextRequest, NextResponse } from "next/server";
import path from "path";

export const runtime = "nodejs";
export const maxDuration = 180;

// Catálogo de productos en PDF para mandarle al cliente (pantalla Catálogo).
//   GET ?categoria=&marca=&ids=1,2&precios=0|1&cantidades=0|1  -> application/pdf
//   GET ?filtros=1                                             -> { categorias, marcas } de la sede
// La sede es la del catálogo de siempre (`sedeDelCatalogo`: la del cids; BI y Diseño, Valencia);
// `?sede=9|10` la cambia solo a quien elige sede en el Catálogo de AdminLeads (`sedePedidaCatalogo`).
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (auth.error) return auth.error;
  const p = request.nextUrl.searchParams;
  const cid = sedePedidaCatalogo(auth.payload, p.get("sede"));
  if (!cid) return NextResponse.json({ error: "Tu usuario no tiene sede" }, { status: 403 });

  try {
    if (p.get("filtros") === "1") return NextResponse.json(await filtrosCatalogo(cid));

    const op = leerOpciones(p);
    const { productos, moneda } = await productosCatalogo(cid, op);
    if (!productos.length) return NextResponse.json({ error: "No hay productos disponibles con ese filtro" }, { status: 404 });

    const grupos = agruparCatalogo(productos);
    const [fotos, asesor, logo] = await Promise.all([
      fotosCatalogo(cid, productos.map((x) => x.id)),
      asesorDe(Number(auth.payload.uid) || 0, String(auth.payload.name || ""), String(auth.payload.email || "")),
      readFile(path.join(process.cwd(), "public", "sorteo", "logo-supricom.png")).catch(() => null),
    ]);

    const ahora = new Date();
    const fecha = ahora.toLocaleDateString("es-VE", { timeZone: "America/Caracas", day: "2-digit", month: "2-digit", year: "numeric" });
    const mes = ahora.toLocaleDateString("es-VE", { timeZone: "America/Caracas", month: "long", year: "numeric" });
    const filtro = op.ids.length
      ? `Selección de ${productos.length} ${productos.length === 1 ? "producto" : "productos"}`
      : [op.categoria && nombreCategoria(op.categoria), op.marca && `Marca ${op.marca}`].filter(Boolean).join(" · ");

    const sedeNombre = NOMBRE_SEDE[cid] || "SUPRICOM";
    const pdf = await pdfCatalogo({
      sede: cid,
      sedeNombre,
      fecha,
      mes: mes.charAt(0).toUpperCase() + mes.slice(1),
      grupos,
      fotos,
      moneda,
      opciones: op,
      asesor,
      logo,
      filtro,
    });
    const iso = ahora.toLocaleDateString("en-CA", { timeZone: "America/Caracas" });
    return new NextResponse(pdf as BodyInit, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${nombreArchivo(sedeNombre, op, iso, "pdf")}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e: any) {
    console.error("[catalogo/pdf]", e);
    return NextResponse.json({ error: e?.message || "No se pudo armar el catálogo" }, { status: 502 });
  }
}
