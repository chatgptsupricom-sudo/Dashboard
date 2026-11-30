/**
 * «Reclamo de pedido» en Mi cuenta (sección Pedidos). Para el cliente es un reclamo; por dentro es la misma
 * solicitud de nota de crédito que hace el portal de clientes (lib/notas-credito/cliente.ts, `origen = 'cliente'`):
 * entra en «Por preaprobar» y sigue el flujo de aprobación de siempre. Aquí no se pide número de factura + RIF:
 * la factura se comprueba con la sesión (una factura publicada de las fichas que el cliente ve al entrar).
 * Nada de lo que ve el cliente lleva montos.
 */
import { query } from "@/lib/db";
import { callOdooRPCEstricto } from "@/lib/odoo";
import { crearReclamoMiCuenta, productosParaReclamo } from "@/lib/notas-credito/cliente";
import { ensureTablas } from "@/lib/notas-credito/datos";
import { ErrorNC, obtener } from "@/lib/notas-credito/solicitudes";
import { ETIQUETA_MOTIVO_CLIENTE, etapaCliente, MOTIVOS_CLIENTE, type MotivoCliente } from "@/lib/notas-credito/tipos";
import { reclamoCreado } from "./avisosCuenta";
import type { ClienteOdoo } from "./odoo";
import { COMPANIAS_TIENDA } from "./tipos";

const CTX = { allowed_company_ids: COMPANIAS_TIENDA };
export const MOTIVOS_RECLAMO = MOTIVOS_CLIENTE.map((id) => ({ id, nombre: ETIQUETA_MOTIVO_CLIENTE[id] }));
const ETAPA_RECLAMO: Record<string, string> = { en_revision: "En revisión", aprobada: "Aprobado", emitida: "Resuelto", rechazada: "No procede" };

export class ReclamoNoDisponible extends Error {}

/**
 * Los errores del flujo de notas de crédito, en palabras del reclamo: el cliente nunca lee «nota de crédito».
 */
export function textoDeReclamo(texto: string): string {
  return texto
    .replace(/Esta sucursal todavía no recibe solicitudes de nota de crédito por aquí\./, "Esta sede todavía no recibe reclamos por aquí.")
    .replace(/ya está en la nota de crédito NC-\d+/g, "ya está en otro reclamo")
    .replace(/queda por acreditar/g, "queda por reclamar")
    .replace(/(la |una )?nota de crédito/gi, "el reclamo")
    .replace(/por solicitud/g, "por reclamo");
}
async function enPalabrasDeReclamo<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof ErrorNC) throw new ErrorNC(textoDeReclamo(e.message), e.status);
    throw e;
  }
}

/** Una factura del cliente (publicada, de sus fichas, de una sede de la tienda). */
async function facturaDelCliente(c: ClienteOdoo, facturaId: number): Promise<{ id: number; companyId: number }> {
  const [f] = (await callOdooRPCEstricto<any[]>("account.move", "search_read", [[
    ["id", "=", facturaId], ["partner_id", "child_of", c.partners], ["move_type", "=", "out_invoice"], ["state", "=", "posted"], ["company_id", "in", COMPANIAS_TIENDA],
  ]], { fields: ["id", "company_id"], limit: 1, context: CTX })) || [];
  if (!f) throw new ReclamoNoDisponible("Factura no encontrada");
  return { id: f.id, companyId: Number(f.company_id[0]) };
}

/** Los productos de una de sus facturas que puede reclamar (con sus seriales), sin precios. */
export async function productosDeReclamo(c: ClienteOdoo, facturaId: number) {
  const f = await facturaDelCliente(c, facturaId);
  return { ...(await enPalabrasDeReclamo(() => productosParaReclamo(f.companyId, f.id))), motivos: MOTIVOS_RECLAMO };
}

export async function crearReclamo(c: ClienteOdoo, correo: string, d: { facturaId: number; lineas: unknown; motivo: unknown; detalle: unknown; telefono: unknown }, origen: string) {
  const f = await facturaDelCliente(c, d.facturaId);
  const r = await enPalabrasDeReclamo(() => crearReclamoMiCuenta({
    companyId: f.companyId, facturaId: f.id, lineas: Array.isArray(d.lineas) ? d.lineas : [],
    motivoTipo: String(d.motivo || ""), detalle: String(d.detalle || "").slice(0, 2000), telefono: String(d.telefono || ""), email: correo, origenPeticion: origen,
  }));
  // Le confirma por correo que lo recibimos y queda en seguimiento para avisarle cuando avance (avisosCuenta.ts).
  // Si eso falla, el reclamo ya está hecho: no se le dice que falló.
  await reclamoCreado(r.id, correo, c.empresa).catch((e) => console.error(`[tienda-web/reclamos] aviso de R-${r.id}:`, e?.message));
  return { id: r.id, numero: `R-${r.id}` };
}

/** Sus reclamos (de sus facturas), lo más nuevo primero, con la etapa en palabras del cliente. */
export async function reclamosDe(c: ClienteOdoo) {
  const facturas = (await callOdooRPCEstricto<number[]>("account.move", "search", [[
    ["partner_id", "child_of", c.partners], ["move_type", "=", "out_invoice"], ["state", "=", "posted"], ["company_id", "in", COMPANIAS_TIENDA],
  ]], { limit: 5000, context: CTX })) || [];
  if (!facturas.length) return [];
  await ensureTablas();
  const r = await query(
    `SELECT id FROM nc_solicitudes WHERE origen = 'cliente' AND factura_id IN (${facturas.map(() => "?").join(",")}) ORDER BY id DESC LIMIT 60`,
    facturas,
  );
  const salida = [];
  for (const { id } of r.rows as any[]) {
    const s = await obtener(Number(id));
    if (!s) continue;
    const etapa = etapaCliente(s.estado);
    salida.push({
      id: s.id,
      numero: `R-${s.id}`,
      facturaId: s.factura_id,
      factura: s.factura_nombre || "",
      fecha: String(s.created_at || "").slice(0, 10),
      motivo: s.motivo_tipo ? ETIQUETA_MOTIVO_CLIENTE[s.motivo_tipo as MotivoCliente] : "",
      etapa,
      etapaNombre: ETAPA_RECLAMO[etapa] || etapa,
      productos: (s.lineas ?? []).map((l: any) => ({ producto: l.producto, codigo: l.codigo, cantidad: l.cantidad, seriales: l.seriales })),
      documento: etapa === "emitida" ? s.odoo_move_nombre || null : null,
      motivoRechazo: etapa === "rechazada" ? s.motivo_rechazo || null : null,
    });
  }
  return salida;
}
