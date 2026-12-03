/**
 * Pagos reportados desde «Mi cuenta» de la tienda web: el cliente avisa que pagó unas facturas abiertas de una sede,
 * con el comprobante (foto o PDF), y Cuentas por Cobrar de esa sede lo revisa en el panel
 * (`/cuentas-por-cobrar/pagos-reportados`, lib/cxc/pagosReportados.ts): lo aplica o lo rechaza con un motivo que el
 * cliente ve. Si las facturas quedan pagadas en Odoo, el cron lo da por aplicado solo.
 *
 * - Reportan el titular y los invitados con permiso «Todo» (los que ven el estado de cuenta, `puede(rol, "estado_cuenta")`).
 * - Solo facturas suyas (sus empresas en Odoo), publicadas, con saldo y de la misma sede.
 * - El comprobante se lee con la IA del panel (`leerConIA` de Conciliación Binance: OpenAI si hay `OPENAI_API_KEY`, si
 *   no Claude) para llenar el formulario (`leerComprobantePago`); lo que se guarda es lo que el cliente confirma, más
 *   lo que leyó la IA (`leido_json`, de la lectura que guardó el servidor para ese archivo, no del navegador), para que
 *   CxC vea si algo no cuadra.
 * - Un mismo archivo (huella SHA-256) o la misma referencia y monto en la misma sede no se reportan dos veces.
 * - Correos (flujo «Tienda web - Avisos de la cuenta», avisosCuenta.ts): al cliente «lo recibimos», «aplicado» y
 *   «rechazado»; a Cuentas por Cobrar de la sede (usuarios del rol en `users_config` con ese `cids`; sin ninguno, los
 *   de Administración) «nuevo pago reportado». Los correos al cliente no llevan montos.
 *
 * Tabla `tienda_pagos` (se crea sola). Se escribe con `db.execute` directo. **No escribe en Odoo**: el pago lo
 * registra CxC en Odoo como siempre.
 */
import crypto from "crypto";
import { db } from "@/lib/db";
import { callOdooRPCEstricto } from "@/lib/odoo";
import { hoyCaracas } from "@/lib/compras/datosOdoo";
import { ampliar, ArchivoIlegible, leerConIA } from "@/lib/administracion/binance";
import { avisoPago } from "./avisosCuenta";
import { idiomaDeCorreo } from "./cuentas";
import type { ClienteOdoo } from "./odoo";
import {
  COMPANIAS_TIENDA, METODOS_PAGO, NOMBRE_ESTADO_PAGO, redondear, referenciaNormal, SEDE_DE_COMPANIA, validarPago,
  type EstadoPago,
} from "./tipos";

let tabla: Promise<void> | null = null;
export function asegurarTablaPagos(): Promise<void> {
  if (!tabla) {
    tabla = db.execute(`
      CREATE TABLE IF NOT EXISTS tienda_pagos (
        id INT AUTO_INCREMENT PRIMARY KEY,
        company_id INT NOT NULL,
        empresa VARCHAR(200) NOT NULL,
        documento VARCHAR(40) NULL,
        partners VARCHAR(400) NOT NULL,
        correo VARCHAR(160) NOT NULL,
        facturas_json TEXT NOT NULL,
        monto DECIMAL(14,2) NOT NULL,
        moneda VARCHAR(8) NOT NULL,
        fecha_pago DATE NOT NULL,
        referencia VARCHAR(60) NOT NULL,
        referencia_norm VARCHAR(60) NOT NULL,
        metodo VARCHAR(20) NOT NULL,
        banco VARCHAR(80) NULL,
        nota VARCHAR(500) NULL,
        archivo LONGBLOB NULL,
        archivo_mime VARCHAR(40) NULL,
        archivo_nombre VARCHAR(120) NULL,
        archivo_sha CHAR(64) NULL,
        leido_json TEXT NULL,
        estado VARCHAR(20) NOT NULL DEFAULT 'por_revisar',
        motivo_rechazo VARCHAR(500) NULL,
        nota_cxc VARCHAR(500) NULL,
        revisado_por VARCHAR(160) NULL,
        revisado_at DATETIME NULL,
        aplicado_auto TINYINT(1) NOT NULL DEFAULT 0,
        creado_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        KEY idx_sede_estado (company_id, estado, creado_at),
        KEY idx_partners (partners(100)),
        KEY idx_sha (company_id, archivo_sha),
        KEY idx_ref (company_id, referencia_norm)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `).then(() => undefined).catch((e) => { tabla = null; throw e; });
  }
  return tabla;
}

