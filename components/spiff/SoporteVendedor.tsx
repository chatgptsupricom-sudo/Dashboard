"use client";

import { Fragment, useState } from "react";
import { ChevronDown, Download, ExternalLink, FileText, Printer } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import InvoiceDetailView from "@/components/cxc/InvoiceDetailView";
import {
  ESTADO_PAGO, avance, enModo, enlaceFacturaOdoo, etiquetaMes, explicacion, fechaCorta, nombreRegla, nombreSede, num, usd,
  type DetalleSpiff, type FacturaSpiff, type SpiffVendedor,
} from "@/lib/spiff/presentacion";
import { excelSoporte, imprimirSoporte } from "@/lib/spiff/soporte";

function Barra({ valor }: { valor: number }) {
  return (
    <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
      <div className="h-full rounded-full bg-amber-500" style={{ width: `${Math.min(100, Math.max(0, valor * 100))}%` }} />
    </div>
  );
}

/** Facturas y NC de una regla; `onAbrir` (ver el detalle de la factura) es opcional. */
export function TablaFacturas({ d, onAbrir }: { d: DetalleSpiff; onAbrir?: (f: FacturaSpiff) => void }) {
  const [abierta, setAbierta] = useState<number | null>(null);
  const facturas = d.facturas || [];
  if (facturas.length === 0) return <p className="text-xs text-slate-500">Sin facturas en el mes para esta regla.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full text-xs min-w-[520px]">
        <thead>
          <tr className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
            <th className="px-3 py-2 text-left font-semibold">Documento</th>
            <th className="px-3 py-2 text-left font-semibold">Fecha</th>
            <th className="px-3 py-2 text-left font-semibold">Cliente</th>
            <th className="px-3 py-2 text-left font-semibold">Cobro</th>
            <th className="px-3 py-2 text-right font-semibold">Unid.</th>
            <th className="px-3 py-2 text-right font-semibold">Sin IVA</th>
            <th className="w-14" />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {facturas.map((f) => {
            const pago = ESTADO_PAGO[f.estadoPago];
            const expandida = abierta === f.id;
            return (
              <Fragment key={f.id}>
                <tr className={`hover:bg-slate-50 cursor-pointer ${f.notaCredito ? "text-red-700" : "text-slate-700"}`} onClick={() => setAbierta(expandida ? null : f.id)}>
                  <td className="px-3 py-2 whitespace-nowrap font-medium">
                    <ChevronDown size={12} className={`inline mr-1 text-slate-400 transition-transform ${expandida ? "rotate-180" : ""}`} />
                    {f.numero}
                    {f.notaCredito && <span className="ml-1.5 rounded bg-red-50 px-1 py-0.5 text-[9px] font-bold text-red-600">NC</span>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">{fechaCorta(f.fecha)}</td>
                  <td className="px-3 py-2 max-w-[180px] truncate" title={f.cliente}>{f.cliente}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {pago ? <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${pago.clase}`}>{pago.texto}</span> : <span className="text-slate-400">—</span>}
                  </td>
                  <td className={`px-3 py-2 text-right tabular-nums ${d.modo === "cantidad" ? "font-semibold" : ""}`}>{num(f.cantidad)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${d.modo === "monto" ? "font-semibold" : ""}`}>{usd(f.monto)}</td>
                  <td className="px-2 py-2 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    {onAbrir && <button onClick={() => onAbrir(f)} title="Ver la factura" className="p-1 rounded hover:bg-slate-100 text-slate-500"><FileText size={13} /></button>}
                    <a href={enlaceFacturaOdoo(f.id)} target="_blank" rel="noreferrer" title="Abrir en Odoo" className="inline-block p-1 rounded hover:bg-slate-100 text-slate-500"><ExternalLink size={13} /></a>
                  </td>
                </tr>
                {expandida && (
                  <tr className="bg-slate-50/70">
                    <td colSpan={7} className="px-3 py-2">
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Líneas que cuentan para la regla</p>
                      <ul className="space-y-0.5">
                        {(f.lineas || []).map((l, i) => (
                          <li key={i} className="flex justify-between gap-3 text-[11px] text-slate-600">
                            <span className="min-w-0 truncate">{num(l.cantidad)} × {l.codigo && <span className="font-mono text-slate-400">[{l.codigo}] </span>}{l.producto}</span>
                            <span className="tabular-nums shrink-0">{usd(l.monto)}</span>
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="bg-slate-50 font-semibold text-slate-800">
            <td colSpan={4} className="px-3 py-2 text-[11px]">Total que cuenta ({facturas.length} {facturas.length === 1 ? "documento" : "documentos"})</td>
            <td className="px-3 py-2 text-right tabular-nums">{num(d.cantidad)}</td>
            <td className="px-3 py-2 text-right tabular-nums">{usd(d.monto)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/**
 * El soporte del spiff de un vendedor en el mes: regla por regla, cómo se
 * calculó y las facturas (y NC) de Odoo que lo componen, con descarga en
 * Excel y hoja para imprimir.
 */
export default function SoporteVendedor({ vendedor, mes, companyId }: { vendedor: SpiffVendedor; mes: string; companyId: number | null }) {
  const [abiertas, setAbiertas] = useState<Set<number>>(() => new Set(vendedor.detalle.filter((d) => d.spiff > 0).map((d) => d.reglaId)));
  const [factura, setFactura] = useState<FacturaSpiff | null>(null);
  const ctx = { mes, companyId };
  const alternar = (id: number) => setAbiertas((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-slate-200 px-5 pt-5 pb-4 pr-12">
        <p className="text-xs font-medium text-slate-500">Soporte del spiff · {nombreSede(companyId)} · {etiquetaMes(mes)}</p>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-xl font-bold text-slate-900">{vendedor.nombre}</h2>
          <div className="text-right">
            <p className="text-[11px] text-slate-500">Spiff a pagar</p>
            <p className={`text-2xl font-bold tabular-nums ${vendedor.totalSpiff > 0 ? "text-emerald-700" : "text-slate-400"}`}>{usd(vendedor.totalSpiff)}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={() => excelSoporte([vendedor], ctx, vendedor.nombre)} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50">
            <Download size={14} /> Excel
          </button>
          <button onClick={() => imprimirSoporte([vendedor], ctx)} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50">
            <Printer size={14} /> Imprimir o PDF
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
        {vendedor.detalle.length === 0 && (
          <p className="text-sm text-slate-500">No vendió de las marcas o productos con regla este mes.</p>
        )}
        {vendedor.detalle.map((d) => {
          const abierta = abiertas.has(d.reglaId);
          const a = avance(d);
          return (
            <section key={d.reglaId} className={`rounded-2xl border ${d.spiff > 0 ? "border-emerald-200" : "border-slate-200"} bg-white`}>
              <button onClick={() => alternar(d.reglaId)} className="w-full text-left px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">{nombreRegla(d.marca, d.producto)}</p>
                    <p className="mt-0.5 text-xs text-slate-600">{explicacion(d)}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={`text-base font-bold tabular-nums ${d.spiff > 0 ? "text-emerald-700" : "text-slate-400"}`}>{usd(d.spiff)}</p>
                    <ChevronDown size={16} className={`ml-auto text-slate-400 transition-transform ${abierta ? "rotate-180" : ""}`} />
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-3">
                  <div className="flex-1"><Barra valor={a.parte} /></div>
                  <span className="text-[10px] text-slate-500 whitespace-nowrap">Próxima meta: faltan {enModo(d.modo, a.falta, 0)}</span>
                </div>
              </button>
              {abierta && <div className="px-4 pb-4"><TablaFacturas d={d} onAbrir={setFactura} /></div>}
            </section>
          );
        })}
        <p className="pt-1 text-[11px] leading-relaxed text-slate-400">
          Cada fila es una factura o nota de crédito de Odoo del vendedor; solo suman las líneas de la marca o producto de la regla (tócala para verlas) y las notas de crédito restan. «Cobro» es cómo está la factura hoy en Odoo.
        </p>
      </div>

      <Dialog open={!!factura} onOpenChange={(o) => !o && setFactura(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{factura?.numero}</DialogTitle></DialogHeader>
          {factura && <InvoiceDetailView invoiceId={factura.id} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
