import { query } from "@/lib/db";
import { callOdooRPC } from "@/lib/odoo";
import { esVendedorRetirado } from "@/lib/vendedores/retirados";
import type { SolicitudNC } from "@/lib/notas-credito/tipos";

const ES_CORREO = /^[^\s@<>,;()]+@[^\s@<>,;()]+\.[^\s@<>,;()]+$/;

const m2oId = (v: unknown): number | null => (Array.isArray(v) && Number(v[0]) > 0 ? Number(v[0]) : null);

/**
 * Correo del vendedor del cliente de la factura, para ponerlo en copia del
 * aviso "procesada" (lo lee n8n de nc_solicitudes.vendedor_email).
 *
 * Vendedor = el de la cartera del cliente en Odoo (res.partner.user_id del
 * partner comercial, en la sede de la factura); si el cliente no tiene, el de
 * la factura (invoice_user_id). Un vendedor retirado no cuenta: sus clientes
 * se reasignan en Odoo. null si no hay ninguno con correo.
 */
async function correoVendedor(facturaId: number, companyId: number): Promise<string | null> {
  const context = { allowed_company_ids: [companyId] };
  const facturas = await callOdooRPC<any[]>("account.move", "read", [[facturaId], ["commercial_partner_id", "invoice_user_id"]], { context });
  const factura = facturas?.[0];
  if (!factura) return null;

  const candidatos: [number, string][] = [];
  const partnerId = m2oId(factura.commercial_partner_id);
  if (partnerId) {
    const partners = await callOdooRPC<any[]>("res.partner", "read", [[partnerId], ["user_id"]], { context });
    if (Array.isArray(partners?.[0]?.user_id)) candidatos.push(partners![0].user_id);
  }
  if (Array.isArray(factura.invoice_user_id)) candidatos.push(factura.invoice_user_id);

  for (const usuario of candidatos) {
    if (esVendedorRetirado(usuario)) continue;
    const usuarios = await callOdooRPC<any[]>("res.users", "read", [[usuario[0]], ["email", "login"]], { context });
    const u = usuarios?.[0];
    const correo = [u?.email, u?.login].map((c) => String(c || "").trim().toLowerCase()).find((c) => ES_CORREO.test(c));
    if (correo) return correo;
  }
  return null;
}

/**
 * Deja guardado en la solicitud el correo del vendedor del cliente antes de
 * avisar que la nota quedó hecha. Si ya estaba, no vuelve a Odoo. Un error
 * no frena el aviso: el correo sale sin el vendedor.
 */
export async function guardarVendedor(sol: SolicitudNC): Promise<void> {
  if (!sol.factura_id || sol.vendedor_email) return;
  try {
    const correo = await correoVendedor(sol.factura_id, sol.company_id);
    if (correo) await query(`UPDATE nc_solicitudes SET vendedor_email = ? WHERE id = ?`, [correo, sol.id]);
  } catch (e: any) {
    console.error(`[notas-credito/vendedor] NC-${sol.id}:`, e?.message);
  }
}
