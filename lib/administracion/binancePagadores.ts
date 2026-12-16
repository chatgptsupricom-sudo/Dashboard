import { db } from "@/lib/db";

/**
 * Quien paga en Binance (el usuario: "monsalvespc", "User-d97c0") y de que
 * cliente es. Se aprende sola de los comprobantes conciliados (el cliente es el
 * nombre del archivo) y de los cobros de Odoo con el ID de orden del pago, y
 * Administracion o CxC la corrige: agregar a mano o descartar lo que no
 * corresponde. Lo aprendido nunca pisa lo manual ni revive lo descartado.
 * Una tabla para las tres sedes, como la cuenta de Binance.
 */

export type OrigenPagador = "comprobante" | "odoo" | "manual";

export type Pagador = {
  id: number;
  pagador: string;
  cliente: string;
  origen: OrigenPagador;
  descartado: boolean;
  companyId: number | null;
  creadoPor: string;
  creadoEl: string;
};

/** Sin mayusculas, acentos, espacios ni signos: "Jose_G Linares" = "josegLinares". */
export const claveNombre = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

let tablaLista = false;
async function ensureTabla() {
  if (tablaLista) return;
  await db.execute(`
    CREATE TABLE IF NOT EXISTS binance_pagadores (
      id INT AUTO_INCREMENT PRIMARY KEY,
      pagador_clave VARCHAR(120) NOT NULL,
      pagador VARCHAR(120) NOT NULL,
      cliente_clave VARCHAR(190) NOT NULL,
      cliente VARCHAR(190) NOT NULL,
      origen VARCHAR(12) NOT NULL,
      descartado TINYINT(1) NOT NULL DEFAULT 0,
      company_id INT NULL,
      creado_por VARCHAR(190) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      actualizado_por VARCHAR(190) NOT NULL DEFAULT '',
      updated_at TIMESTAMP NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uk_pagador_cliente (pagador_clave, cliente_clave),
      KEY ix_cliente (cliente_clave)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  tablaLista = true;
}

// La conciliacion de "todas las semanas" la pide una vez por semana: 1 min en memoria.
let cache: { hasta: number; mapa: Map<string, string[]> } | null = null;

/** Clientes conocidos de cada pagador (sin los descartados). */
export async function clientesDePagadores(): Promise<(pagador: string) => string[]> {
  if (!cache || cache.hasta < Date.now()) {
    await ensureTabla();
    const [rows]: any = await db.query(
      "SELECT pagador_clave, cliente FROM binance_pagadores WHERE descartado = 0 ORDER BY origen = 'manual' DESC, id",
    );
    const mapa = new Map<string, string[]>();
    for (const r of rows) {
      const lista = mapa.get(r.pagador_clave) || [];
      const cliente = limpiarCliente(r.cliente);
      if (!lista.some((c) => claveNombre(c) === claveNombre(cliente))) mapa.set(r.pagador_clave, [...lista, cliente]);
    }
    cache = { hasta: Date.now() + 60_000, mapa };
  }
  const mapa = cache.mapa;
  return (pagador) => mapa.get(claveNombre(pagador)) || [];
}

/**
 * El cliente sin la carpeta delante ("11-2026/CLIENTE", de antes) ni la fecha detrás
 * ("JOSE LINAREZ 30-10-2026", "KIMBERLY 14-12-26"): el archivo a veces la lleva.
 * Se aplica también al leer, así los pares ya guardados con fecha salen limpios.
 */
export function limpiarCliente(cliente: string) {
  return cliente
    .replace(/^\d{1,2}-\d{4}\//, "")
    .replace(/[\s_-]+\d{1,2}[-./]\d{1,2}[-./]\d{2,4}$|[\s_-]+\d{8}$/, "")
    .trim();
}

/** Pares validos y sin repetir: nombres de 2+ letras utiles, recortados al largo de la columna. */
export function paresLimpios(pares: { pagador: string; cliente: string; companyId?: number | null }[]) {
  const vistos = new Set<string>();
  return pares
    .map((p) => ({
      pagador: p.pagador.trim().slice(0, 120),
      cliente: limpiarCliente(p.cliente).slice(0, 190),
      companyId: p.companyId ?? null,
    }))
    .filter((p) => {
      const llave = `${claveNombre(p.pagador)}|${claveNombre(p.cliente)}`;
      if (claveNombre(p.pagador).length < 2 || claveNombre(p.cliente).length < 2 || vistos.has(llave)) return false;
      vistos.add(llave);
      return true;
    });
}

/**
 * Anota lo que se vio (INSERT IGNORE: lo que ya esta, manual o descartado, no
 * cambia). db.query directo, no query(): no llena system_audit_log en cada lectura.
 */
export async function aprenderPagadores(
  pares: { pagador: string; cliente: string; companyId?: number | null }[],
  origen: Exclude<OrigenPagador, "manual">,
) {
  const limpios = paresLimpios(pares);
  if (!limpios.length) return;
  await ensureTabla();
  const [r]: any = await db.query(
    `INSERT IGNORE INTO binance_pagadores (pagador_clave, pagador, cliente_clave, cliente, origen, company_id) VALUES ?`,
    [limpios.map((p) => [claveNombre(p.pagador), p.pagador, claveNombre(p.cliente), p.cliente, origen, p.companyId])],
  );
  if (r?.affectedRows) cache = null;
}

export async function listarPagadores(): Promise<Pagador[]> {
  await ensureTabla();
  const [rows]: any = await db.query(
    `SELECT id, pagador, cliente, origen, descartado, company_id, creado_por,
            DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS creado_el
       FROM binance_pagadores ORDER BY pagador_clave, descartado, cliente_clave`,
  );
  return rows.map((r: any) => ({
    id: r.id,
    pagador: r.pagador,
    cliente: limpiarCliente(r.cliente),
    origen: r.origen,
    descartado: !!r.descartado,
    companyId: r.company_id ?? null,
    creadoPor: r.creado_por || "",
    creadoEl: r.creado_el,
  }));
}

/** Agrega a mano (o vuelve a activar y pasa a manual un par que ya estaba). */
export async function agregarPagador(pagador: string, cliente: string, quien: string, companyId: number | null) {
  const [p] = paresLimpios([{ pagador, cliente, companyId }]);
  if (!p) throw new Error("Escribe el usuario de Binance y el cliente");
  await ensureTabla();
  await db.query(
    `INSERT INTO binance_pagadores (pagador_clave, pagador, cliente_clave, cliente, origen, company_id, creado_por)
     VALUES (?, ?, ?, ?, 'manual', ?, ?)
     ON DUPLICATE KEY UPDATE origen = 'manual', descartado = 0, actualizado_por = VALUES(creado_por)`,
    [claveNombre(p.pagador), p.pagador, claveNombre(p.cliente), p.cliente, p.companyId, quien],
  );
  cache = null;
}

/** Descartar = "no es de ese cliente": deja de usarse y no se vuelve a aprender. */
export async function descartarPagador(id: number, descartado: boolean, quien: string) {
  await ensureTabla();
  await db.query("UPDATE binance_pagadores SET descartado = ?, actualizado_por = ? WHERE id = ?", [descartado ? 1 : 0, quien, id]);
  cache = null;
}
