import { query } from "@/lib/db";
import { callOdooRPCEstricto } from "@/lib/odoo";
import { casosDelVendedor } from "@/lib/rma/vendedor";
import { casosConPlazo, type CasoConPlazo } from "@/lib/rma/plazosCasos";
import { PLAZOS } from "@/lib/rma/plazos";
import { esVendedorRetirado } from "@/lib/vendedores/retirados";

/**
 * Equipos por llegar de los clientes de un vendedor: tickets de RMA abiertos
 * (etapa "por_llegar" de lib/rma/plazos.ts) cuyo equipo el cliente todavía no
 * mandó. Pantalla /vendedores/equipos-por-llegar, aviso del panel
 * (components/vendedores/rma/AvisoPorLlegar.tsx) y el correo al vendedor a los
 * `PLAZOS.porLlegar.aviso` (3) días hábiles (lib/rma/alertasCorreo.ts).
 *
 * Qué casos son del vendedor es lo mismo que "RMA de mis clientes"
 * (`casosDelVendedor`).
 */

/** Días hábiles sin llegar desde los que se avisa al vendedor. */
export const DIAS_AVISO_VENDEDOR = PLAZOS.porLlegar.aviso;

/** El aviso del panel se pide cada pocos minutos desde cada pestaña: se guarda un rato. */
const CACHE_MS = 5 * 60_000;
const cache = new Map<number, { hasta: number; ids: Set<number> }>();

async function idsDelVendedor(sellerId: number): Promise<Set<number>> {
  const c = cache.get(sellerId);
  if (c && c.hasta > Date.now()) return c.ids;
  const ids = new Set(await casosDelVendedor(sellerId));
  cache.set(sellerId, { hasta: Date.now() + CACHE_MS, ids });
  return ids;
}

export const atrasadoParaVendedor = (c: CasoConPlazo): boolean =>
  (c.plazo.porLlegar?.dias ?? 0) >= DIAS_AVISO_VENDEDOR;

/** Los casos por llegar de los clientes del vendedor `sellerId` (uid de Odoo), los más viejos primero. */
export async function porLlegarDelVendedor(sellerId: number): Promise<CasoConPlazo[]> {
  const [ids, casos] = await Promise.all([idsDelVendedor(sellerId), casosConPlazo()]);
  return casos.filter((c) => c.plazo.etapa === "por_llegar" && ids.has(c.id));
}

/** Todos los casos por llegar (SuperAdmin). */
export async function porLlegarTodos(): Promise<CasoConPlazo[]> {
  return (await casosConPlazo()).filter((c) => c.plazo.etapa === "por_llegar");
}

type M2O = [number, string] | false | null | undefined;
const m2o = (v: M2O): number | null => (Array.isArray(v) ? Number(v[0]) : null);

export type VendedorAviso = { uid: number; nombre: string; email: string };

/**
 * El vendedor de cada caso, al revés de `casosDelVendedor`: el vendedor del
 * cliente del caso (`odoo_partner_id`, o su empresa) y, si no, el de la factura
 * (`invoice_user_id`, o el vendedor del cliente facturado). El cruce por nombre
 * de "RMA de mis clientes" no se usa aquí: un ticket del portal trae cliente y
 * factura, y un correo no debe salir por un nombre parecido. Un vendedor
 * retirado o sin correo no recibe nada.
 */
