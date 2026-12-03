/**
 * Pagos reportados por los clientes desde «Mi cuenta» de la tienda web (lib/tienda-web/clientes/pagos.ts), del lado de
 * Cuentas por Cobrar: la lista de su sede con el saldo de hoy de cada factura en Odoo, el comprobante, y «Aplicado» /
 * «Rechazar» (con un motivo que el cliente ve en Mi cuenta y en el correo). Pantalla `/cuentas-por-cobrar/pagos-reportados`
 * (CxC y Administración de su sede, el SuperAdmin elige), APIs `app/api/superadmin/cuentas-por-cobrar/pagos-reportados`.
 *
 * El cron de server.js cada 10 min (`GET /api/cron/tienda-pagos` → `revisarPagosEnOdoo`) da por aplicado un pago en
 * revisión cuando todas sus facturas quedaron sin saldo en Odoo (`aplicado_auto = 1`). No escribe en Odoo.
 */
import { ROLES_ADMINISTRACION } from "@/lib/auth/sedeRol";
import { db } from "@/lib/db";
import { callOdooRPCEstricto } from "@/lib/odoo";
import { avisoPago } from "@/lib/tienda-web/clientes/avisosCuenta";
import { idiomaDeCorreo } from "@/lib/tienda-web/clientes/cuentas";
import { asegurarTablaPagos, facturasDeFila } from "@/lib/tienda-web/clientes/pagos";
import { METODOS_PAGO, NOMBRE_ESTADO_PAGO, redondear, type EstadoPago } from "@/lib/tienda-web/clientes/tipos";

/** Quién ve y decide los pagos reportados: Cuentas por Cobrar y Administración de su sede (el SuperAdmin entra siempre). */
export const ROLES_PAGOS_REPORTADOS = [...ROLES_ADMINISTRACION, "cuentas por cobrar"];

const CTX = { allowed_company_ids: [9, 10, 7], lang: "es_VE" };

export interface PagoReportado {
  id: number;
  numero: string;
  companyId: number;
  empresa: string;
  documento: string;
  correo: string;
  facturas: { id: number; numero: string; saldoAlReportar: number; saldoHoy: number | null }[];
  monto: number;
  moneda: string;
  fecha: string;
  referencia: string;
  metodo: string;
  banco: string;
  nota: string;
  tieneArchivo: boolean;
  archivoMime: string;
  leido: { referencia?: string; monto?: number; moneda?: string; fecha?: string } | null;
  estado: EstadoPago;
  estadoNombre: string;
  motivoRechazo: string;
  notaCxc: string;
  revisadoPor: string;
  revisadoEl: string;
  aplicadoAuto: boolean;
  creado: string;
}

/** Saldo de hoy en Odoo de cada factura (id → saldo). Si Odoo falla, vacío: la lista sale igual, sin el saldo de hoy. */
async function saldosHoy(ids: number[]): Promise<Map<number, number>> {
  const salida = new Map<number, number>();
  const unicos = [...new Set(ids)];
  for (let i = 0; i < unicos.length; i += 200) {
    const filas = (await callOdooRPCEstricto<any[]>("account.move", "read", [unicos.slice(i, i + 200), ["id", "amount_residual_signed"]], { context: CTX })) || [];
    for (const f of filas) salida.set(Number(f.id), redondear(f.amount_residual_signed));
  }
  return salida;
}

const ESTADOS: EstadoPago[] = ["por_revisar", "aplicado", "rechazado"];

