/**
 * Aviso de despacho de la tienda web: cuando Seguridad aprueba la salida de un pedido en el portón (egreso del
 * panel, `seguridad_mercancia` con `despachado = 1`), a los usuarios de Mi cuenta de esa empresa les llega un
 * correo «Tu pedido salió» con cómo salió: por nuestra ruta (y cuál), lo retiró en la sucursal, se entregó a la
 * encomienda (y a cuál) o lo retiró su transporte. **Ni el chofer ni la placa** (decidido dic-2026). No guarda
 * número de guía: el panel no lo tiene.
 *
 * - Para **todo pedido** de una empresa con usuarios en Mi cuenta (lo haya hecho el vendedor en Odoo o salga de la
 *   tienda): los titulares (correos de sus fichas en Odoo) y los invitados vigentes, solo los que **ya crearon su
 *   acceso** (`tienda_clientes`). Una empresa sin nadie en Mi cuenta no recibe nada.
 * - Un correo por despacho (un pedido que sale en dos entregas manda dos), con cuántos productos y unidades salieron
 *   (`seguridad_mercancia_items`, sin los «no salió»).
 * - Cron de server.js cada 10 min → `GET /api/cron/tienda-despachos`. Solo mira egresos aprobados desde que esto se
 *   prendió (`tienda_despacho_control.desde`) y de los últimos 3 días: lo de antes no se avisa.
 *   `tienda_despacho_revisados` anota cada egreso visto (con o sin destinatarios) para no volver a leerlo en Odoo.
 * - El correo es una fila más de `tienda_pedido_avisos` (`aviso = 'salio'`) y lo manda el mismo flujo de n8n que
 *   los avisos de pedidos («Tienda web - Avisos de pedidos», `N8N_TIENDA_PEDIDO_WEBHOOK_URL`). Con este aviso, el de
 *   «despachada» de seguimiento.ts ya no sale para pedidos que salieron por el panel.
 *
 * Solo lee Odoo. Se escribe con `db.execute` directo (no llena `system_audit_log`).
 */
import { db } from "@/lib/db";
import { callOdooRPCEstricto } from "@/lib/odoo";
import { asegurarTablas as asegurarAvisos, avisarN8n, enlaceMiCuenta } from "./seguimiento";
import { idiomaDeCorreo } from "./cuentas";
import { clientePorEmpresas } from "./odoo";
import { usuariosDe } from "./usuarios";
import { COMPANIAS_TIENDA, destinatariosDespacho, SEDE_DE_COMPANIA, salidaDespacho } from "./tipos";

const CONTEXTO = { allowed_company_ids: COMPANIAS_TIENDA, lang: "es_VE" };
const leer = <T = any[]>(modelo: string, ids: number[], campos: string[]) =>
  callOdooRPCEstricto<T>(modelo, "read", [ids, campos], { context: CONTEXTO });
const redondear = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100;

