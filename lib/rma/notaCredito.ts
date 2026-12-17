import { query } from "@/lib/db";
import { leerProductos, type EstadoProducto, type ProductoEnvio } from "@/lib/rma/items";
import { urlWebhookRma } from "@/lib/rma/webhook";
import { ensureTablas, sedeConFlujo } from "@/lib/notas-credito/datos";
import { crearDesdeRma, errorUnidadRma } from "@/lib/notas-credito/solicitudes";

/**
 * Solicitudes de nota de crédito de RMA (sql/rma_nota_credito_aprobacion.sql).
 *
 * RMA la pide desde su sección Nota de Crédito (caso, producto y por qué).
 * En las sedes con el flujo activo (sus tres pasos con responsables,
 * lib/notas-credito/) además
 * nace la solicitud del flujo: el equipo pasa a "NC en revisión" y la
 * preaprueba, aprueba y hace quien corresponda (lib/notas-credito/). En las
 * demás sigue siendo SOLO la solicitud: le llega al Super Admin (panel +
 * correo por n8n) para verla, sin aprobación ni cambio de estado.
 *
 * El estado "Nota de Crédito" tampoco se pone a mano (lo impiden los PUT del
 * caso y del producto). "nc_revision" solo lo tienen los casos que se
 * pidieron con el flujo anterior; esos sí se pueden mover a mano.
 */

export type EstadoNota = "pendiente" | "aprobada" | "rechazada";

/** Estados desde los que se puede pedir una nota de crédito: el equipo sigue en el taller. */
const SOLICITABLE: EstadoProducto[] = ["recibido", "en_diagnostico", "en_reparacion", "reingresado"];

export function sePuedeSolicitar(estado: string): boolean {
  return SOLICITABLE.includes(estado as EstadoProducto);
}

/**
 * Para los PUT del caso y del producto: por qué no se puede pasar de
 * `actual` a `nuevo` a mano, o null si se puede.
 */
export function errorEstadoNotaCredito(actual: string, nuevo: string | undefined | null): string | null {
  if (!nuevo || nuevo === actual) return null;
  if (nuevo === "nota_credito" || nuevo === "nc_revision") {
    return "La nota de crédito se solicita en la sección Nota de Crédito.";
  }
  return null;
}

export class ErrorNota extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

let hayAprobacion = false;
let hayItem = false;

/** Si ya se corrió sql/rma_nota_credito_aprobacion.sql. Se cachea solo el "sí". */
export async function hayColumnasAprobacion(): Promise<boolean> {
  if (hayAprobacion) return true;
  try {
    const r = await query("SHOW COLUMNS FROM rma_notas_credito LIKE 'estado'");
    hayAprobacion = (r.rows as any[]).length > 0;
  } catch {
    hayAprobacion = false;
  }
  return hayAprobacion;
}

/** Si ya se corrió sql/rma_notas_credito_item.sql (nota por producto, issue #331). */
export async function hayColumnaItemNota(): Promise<boolean> {
  if (hayItem) return true;
  try {
    const r = await query("SHOW COLUMNS FROM rma_notas_credito LIKE 'item_id'");
    hayItem = (r.rows as any[]).length > 0;
  } catch {
    hayItem = false;
  }
  return hayItem;
}

const FALTA_MIGRACION = "Falta correr la migración sql/rma_nota_credito_aprobacion.sql";

type Opciones = { autor: string; email?: string; origenPeticion: string };

function nombreProducto(p: { model?: string | null; hardware?: string | null } | null | undefined): string {
  return p?.model || p?.hardware || "";
}

