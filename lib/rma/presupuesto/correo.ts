import { query } from "@/lib/db";
import { emailDeContacto, origenPortal, resolverEmailCliente } from "@/lib/rma/emailReparado";
import { productosParaCorreo } from "@/lib/rma/items";
import { urlWebhookRma } from "@/lib/rma/webhook";
import { SLUGS_SUCURSAL } from "@/lib/servicio-tecnico/sucursales";
import {
  desmarcarRecordatorio,
  marcarRecordatorio,
  presupuestoPublico,
  presupuestosParaRecordar,
  type Presupuesto,
} from "@/lib/rma/presupuesto/datos";
import { ETIQUETA_TIPO } from "@/lib/rma/presupuesto/tipos";

/**
 * Correos del presupuesto previo, por el flujo de n8n «RMA - Notification»
 * (sale desde la cuenta de RMA de la sede del caso):
 *
 *   rma_presupuesto            al cliente: «tu presupuesto está listo» o el
 *                              recordatorio (`tipo`), con las líneas y el botón
 *                              a su enlace de seguimiento para responder
 *   rma_presupuesto_respondido a RMA de la sede: el cliente aceptó o rechazó
 *
 * Solo casos del portal: los del panel no tienen enlace de seguimiento y su
 * respuesta la anota RMA.
 */

/**
 * Dominio público del panel para los enlaces del correo: los avisos pueden
 * salir de la API pública (otro dominio, el del portal) o del cron (localhost),
 * y la plantilla de n8n descarta los enlaces que no son de supricom.com.ve.
 */
export function basePanel(): string {
  return (process.env.APP_PUBLIC_URL || process.env.NEXT_PUBLIC_APP_URL || "https://panel.supricom.com.ve").replace(/\/+$/, "");
}

async function caso(caseId: number) {
  const r = await query(
    `SELECT id, case_number, origen, company_id, odoo_partner_id, tracking_token, client_name FROM rma_cases WHERE id = ?`,
    [caseId],
  );
  return (r.rows as any[])[0] || null;
}

async function enviar(payload: unknown): Promise<boolean> {
  const url = urlWebhookRma();
  if (!url) return false;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  return res.ok;
}

/** Al cliente: el presupuesto nuevo o su recordatorio. true si salió hacia n8n. */
export async function avisarPresupuestoCliente(caseId: number, tipo: "enviado" | "recordatorio"): Promise<boolean> {
  if (!urlWebhookRma()) return false;
  const c = await caso(caseId);
  if (!c || c.origen !== "portal" || !c.tracking_token) return false;
  const slug = c.company_id ? SLUGS_SUCURSAL[c.company_id] : undefined;
  if (!slug) return false;
  const p = await presupuestoPublico(caseId);
  if (!p || p.estado !== "enviado") return false;
  const email = (await resolverEmailCliente(c.odoo_partner_id)) || (await emailDeContacto(c.id));
  if (!email) {
    console.warn(`[rma/presupuesto] caso ${c.case_number}: sin email del cliente, no se avisa el presupuesto`);
    return false;
  }
  const portal = origenPortal(basePanel()).replace(/\/+$/, "");
  return enviar({
    evento: "rma_presupuesto",
    company_id: c.company_id ?? null,
    correo: {
      tipo,
      destinatario: email,
      nombre_cliente: c.client_name || "",
      case_number: c.case_number,
      moneda: p.moneda,
      total: p.total,
      monto_si_rechaza: p.monto_si_rechaza,
      nota: p.nota,
      responder_antes: p.responder_antes,
      lineas: p.lineas.map((l) => ({
        tipo: ETIQUETA_TIPO[l.tipo],
        concepto: l.concepto,
        producto: l.producto,
        cantidad: l.cantidad,
        precio: l.precio,
        subtotal: l.subtotal,
      })),
      productos: await productosParaCorreo(caseId),
      link_consulta: `${portal}/es/servicio-tecnico/${slug}/consultar?token=${c.tracking_token}#presupuesto`,
    },
  });
}

/** A RMA de la sede: el cliente respondió por su enlace. */
export async function avisarRespuestaRma(caseId: number, p: Presupuesto): Promise<void> {
  const c = await caso(caseId);
  if (!c) return;
  await enviar({
    evento: "rma_presupuesto_respondido",
    company_id: c.company_id ?? null,
    correo: {
      para: "rma_sede",
      case_number: c.case_number,
      cliente: c.client_name || "",
      respuesta: p.estado,
      nombre: p.respuesta_nombre,
      motivo: p.motivo_rechazo,
      total: p.total,
      monto_si_rechaza: p.monto_si_rechaza,
      link_panel: `${basePanel()}/es/rma/casos/${c.id}`,
    },
  });
}

/**
 * Recordatorio al cliente que no responde el presupuesto (al 2.º día hábil),
 * una vez por presupuesto. Lo corre el cron de alertas de plazos de RMA.
 */
export async function enviarRecordatoriosPresupuesto(dry = false): Promise<{ pendientes: number; enviados: number }> {
  const lista = await presupuestosParaRecordar();
  if (dry) return { pendientes: lista.length, enviados: 0 };
  let enviados = 0;
  for (const p of lista) {
    if (!(await marcarRecordatorio(p.id))) continue;
    const ok = await avisarPresupuestoCliente(p.case_id, "recordatorio").catch(() => false);
    if (ok) enviados++;
    // Si no salió (n8n caído) se reintenta en la próxima pasada; si el caso no
    // tiene enlace o correo, igual queda marcado: no hay a quién recordarle.
    else if (urlWebhookRma()) await desmarcarRecordatorio(p.id);
  }
  return { pendientes: lista.length, enviados };
}
