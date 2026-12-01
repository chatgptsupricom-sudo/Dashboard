import {
  calcularRotacion,
  resolverCompanies,
  verCostoRotacion,
  type EstadoRotacion,
  type FilaRotacion,
} from "@/lib/adminleads/rotacion";
import { NextRequest, NextResponse } from "next/server";
import { requireRoles, ROLES_LEADS } from "@/lib/auth/roles";
import { conSinIntercompaniaParaBI } from "@/lib/intercompania";
import { ROL_MARKETING_CONTENIDO } from "@/lib/auth/marketingContenido";

export const runtime = "nodejs";
export const maxDuration = 60;

const ESTADO_LABEL: Record<EstadoRotacion, string> = {
  alta: "Alta",
  media: "Media",
  baja: "Baja",
};

/**
 * GET /api/adminleads/rotacion/export?formato=xlsx|csv
 *   &categoria=&marca=&estado=&q=
 *
 * Exporta el reporte de rotación con las columnas del brief. Respeta los
 * mismos filtros que la tabla (se pasan por query). Cantidades y precio de
 * venta; el costo solo para SuperAdmin e Inteligencia de Negocio.
 */
async function leerGET(request: NextRequest) {
  const auth = await requireRoles(request, [...ROLES_LEADS, ROL_MARKETING_CONTENIDO]);
  if (auth.error) return auth.error;

  try {
    const companies = resolverCompanies(auth.payload!, new URL(request.url).searchParams.get("sede"));
    if (!companies) {
      return NextResponse.json({ error: "Sin sucursal asignada" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const formato = searchParams.get("formato") === "csv" ? "csv" : "xlsx";
    const fCategoria = (searchParams.get("categoria") || "").trim();
    const fMarca = (searchParams.get("marca") || "").trim();
    const fEstado = (searchParams.get("estado") || "").trim().toLowerCase();
    const q = (searchParams.get("q") || "").trim().toLowerCase();
    const sinFlyer = searchParams.get("sinFlyer") === "1";

    const verCosto = verCostoRotacion(auth.payload?.role);
    const { filas } = await calcularRotacion(companies, verCosto);

    const filtradas = filas.filter((f) => {
      if (fCategoria && f.categoria !== fCategoria) return false;
      if (fMarca && f.marca !== fMarca) return false;
      if (fEstado && f.estado !== fEstado) return false;
      if (sinFlyer && (f.flyer === null || f.flyer === "listo")) return false;
      if (q && !(`${f.sku} ${f.nombre} ${f.marca}`.toLowerCase().includes(q))) return false;
      return true;
    });

    const fecha = new Date().toISOString().slice(0, 10);
    const nombreBase = `rotacion_skus_${fecha}`;

    const columnas: { header: string; get: (f: FilaRotacion) => string | number }[] = [
      { header: "SKU", get: (f) => f.sku },
      { header: "Nombre del producto", get: (f) => f.nombre },
      { header: "Marca", get: (f) => f.marca },
      { header: "Categoría", get: (f) => f.categoria },
      { header: "Precio de venta", get: (f) => f.precio },
      ...(verCosto ? [{ header: "Costo", get: (f: FilaRotacion) => f.costo ?? "" }] : []),
      { header: "Existencia", get: (f) => f.stock },
      { header: "Reservado", get: (f) => f.reservado },
      { header: "Unidades vendidas (30 días)", get: (f) => f.vendidas30 },
      { header: "Unidades vendidas (60 días)", get: (f) => f.vendidas60 },
      {
        header: "Cobertura (días, ritmo de 60 días)",
        get: (f) => (f.coberturaDias === null ? "" : f.coberturaDias),
      },
      {
        header: "Antigüedad (días desde la entrada más vieja)",
        get: (f) => (f.antiguedadDias === null ? "" : `${f.antiguedadAntesDeOdoo ? "+" : ""}${f.antiguedadDias}`),
      },
      { header: "Último ingreso", get: (f) => f.ultimoIngreso ?? "" },
      { header: "Última venta", get: (f) => f.ultimaVenta ?? "nunca" },
      { header: "Estado de rotación", get: (f) => ESTADO_LABEL[f.estado] },
      { header: "Dinero parado (existencia × precio)", get: (f) => f.dineroParado },
      { header: "Flyer", get: (f) => (f.flyer === "listo" ? "Listo" : f.flyer === "pedido" ? "Pedido" : f.flyer === "sin" ? "Sin flyer" : "") },
      { header: "Ranking en su categoría", get: (f) => f.rankingCategoria },
    ];

    if (formato === "csv") {
      const esc = (v: string | number) => {
        const s = String(v ?? "");
        return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lineas = [
        columnas.map((c) => c.header).join(";"),
        ...filtradas.map((f) => columnas.map((c) => esc(c.get(f))).join(";")),
      ];
      // BOM para que Excel abra los acentos bien.
      const bytes = new TextEncoder().encode("﻿" + lineas.join("\r\n"));
      return new NextResponse(bytes, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${nombreBase}.csv"`,
        },
      });
    }

    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Rotación de SKUs");

    const anchos = [18, 46, 18, 24, 14, ...(verCosto ? [14] : []), 13, 16, 16, 16, 18, 14, 14, 16, 14];
    ws.columns = columnas.map((c, i) => ({ key: String(i), width: anchos[i] ?? 18 }));
    const hdr = ws.addRow(columnas.map((c) => c.header));
    hdr.height = 22;
    hdr.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF7C3AED" } };
      cell.alignment = { vertical: "middle", horizontal: "center" };
    });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columnas.length } };
    ws.getColumn(5).numFmt = "#,##0.00";
    if (verCosto) ws.getColumn(6).numFmt = "#,##0.00";
    ws.views = [{ state: "frozen", ySplit: 1 }];

    for (const f of filtradas) {
      ws.addRow(columnas.map((c) => c.get(f)));
    }

    const buffer = await wb.xlsx.writeBuffer();
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer as ArrayBuffer);
    return new NextResponse(bytes, {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${nombreBase}.xlsx"`,
      },
    });
  } catch (error: any) {
    console.error("GET /api/adminleads/rotacion/export error:", error?.message);
    return NextResponse.json({ error: "No se pudo exportar" }, { status: 500 });
  }
}

// Inteligencia de Negocio no ve intercompañía (lib/intercompania.ts).
export const GET = conSinIntercompaniaParaBI(leerGET);
