/**
 * La factura (o nota de crédito) de Odoo en PDF para el cliente en «Mi cuenta». Mismo truco que el recibo de
 * entrega de Seguridad (lib/seguridad/reciboOdoo.ts): Odoo no deja pedir un reporte con la API key
 * (`/report/pdf/…` pide sesión web y `_render_qweb_pdf` es privado), pero al crear el asistente de correo con la
 * plantilla «Factura: Envío» / «Nota de crédito: enviando» Odoo genera el PDF (reporte
 * `account.report_invoice_with_payments`) como adjunto del asistente. **No se envía nada** (eso solo pasa con
 * `action_send_mail`, que no se llama). El adjunto se borra al terminar.
 *
 * Solo una factura del cliente (de las fichas de su sesión), publicada, de una sede de la tienda. El PDF queda
 * 30 min en memoria (lleva los pagos: puede cambiar), y dos pedidos a la vez comparten una sola generación.
 */
import { callOdooRPCEstricto } from "@/lib/odoo";
import type { ClienteOdoo } from "./odoo";
import { COMPANIAS_TIENDA } from "./tipos";

const REPORTE = "account.report_invoice_with_payments";
const VIGENCIA_MS = 30 * 60 * 1000;
const MAX_GUARDADOS = 80;

export class FacturaNoDisponible extends Error {}
type Pdf = { nombre: string; pdf: Buffer };

const guardados = new Map<number, Pdf & { hasta: number }>();
const enCurso = new Map<number, Promise<Pdf>>();
const plantillas = new Map<string, number>();

/** El PDF de una factura suya. FacturaNoDisponible = no es suya, no existe o no está publicada. */
export async function facturaPdf(c: ClienteOdoo, id: number): Promise<Pdf> {
  const [m] = (await callOdooRPCEstricto<any[]>("account.move", "search_read", [[
    ["id", "=", id], ["partner_id", "child_of", c.partners], ["move_type", "in", ["out_invoice", "out_refund"]],
    ["state", "=", "posted"], ["company_id", "in", COMPANIAS_TIENDA],
  ]], { fields: ["id", "name", "move_type", "company_id"], limit: 1, context: { allowed_company_ids: COMPANIAS_TIENDA } })) || [];
  if (!m) throw new FacturaNoDisponible("Factura no encontrada");

  const guardado = guardados.get(id);
  if (guardado && guardado.hasta > Date.now()) return guardado;
  let pedido = enCurso.get(id);
  if (!pedido) {
    pedido = generar(m)
      .then((r) => {
        guardados.set(id, { ...r, hasta: Date.now() + VIGENCIA_MS });
        for (const k of guardados.keys()) { if (guardados.size <= MAX_GUARDADOS) break; guardados.delete(k); }
        return r;
      })
      .finally(() => enCurso.delete(id));
    enCurso.set(id, pedido);
  }
  return pedido;
}

async function plantillaDe(tipo: string): Promise<number> {
  const clave = tipo === "out_refund" ? "nc" : "factura";
  if (plantillas.has(clave)) return plantillas.get(clave)!;
  // «Factura: Envío» y «Nóta de crédito: enviando» (ids 8 y 10 en nov-2026): las de account.move con el reporte.
  const xmlid = clave === "nc" ? "account.email_template_edi_credit_note" : "account.email_template_edi_invoice";
  let id = 0;
  const [ref] = (await callOdooRPCEstricto<any[]>("ir.model.data", "search_read", [[["module", "=", xmlid.split(".")[0]], ["name", "=", xmlid.split(".")[1]]]], { fields: ["res_id"], limit: 1 })) || [];
  if (ref?.res_id) id = Number(ref.res_id);
  if (!id) {
    const [t] = (await callOdooRPCEstricto<any[]>("mail.template", "search_read", [[["model", "=", "account.move"], ["report_template_ids.report_name", "=", REPORTE]]], { fields: ["id"], order: "id asc", limit: 1 })) || [];
    id = Number(t?.id) || 0;
  }
  if (!id) throw new Error("Odoo no tiene la plantilla de correo con la factura en PDF");
  plantillas.set(clave, id);
  return id;
}

async function generar(m: any): Promise<Pdf> {
  const cid = Number(m.company_id?.[0]);
  const ctx = { allowed_company_ids: [cid, ...COMPANIAS_TIENDA.filter((x) => x !== cid)] };
  const asistente = await callOdooRPCEstricto<number>("mail.compose.message", "create", [{
    model: "account.move", res_ids: `[${m.id}]`, template_id: await plantillaDe(m.move_type), composition_mode: "comment",
  }], { context: ctx });
  const [leido] = (await callOdooRPCEstricto<any[]>("mail.compose.message", "read", [[asistente], ["attachment_ids"]], { context: ctx })) || [];
  const ids: number[] = leido?.attachment_ids || [];
  const adjuntos = ids.length ? (await callOdooRPCEstricto<any[]>("ir.attachment", "read", [ids, ["name", "mimetype", "res_model", "datas"]], { context: ctx })) || [] : [];
  // Solo los que generó el asistente: los fijos de la plantilla no se tocan.
  const generados = adjuntos.filter((a) => a.res_model === "mail.compose.message");
  try {
    const pdf = generados.find((a) => a.mimetype === "application/pdf" && a.datas);
    if (!pdf) throw new Error(`Odoo no generó el PDF de ${m.name}`);
    return { nombre: String(pdf.name || `${m.name}.pdf`), pdf: Buffer.from(pdf.datas, "base64") };
  } finally {
    if (generados.length) {
      void callOdooRPCEstricto("ir.attachment", "unlink", [generados.map((a) => a.id)], { context: ctx })
        .catch((e: any) => console.error(`[tienda-web] no se borró el adjunto temporal de ${m.name}:`, e?.message || e));
    }
  }
}
