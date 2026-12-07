/**
 * Soporte del Spiff para pagarlo (lo pidió Administración): en Excel y en una
 * hoja para imprimir o guardar en PDF, con cada factura (y nota de crédito)
 * de donde sale el spiff de cada vendedor y las líneas que cuentan.
 *
 * Solo en el navegador: el Excel con `xlsx` y la hoja desde un iframe oculto.
 */
import {
  avance, estadoPagoTexto, etiquetaMes, explicacion, fechaCorta, nombreRegla, nombreSede, usd,
  type SpiffVendedor,
} from "@/lib/spiff/presentacion";

interface Contexto {
  mes: string;
  companyId: number | null;
}

const archivo = (ctx: Contexto, vendedor?: string) =>
  ["spiff", nombreSede(ctx.companyId).toLowerCase(), ctx.mes, vendedor?.toLowerCase().replace(/[^a-z0-9áéíóúñ]+/gi, "-")]
    .filter(Boolean).join("-");

export async function excelSoporte(vendedores: SpiffVendedor[], ctx: Contexto, vendedorUnico?: string) {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();

  const resumen = vendedores.map((v) => ({
    Vendedor: v.nombre,
    "Spiff a pagar": v.totalSpiff,
    "Reglas que ganó": v.detalle.filter((d) => d.spiff > 0).map((d) => nombreRegla(d.marca, d.producto)).join(" · "),
    "Facturado del mes sin IVA (todo)": v.facturado,
  }));
  resumen.push({ Vendedor: "TOTAL", "Spiff a pagar": vendedores.reduce((s, v) => s + v.totalSpiff, 0), "Reglas que ganó": "", "Facturado del mes sin IVA (todo)": vendedores.reduce((s, v) => s + v.facturado, 0) });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(resumen), "Resumen");

  const porRegla = vendedores.flatMap((v) => v.detalle.map((d) => ({
    Vendedor: v.nombre,
    Regla: nombreRegla(d.marca, d.producto),
    "Cuenta": d.tipo === "producto" ? "Un producto" : "Toda la marca",
    "Mide": d.modo === "cantidad" ? "Unidades" : "Monto sin IVA ($)",
    "Meta": d.meta,
    "Paga por meta ($)": d.spiffPorMeta,
    "Vendido": d.vendido,
    "Metas completas": d.metasCumplidas,
    "Spiff ($)": d.spiff,
    "Falta para la próxima meta": avance(d).falta,
    "Cómo se calculó": explicacion(d),
  })));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(porRegla), "Por regla");

  const facturas = vendedores.flatMap((v) => v.detalle.flatMap((d) => (d.facturas || []).flatMap((f) => {
    const base = {
      Vendedor: v.nombre,
      Regla: nombreRegla(d.marca, d.producto),
      Documento: f.numero,
      Tipo: f.notaCredito ? "Nota de crédito" : "Factura",
      Fecha: fechaCorta(f.fecha),
      Cliente: f.cliente,
      "Estado de cobro": estadoPagoTexto(f.estadoPago),
    };
    const lineas = f.lineas?.length ? f.lineas : [{ codigo: "", producto: "", cantidad: f.cantidad, monto: f.monto }];
    return lineas.map((l) => ({ ...base, Código: l.codigo, Producto: l.producto, Unidades: l.cantidad, "Monto sin IVA ($)": l.monto }));
  })));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(facturas), "Facturas");

  XLSX.writeFile(wb, `${archivo(ctx, vendedorUnico)}.xlsx`);
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Una hoja por vendedor: total, regla por regla con su cálculo y sus facturas, y firmas. */
export function htmlSoporte(vendedores: SpiffVendedor[], ctx: Contexto): string {
  const sede = nombreSede(ctx.companyId);
  const hojas = vendedores.map((v) => {
    const reglas = v.detalle.map((d) => {
      const filas = (d.facturas || []).map((f) => `
        <tr class="${f.notaCredito ? "nc" : ""}">
          <td class="nowrap">${esc(f.numero)}${f.notaCredito ? " <b>NC</b>" : ""}</td>
          <td class="nowrap">${esc(fechaCorta(f.fecha))}</td>
          <td>${esc(f.cliente)}<div class="lineas">${(f.lineas || []).map((l) => `${esc(l.cantidad)} × ${esc(l.codigo ? `[${l.codigo}] ` : "")}${esc(l.producto)}`).join("<br>")}</div></td>
          <td class="nowrap">${esc(estadoPagoTexto(f.estadoPago))}</td>
          <td class="num">${esc(f.cantidad)}</td>
          <td class="num">${esc(usd(f.monto))}</td>
        </tr>`).join("");
      return `
        <section class="regla">
          <div class="regla-cab">
            <span class="regla-nombre">${esc(nombreRegla(d.marca, d.producto))}</span>
            <span class="regla-spiff">${esc(usd(d.spiff))}</span>
          </div>
          <p class="calculo">${esc(explicacion(d))}</p>
          ${filas ? `<table>
            <thead><tr><th>Documento</th><th>Fecha</th><th>Cliente y productos</th><th>Cobro</th><th class="num">Unid.</th><th class="num">Monto sin IVA</th></tr></thead>
            <tbody>${filas}</tbody>
            <tfoot><tr><td colspan="4">Total que cuenta para la regla</td><td class="num">${esc(d.cantidad)}</td><td class="num">${esc(usd(d.monto))}</td></tr></tfoot>
          </table>` : ""}
        </section>`;
    }).join("");
    return `
      <article class="hoja">
        <header>
          <div>
            <div class="sup">Soporte de Spiff · ${esc(sede)} · ${esc(etiquetaMes(ctx.mes))}</div>
            <h1>${esc(v.nombre)}</h1>
          </div>
          <div class="total"><div class="sup">Spiff a pagar</div><div class="monto">${esc(usd(v.totalSpiff))}</div></div>
        </header>
        <p class="nota">Se gana el spiff por cada meta completa de la regla (monto sin IVA o unidades). Solo cuentan las facturas de Odoo dentro de las fechas de cada regla; las notas de crédito restan.</p>
        ${reglas || `<p class="nota">No vendió de las marcas o productos con regla este mes.</p>`}
        <footer>
          <div class="firma">Elaborado por</div>
          <div class="firma">Aprobado por</div>
          <div class="firma">Recibido por (${esc(v.nombre)})</div>
        </footer>
      </article>`;
  }).join("");

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(`Soporte Spiff ${sede} ${ctx.mes}`)}</title><style>
    @page { size: letter; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; margin: 0; font-size: 11px; }
    .hoja { page-break-after: always; }
    .hoja:last-child { page-break-after: auto; }
    header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f172a; padding-bottom: 6px; margin-bottom: 8px; }
    h1 { font-size: 20px; margin: 2px 0 0; }
    .sup { font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: .04em; }
    .total { text-align: right; }
    .monto { font-size: 22px; font-weight: 700; }
    .nota { color: #64748b; font-size: 10px; margin: 0 0 10px; }
    .regla { margin-bottom: 12px; break-inside: avoid-page; }
    .regla-cab { display: flex; justify-content: space-between; font-weight: 700; font-size: 13px; background: #f1f5f9; padding: 5px 8px; border-radius: 4px; }
    .calculo { margin: 4px 0 6px; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; font-size: 9px; text-transform: uppercase; color: #64748b; border-bottom: 1px solid #cbd5e1; padding: 3px 4px; }
    td { border-bottom: 1px solid #e2e8f0; padding: 3px 4px; vertical-align: top; }
    tfoot td { font-weight: 700; border-top: 1px solid #94a3b8; border-bottom: 0; }
    .num { text-align: right; white-space: nowrap; }
    .nowrap { white-space: nowrap; }
    .nc td { color: #b91c1c; }
    .lineas { color: #64748b; font-size: 9px; margin-top: 1px; }
    footer { display: flex; gap: 24px; margin-top: 40px; }
    .firma { flex: 1; border-top: 1px solid #0f172a; padding-top: 4px; font-size: 10px; text-align: center; }
  </style></head><body>${hojas}</body></html>`;
}

/** Abre el diálogo de impresión (también "Guardar como PDF") con el soporte. */
export function imprimirSoporte(vendedores: SpiffVendedor[], ctx: Contexto) {
  const marco = document.createElement("iframe");
  marco.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  marco.onload = () => {
    marco.contentWindow?.focus();
    marco.contentWindow?.print();
    setTimeout(() => marco.remove(), 60_000);
  };
  marco.srcdoc = htmlSoporte(vendedores, ctx);
  document.body.appendChild(marco);
}