/** Los pagos reportados de esas sedes. `estado` vacío = todos; los últimos 300. */
export async function listarPagos(companyIds: number[], estado: string): Promise<{ pagos: PagoReportado[]; conteo: Record<EstadoPago, number>; odooFallo: boolean }> {
  await asegurarTablaPagos();
  if (!companyIds.length) return { pagos: [], conteo: { por_revisar: 0, aplicado: 0, rechazado: 0 }, odooFallo: false };
  const sedes = companyIds.map(() => "?").join(",");
  const [conteoFilas]: any = await db.execute(`SELECT estado, COUNT(*) AS n FROM tienda_pagos WHERE company_id IN (${sedes}) GROUP BY estado`, companyIds);
  const conteo = { por_revisar: 0, aplicado: 0, rechazado: 0 } as Record<EstadoPago, number>;
  for (const f of conteoFilas || []) if (ESTADOS.includes(f.estado)) conteo[f.estado as EstadoPago] = Number(f.n);
  const conEstado = ESTADOS.includes(estado as EstadoPago);
  const [filas]: any = await db.execute(
    `SELECT id, company_id, empresa, documento, correo, facturas_json, monto, moneda, DATE_FORMAT(fecha_pago, '%Y-%m-%d') AS fecha,
            referencia, metodo, banco, nota, archivo_mime, (archivo IS NOT NULL) AS tiene_archivo, leido_json, estado, motivo_rechazo,
            nota_cxc, revisado_por, DATE_FORMAT(revisado_at, '%Y-%m-%d %H:%i') AS revisado, aplicado_auto,
            DATE_FORMAT(creado_at, '%Y-%m-%d %H:%i') AS creado
       FROM tienda_pagos WHERE company_id IN (${sedes}) ${conEstado ? "AND estado = ?" : ""}
      ORDER BY (estado = 'por_revisar') DESC, id DESC LIMIT 300`,
    [...companyIds, ...(conEstado ? [estado] : [])],
  );
  let saldos = new Map<number, number>();
  let odooFallo = false;
  const abiertos = (filas || []).filter((f: any) => f.estado === "por_revisar");
  try {
    saldos = await saldosHoy(abiertos.flatMap((f: any) => facturasDeFila(f).map((x) => x.id)));
  } catch (e: any) {
    odooFallo = true;
    console.error("[cxc/pagos-reportados] saldos de Odoo:", e?.message || e);
  }
  const leido = (t: unknown) => { try { return t ? JSON.parse(String(t)) : null; } catch { return null; } };
  return {
    conteo,
    odooFallo,
    pagos: (filas || []).map((f: any): PagoReportado => ({
      id: Number(f.id),
      numero: `PR-${f.id}`,
      companyId: Number(f.company_id),
      empresa: String(f.empresa || ""),
      documento: String(f.documento || ""),
      correo: String(f.correo || ""),
      facturas: facturasDeFila(f).map((x) => ({ id: x.id, numero: x.numero, saldoAlReportar: x.saldo, saldoHoy: saldos.has(x.id) ? saldos.get(x.id)! : null })),
      monto: Number(f.monto),
      moneda: String(f.moneda),
      fecha: String(f.fecha),
      referencia: String(f.referencia || ""),
      metodo: METODOS_PAGO.find((m) => m.id === f.metodo)?.nombre || String(f.metodo),
      banco: String(f.banco || ""),
      nota: String(f.nota || ""),
      tieneArchivo: Number(f.tiene_archivo) === 1,
      archivoMime: String(f.archivo_mime || ""),
      leido: leido(f.leido_json),
      estado: f.estado as EstadoPago,
      estadoNombre: NOMBRE_ESTADO_PAGO[f.estado as EstadoPago] || String(f.estado),
      motivoRechazo: String(f.motivo_rechazo || ""),
      notaCxc: String(f.nota_cxc || ""),
      revisadoPor: String(f.revisado_por || ""),
      revisadoEl: String(f.revisado || ""),
      aplicadoAuto: Number(f.aplicado_auto) === 1,
      creado: String(f.creado),
    })),
  };
}

/** El comprobante de un pago (solo de esas sedes). */
export async function archivoPago(id: number, companyIds: number[]): Promise<{ mime: string; nombre: string; datos: Buffer } | null> {
  await asegurarTablaPagos();
  if (!companyIds.length) return null;
  const [filas]: any = await db.execute(
    `SELECT archivo, archivo_mime, archivo_nombre FROM tienda_pagos WHERE id = ? AND company_id IN (${companyIds.map(() => "?").join(",")}) AND archivo IS NOT NULL`,
    [id, ...companyIds],
  );
  const f = filas?.[0];
  return f ? { mime: String(f.archivo_mime || "application/octet-stream"), nombre: String(f.archivo_nombre || `PR-${id}`), datos: Buffer.from(f.archivo) } : null;
}

export class ErrorDecision extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const filaPago = async (id: number) => {
  const [filas]: any = await db.execute(
    "SELECT id, company_id, empresa, documento, correo, facturas_json, monto, moneda, DATE_FORMAT(fecha_pago, '%Y-%m-%d') AS fecha, referencia, metodo, estado FROM tienda_pagos WHERE id = ?",
    [id],
  );
  return filas?.[0] || null;
};
const comoAviso = (f: any) => ({
  id: Number(f.id), companyId: Number(f.company_id), empresa: String(f.empresa || ""), documento: String(f.documento || ""), correo: String(f.correo),
  facturas: facturasDeFila(f), monto: Number(f.monto), moneda: String(f.moneda), referencia: String(f.referencia || ""),
  metodo: METODOS_PAGO.find((m) => m.id === f.metodo)?.nombre || String(f.metodo), fecha: String(f.fecha),
});

