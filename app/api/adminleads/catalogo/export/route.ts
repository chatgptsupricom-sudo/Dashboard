import { NextRequest, NextResponse } from "next/server";
import { requireRoles, ROLES_LEADS } from "@/lib/auth/roles";
import { productosCatalogo, sedesCatalogo } from "@/lib/adminleads/catalogo";
import { ROL_MARKETING_CONTENIDO } from "@/lib/auth/marketingContenido";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, [...ROLES_LEADS, ROL_MARKETING_CONTENIDO]);
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(request.url);
    const sede = searchParams.get("sede") || "9";
    const marca = searchParams.get("marcaFiltro") || "";
    const sinImagen = searchParams.get("sinImagen") === "1";
    const sinStock = searchParams.get("sinStock") === "1";
    const categoria = searchParams.get("categoria") || "todas";
    const unaHoja = searchParams.get("unaHoja") === "1";
    const cols = {
      referencia: searchParams.get("referencia") !== "0",
      nombre: searchParams.get("nombre") !== "0",
      marca: searchParams.get("marca") !== "0",
      // `stock` = Existencia (la llave de antes); `reservado` es nueva.
      stock: searchParams.get("stock") !== "0",
      reservado: searchParams.get("reservado") !== "0",
      precio: searchParams.get("precio") !== "0",
      imagen: searchParams.get("imagen") !== "0",
    };

    const sedes = sedesCatalogo(sede);
    if (!sedes) {
      return NextResponse.json({ error: "Sede no válida" }, { status: 400 });
    }

    // Lo mismo que muestra la pantalla (lib/adminleads/catalogo.ts), con sus filtros.
    const resolved = (await productosCatalogo(sedes, {
      sinStock,
      categoria: categoria !== "todas" ? categoria : undefined,
    })).filter((p: any) => (!marca || p.marca === marca) && (!sinImagen || !p.image_128));

    const getNombre = (p: any) => p.translated_name || p.display_name?.replace(/\[.*?\]/g, "").trim() || p.name || "";
    // Con las dos sedes: una columna por sede, más el total o el promedio.
    const variasSedes = sedes.length > 1;
    const NOMBRE_SEDE: Record<number, string> = { 9: "Valencia", 10: "Caracas" };
    const deSede = (p: any, c: number) => p.sedes?.[c] ?? { existencia: 0, reservado: 0, precio: 0 };
    // Precio ≤ 1 = sin precio en esa sede (relleno de Odoo): queda vacío y no entra al promedio.
    const precioDe = (p: any, c: number) => (deSede(p, c).precio > 1 ? deSede(p, c).precio : null);
    const getCategoria = (p: any) => Array.isArray(p.categ_id) ? p.categ_id[1] : "Sin categoría";

    const grupos: Record<string, any[]> = {};
    resolved.forEach((p: any) => {
      const cat = getCategoria(p);
      if (!grupos[cat]) grupos[cat] = [];
      grupos[cat].push(p);
    });

    const incluirColumnaCategoria = unaHoja && categoria === "todas";
    const hojas: [string, any[]][] = unaHoja
      ? [[categoria !== "todas" ? categoria : "Catálogo", resolved]]
      : categoria !== "todas"
        ? [[categoria, resolved]]
        : Object.entries(grupos).sort(([a], [b]) => a.localeCompare(b));

    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const sheetNamesUsadas = new Set<string>();

    for (const [cat, prods] of hojas) {
      let sheetName = cat.replace(/[*?:\\/\[\]]/g, "-").slice(0, 31);
      if (sheetNamesUsadas.has(sheetName)) sheetName = `${sheetName.slice(0, 28)}(${sheetNamesUsadas.size})`;
      sheetNamesUsadas.add(sheetName);
      const ws = wb.addWorksheet(sheetName);

      const colDefs: { header: string; width: number; key: string }[] = [];
      if (cols.referencia) colDefs.push({ header: "Referencia", key: "referencia", width: 16 });
      if (cols.nombre) colDefs.push({ header: "Nombre en pantalla", key: "nombre", width: 50 });
      if (incluirColumnaCategoria) colDefs.push({ header: "Categoría", key: "categoria", width: 24 });
      if (cols.marca) colDefs.push({ header: "Marca", key: "marca", width: 20 });
      if (variasSedes) {
        if (cols.stock) {
          for (const c of sedes) colDefs.push({ header: `Existencia ${NOMBRE_SEDE[c]}`, key: `stock_${c}`, width: 14 });
          colDefs.push({ header: "Existencia total", key: "stock", width: 14 });
        }
        if (cols.reservado) {
          for (const c of sedes) colDefs.push({ header: `Reservado ${NOMBRE_SEDE[c]}`, key: `reservado_${c}`, width: 14 });
          colDefs.push({ header: "Reservado total", key: "reservado", width: 14 });
        }
        if (cols.precio) {
          for (const c of sedes) colDefs.push({ header: `Precio ${NOMBRE_SEDE[c]}`, key: `precio_${c}`, width: 14 });
          colDefs.push({ header: "Precio promedio", key: "precio", width: 14 });
          colDefs.push({ header: "Diferencia Caracas vs Valencia", key: "diferencia", width: 16 });
        }
      } else {
        if (cols.stock) colDefs.push({ header: "Existencia", key: "stock", width: 14 });
        if (cols.reservado) colDefs.push({ header: "Reservado", key: "reservado", width: 14 });
        if (cols.precio) colDefs.push({ header: "Precio", key: "precio", width: 14 });
      }
      if (cols.imagen) colDefs.push({ header: "Imagen", key: "imagen", width: 19 });

      ws.columns = colDefs.map(({ width, key }) => ({ key, width }));
      const hdr = ws.addRow(colDefs.map((c) => c.header));
      hdr.height = 22;
      hdr.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E40AF" } };
        cell.alignment = { vertical: "middle", horizontal: "center" };
      });
      ws.autoFilter = `A1:${String.fromCharCode(64 + colDefs.length)}1`;

      const imgColIndex = colDefs.findIndex((c) => c.key === "imagen");
      const hasImg = cols.imagen && imgColIndex !== -1;

      for (let i = 0; i < prods.length; i++) {
        const p = prods[i];
        const rowData: any = {};
        if (cols.referencia) rowData.referencia = p.default_code || "";
        if (cols.nombre) rowData.nombre = getNombre(p);
        if (incluirColumnaCategoria) rowData.categoria = getCategoria(p);
        if (cols.marca) rowData.marca = p.marca || "";
        if (cols.stock) rowData.stock = p.existencia ?? 0;
        if (cols.reservado) rowData.reservado = p.reservado ?? 0;
        if (cols.precio) rowData.precio = p.company_sale_price ?? 0;
        if (variasSedes) {
          for (const c of sedes) {
            if (cols.stock) rowData[`stock_${c}`] = deSede(p, c).existencia;
            if (cols.reservado) rowData[`reservado_${c}`] = deSede(p, c).reservado;
            if (cols.precio) rowData[`precio_${c}`] = precioDe(p, c);
          }
          if (cols.precio) {
            const precios = sedes.map((c) => precioDe(p, c)).filter((v): v is number => v !== null);
            rowData.precio = precios.length ? precios.reduce((a, b) => a + b, 0) / precios.length : null;
            const val = precioDe(p, 9), ccs = precioDe(p, 10);
            rowData.diferencia = val && ccs ? ccs / val - 1 : null;
          }
        }
        if (cols.imagen) rowData.imagen = "";

        const row = ws.addRow(rowData);
        row.height = hasImg ? 100 : 20;
        row.alignment = { vertical: "middle" };
        if (cols.precio) {
          row.getCell("precio").numFmt = "#,##0.00";
          if (variasSedes) {
            for (const c of sedes) row.getCell(`precio_${c}`).numFmt = "#,##0.00";
            row.getCell("diferencia").numFmt = "0.0%";
          }
        }

        if (hasImg && p.image_128) {
          const imageId = wb.addImage({ buffer: Buffer.from(p.image_128, "base64") as any, extension: "png" });
          ws.addImage(imageId, { tl: { col: imgColIndex, row: row.number - 1 }, ext: { width: 120, height: 105 } } as any);
        }
      }
    }

    const rawBuffer = await wb.xlsx.writeBuffer();
    const bytes = rawBuffer instanceof Uint8Array ? rawBuffer : new Uint8Array(rawBuffer as ArrayBuffer);
    const fecha = new Date().toISOString().slice(0, 10);
    const sedeLabel = sedes.length > 1 ? "valencia-caracas" : sedes[0] === 9 ? "valencia" : "caracas";
    const catSlug = categoria.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ]/g, "_").replace(/_+/g, "_");
    const filename = categoria !== "todas"
      ? `catalogo_${sedeLabel}_${catSlug}_${fecha}.xlsx`
      : `catalogo_${sedeLabel}_${fecha}.xlsx`;

    return new NextResponse(bytes, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error: any) {
    console.error("Error exportando catálogo adminleads:", error);
    return NextResponse.json({ error: error?.message || String(error) }, { status: 500 });
  }
}