let tablas: Promise<void> | null = null;
function asegurarTablas(): Promise<void> {
  if (!tablas) {
    tablas = (async () => {
      await asegurarAvisos();
      await db.execute(`
        CREATE TABLE IF NOT EXISTS tienda_despacho_control (
          id TINYINT PRIMARY KEY,
          desde DATETIME NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      // La primera vez queda la hora de arranque: los despachos de antes no se avisan.
      await db.execute("INSERT IGNORE INTO tienda_despacho_control (id, desde) VALUES (1, NOW())");
      await db.execute(`
        CREATE TABLE IF NOT EXISTS tienda_despacho_revisados (
          mercancia_id INT PRIMARY KEY,
          sale_order_id INT NULL,
          destinatarios INT NOT NULL DEFAULT 0,
          revisado_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    })().catch((e) => { tablas = null; throw e; });
  }
  return tablas;
}

interface Egreso { id: number; picking: number; tipoEntrega: string | null; productos: number; unidades: number }

/** Los egresos aprobados en el portón que todavía no se revisaron. */
async function egresosNuevos(): Promise<Egreso[]> {
  const [filas]: any = await db.query(
    `SELECT m.id, m.odoo_picking_id, m.tipo_entrega,
            (SELECT COUNT(*) FROM seguridad_mercancia_items i WHERE i.mercancia_id = m.id AND i.no_salio = 0) AS productos,
            (SELECT COALESCE(SUM(COALESCE(i.cantidad_verificada, i.cantidad_cargada)), 0) FROM seguridad_mercancia_items i
              WHERE i.mercancia_id = m.id AND i.no_salio = 0) AS unidades
       FROM seguridad_mercancia m
       JOIN tienda_despacho_control c ON c.id = 1
      WHERE m.tipo = 'egreso' AND m.despachado = 1 AND m.odoo_picking_id IS NOT NULL
        AND (m.decision_seguridad IS NULL OR m.decision_seguridad <> 'cancelar')
        AND m.verificado_at >= c.desde AND m.verificado_at >= NOW() - INTERVAL 3 DAY
        AND NOT EXISTS (SELECT 1 FROM tienda_despacho_revisados r WHERE r.mercancia_id = m.id)
      ORDER BY m.verificado_at
      LIMIT 100`,
  );
  return (filas || []).map((f: any) => ({
    id: Number(f.id), picking: Number(f.odoo_picking_id), tipoEntrega: f.tipo_entrega ?? null,
    productos: Number(f.productos) || 0, unidades: redondear(f.unidades),
  }));
}

/** Método de retiro que cargó el vendedor, por pedido (ventas_metodo_retiro; sin la tabla, vacío). */
async function metodosDe(ventas: number[]): Promise<Map<number, { metodo: string; ruta: string | null; agencia: string | null }>> {
  const salida = new Map<number, { metodo: string; ruta: string | null; agencia: string | null }>();
  if (!ventas.length) return salida;
  try {
    const [filas]: any = await db.query(
      `SELECT odoo_sale_id, metodo, ruta_nombre, agencia FROM ventas_metodo_retiro WHERE odoo_sale_id IN (${ventas.map(() => "?").join(",")})`, ventas,
    );
    for (const f of filas || []) {
      salida.set(Number(f.odoo_sale_id), { metodo: String(f.metodo || ""), ruta: f.ruta_nombre ? String(f.ruta_nombre) : null, agencia: f.agencia ? String(f.agencia) : null });
    }
  } catch (e: any) {
    console.warn("[tienda-web/avisoDespacho] sin método de retiro:", e?.message || e);
  }
  return salida;
}

/** Los correos de Mi cuenta de una empresa (su partner comercial), 1 lectura por empresa en cada corrida. */
async function correosDeEmpresa(comercial: number, cache: Map<number, Promise<string[]>>): Promise<string[]> {
  if (!cache.has(comercial)) {
    cache.set(comercial, (async () => {
      const cliente = await clientePorEmpresas([comercial], "");
      return cliente ? destinatariosDespacho(await usuariosDe(cliente)) : [];
    })());
  }
  return cache.get(comercial)!;
}

/** Revisa los despachos aprobados y le avisa a la empresa de cada uno. */
export async function revisarDespachos(): Promise<{ revisados: number; avisos: number }> {
  await asegurarTablas();
  const egresos = await egresosNuevos();
  if (!egresos.length) return { revisados: 0, avisos: 0 };

  const pickings = (await leer<any[]>("stock.picking", [...new Set(egresos.map((e) => e.picking))], ["id", "sale_id", "company_id"])) || [];
  const pickingPorId = new Map(pickings.map((p) => [Number(p.id), p]));
  const ventas = [...new Set(pickings.map((p) => Number(p.sale_id?.[0])).filter((n) => n > 0))];
  const ordenes = ventas.length
    ? (await leer<any[]>("sale.order", ventas, ["id", "name", "partner_id", "company_id", "user_id", "amount_total", "currency_id"])) || []
    : [];
  const ordenPorId = new Map(ordenes.map((o) => [Number(o.id), o]));
  const partners = [...new Set(ordenes.map((o) => Number(o.partner_id?.[0])).filter((n) => n > 0))];
  const comerciales = new Map<number, number>();
  if (partners.length) {
    for (const p of (await leer<any[]>("res.partner", partners, ["id", "commercial_partner_id"])) || []) {
      comerciales.set(Number(p.id), Number(p.commercial_partner_id?.[0]) || Number(p.id));
    }
  }
  const metodos = await metodosDe(ventas);
  const cache = new Map<number, Promise<string[]>>();

  let avisos = 0;
  for (const e of egresos) {
    const orden = ordenPorId.get(Number(pickingPorId.get(e.picking)?.sale_id?.[0]));
    let enviados = 0;
    try {
      // Sin pedido de venta (traslado, devolución) o de una sede fuera de la tienda: no hay a quién avisar.
      const cid = Number(orden?.company_id?.[0]);
      if (orden && COMPANIAS_TIENDA.includes(cid)) {
        const comercial = comerciales.get(Number(orden.partner_id?.[0]));
        const correos = comercial ? await correosDeEmpresa(comercial, cache) : [];
        const m = metodos.get(Number(orden.id));
        const metodo = salidaDespacho(m?.metodo, e.tipoEntrega);
        const sede = SEDE_DE_COMPANIA[cid];
        // Si una corrida anterior se cortó a medias, a quien ya le salió no se le repite.
        const [ya]: any = await db.execute("SELECT correo FROM tienda_pedido_avisos WHERE aviso = 'salio' AND mercancia_id = ?", [e.id]);
        const yaAvisados = new Set((ya || []).map((f: any) => String(f.correo)));
        for (const correo of correos.filter((c) => !yaAvisados.has(c))) {
          const [ins]: any = await db.execute(
            `INSERT INTO tienda_pedido_avisos (correo, sale_order_id, numero, aviso, sede, vendedor, total, moneda, enlace, idioma,
                                               mercancia_id, metodo, ruta, agencia, productos, unidades)
             VALUES (?, ?, ?, 'salio', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [correo, orden.id, String(orden.name || ""), sede.nombre, orden.user_id ? String(orden.user_id[1]) : null,
              redondear(orden.amount_total), orden.currency_id ? String(orden.currency_id[1]) : "USD", enlaceMiCuenta(sede.id) || null,
              await idiomaDeCorreo(correo).catch(() => "es"), e.id, metodo,
              metodo === "ruta" ? m?.ruta || null : null, metodo === "encomienda" || metodo === "transporte" ? m?.agencia || null : null,
              e.productos || null, e.unidades || null],
          );
          avisarN8n(Number(ins?.insertId));
          enviados++;
        }
      }
    } catch (err: any) {
      // No se marca como revisado: se reintenta en la próxima corrida (si no pasó de 3 días).
      console.error(`[tienda-web/avisoDespacho] egreso ${e.id}:`, err?.message || err);
      continue;
    }
    await db.execute(
      "INSERT IGNORE INTO tienda_despacho_revisados (mercancia_id, sale_order_id, destinatarios) VALUES (?, ?, ?)",
      [e.id, orden ? Number(orden.id) : null, enviados],
    );
    avisos += enviados;
  }
  return { revisados: egresos.length, avisos };
}