/**
 * Decide un pago en revisión: «aplicar» (nota opcional, solo para el panel) o «rechazar» (motivo obligatorio, lo ve el
 * cliente). «reabrir» vuelve un pago decidido a revisión (sin correo). Solo pagos de esas sedes; el UPDATE con el
 * estado anterior evita que dos personas decidan lo mismo a la vez (409).
 */
export async function decidirPago(id: number, companyIds: number[], quien: string, accion: string, texto: string) {
  await asegurarTablaPagos();
  const f = await filaPago(id);
  if (!f || !companyIds.includes(Number(f.company_id))) throw new ErrorDecision("Pago no encontrado", 404);
  const limpio = String(texto || "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 500);
  if (accion === "reabrir") {
    if (f.estado === "por_revisar") return { estado: "por_revisar" as EstadoPago };
    const [up]: any = await db.execute(
      "UPDATE tienda_pagos SET estado = 'por_revisar', motivo_rechazo = NULL, revisado_por = ?, revisado_at = NOW(), aplicado_auto = 0 WHERE id = ? AND estado = ?",
      [quien, id, f.estado],
    );
    if (!Number(up?.affectedRows)) throw new ErrorDecision("Alguien lo cambió mientras tanto. Recarga la lista.", 409);
    return { estado: "por_revisar" as EstadoPago };
  }
  if (accion !== "aplicar" && accion !== "rechazar") throw new ErrorDecision("Acción inválida");
  if (f.estado !== "por_revisar") throw new ErrorDecision("Este pago ya se revisó. Recarga la lista.", 409);
  if (accion === "rechazar" && limpio.length < 5) throw new ErrorDecision("Escribe el motivo del rechazo: el cliente lo ve.");
  const estado: EstadoPago = accion === "aplicar" ? "aplicado" : "rechazado";
  const [up]: any = await db.execute(
    `UPDATE tienda_pagos SET estado = ?, ${accion === "rechazar" ? "motivo_rechazo" : "nota_cxc"} = ?, revisado_por = ?, revisado_at = NOW()
      WHERE id = ? AND estado = 'por_revisar'`,
    [estado, limpio || null, quien, id],
  );
  if (!Number(up?.affectedRows)) throw new ErrorDecision("Alguien lo revisó mientras tanto. Recarga la lista.", 409);
  const idioma = await idiomaDeCorreo(String(f.correo)).catch(() => "es" as const);
  await avisoPago(accion === "aplicar" ? "pago_aplicado" : "pago_rechazado", comoAviso(f), { idioma, nota: accion === "rechazar" ? limpio : "" })
    .catch((e) => console.error("[cxc/pagos-reportados] aviso al cliente:", e?.message || e));
  return { estado };
}

/** Cron: los pagos en revisión cuyas facturas ya no tienen saldo en Odoo quedan aplicados (y se le avisa al cliente). */
export async function revisarPagosEnOdoo(): Promise<{ revisados: number; aplicados: number }> {
  await asegurarTablaPagos();
  const [filas]: any = await db.execute(
    `SELECT id, company_id, empresa, documento, correo, facturas_json, monto, moneda, DATE_FORMAT(fecha_pago, '%Y-%m-%d') AS fecha, referencia, metodo, estado
       FROM tienda_pagos WHERE estado = 'por_revisar' AND creado_at > NOW() - INTERVAL 180 DAY ORDER BY id LIMIT 300`,
  );
  if (!filas?.length) return { revisados: 0, aplicados: 0 };
  const saldos = await saldosHoy((filas as any[]).flatMap((f) => facturasDeFila(f).map((x) => x.id)));
  let aplicados = 0;
  for (const f of filas as any[]) {
    const facturas = facturasDeFila(f);
    // Todas leídas y todas sin saldo (una que no salió en Odoo no cuenta como pagada).
    if (!facturas.length || !facturas.every((x) => saldos.has(x.id) && Math.abs(saldos.get(x.id)!) < 0.01)) continue;
    const [up]: any = await db.execute(
      "UPDATE tienda_pagos SET estado = 'aplicado', aplicado_auto = 1, revisado_por = 'Odoo', revisado_at = NOW() WHERE id = ? AND estado = 'por_revisar'",
      [f.id],
    );
    if (!Number(up?.affectedRows)) continue;
    aplicados++;
    const idioma = await idiomaDeCorreo(String(f.correo)).catch(() => "es" as const);
    await avisoPago("pago_aplicado", comoAviso(f), { idioma }).catch((e) => console.error("[cxc/pagos-reportados] aviso:", e?.message || e));
  }
  return { revisados: filas.length, aplicados };
}
