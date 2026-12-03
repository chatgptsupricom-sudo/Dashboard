/**
 * Correos de «Mi cuenta» que no son de un pedido: el **reclamo de pedido** (recibido, aprobado, resuelto, no procede),
 * la **invitación** de un usuario de la empresa y el **pago reportado** (al cliente: recibido, aplicado, rechazado; a
 * Cuentas por Cobrar: nuevo pago reportado, `pagos.ts`).
 *
 * Igual que los avisos de pedidos (seguimiento.ts): el panel anota la fila en `tienda_cuenta_avisos` (se crea sola)
 * con todo lo que lleva el correo y manda `{evento: 'tienda_cuenta', aviso_id}` al webhook de n8n
 * `N8N_TIENDA_AVISOS_WEBHOOK_URL` (flujo «Tienda web - Avisos de la cuenta», `scripts/n8n-tienda-avisos-cuenta.json`),
 * que lee la fila (sin enviar y de las últimas 24 h), arma el correo y la marca enviada. Sin la variable no se
 * avisa (queda la fila). Nada lleva montos.
 *
 * Reclamos: cada uno queda en `tienda_reclamos` (solicitud de NC + correo de quien lo hizo + último aviso). El cron
 * de server.js cada 10 min (`GET /api/cron/tienda-reclamos` → `revisarReclamos`) mira en qué va la solicitud en el
 * flujo de notas de crédito (`etapaCliente`) y avisa cuando avanza, una vez por etapa (el UPDATE con el valor
 * anterior evita avisar dos veces). Así avisa también lo que se hace en Odoo (`sincronizar()` de notas de crédito).
 */
import { db } from "@/lib/db";
import { obtener } from "@/lib/notas-credito/solicitudes";
import { etapaCliente, ETIQUETA_MOTIVO_CLIENTE, type MotivoCliente } from "@/lib/notas-credito/tipos";
import { idiomaDeCorreo, type Idioma } from "./cuentas";

export type AvisoPago = "pago_recibido" | "pago_aplicado" | "pago_rechazado" | "pago_reportado";
export type AvisoCuenta = "reclamo_recibido" | "reclamo_aprobado" | "reclamo_resuelto" | "reclamo_rechazado" | "invitacion" | AvisoPago;
const AVISO_DE_ETAPA: Record<string, AvisoCuenta> = { aprobada: "reclamo_aprobado", emitida: "reclamo_resuelto", rechazada: "reclamo_rechazado" };
const FINALES = ["emitida", "rechazada"];

