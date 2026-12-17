import { db, query } from "@/lib/db";
import { SEDES_VALIDAS } from "@/lib/auth/sedeRol";
import { callOdooRPCEstricto } from "@/lib/odoo";
import { sqlEgresoOcupaOrden } from "@/lib/seguridad/mercancia";
import { urlPanel } from "@/lib/usuarios/avisoRol";
import { esVendedorRetirado } from "@/lib/vendedores/retirados";
import { metodosDePedidos } from "@/lib/ventas/metodoRetiro";
import {
  destinatarios,
  DIAS_AVISO,
  entraAlCorreo,
  ESPERA_CORREO_MIN,
  facturadosPorDespachar,
  leerArranques,
  porVendedor,
  rutaMetodoRetiro,
  type FacturadoSinMetodo,
} from "@/lib/ventas/metodoFacturadosTipos";

/**
 * Pedidos facturados sin método de retiro (ticket #11). Odoo publica la factura
 * sin preguntar cómo se lleva el cliente la mercancía y Almacén la tiene lista
 * en menos de una hora, así que se avisa en minutos: franja fija en las
 * pantallas del vendedor y del Asistente de Ventas, y un correo al vendedor con
 * la Gerencia de Ventas de su sede en copia.
 */

const VIGENCIA_MS = 60_000;
const cache = new Map<number, { hasta: number; datos: Promise<FacturadoSinMetodo[]> }>();

/** Sedes donde ya es obligatorio, con su día de arranque (`METODO_RETIRO_DESDE`). */
export function arranquesMetodo(): Map<number, string> {
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(new Date());
  const { vigentes, malos } = leerArranques(process.env.METODO_RETIRO_DESDE, hoy);
  if (malos.length) console.error(`[metodoFacturados] METODO_RETIRO_DESDE mal escrita: ${malos.join(", ")} (va "9=2027-01-11,10=2027-02-01")`);
  return vigentes;
}

async function leerSede(cid: number, arranque: string): Promise<FacturadoSinMetodo[]> {
  const ventana = new Date(Date.now() - DIAS_AVISO * 86_400_000).toISOString().slice(0, 10);
  const desde = arranque > ventana ? arranque : ventana;
  // Vigente = la misma regla de facturasDeVentas: publicada y no revertida.
  const facturas =
    (await callOdooRPCEstricto<any[]>(
      "account.move",
      "search_read",
      [[
        ["move_type", "=", "out_invoice"],
        ["state", "=", "posted"],
        ["payment_state", "!=", "reversed"],
        ["company_id", "=", cid],
        ["invoice_date", ">=", desde],
      ]],
      { fields: ["name", "create_date"] },
    )) || [];
  if (!facturas.length) return [];
  const ventas =
    (await callOdooRPCEstricto<any[]>(
      "sale.order",
      "search_read",
      [[["order_line.invoice_lines.move_id", "in", facturas.map((f) => f.id)], ["company_id", "=", cid]]],
      { fields: ["name", "partner_id", "user_id", "company_id", "invoice_ids"] },
    )) || [];
  if (!ventas.length) return [];
  const ordenes =
    (await callOdooRPCEstricto<any[]>(
      "stock.picking",
      "search_read",
      [[["picking_type_id.code", "=", "outgoing"], ["state", "!=", "cancel"], ["sale_id", "in", ventas.map((v) => v.id)]]],
      { fields: ["sale_id"] },
    )) || [];
  if (!ordenes.length) return [];
  const egresos = await query(
    `SELECT odoo_picking_id FROM seguridad_mercancia
      WHERE tipo = 'egreso' AND ${sqlEgresoOcupaOrden()} AND odoo_picking_id IN (${ordenes.map(() => "?").join(",")})`,
    ordenes.map((o) => o.id),
  );
  return facturadosPorDespachar(ventas, facturas, ordenes, new Set((egresos.rows as any[]).map((e) => Number(e.odoo_picking_id))));
}

/** Los de la sede, o solo los de un vendedor. Odoo se lee una vez por minuto y sede. */
export async function facturadosSinMetodo(cid: number, vendedorUid: number | null = null): Promise<FacturadoSinMetodo[]> {
  const arranque = arranquesMetodo().get(cid);
  if (!arranque) return [];
  let c = cache.get(cid);
  if (!c || c.hasta < Date.now()) {
    c = { hasta: Date.now() + VIGENCIA_MS, datos: leerSede(cid, arranque) };
    cache.set(cid, c);
    const mia = c;
    c.datos.catch(() => {
      if (cache.get(cid) === mia) cache.delete(cid);
    });
  }
  const lista = (await c.datos).filter((p) => vendedorUid === null || p.vendedor_uid === vendedorUid);
  const metodos = await metodosDePedidos(lista.map((p) => p.sale_id));
  return lista.filter((p) => !metodos.has(p.sale_id));
}

/* ── Correo al vendedor (con su gerencia en copia) ───────────────────────── */