export class ErrorPago extends Error {
  constructor(message: string, public status = 400, public campo?: string) { super(message); }
}

const CTX = { allowed_company_ids: COMPANIAS_TIENDA, lang: "es_VE" };
const huella = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
export interface FacturaPago { id: number; numero: string; saldo: number }
export const facturasDeFila = (f: any): FacturaPago[] => { try { return JSON.parse(f.facturas_json || "[]"); } catch { return []; } };

/** Las facturas abiertas del cliente, de una sede, entre las que marcó (las que no son suyas o no tienen saldo, no salen). */
async function facturasAbiertas(c: ClienteOdoo, companyId: number, ids: number[]): Promise<FacturaPago[]> {
  const filas = (await callOdooRPCEstricto<any[]>("account.move", "search_read", [[
    ["id", "in", ids], ["partner_id", "child_of", c.partners], ["company_id", "=", companyId],
    ["move_type", "=", "out_invoice"], ["state", "=", "posted"], ["amount_residual", ">", 0],
  ]], { fields: ["id", "name", "amount_residual_signed"], limit: ids.length, context: CTX })) || [];
  return filas.map((x) => ({ id: Number(x.id), numero: String(x.name), saldo: redondear(x.amount_residual_signed) }));
}

/** Sus facturas por pagar en las sedes de la tienda, para el formulario (la más vieja primero). */
export async function facturasPorPagar(c: ClienteOdoo) {
  const hoy = hoyCaracas();
  const filas = (await callOdooRPCEstricto<any[]>("account.move", "search_read", [[
    ["partner_id", "child_of", c.partners], ["company_id", "in", COMPANIAS_TIENDA], ["move_type", "=", "out_invoice"],
    ["state", "=", "posted"], ["amount_residual", ">", 0],
  ]], { fields: ["id", "name", "amount_residual_signed", "invoice_date_due", "company_id"], order: "invoice_date_due asc, id asc", limit: 300, context: CTX })) || [];
  return filas.map((x) => {
    const vence = String(x.invoice_date_due || "");
    const atraso = vence && vence < hoy ? Math.round((Date.parse(hoy) - Date.parse(vence)) / 864e5) : 0;
    return {
      id: Number(x.id), numero: String(x.name), saldo: redondear(x.amount_residual_signed), vence,
      estado: atraso > 0 ? "vencida" : "por_vencer", atraso,
      sede: SEDE_DE_COMPANIA[Number(x.company_id?.[0])] || { id: "", nombre: "" },
    };
  }).filter((x) => x.sede.id);
}