export async function solicitarNotaCredito(datos: {
  caseId: number;
  itemId: number | null;
  motivo: string;
  /** Por qué el equipo no se puede reparar; va en el mismo motivo, debajo. */
  noReparable: string;
  observations: string | null;
  images: unknown;
  opciones: Opciones;
}): Promise<{ id: number }> {
  if (!(await hayColumnasAprobacion())) throw new ErrorNota(FALTA_MIGRACION, 409);
  const porQue = datos.motivo.trim();
  if (porQue.length < 10) {
    throw new ErrorNota("Explica por qué se pide la nota de crédito (al menos 10 caracteres).");
  }
  const noReparable = datos.noReparable.trim();
  if (noReparable.length < 10) {
    throw new ErrorNota("Explica por qué el equipo no se puede reparar (al menos 10 caracteres).");
  }
  const motivo = `${porQue}\n\nNo se puede reparar: ${noReparable}`;

  const r = await query(`SELECT * FROM rma_cases WHERE id = ?`, [datos.caseId]);
  const caso = (r.rows as any[])[0];
  if (!caso) throw new ErrorNota("Caso no encontrado", 404);
  if (Number(caso.producto_externo) === 1) {
    throw new ErrorNota("Es un equipo que Supricom no vendió: no lleva nota de crédito.");
  }

  const productos = await leerProductos(caso.id);
  const conItem = await hayColumnaItemNota();
  let producto: ProductoEnvio | null = null;
  if (productos.length > 1) {
    if (!datos.itemId) throw new ErrorNota("Elige el producto de la nota de crédito.");
    if (!conItem) throw new ErrorNota("Falta correr la migración sql/rma_notas_credito_item.sql", 409);
    producto = productos.find((p) => p.id === datos.itemId) ?? null;
    if (!producto) throw new ErrorNota("Producto no encontrado en este caso", 404);
  } else if (productos.length === 1) {
    producto = productos[0];
  }

  const estado = producto && productos.length > 1 ? producto.status : caso.status;
  if (!sePuedeSolicitar(estado)) {
    throw new ErrorNota("Solo se pide nota de crédito de un equipo que sigue en revisión (en diagnóstico, en reparación o reingresado).");
  }

  const itemId = conItem && producto ? producto.id : null;
  // Una solicitud por producto: el estado del caso ya no lo dice.
  const ya = await query(
    `SELECT id FROM rma_notas_credito
      WHERE case_id = ? AND estado = 'pendiente'${conItem ? " AND item_id <=> ?" : ""} LIMIT 1`,
    conItem ? [caso.id, itemId] : [caso.id],
  );
  if ((ya.rows as any[]).length) {
    throw new ErrorNota("Ese producto ya tiene una solicitud de nota de crédito en curso.", 409);
  }
  // No se acreditan más unidades que las facturadas (ticket #15).
  const sinUnidades = await errorUnidadRma(
    Number(caso.company_id) || 9,
    caso.invoice_number ?? null,
    Number(producto?.odoo_product_id ?? caso.odoo_product_id) || null,
  );
  if (sinUnidades) throw new ErrorNota(sinUnidades, 409);
  const images = datos.images ? JSON.stringify(datos.images) : null;
  const ins = await query(
    conItem
      ? `INSERT INTO rma_notas_credito (case_id, item_id, detail, motivo, observations, images, created_by, estado)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pendiente')`
      : `INSERT INTO rma_notas_credito (case_id, detail, motivo, observations, images, created_by, estado)
         VALUES (?, ?, ?, ?, ?, ?, 'pendiente')`,
    [
      caso.id,
      ...(conItem ? [itemId] : []),
      (producto?.reported_fault ?? caso.reported_fault) || null,
      motivo.slice(0, 5000),
      datos.observations?.trim().slice(0, 5000) || null,
      images,
      datos.opciones.autor,
    ],
  );
  const id = Number((ins.rows as any).insertId);

  // Sede con flujo: la solicitud sigue por preaprobación y el equipo pasa a
  // "NC en revisión" (eso ya deja su historial).
  const companyId = Number(caso.company_id) || 9;
  if (await sedeConFlujo(companyId)) {
    try {
      await crearDesdeRma({
        rmaNotaId: id,
        companyId,
        caseId: caso.id,
        itemId: productos.length > 1 ? itemId : null,
        caseNumber: String(caso.case_number ?? ""),
        producto: nombreProducto(producto ?? caso),
        serial: producto?.serial ?? caso.serial_quantity ?? null,
        odooProductId: producto?.odoo_product_id ?? caso.odoo_product_id ?? null,
        numeroFactura: caso.invoice_number ?? null,
        clienteRma: caso.client_name ?? null,
        estadoRma: estado as EstadoProducto,
        motivo,
        autor: { nombre: datos.opciones.autor, email: datos.opciones.email ?? "", rol: "rma" },
        origenPeticion: datos.opciones.origenPeticion,
      });
      return { id };
    } catch (e: any) {
      // La de rma_notas_credito ya quedó: sin la del flujo, le llega al
      // Super Admin como antes en vez de perderse.
      console.error(`[rma/notaCredito] flujo de la solicitud ${id}:`, e?.message);
    }
  }

  // Queda en el historial del caso, sin cambiarle el estado.
  const nota = `Nota de crédito solicitada al Super Admin: ${motivo}`.slice(0, 1000);
  try {
    if (itemId && productos.length > 1) {
      await query(
        `INSERT INTO rma_history (case_id, item_id, from_status, to_status, changed_by, notes)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [caso.id, itemId, estado, estado, datos.opciones.autor, nota],
      );
    } else {
      await query(
        `INSERT INTO rma_history (case_id, from_status, to_status, changed_by, notes) VALUES (?, ?, ?, ?, ?)`,
        [caso.id, estado, estado, datos.opciones.autor, nota],
      );
    }
  } catch (e: any) {
    console.error(`[rma/notaCredito] historial de la solicitud ${id}:`, e?.message);
  }

  avisarSuperAdmins(id, datos.opciones.origenPeticion);
  return { id };
}

/** Una solicitud con su caso y producto, o null. */
export async function obtenerNota(id: number): Promise<any | null> {
  return (await listarNotas(null, 1, id))[0] ?? null;
}

/** Solicitudes con los datos del caso y del producto, las más nuevas primero. */
/** `companyId`: solo las de casos de esa sede (null = todas). */
export async function listarNotas(
  estado: EstadoNota | null,
  limite = 200,
  id?: number,
  companyId: number | null = null,
): Promise<any[]> {
  if (!(await hayColumnasAprobacion())) return [];
  const conItem = await hayColumnaItemNota();
  await ensureTablas();
  const r = await query(
    `SELECT f.id AS flujo_id, f.estado AS flujo_estado, f.monto AS flujo_monto, f.moneda AS flujo_moneda,
            f.odoo_move_nombre AS flujo_nc_odoo,
            nc.id, nc.case_id, ${conItem ? "nc.item_id" : "NULL AS item_id"}, nc.estado, nc.motivo, nc.detail,
            nc.observations, nc.images, nc.created_by, nc.created_at, nc.decidido_por, nc.decidido_at,
            nc.motivo_rechazo,
            c.case_number, c.client_name, c.invoice_number, c.company_id,
            ${
              conItem
                ? `COALESCE(i.hardware, c.hardware) AS hardware, COALESCE(i.brand, c.brand) AS brand,
                   COALESCE(i.model, c.model) AS model, COALESCE(i.serial, c.serial_quantity) AS serial,
                   COALESCE(i.reported_fault, c.reported_fault) AS reported_fault,
                   COALESCE(i.diagnosis, c.diagnosis) AS diagnosis`
                : `c.hardware, c.brand, c.model, c.serial_quantity AS serial, c.reported_fault, c.diagnosis`
            }
       FROM rma_notas_credito nc
       JOIN rma_cases c ON c.id = nc.case_id
       ${conItem ? "LEFT JOIN rma_case_items i ON i.id = nc.item_id" : ""}
       LEFT JOIN nc_solicitudes f ON f.rma_nota_id = nc.id
      WHERE 1=1${estado ? " AND nc.estado = ?" : ""}${id ? " AND nc.id = ?" : ""}${companyId ? " AND c.company_id = ?" : ""}
      ORDER BY nc.created_at DESC, nc.id DESC
      LIMIT ${Math.max(1, Math.min(500, limite))}`,
    [...(estado ? [estado] : []), ...(id ? [id] : []), ...(companyId ? [companyId] : [])],
  );
  return (r.rows as any[]).map((n) => ({
    ...n,
    images: typeof n.images === "string" ? safeJson(n.images) : n.images || [],
  }));
}

export async function contarPendientes(): Promise<number> {
  if (!(await hayColumnasAprobacion())) return 0;
  // Las que siguen el flujo (lib/notas-credito) no esperan al Super Admin.
  await ensureTablas();
  const r = await query(
    `SELECT COUNT(*) AS n FROM rma_notas_credito nc LEFT JOIN nc_solicitudes f ON f.rma_nota_id = nc.id
      WHERE nc.estado = 'pendiente' AND f.id IS NULL`,
  );
  return Number((r.rows as any[])[0]?.n) || 0;
}

function safeJson(s: string): any[] {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * Correo a cada Super Admin activo: "RMA pide una nota de crédito". Mismo
 * webhook de n8n que los correos al cliente (`evento` propio,
 * `rma_nc_solicitada`), fire-and-forget: si falla, la solicitud igual queda
 * en el panel.
 */
function avisarSuperAdmins(notaId: number, origenPeticion: string): void {
  procesarAviso(notaId, origenPeticion).catch((e) => {
    console.error(`[rma/notaCredito] aviso de la solicitud ${notaId}:`, e?.message);
  });
}

async function procesarAviso(notaId: number, origenPeticion: string): Promise<void> {
  const url = urlWebhookRma();
  if (!url) return;
  const nota = await obtenerNota(notaId);
  if (!nota) return;

  const admins = await query(
    `SELECT uc.email, uc.name
       FROM users_config uc
       JOIN roles r ON uc.role_id = r.id
      WHERE LOWER(TRIM(r.name)) = 'superadmin' AND COALESCE(uc.is_active, 1) = 1`,
  );
  const destinatarios = (admins.rows as any[]).filter((a) => a.email);
  if (!destinatarios.length) {
    console.warn("[rma/notaCredito] no hay Super Admin activo con correo: la solicitud solo queda en el panel");
    return;
  }

  const link = `${origenPeticion.replace(/\/+$/, "")}/es/superadmin/rma-notas-credito`;
  for (const admin of destinatarios) {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        evento: "rma_nc_solicitada",
        company_id: nota.company_id ?? null,
        correo: {
          destinatario: admin.email,
          nombre_cliente: admin.name || "",
          case_number: nota.case_number,
          cliente: nota.client_name || "",
          factura: nota.invoice_number || "",
          producto: nombreProducto(nota),
          serial: nota.serial || null,
          motivo: nota.motivo || "",
          solicitado_por: nota.created_by || "",
          link_aprobacion: link,
        },
      }),
    });
  }
}