let tablas: Promise<void> | null = null;
function asegurarTablas(): Promise<void> {
  if (!tablas) {
    tablas = (async () => {
      await db.execute(`
        CREATE TABLE IF NOT EXISTS tienda_cuenta_avisos (
          id INT AUTO_INCREMENT PRIMARY KEY,
          correo VARCHAR(160) NOT NULL,
          aviso VARCHAR(30) NOT NULL,
          numero VARCHAR(40) NULL,
          nombre VARCHAR(160) NULL,
          empresa VARCHAR(200) NULL,
          referencia VARCHAR(80) NULL,
          resumen VARCHAR(600) NULL,
          nota VARCHAR(600) NULL,
          enlace VARCHAR(300) NULL,
          creado_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          enviado_at DATETIME NULL,
          KEY idx_correo (correo, aviso, creado_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      // Idioma del correo (es/en): columna agregada después.
      const [cols]: any = await db.query("SHOW COLUMNS FROM tienda_cuenta_avisos LIKE 'idioma'");
      if (!cols?.length) await db.execute("ALTER TABLE tienda_cuenta_avisos ADD COLUMN idioma VARCHAR(5) NULL");
      await db.execute(`
        CREATE TABLE IF NOT EXISTS tienda_reclamos (
          solicitud_id INT PRIMARY KEY,
          correo VARCHAR(160) NOT NULL,
          ultimo_aviso VARCHAR(20) NOT NULL DEFAULT 'en_revision',
          creado_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    })().catch((e) => { tablas = null; throw e; });
  }
  return tablas;
}

/** La tienda (`TIENDA_WEB_URL`, https) para el botón del correo; sin ella el correo va sin botón. */
export function enlaceCuenta(vista = "", query = ""): string {
  const base = String(process.env.TIENDA_WEB_URL || "").trim().replace(/\/+$/, "");
  return /^https:\/\//.test(base) ? `${base}/mi-cuenta.html${query ? `?${query}` : ""}${vista ? `#${vista}` : ""}` : "";
}

/** ¿Están puestos los correos? (la pantalla dice «le mandamos un correo» solo si sí). */
export const hayCorreos = () => Boolean(process.env.N8N_TIENDA_AVISOS_WEBHOOK_URL);

const corto = (v: unknown, n: number) => String(v ?? "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, n);

async function registrar(f: { correo: string; aviso: AvisoCuenta; idioma: Idioma; numero?: string; nombre?: string; empresa?: string; referencia?: string; resumen?: string; nota?: string; enlace?: string }): Promise<number> {
  const [r]: any = await db.execute(
    `INSERT INTO tienda_cuenta_avisos (correo, aviso, numero, nombre, empresa, referencia, resumen, nota, enlace, idioma)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [f.correo, f.aviso, corto(f.numero, 40), corto(f.nombre, 160), corto(f.empresa, 200), corto(f.referencia, 80), corto(f.resumen, 600), corto(f.nota, 600), corto(f.enlace, 300), f.idioma],
  );
  const id = Number(r?.insertId);
  avisarN8n(id);
  return id;
}

function avisarN8n(id: number): void {
  const url = process.env.N8N_TIENDA_AVISOS_WEBHOOK_URL;
  if (!id) return;
  if (!url) { console.warn(`[tienda-web/avisos] aviso ${id} sin enviar: falta N8N_TIENDA_AVISOS_WEBHOOK_URL`); return; }
  void fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ evento: "tienda_cuenta", aviso_id: id }),
    signal: AbortSignal.timeout(10000),
  })
    .then((r) => { if (!r.ok) console.error(`[tienda-web/avisos] aviso ${id}: n8n respondió ${r.status}`); })
    .catch((e) => console.error(`[tienda-web/avisos] aviso ${id}:`, e?.message));
}

/* ------------------------------------------------------------------ Reclamos */
const productos = (s: any) => {
  const ls = (s.lineas ?? []) as any[];
  const uno = (l: any) => `${l.producto} × ${Number(l.cantidad) || 0}${l.seriales?.length ? ` (${l.seriales.join(", ")})` : ""}`;
  return ls.slice(0, 4).map(uno).join("; ") + (ls.length > 4 ? ` y ${ls.length - 4} más` : "");
};

// Los motivos en inglés (el correo de un cliente que usa la tienda en inglés). El motivo de un rechazo lo escribe
// una persona del equipo y va tal cual.
const MOTIVO_EN: Record<MotivoCliente, string> = {
  devolucion: "Merchandise return",
  error_precio: "Wrong price on the invoice",
  producto_equivocado: "I received a different product than I ordered",
  faltante: "Merchandise was missing from the delivery",
  otro: "Other reason",
};

async function avisoDeReclamo(s: any, correo: string, aviso: AvisoCuenta, empresa = ""): Promise<void> {
  const idioma = await idiomaDeCorreo(correo).catch((): Idioma => "es");
  const en = idioma === "en";
  const motivo = s.motivo_tipo ? (en ? MOTIVO_EN : ETIQUETA_MOTIVO_CLIENTE)[s.motivo_tipo as MotivoCliente] || "" : "";
  await registrar({
    correo,
    aviso,
    idioma,
    numero: `R-${s.id}`,
    empresa,
    referencia: s.factura_nombre ? `${en ? "Invoice" : "Factura"} ${s.factura_nombre}` : "",
    resumen: [motivo, productos(s)].filter(Boolean).join(" · "),
    nota: aviso === "reclamo_rechazado" ? s.motivo_rechazo || "" : aviso === "reclamo_resuelto" && s.odoo_move_nombre ? `${en ? "Document" : "Documento"} ${s.odoo_move_nombre}` : "",
    enlace: enlaceCuenta("pedidos"),
  });
}

/** Al crear el reclamo en Mi cuenta: lo anota para seguirlo y le confirma por correo que lo recibimos. */
export async function reclamoCreado(solicitudId: number, correo: string, empresa: string): Promise<void> {
  await asegurarTablas();
  await db.execute("INSERT IGNORE INTO tienda_reclamos (solicitud_id, correo) VALUES (?, ?)", [solicitudId, correo]);
  const s = await obtener(solicitudId);
  if (s) await avisoDeReclamo(s, correo, "reclamo_recibido", empresa);
}

/** Cron: avisa los reclamos que avanzaron en el flujo de notas de crédito (últimos 180 días, sin cerrar). */
export async function revisarReclamos(): Promise<{ revisados: number; avisados: number }> {
  await asegurarTablas();
  const [filas]: any = await db.execute(
    `SELECT solicitud_id, correo, ultimo_aviso FROM tienda_reclamos
      WHERE ultimo_aviso NOT IN (${FINALES.map(() => "?").join(",")}) AND creado_at > NOW() - INTERVAL 180 DAY
      ORDER BY solicitud_id LIMIT 500`,
    FINALES,
  );
  let avisados = 0;
  for (const f of (filas || []) as any[]) {
    const s = await obtener(Number(f.solicitud_id));
    if (!s) continue;
    const etapa = etapaCliente(s.estado);
    if (etapa === f.ultimo_aviso) continue;
    const [up]: any = await db.execute(
      "UPDATE tienda_reclamos SET ultimo_aviso = ? WHERE solicitud_id = ? AND ultimo_aviso = ?", [etapa, f.solicitud_id, f.ultimo_aviso],
    );
    if (!Number(up?.affectedRows)) continue;
    const aviso = AVISO_DE_ETAPA[etapa];
    // Volver a «en revisión» (una NC anulada en Odoo) se anota sin correo.
    if (!aviso) continue;
    await avisoDeReclamo(s, String(f.correo), aviso);
    avisados++;
  }
  return { revisados: (filas || []).length, avisados };
}

/* ------------------------------------------------------------------ Invitación */
/**
 * Correo de invitación a un usuario de la empresa. Uno por correo cada 24 h (volver a invitar seguido no manda
 * otro). true = se anotó para enviar.
 */
/** `idioma`: el de quien invita (con el que está usando la tienda): no se sabe el del invitado. */
export async function avisarInvitacion(d: { correo: string; nombre: string; empresa: string; invitadoPor: string; idioma: Idioma }): Promise<boolean> {
  await asegurarTablas();
  const [recientes]: any = await db.execute(
    "SELECT COUNT(*) AS n FROM tienda_cuenta_avisos WHERE correo = ? AND aviso = 'invitacion' AND creado_at > NOW() - INTERVAL 1 DAY", [d.correo],
  );
  if (Number(recientes?.[0]?.n) > 0) return false;
  await registrar({ correo: d.correo, aviso: "invitacion", idioma: d.idioma, nombre: d.nombre, empresa: d.empresa, nota: d.invitadoPor, enlace: enlaceCuenta("", "crear=1") });
  return true;
}

/* ------------------------------------------------------------------ Pagos reportados (pagos.ts) */
/**
 * Correo de un pago reportado. Al cliente (`pago_recibido`/`pago_aplicado`/`pago_rechazado`, a quien lo reportó): la
 * referencia y las facturas, **sin montos**; `nota` = el motivo del rechazo. A Cuentas por Cobrar (`pago_reportado`,
 * `o.correo` = cada persona del equipo, `o.enlace` = la pantalla del panel): con el monto, el método y la empresa.
 */
export async function avisoPago(
  aviso: AvisoPago,
  p: { id: number; companyId: number; empresa: string; documento?: string; correo: string; facturas: { numero: string }[]; monto: number; moneda: string; referencia: string; metodo: string; fecha: string },
  o: { idioma: Idioma; correo?: string; enlace?: string; nota?: string },
): Promise<void> {
  await asegurarTablas();
  const en = o.idioma === "en";
  const facturas = p.facturas.map((x) => x.numero);
  const listaFacturas = facturas.slice(0, 6).join(", ") + (facturas.length > 6 ? (en ? ` and ${facturas.length - 6} more` : ` y ${facturas.length - 6} más`) : "");
  const sede = { 9: "valencia", 10: "caracas", 7: "panama" }[p.companyId] || "";
  if (aviso === "pago_reportado") {
    const monto = `${p.moneda === "USD" ? "$" : `${p.moneda} `}${Number(p.monto).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    await registrar({
      correo: o.correo || "", aviso, idioma: "es", numero: `PR-${p.id}`, nombre: p.correo, empresa: [p.empresa, p.documento].filter(Boolean).join(" · "),
      referencia: p.referencia, resumen: [monto, p.metodo, `pagado el ${p.fecha.split("-").reverse().join("/")}`, `facturas ${listaFacturas}`].join(" · "), enlace: o.enlace || "",
    });
    return;
  }
  await registrar({
    correo: p.correo, aviso, idioma: o.idioma, numero: `PR-${p.id}`, empresa: p.empresa,
    referencia: p.referencia, resumen: `${en ? (facturas.length === 1 ? "Invoice" : "Invoices") : facturas.length === 1 ? "Factura" : "Facturas"} ${listaFacturas}`,
    nota: o.nota || "", enlace: enlaceCuenta("facturas", sede ? `sede=${sede}` : ""),
  });
}