/** Reporta el pago. `origenPanel`: la dirección del panel, para el botón del correo de CxC. */
export async function reportarPago(c: ClienteOdoo, correo: string, cuerpo: any, origenPanel: string) {
  const v = validarPago(cuerpo, hoyCaracas());
  if (!v.ok) throw new ErrorPago(v.error, 400, v.campo);
  const d = v.datos;
  await asegurarTablaPagos();
  const facturas = await facturasAbiertas(c, d.companyId, d.facturas);
  if (facturas.length !== d.facturas.length) {
    throw new ErrorPago("Alguna de las facturas ya no tiene saldo o no es de esta sede. Vuelve a abrir el formulario.", 409, "facturas");
  }
  const sha = d.archivo ? huella(d.archivo.datos) : null;
  const refNorm = referenciaNormal(d.referencia);
  const [dup]: any = await db.execute(
    `SELECT id, DATE_FORMAT(creado_at, '%Y-%m-%d') AS dia, estado FROM tienda_pagos
      WHERE company_id = ? AND estado <> 'rechazado'
        AND ((archivo_sha IS NOT NULL AND archivo_sha = ?) OR (referencia_norm <> '' AND referencia_norm = ? AND monto = ?))
      LIMIT 1`,
    [d.companyId, sha, refNorm, d.monto],
  );
  if (dup?.length) throw new ErrorPago(`Este pago ya está reportado (PR-${dup[0].id}, del ${dup[0].dia}).`, 409, "referencia");

  // Lo que leyó la IA sale de lo que guardó el servidor al leer este mismo archivo (no de lo que manda el navegador).
  const leidoGuardado = sha ? lecturas.get(sha) : undefined;
  const leido = leidoGuardado ? JSON.stringify(leidoGuardado.leido).slice(0, 2000) : null;
  const [ins]: any = await db.execute(
    `INSERT INTO tienda_pagos (company_id, empresa, documento, partners, correo, facturas_json, monto, moneda, fecha_pago, referencia,
                               referencia_norm, metodo, banco, nota, archivo, archivo_mime, archivo_nombre, archivo_sha, leido_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [d.companyId, c.empresa.slice(0, 200), c.documento.slice(0, 40) || null, `,${c.partners.join(",")},`, correo, JSON.stringify(facturas),
      d.monto, d.moneda, d.fecha, d.referencia, refNorm, d.metodo, d.banco || null, d.nota || null,
      d.archivo?.datos ?? null, d.archivo?.mime ?? null, d.archivo?.nombre ?? null, sha, leido],
  );
  const id = Number(ins?.insertId);
  const pago = { id, companyId: d.companyId, empresa: c.empresa, documento: c.documento, correo, facturas, monto: d.monto, moneda: d.moneda, referencia: d.referencia, metodo: METODOS_PAGO.find((m) => m.id === d.metodo)?.nombre || d.metodo, fecha: d.fecha };
  // Los correos no frenan el reporte: si fallan, queda en el panel igual.
  await avisoPago("pago_recibido", pago, { idioma: await idiomaDeCorreo(correo).catch(() => "es" as const) }).catch((e) => console.error("[tienda-web/pagos] aviso al cliente:", e?.message || e));
  await avisarCxC(pago, origenPanel).catch((e) => console.error("[tienda-web/pagos] aviso a CxC:", e?.message || e));
  return { id, numero: `PR-${id}` };
}

/** Correo a Cuentas por Cobrar de la sede (y, si no hay nadie, a Administración). */
async function avisarCxC(p: Parameters<typeof avisoPago>[1], origenPanel: string) {
  const correos = async (rol: string) => {
    const [filas]: any = await db.execute(
      `SELECT DISTINCT LOWER(TRIM(uc.email)) AS email FROM users_config uc JOIN roles r ON r.id = uc.role_id
        WHERE LOWER(TRIM(r.name)) = ? AND uc.cids = ? AND uc.email LIKE '%@%'`,
      [rol, p.companyId],
    );
    return (filas || []).map((f: any) => String(f.email));
  };
  let para = await correos("cuentas por cobrar");
  if (!para.length) para = await correos("administración");
  const base = String(origenPanel || "").replace(/\/+$/, "");
  const enlace = /^https:\/\//.test(base) ? `${base}/es/cuentas-por-cobrar/pagos-reportados` : "";
  for (const correo of para) await avisoPago("pago_reportado", p, { correo, idioma: "es", enlace });
}

/** Sus pagos reportados (los de sus empresas, de cualquier usuario de la cuenta), los últimos 50. */
export async function pagosDe(c: ClienteOdoo) {
  await asegurarTablaPagos();
  const filtro = c.partners.map(() => "partners LIKE ?").join(" OR ");
  const [filas]: any = await db.execute(
    `SELECT id, company_id, correo, facturas_json, monto, moneda, DATE_FORMAT(fecha_pago, '%Y-%m-%d') AS fecha, referencia, metodo,
            estado, motivo_rechazo, DATE_FORMAT(creado_at, '%Y-%m-%d %H:%i') AS creado, DATE_FORMAT(revisado_at, '%Y-%m-%d') AS revisado
       FROM tienda_pagos WHERE ${filtro} ORDER BY id DESC LIMIT 50`,
    c.partners.map((p) => `%,${p},%`),
  );
  return (filas || []).map((f: any) => ({
    id: Number(f.id),
    numero: `PR-${f.id}`,
    sede: SEDE_DE_COMPANIA[Number(f.company_id)] || { id: "", nombre: "" },
    correo: String(f.correo),
    facturas: facturasDeFila(f).map((x) => x.numero),
    monto: Number(f.monto),
    moneda: String(f.moneda),
    fecha: String(f.fecha),
    referencia: String(f.referencia),
    metodo: METODOS_PAGO.find((m) => m.id === f.metodo)?.nombre || String(f.metodo),
    estado: f.estado as EstadoPago,
    estadoNombre: NOMBRE_ESTADO_PAGO[f.estado as EstadoPago] || String(f.estado),
    motivo: f.estado === "rechazado" ? String(f.motivo_rechazo || "") : "",
    creado: String(f.creado),
    revisado: f.revisado ? String(f.revisado) : "",
  }));
}

/* ------------------------------------------------------------------ Lectura del comprobante con la IA */
const INSTRUCCIONES = `Lees comprobantes de pago de clientes de una empresa mayorista de Venezuela y Panamá: transferencias y Pago Móvil de bancos venezolanos (Banesco, Mercantil, Provincial, Venezuela, BNC, Bancamiga...), Zelle, Binance Pay, depósitos y transferencias de bancos de Panamá.
Devuelve solo lo que se lee en la imagen o el PDF; lo que no se ve, vacío o 0.
- referencia: el número de referencia, de operación, de confirmación o el ID de orden, tal cual.
- monto: el monto pagado, como número (punto decimal). En Venezuela "1.234,56" es 1234.56.
- moneda: USD si dice $, USD o es Zelle; VES si son bolívares (Bs, VES); USDT si es Binance en USDT. Vacío si no se sabe.
- fecha: la fecha del pago en AAAA-MM-DD.
- banco: el banco o la plataforma de donde salió el pago.
- metodo: transferencia, pago_movil, zelle, binance, deposito o vacío.
- es_comprobante: false si la imagen no es un comprobante de pago.`;
const ESQUEMA = {
  type: "object",
  additionalProperties: false,
  required: ["referencia", "monto", "moneda", "fecha", "banco", "metodo", "es_comprobante"],
  properties: {
    referencia: { type: "string" },
    monto: { type: "number" },
    moneda: { type: "string" },
    fecha: { type: "string" },
    banco: { type: "string" },
    metodo: { type: "string" },
    es_comprobante: { type: "boolean" },
  },
} as const;

export const hayLecturaIA = () => Boolean(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY);

/** Lo que leyó la IA de cada archivo (por su huella), 1 h en memoria: al reportar se guarda esto, no lo del navegador. */
const lecturas = new Map<string, { leido: object; hasta: number }>();
function recordarLectura(sha: string, leido: object) {
  const ahora = Date.now();
  for (const [k, v] of lecturas) if (v.hasta < ahora) lecturas.delete(k);
  if (lecturas.size > 2000) lecturas.delete(lecturas.keys().next().value as string);
  lecturas.set(sha, { leido, hasta: ahora + 3600_000 });
}

/** Lee el comprobante para llenar el formulario. null = no se pudo leer (el cliente lo escribe a mano). */
export async function leerComprobantePago(archivo: { mime: string; datos: Buffer }) {
  if (!hayLecturaIA()) return null;
  try {
    const l = await leerConIA(INSTRUCCIONES, ESQUEMA, [await ampliar(archivo.datos, archivo.mime)], "Lee este comprobante.", 600);
    if (!l || l.es_comprobante === false) return { esComprobante: false };
    const metodo = METODOS_PAGO.some((m) => m.id === l.metodo) ? String(l.metodo) : "";
    const moneda = ["USD", "VES", "USDT"].includes(String(l.moneda).toUpperCase()) ? String(l.moneda).toUpperCase() : "";
    const leido = {
      esComprobante: true,
      referencia: String(l.referencia || "").replace(/[<>]/g, "").trim().slice(0, 60),
      monto: Number(l.monto) > 0 ? Math.round(Number(l.monto) * 100) / 100 : 0,
      moneda,
      fecha: /^\d{4}-\d{2}-\d{2}$/.test(String(l.fecha)) ? String(l.fecha) : "",
      banco: String(l.banco || "").replace(/[<>]/g, "").trim().slice(0, 80),
      metodo,
    };
    recordarLectura(huella(archivo.datos), leido);
    return leido;
  } catch (e: any) {
    if (!(e instanceof ArchivoIlegible)) console.error("[tienda-web/pagos] lectura del comprobante:", e?.message || e);
    return null;
  }
}