export async function vendedoresDeCasos(casos: CasoConPlazo[]): Promise<Map<number, VendedorAviso>> {
  const res = new Map<number, VendedorAviso>();
  if (!casos.length) return res;

  const filas = (
    await query(
      `SELECT id, odoo_partner_id, invoice_number, company_id FROM rma_cases WHERE id IN (${casos.map(() => "?").join(",")})`,
      casos.map((c) => c.id),
    )
  ).rows as { id: number; odoo_partner_id: number | null; invoice_number: string | null; company_id: number | null }[];

  // Vendedor de cada cliente (el suyo o el de su empresa).
  const partnerIds = [...new Set(filas.map((f) => Number(f.odoo_partner_id)).filter((n) => n > 0))];
  const vendedorDePartner = new Map<number, number>();
  if (partnerIds.length) {
    const socios =
      (await callOdooRPCEstricto<any[]>("res.partner", "read", [partnerIds], {
        fields: ["user_id", "commercial_partner_id"],
        context: { active_test: false },
      })) || [];
    const empresas = [...new Set(socios.map((p) => m2o(p.commercial_partner_id)).filter((n): n is number => !!n))];
    const vendedorEmpresa = new Map<number, number>();
    if (empresas.length) {
      const e =
        (await callOdooRPCEstricto<any[]>("res.partner", "read", [empresas], {
          fields: ["user_id"],
          context: { active_test: false },
        })) || [];
      for (const x of e) {
        const u = m2o(x.user_id);
        if (u) vendedorEmpresa.set(Number(x.id), u);
      }
    }
    for (const p of socios) {
      const u = m2o(p.user_id) ?? vendedorEmpresa.get(m2o(p.commercial_partner_id) ?? -1) ?? null;
      if (u) vendedorDePartner.set(Number(p.id), u);
    }
  }

  // Facturas de los casos que no se resolvieron por el cliente.
  const sinVendedor = filas.filter((f) => !vendedorDePartner.has(Number(f.odoo_partner_id)) && String(f.invoice_number || "").trim());
  const vendedorDeFactura = new Map<string, number>();
  if (sinVendedor.length) {
    const numeros = [...new Set(sinVendedor.flatMap((f) => [String(f.invoice_number).trim(), String(f.invoice_number).trim().toUpperCase()]))];
    const facturas =
      (await callOdooRPCEstricto<any[]>(
        "account.move",
        "search_read",
        [[["name", "in", numeros], ["move_type", "=", "out_invoice"]]],
        { fields: ["name", "company_id", "invoice_user_id", "commercial_partner_id"] },
      )) || [];
    const clientes = [...new Set(facturas.map((f) => m2o(f.commercial_partner_id)).filter((n): n is number => !!n))];
    const vendedorCliente = new Map<number, number>();
    if (clientes.length) {
      const c =
        (await callOdooRPCEstricto<any[]>("res.partner", "read", [clientes], {
          fields: ["user_id"],
          context: { active_test: false },
        })) || [];
      for (const x of c) {
        const u = m2o(x.user_id);
        if (u) vendedorCliente.set(Number(x.id), u);
      }
    }
    for (const f of facturas) {
      // Cada sede numera sus facturas: la llave lleva la sede.
      const u = vendedorCliente.get(m2o(f.commercial_partner_id) ?? -1) ?? m2o(f.invoice_user_id);
      if (u) vendedorDeFactura.set(`${m2o(f.company_id)}|${String(f.name).toUpperCase()}`, u);
    }
  }

  const uidDeCaso = new Map<number, number>();
  for (const f of filas) {
    const u =
      vendedorDePartner.get(Number(f.odoo_partner_id)) ??
      vendedorDeFactura.get(`${f.company_id}|${String(f.invoice_number || "").trim().toUpperCase()}`);
    if (u && !esVendedorRetirado(u)) uidDeCaso.set(Number(f.id), u);
  }

  const uids = [...new Set(uidDeCaso.values())];
  if (!uids.length) return res;
  const usuarios =
    (await callOdooRPCEstricto<any[]>("res.users", "read", [uids], {
      fields: ["name", "login", "email", "active"],
      context: { active_test: false },
    })) || [];
  const porUid = new Map<number, VendedorAviso>();
  for (const u of usuarios) {
    if (!u.active || esVendedorRetirado([Number(u.id), String(u.name || "")])) continue;
    const email = String(u.email || u.login || "").trim();
    if (email.includes("@")) porUid.set(Number(u.id), { uid: Number(u.id), nombre: String(u.name || ""), email });
  }
  for (const [caso, uid] of uidDeCaso) {
    const v = porUid.get(uid);
    if (v) res.set(caso, v);
  }
  return res;
}
