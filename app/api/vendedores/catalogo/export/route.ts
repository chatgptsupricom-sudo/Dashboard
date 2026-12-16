import { sedeDelCatalogo } from "@/lib/catalogo/sede";
import { agruparCatalogo, leerOpciones, type ProductoCatalogo } from "@/lib/catalogo/catalogoTipos";
import { fotosCatalogo, productosCatalogo } from "@/lib/catalogo/catalogoVentas";
import { verifyToken } from "@/lib/jwt";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 180;

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const unaHoja = searchParams.get("unaHoja") === "1";
    const cols = {
      referencia: searchParams.get("referencia") !== "0",
      nombre: searchParams.get("nombre") !== "0",
      marca: searchParams.get("marca") !== "0",
      // `stock` = Existencia (la llave de antes); `reservado` es nueva.
      stock: searchParams.get("stock") !== "0",
      disponible: searchParams.get("disponible") !== "0",
      reservado: searchParams.get("reservado") !== "0",
      precio: searchParams.get("precio") !== "0",
      imagen: searchParams.get("imagen") !== "0",
    };

    const cookieHeader = request.headers.get("cookie");
    const token = cookieHeader
      ?.split("; ")
      .find((row) => row.startsWith("token="))
      ?.split("=")[1];

    if (!token)
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });

    const payload = verifyToken(token);
    // BI (sin cids) y el Diseñador ven el catálogo de Valencia.
    const userCompanyId = sedeDelCatalogo(payload);
    if (!payload || !userCompanyId)
      return NextResponse.json(
        { error: "Empresa no definida" },
        { status: 403 },
      );

    // Lo mismo que el catálogo en PDF (lib/catalogo/catalogoVentas.ts): solo lo
    // disponible (existencia − reservado) del almacén principal de la sede, con el
    // precio de la lista principal de la sede y la foto de Odoo ya cuadrada.
    // Aquí `marca` es la columna (marca=0 la quita), no un filtro por marca.
    const op = { ...leerOpciones(searchParams), marca: "" };
    const { productos } = await productosCatalogo(userCompanyId, op);
    const fotos = cols.imagen ? await fotosCatalogo(userCompanyId, productos.map((p) => p.id)) : new Map<number, Buffer | null>();

    const getNombre = (p: ProductoCatalogo) => p.nombre;
    const getCategoria = (p: ProductoCatalogo) => p.categoria;
    const grupos = agruparCatalogo(productos);
    const productosVisiblesOrdenados = grupos.flatMap((g) => g.productos);
    const categoria = op.categoria || "todas";

    // Cuando se combina más de una categoría en una sola hoja, se agrega
    // una columna "Categoría" para no perder esa información.
    const incluirColumnaCategoria = unaHoja && categoria === "todas";

    const hojas: [string, ProductoCatalogo[]][] = unaHoja
      ? [[categoria !== "todas" ? categoria : "Catálogo", productosVisiblesOrdenados]]
      : grupos.map((g) => [g.categoria, g.productos]);

    // Build Excel
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();

    const sheetNamesUsadas = new Set<string>();

    for (const [cat, prods] of hojas) {
      let sheetName = cat.replace(/[*?:\\/\[\]]/g, "-").slice(0, 31);
      if (sheetNamesUsadas.has(sheetName)) {
        sheetName = `${sheetName.slice(0, 28)}(${sheetNamesUsadas.size})`;
      }
      sheetNamesUsadas.add(sheetName);
      const ws = wb.addWorksheet(sheetName);

      const colDefs: { header: string; width: number; key: string }[] = [];
      if (cols.referencia)
        colDefs.push({ header: "Referencia", key: "referencia", width: 16 });
      if (cols.nombre)
        colDefs.push({ header: "Nombre en pantalla", key: "nombre", width: 50 });
      if (incluirColumnaCategoria)
        colDefs.push({ header: "Categoría", key: "categoria", width: 24 });
      if (cols.marca)
        colDefs.push({ header: "Marca", key: "marca", width: 20 });
      if (cols.stock)
        colDefs.push({ header: "Existencia", key: "stock", width: 14 });
      if (cols.reservado)
        colDefs.push({ header: "Reservado", key: "reservado", width: 14 });
      if (cols.disponible)
        colDefs.push({ header: "Disponible", key: "disponible", width: 14 });
      if (cols.precio)
        colDefs.push({ header: "Precio", key: "precio", width: 14 });
      if (cols.imagen)
        colDefs.push({ header: "Imagen", key: "imagen", width: 18 });

      ws.columns = colDefs.map(({ width, key }) => ({ key, width }));

      const hdr = ws.addRow(colDefs.map((c) => c.header));
      hdr.height = 22;
      hdr.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E40AF" } };
        cell.alignment = { vertical: "middle", horizontal: "center" };
      });

      // AutoFilter en encabezado para facilitar el filtrado
      ws.autoFilter = `A1:${String.fromCharCode(64 + colDefs.length)}1`;

      const imgColIndex = colDefs.findIndex((c) => c.key === "imagen");
      const hasImg = cols.imagen && imgColIndex !== -1;

      for (let i = 0; i < prods.length; i++) {
        const p = prods[i];
        const rowData: any = {};
        if (cols.referencia) rowData.referencia = p.codigo;
        if (cols.nombre) rowData.nombre = getNombre(p);
        if (incluirColumnaCategoria) rowData.categoria = getCategoria(p);
        if (cols.marca) rowData.marca = p.marca;
        if (cols.stock) rowData.stock = p.existencia;
        if (cols.reservado) rowData.reservado = p.reservado;
        if (cols.disponible) rowData.disponible = p.disponible;
        if (cols.precio) rowData.precio = p.precio ?? "Consultar";
        if (cols.imagen) rowData.imagen = "";

        const row = ws.addRow(rowData);
        row.height = hasImg ? 90 : 20;
        row.alignment = { vertical: "middle", wrapText: true };
        if (cols.precio) row.getCell("precio").numFmt = "#,##0.00";

        const foto = hasImg ? fotos.get(p.id) : null;
        if (foto) {
          const imageId = wb.addImage({ buffer: foto as any, extension: "jpeg" });
          // Cuadrada (110×110 px) y centrada en su celda (18 de ancho ≈ 131 px,
          // fila de 90 pt = 120 px). oneCellAnchor (tl + ext): se ancla a su
          // celda, así no deja filas vacías y se oculta al filtrar.
          ws.addImage(imageId, {
            tl: { col: imgColIndex + 0.08, row: row.number - 1 + 0.04 },
            ext: { width: 110, height: 110 },
          } as any);
        }
      }
    }

    const rawBuffer = await wb.xlsx.writeBuffer();
    // Convertir a Uint8Array para que NextResponse lo serialice correctamente
    const bytes = rawBuffer instanceof Uint8Array
      ? rawBuffer
      : new Uint8Array(rawBuffer as ArrayBuffer);

    const fecha = new Date().toISOString().slice(0, 10);
    const catSlug = categoria
      .replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ]/g, "_")
      .replace(/_+/g, "_");
    const filename = op.ids.length
      ? `catalogo_seleccion_${fecha}.xlsx`
      : categoria !== "todas"
        ? `catalogo_${catSlug}_${fecha}.xlsx`
        : `catalogo_${fecha}.xlsx`;

    return new NextResponse(bytes, {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error: any) {
    console.error("Error exportando catálogo:", error);
    return NextResponse.json(
      {
        error: error?.message || String(error),
        stack: error?.stack?.split("\n")[0],
      },
      { status: 500 },
    );
  }
}