let tablas: Promise<unknown> | null = null;
function asegurarTablas() {
  tablas ??= (async () => {
    await db.query(
      `CREATE TABLE IF NOT EXISTS ventas_metodo_avisos (
        id INT AUTO_INCREMENT PRIMARY KEY,
        company_id INT NOT NULL,
        vendedor_uid INT NULL,
        vendedor VARCHAR(200) NULL,
        para VARCHAR(255) NOT NULL,
        copias TEXT NULL,
        pedidos_json TEXT NOT NULL,
        enlace VARCHAR(255) NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        enviado_at DATETIME NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
    // Cada pedido se avisa una sola vez; `visto_at` = cuándo lo vio el panel facturado y sin método.
    await db.query(
      `CREATE TABLE IF NOT EXISTS ventas_metodo_avisos_pedidos (
        odoo_sale_id INT NOT NULL PRIMARY KEY,
        visto_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        aviso_id INT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
  })().catch((e) => {
    tablas = null;
    throw e;
  });
  return tablas;
}

/** Correo de cada vendedor activo en Odoo; los retirados no están. */
async function correosDe(uids: number[]): Promise<Map<number, string>> {
  const buenos = uids.filter((u) => u > 0 && !esVendedorRetirado(u));
  if (!buenos.length) return new Map();
  const us =
    (await callOdooRPCEstricto<any[]>("res.users", "read", [buenos], {
      fields: ["login", "email", "active"],
      context: { active_test: false },
    })) || [];
  return new Map(us.filter((u) => u.active).map((u) => [Number(u.id), String(u.email || u.login || "").trim()]));
}

async function gerentesDe(cid: number): Promise<string[]> {
  const r = await query(
    `SELECT uc.email FROM users_config uc JOIN roles r ON r.id = uc.role_id
      WHERE LOWER(TRIM(r.name)) = 'gerencia de ventas' AND uc.cids = ? AND COALESCE(uc.is_active, 1) = 1`,
    [cid],
  );
  return (r.rows as any[]).map((x) => String(x.email || "").trim()).filter(Boolean);
}

/** La pantalla de quien recibe el correo: el vendedor tiene la suya; asistente y gerencia, la de la sede. */
async function enlaceDe(correo: string): Promise<string> {
  const r = await query(
    "SELECT r.name FROM users_config uc JOIN roles r ON r.id = uc.role_id WHERE LOWER(TRIM(uc.email)) = ? LIMIT 1",
    [correo],
  );
  return `${urlPanel()}/es${rutaMetodoRetiro(String((r.rows as any[])[0]?.name || ""))}`;
}

async function avisarSede(cid: number, url: string): Promise<number> {
  const pendientes = await facturadosSinMetodo(cid);
  if (!pendientes.length) return 0;
  const ahora = new Date();
  const nuevos = pendientes.filter((p) => entraAlCorreo(p, ahora));
  if (nuevos.length) {
    await db.query("INSERT IGNORE INTO ventas_metodo_avisos_pedidos (odoo_sale_id) VALUES ?", [nuevos.map((p) => [p.sale_id])]);
  }
  const [filas]: any = await db.query(
    `SELECT odoo_sale_id FROM ventas_metodo_avisos_pedidos
      WHERE aviso_id IS NULL AND visto_at <= NOW() - INTERVAL ${ESPERA_CORREO_MIN} MINUTE AND odoo_sale_id IN (?)`,
    [pendientes.map((p) => p.sale_id)],
  );
  const toca = new Set((filas as any[]).map((f) => Number(f.odoo_sale_id)));
  const porAvisar = porVendedor(pendientes.filter((p) => toca.has(p.sale_id)));
  if (!porAvisar.size) return 0;

  const [correos, gerentes] = await Promise.all([correosDe([...porAvisar.keys()]), gerentesDe(cid)]);
  let avisos = 0;
  for (const [uid, pedidos] of porAvisar) {
    const d = destinatarios(correos.get(uid) ?? null, gerentes);
    if (!d) continue;
    const [ins]: any = await db.query(
      `INSERT INTO ventas_metodo_avisos (company_id, vendedor_uid, vendedor, para, copias, pedidos_json, enlace) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        cid,
        uid || null,
        pedidos[0].vendedor || null,
        d.para,
        d.copias.join(",") || null,
        JSON.stringify(pedidos.map((p) => ({ pedido: p.pedido, cliente: p.cliente, facturas: p.facturas }))),
        await enlaceDe(d.para),
      ],
    );
    await db.query("UPDATE ventas_metodo_avisos_pedidos SET aviso_id = ? WHERE odoo_sale_id IN (?)", [ins.insertId, pedidos.map((p) => p.sale_id)]);
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ evento: "metodo_retiro_faltante", aviso_id: ins.insertId }),
    });
    if (!r.ok) console.error(`[metodoFacturados] aviso ${ins.insertId}: n8n respondió ${r.status}`);
    avisos++;
  }
  return avisos;
}

let corriendo = false;

/**
 * Lo corre el cron de server.js cada 5 min. Como el webhook es público, solo
 * viaja `{evento, aviso_id}` y n8n lee la fila (`N8N_METODO_RETIRO_WEBHOOK_URL`,
 * flujo "Ventas - Método de retiro faltante", importable desde
 * scripts/n8n-metodo-retiro-faltante.json). Sin la variable no se anota nada.
 */
export async function avisarFacturadosSinMetodo() {
  const url = process.env.N8N_METODO_RETIRO_WEBHOOK_URL;
  if (!url) return { avisos: 0, motivo: "sin N8N_METODO_RETIRO_WEBHOOK_URL" };
  if (corriendo) return { avisos: 0, motivo: "en curso" };
  corriendo = true;
  try {
    await asegurarTablas();
    // Una sede apagada se dice: un 0 tiene que querer decir "nada que avisar".
    const sedes: Record<number, number | string> = {};
    const arranques = arranquesMetodo();
    let avisos = 0;
    for (const cid of SEDES_VALIDAS) {
      if (!arranques.has(cid)) {
        sedes[cid] = "apagado: sin fecha de arranque en METODO_RETIRO_DESDE, o todavía no llega";
        continue;
      }
      try {
        const n = await avisarSede(cid, url);
        sedes[cid] = n;
        avisos += n;
      } catch (e: any) {
        console.error(`[metodoFacturados] sede ${cid}:`, e?.message);
        sedes[cid] = `error: ${e?.message}`;
      }
    }
    return { avisos, sedes };
  } finally {
    corriendo = false;
  }
}
