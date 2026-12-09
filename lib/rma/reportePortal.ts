import { query } from "@/lib/db";
import { callOdooRPC } from "@/lib/odoo";
import { facturasSmartbit } from "@/lib/rma/buscarCompras";
import { buscarFacturaConSeriales, normalizarDocumento } from "@/lib/servicio-tecnico/factura";
import { NOMBRES_SUCURSAL, SLUGS_SUCURSAL } from "@/lib/servicio-tecnico/sucursales";

/**
 * Buscar Factura de RMA: con qué datos acepta el portal de servicio técnico
 * esta factura, para decírselo al cliente que no logra reportar su equipo.
 *
 * El portal pide sede + número + RIF (app/api/servicio-tecnico/factura). Los
 * RIF candidatos son el del cliente en Odoo y el que guardó Smartbit, que a
 * veces son distintos (el de Smartbit puede venir sin la letra o con otro
 * número). Cada uno se prueba con la misma función del portal, así lo que
 * dice la pantalla es lo que va a pasar: nada se supone.
 */

export type RifPortal = { rif: string; fuente: "odoo" | "smartbit"; acepta: boolean };

export type ReportePortal = {
  /** La factura existe para el portal (en Odoo o en Smartbit) en esa sede. */
  encontrada: boolean;
  /** Varias facturas con ese número en la sede: el cliente tiene que escribirlo completo. */
  ambigua: boolean;
  sede: number;
  sedeNombre: string;
  numero: string;
  url: string;
  rifs: RifPortal[];
  /** El item del serial buscado en esa factura, si está. */
  enFactura: boolean | null;
  producto: {
    codigo: string;
    nombre: string;
    marca: string;
    categoria: string;
    productoId: number | null;
    garantia: { estado: string; fecha_vencimiento: string | null } | null;
  } | null;
  cliente: string;
};

export type CasoDelSerial = {
  id: number;
  caso: string;
  estado: string;
  sede: number | null;
  cliente: string;
  creado: string | null;
};

const PORTAL_HOST = (process.env.PORTAL_HOSTS || "servicio.supricom.com.ve").split(",")[0].trim();
const mismo = (a: string, b: string) => a.replace(/\s/g, "").toUpperCase() === b.replace(/\s/g, "").toUpperCase();

/** El RIF del cliente de la factura en Odoo (el del partner comercial si el contacto no tiene). */
async function rifEnOdoo(partnerId: number | null): Promise<string> {
  if (!partnerId) return "";
  const filas = await callOdooRPC<any[]>("res.partner", "read", [[partnerId]], {
    fields: ["vat", "commercial_partner_id"],
  });
  const p = filas?.[0];
  if (!p) return "";
  if (p.vat) return String(p.vat);
  const comercial = Array.isArray(p.commercial_partner_id) ? p.commercial_partner_id[0] : null;
  if (!comercial || comercial === partnerId) return "";
  const c = await callOdooRPC<any[]>("res.partner", "read", [[comercial]], { fields: ["vat"] });
  return c?.[0]?.vat ? String(c[0].vat) : "";
}

export async function reportePortal(numero: string, sede: number, serial = ""): Promise<ReportePortal> {
  const base: ReportePortal = {
    encontrada: false,
    ambigua: false,
    sede,
    sedeNombre: NOMBRES_SUCURSAL[sede] ?? "",
    numero,
    url: `https://${PORTAL_HOST}/es/servicio-tecnico/${SLUGS_SUCURSAL[sede] ?? ""}`,
    rifs: [],
    enFactura: null,
    producto: null,
    cliente: "",
  };

  const sinRif = await buscarFacturaConSeriales(numero, undefined, sede, { smartbit: true });
  if (sinRif.estado === "ambiguo") return { ...base, ambigua: true };
  if (sinRif.estado !== "ok") return base;

  const buscado = serial.trim();
  const item = buscado ? sinRif.items.find((i) => i.serial && mismo(i.serial, buscado)) : undefined;

  const [rifOdoo, smartbit] = await Promise.all([
    rifEnOdoo(sinRif.partner_id).catch(() => ""),
    facturasSmartbit(sinRif.factura.numero, sede).catch(() => []),
  ]);
  const rifSmartbit = smartbit.find((f) => !f.devolucion && f.rif)?.rif ?? "";

  const candidatos: { rif: string; fuente: RifPortal["fuente"] }[] = [];
  for (const [rif, fuente] of [
    [rifOdoo, "odoo"],
    [rifSmartbit, "smartbit"],
  ] as const) {
    const limpio = normalizarDocumento(rif);
    if (limpio && !candidatos.some((c) => normalizarDocumento(c.rif) === limpio)) candidatos.push({ rif: limpio, fuente });
  }
  const rifs = await Promise.all(
    candidatos.map(async (c) => {
      const r = await buscarFacturaConSeriales(sinRif.factura.numero, c.rif, sede, { smartbit: true }).catch(() => null);
      return { ...c, acepta: r?.estado === "ok" };
    }),
  );

  return {
    ...base,
    encontrada: true,
    numero: sinRif.factura.numero,
    rifs,
    enFactura: buscado ? Boolean(item) : null,
    producto: item
      ? {
          codigo: item.codigo,
          nombre: item.nombre,
          marca: item.marca,
          categoria: item.categoria,
          productoId: item.producto_id || null,
          garantia: item.garantia
            ? { estado: item.garantia.estado, fecha_vencimiento: item.garantia.fecha_vencimiento }
            : null,
        }
      : null,
    cliente: sinRif.cliente.nombre.trim(),
  };
}

/**
 * Los casos de RMA que ya tienen este serial, de cualquier factura: el que
 * marca el portal es solo el de la misma factura. Los casos de antes de
 * rma_case_items guardaban el serial en rma_cases.serial_quantity.
 */
export async function casosDelSerial(serial: string): Promise<CasoDelSerial[]> {
  const limpio = serial.replace(/\s/g, "").toUpperCase();
  if (limpio.length < 3) return [];
  const r = await query(
    `SELECT DISTINCT c.id, c.case_number, c.status, c.company_id, c.client_name, c.created_at
       FROM rma_cases c
       LEFT JOIN rma_case_items i ON i.case_id = c.id
      WHERE UPPER(REPLACE(i.serial, ' ', '')) = ? OR UPPER(REPLACE(c.serial_quantity, ' ', '')) = ?
      ORDER BY c.id DESC
      LIMIT 10`,
    [limpio, limpio],
  );
  return (r.rows as any[]).map((f) => ({
    id: Number(f.id),
    caso: String(f.case_number || ""),
    estado: String(f.status || ""),
    sede: f.company_id ? Number(f.company_id) : null,
    cliente: String(f.client_name || ""),
    creado: f.created_at ? new Date(f.created_at).toISOString() : null,
  }));
}
