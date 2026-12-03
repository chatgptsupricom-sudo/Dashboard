import { query } from "@/lib/db";
import { ROL_MARKETING_CONTENIDO } from "@/lib/auth/marketingContenido";
import { callOdooRPC } from "@/lib/odoo";
import { cachear, catalogo, dominioVentas, hoyCaracas, leerTodo, sumarDias } from "@/lib/compras/datosOdoo";
import { leerConfig, semaforoDeSede } from "@/lib/semaforo-clientes/datos";
import type { FilaSemaforo } from "@/lib/semaforo-clientes/tipos";
import { cupoHoy } from "@/lib/cupo-credito/datos";
import { sugeridos } from "@/lib/adminleads/material-pop/sugeridos";
import { leerClasificacionClientes } from "@/lib/inteligencia-negocio/clasificacion/datos";
import { desdeOdoo, normalizarRif } from "@/lib/smartbit";
import {
  REDES_VACIAS,
  SEDES_PAIS,
  accionesDe,
  diasEntre,
  segmento,
  tieneRedes,
  ultimos12Meses,
  variacion,
  type Accion,
  type Pais,
  type Redes,
  type Segmento,
} from "./clientesTipos";

/**
 * Clientes de Marketing (/adminleads/clientes). No calcula ventas de nuevo:
 *
 * - Cartera, compras por mes, frecuencia y última compra = Semáforo de
 *   clientes (`semaforoDeSede`: Odoo desde el corte + Smartbit antes, por
 *   RIF, sin intercompañía). En Venezuela, Valencia y Caracas se juntan por
 *   RIF: el mismo cliente en las dos cuenta una vez.
 * - Vencido, cupo y plazo = Cupo de crédito (`cupoHoy`).
 * - POP sugerido = Sugeridos de Material POP (solo Valencia: el POP es de esa sede).
 * - Actividad e Instagram de partida = Clasificación de clientes de BI.
 * - Marca principal = la que más le vendimos en Odoo en 12 meses (`spiff_brand_id`).
 *
 * Lo pesado (Odoo) va 10 min en memoria por país; redes y acciones se arman
 * en cada consulta para que lo que se guarda se vea enseguida.
 */

/** Quién entra (el SuperAdmin siempre, por requireRoles). BI no: aquí se escribe. */
export const ROLES_CLIENTES_MARKETING = ["adminleads", ROL_MARKETING_CONTENIDO];

/** El AdminLeads de Caracas no ve esta sección (facturación y crédito de todos los clientes). */
export function fueraDeClientes(payload: any): boolean {
  return String(payload?.role || "").toLowerCase().trim() === "adminleads" && Number(payload?.cids) === 10;
}

export interface ClienteBase {
  clave: string;
  /** Ficha principal (la que más compró) y todas las del mismo RIF. */
  partnerId: number;
  companyId: number;
  ids: { id: number; companyId: number }[];
  cliente: string;
  rif: string;
  actividad: string | null;
  ciudad: string;
  vendedor: string;
  venta90: number;
  venta12: number;
  /** 12 meses, del más viejo al actual. */
  meses: number[];
  variacion: number | null;
  segmento: Segmento;
  frecuencia: number | null;
  primeraCompra: string | null;
  ultimaCompra: string | null;
  diasSinComprar: number | null;
  marca: string | null;
  vencido: number;
  limite: number;
  plazo: string;
  pop: { marca: string; puntaje: number; materialId: number | null; material: string | null; porQue: string; email: string; telefono: string }[];
  instagramBI: string;
}

export interface ClienteLista extends ClienteBase {
  redes: Redes;
  acciones: Accion[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const idDe = (v: any): number | null => (Array.isArray(v) ? Number(v[0]) : v ? Number(v) : null) || null;

// ─── Tablas ─────────────────────────────────────────────────────────────────

let tablas: Promise<void> | null = null;
function asegurarTablas(): Promise<void> {
  tablas ??= (async () => {
    await query(`CREATE TABLE IF NOT EXISTS cliente_redes (
      partner_id INT NOT NULL,
      company_id INT NOT NULL,
      instagram VARCHAR(100) NULL,
      facebook VARCHAR(200) NULL,
      tiktok VARCHAR(100) NULL,
      web VARCHAR(200) NULL,
      actualizado_por VARCHAR(255) NULL,
      updated_at DATETIME NULL,
      PRIMARY KEY (partner_id, company_id)
    )`);
    await query(`CREATE TABLE IF NOT EXISTS cliente_notas (
      id INT AUTO_INCREMENT PRIMARY KEY,
      partner_id INT NOT NULL,
      company_id INT NOT NULL,
      autor VARCHAR(255) NOT NULL,
      texto TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX (partner_id)
    )`);
  })().catch((e) => {
    tablas = null;
    throw e;
  });
  return tablas;
}

/** Redes guardadas por partner (cualquier sede del país). */
async function redesGuardadas(companyIds: number[]): Promise<Map<number, Redes>> {
  await asegurarTablas();
  const { rows } = await query(
    `SELECT partner_id, instagram, facebook, tiktok, web FROM cliente_redes WHERE company_id IN (${companyIds.map(() => "?").join(",")})`,
    companyIds,
  );
  const mapa = new Map<number, Redes>();
  for (const r of rows as any[]) {
    mapa.set(Number(r.partner_id), { instagram: r.instagram || "", facebook: r.facebook || "", tiktok: r.tiktok || "", web: r.web || "" });
  }
  return mapa;
}

function redesDe(c: ClienteBase, guardadas: Map<number, Redes>): Redes {
  for (const x of c.ids) {
    const r = guardadas.get(x.id);
    if (r) return r;
  }
  return { ...REDES_VACIAS, instagram: c.instagramBI };
}

// ─── Base (Odoo, 10 min) ────────────────────────────────────────────────────

/** Marca más vendida en Odoo en 12 meses por partner comercial. */
async function marcaPrincipal(companyId: number, hoy: string): Promise<Map<number, Map<string, number>>> {
  const ini = desdeOdoo(sumarDias(hoy, -365));
  const out = new Map<number, Map<string, number>>();
  if (ini > hoy) return out;
  const [grupos, cat] = await Promise.all([
    callOdooRPC<any[]>(
      "account.move.line",
      "read_group",
      [[...(await dominioVentas(companyId)), ["invoice_date", ">=", ini], ["invoice_date", "<=", hoy]], ["balance:sum"], ["partner_id", "product_id"]],
      { lazy: false, context: { allowed_company_ids: [companyId] } },
    ),
    catalogo(),
  ]);
  for (const g of grupos || []) {
    const pid = idDe(g.partner_id);
    const marca = cat.get(idDe(g.product_id) ?? 0)?.marca;
    if (!pid || !marca) continue;
    const m = out.get(pid) ?? new Map<string, number>();
    m.set(marca, (m.get(marca) ?? 0) - (Number(g.balance) || 0));
    out.set(pid, m);
  }
  return out;
}

async function leerBase(pais: Pais): Promise<{ clientes: ClienteBase[]; avisos: string[] }> {
  const hoy = hoyCaracas();
  const sedes = SEDES_PAIS[pais];
  const avisos: string[] = [];
  const cfg = (await leerConfig()).config;
  const meses12 = ultimos12Meses(hoy);
  const desde12 = sumarDias(hoy, -365);

  const opcional = async <T>(nombre: string, leer: () => Promise<T>, vacio: T): Promise<T> => {
    try {
      return await leer();
    } catch (e: any) {
      console.error(`[marketing/clientes] ${nombre}:`, e?.message);
      avisos.push(`No se pudo leer ${nombre}.`);
      return vacio;
    }
  };

  const [semaforos, marcas, cupo, pops, clasif] = await Promise.all([
    Promise.all(sedes.map((cid) => semaforoDeSede(cid, 90, cfg))),
    opcional("la marca principal", () => Promise.all(sedes.map((cid) => marcaPrincipal(cid, hoy))), [] as Map<number, Map<string, number>>[]),
    opcional("el crédito (Cupo de crédito)", () => cupoHoy(sedes), []),
    // Material POP es de Valencia: Panamá no tiene sugeridos.
    pais === "VE" ? opcional("los sugeridos de Material POP", () => sugeridos(9, [9]), []) : Promise.resolve([]),
    opcional("la clasificación de BI", () => leerClasificacionClientes(), new Map()),
  ]);
  for (const s of semaforos) if (s.sinSmartbit) avisos.push("No se pudo leer el histórico de Smartbit: lo anterior a abril 2026 falta.");

  // Juntar por RIF (Valencia + Caracas).
  const grupos = new Map<string, FilaSemaforo[]>();
  for (const s of semaforos) {
    for (const f of s.filas) {
      if (!f.ultimaCompra || f.ultimaCompra <= desde12) continue; // activos: compraron en 12 meses
      const rif = normalizarRif(f.rif || "");
      const clave = rif.length >= 6 ? `R${rif}` : `P${f.companyId}-${f.id}`;
      grupos.set(clave, [...(grupos.get(clave) ?? []), f]);
    }
  }

  const venta12De = (f: FilaSemaforo) => meses12.reduce((s, m) => s + (f.meses[m] ?? 0), 0);
  const ids = [...grupos.values()].flat().map((f) => f.id);
  const ciudades = new Map<number, string>();
  await opcional("las ciudades", async () => {
    for (let i = 0; i < ids.length; i += 2000) {
      const r = await leerTodo("res.partner", [["id", "in", ids.slice(i, i + 2000)]], ["city"], { context: { active_test: false, allowed_company_ids: sedes } });
      for (const p of r) if (p.city) ciudades.set(p.id, String(p.city).trim());
    }
  }, undefined);

  const porPartner = <T>(lista: T[], id: (x: T) => number, rif: (x: T) => string) => {
    const a = new Map<number, T[]>();
    const b = new Map<string, T[]>();
    for (const x of lista) {
      a.set(id(x), [...(a.get(id(x)) ?? []), x]);
      const r = normalizarRif(rif(x) || "");
      if (r.length >= 6) b.set(r, [...(b.get(r) ?? []), x]);
    }
    return { a, b };
  };
  const cupoIdx = porPartner(cupo, (c) => c.partnerId, (c) => c.rif);
  const popIdx = porPartner(pops, (s) => s.partnerId, (s) => s.rif);

  const clientes: ClienteBase[] = [];
  for (const [clave, filas] of grupos) {
    filas.sort((x, y) => venta12De(y) - venta12De(x));
    const p = filas[0];
    const idsF = filas.map((f) => ({ id: f.id, companyId: f.companyId }));
    const rif = clave.startsWith("R") ? clave.slice(1) : "";
    const juntar = <T>(idx: { a: Map<number, T[]>; b: Map<string, T[]> }) =>
      [...new Set([...(rif ? idx.b.get(rif) ?? [] : []), ...idsF.flatMap((x) => idx.a.get(x.id) ?? [])])];

    const meses = meses12.map((m) => r2(filas.reduce((s, f) => s + (f.meses[m] ?? 0), 0)));
    const venta12 = r2(meses.reduce((s, v) => s + v, 0));
    const venta90 = r2(filas.reduce((s, f) => s + f.venta90, 0));
    const ultimaCompra = filas.map((f) => f.ultimaCompra!).sort().pop() ?? null;
    const primeraCompra = filas.map((f) => f.primeraCompra).filter(Boolean).sort()[0] ?? null;
    const frecs = filas.map((f) => f.frecuencia).filter((x): x is number => x != null);
    const frecuencia = frecs.length ? Math.min(...frecs) : null;
    const diasSinComprar = ultimaCompra ? diasEntre(ultimaCompra, hoy) : null;

    const porMarca = new Map<string, number>();
    for (const x of idsF) {
      const m = marcas[sedes.indexOf(x.companyId)]?.get(x.id);
      for (const [k, v] of m ?? []) porMarca.set(k, (porMarca.get(k) ?? 0) + v);
    }
    const marca = [...porMarca].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    const cupos = juntar(cupoIdx);
    const popsC = juntar(popIdx);
    const bi = idsF.map((x) => clasif.get(x.id)).find(Boolean);

    clientes.push({
      clave,
      partnerId: p.id,
      companyId: p.companyId,
      ids: idsF,
      cliente: p.cliente,
      rif: p.rif,
      actividad: bi?.actividad ?? null,
      ciudad: idsF.map((x) => ciudades.get(x.id)).find(Boolean) ?? "",
      vendedor: p.vendedor,
      venta90,
      venta12,
      meses,
      variacion: variacion(venta90, venta12),
      segmento: segmento({ venta90, venta12, primeraCompra, diasSinComprar, frecuencia }, hoy),
      frecuencia,
      primeraCompra,
      ultimaCompra,
      diasSinComprar,
      marca,
      vencido: r2(cupos.reduce((s, c) => s + (c.vencido || 0), 0)),
      limite: r2(cupos.reduce((s, c) => s + (c.limite || 0), 0)),
      plazo: cupos.map((c) => c.plazo).find(Boolean) ?? "",
      pop: popsC.map((s) => ({
        marca: s.marca,
        puntaje: s.puntaje,
        materialId: s.material?.id ?? null,
        material: s.material?.nombre ?? null,
        porQue: s.porQue,
        email: s.email,
        telefono: s.telefono,
      })),
      instagramBI: bi?.instagram ?? "",
    });
  }
  clientes.sort((a, b) => b.venta12 - a.venta12);
  return { clientes, avisos };
}

function base(pais: Pais) {
  return cachear(`marketing-clientes|${pais}|${hoyCaracas()}`, () => leerBase(pais));
}

export async function listaClientes(pais: Pais): Promise<{ clientes: ClienteLista[]; avisos: string[] }> {
  const { clientes, avisos } = await base(pais);
  let guardadas = new Map<number, Redes>();
  const av = [...avisos];
  try {
    guardadas = await redesGuardadas(SEDES_PAIS[pais]);
  } catch (e: any) {
    console.error("[marketing/clientes] redes:", e?.message);
    av.push("No se pudieron leer las redes guardadas.");
  }
  return {
    avisos: av,
    clientes: clientes.map((c) => {
      const redes = redesDe(c, guardadas);
      return { ...c, redes, acciones: accionesDe({ segmento: c.segmento, pop: c.pop, conRedes: tieneRedes(redes), vencido: c.vencido }) };
    }),
  };
}

// ─── Ficha ──────────────────────────────────────────────────────────────────

const top = (m: Map<string, number>, n = 5) =>
  [...m].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, n).map(([nombre, monto]) => ({ nombre, monto: r2(monto) }));

export async function fichaCliente(pais: Pais, partnerId: number) {
  const { clientes, avisos } = await listaClientes(pais);
  const c = clientes.find((x) => x.ids.some((i) => i.id === partnerId));
  if (!c) return null;
  const hoy = hoyCaracas();
  const ini = desdeOdoo(sumarDias(hoy, -365));
  const av = [...avisos];

  // Líneas de Odoo de 12 meses para marcas, categorías, productos y ticket.
  const marcas = new Map<string, number>();
  const categorias = new Map<string, number>();
  const productos = new Map<string, number>();
  const facturas = new Set<number>();
  let netoOdoo = 0;
  try {
    const cat = await catalogo();
    for (const cid of [...new Set(c.ids.map((x) => x.companyId))]) {
      if (ini > hoy) break;
      const lineas = await leerTodo(
        "account.move.line",
        [
          ...(await dominioVentas(cid)),
          ["move_id.commercial_partner_id", "in", c.ids.filter((x) => x.companyId === cid).map((x) => x.id)],
          ["invoice_date", ">=", ini],
          ["invoice_date", "<=", hoy],
        ],
        ["product_id", "balance", "move_id", "move_type"],
        { context: { allowed_company_ids: [cid] } },
      );
      for (const l of lineas) {
        const monto = -(Number(l.balance) || 0);
        const p = cat.get(idDe(l.product_id) ?? 0);
        netoOdoo += monto;
        if (l.move_type !== "out_refund") facturas.add(idDe(l.move_id) ?? 0);
        if (p) {
          marcas.set(p.marca, (marcas.get(p.marca) ?? 0) + monto);
          categorias.set(p.categoria, (categorias.get(p.categoria) ?? 0) + monto);
          productos.set(p.nombre, (productos.get(p.nombre) ?? 0) + monto);
        }
      }
    }
  } catch (e: any) {
    console.error("[marketing/clientes] ficha Odoo:", e?.message);
    av.push("No se pudo leer el detalle de Odoo (marcas, productos, ticket).");
  }

  // Plazo de pago de la ficha principal (es por empresa).
  let plazoFicha = "";
  try {
    const r = await callOdooRPC<any[]>("res.partner", "read", [[c.partnerId]], {
      fields: ["property_payment_term_id", "create_date"],
      context: { allowed_company_ids: [c.companyId] },
    });
    plazoFicha = r?.[0]?.property_payment_term_id?.[1] ?? "";
  } catch (e: any) {
    console.error("[marketing/clientes] plazo:", e?.message);
  }

  let popRecibido: { fecha: string; material: string; marca: string; cantidad: number }[] = [];
  let notas: { id: number; autor: string; texto: string; fecha: string }[] = [];
  try {
    await asegurarTablas();
    const idsN = c.ids.map((x) => x.id);
    const ph = idsN.map(() => "?").join(",");
    const [pop, ns] = await Promise.all([
      query(
        `SELECT DATE_FORMAT(m.movement_date, '%Y-%m-%d') AS fecha, p.name AS material, p.brand AS marca, SUM(m.quantity) AS cantidad
           FROM pop_movements m JOIN pop_products p ON p.id = m.product_id
          WHERE m.type = 'exit' AND m.reason_type = 'cliente' AND m.client_id IN (${ph})
            AND m.movement_date >= DATE_SUB(CURDATE(), INTERVAL 12 MONTH)
          GROUP BY fecha, p.id ORDER BY fecha DESC LIMIT 50`,
        idsN,
      ),
      query(
        `SELECT id, autor, texto, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS fecha FROM cliente_notas
          WHERE partner_id IN (${ph}) ORDER BY created_at DESC LIMIT 100`,
        idsN,
      ),
    ]);
    popRecibido = (pop.rows as any[]).map((r) => ({ fecha: r.fecha, material: r.material, marca: r.marca || "", cantidad: Number(r.cantidad) || 0 }));
    notas = (ns.rows as any[]).map((r) => ({ id: Number(r.id), autor: r.autor, texto: r.texto, fecha: r.fecha }));
  } catch (e: any) {
    console.error("[marketing/clientes] POP/notas:", e?.message);
    av.push("No se pudo leer el material POP o las notas.");
  }

  return {
    cliente: c,
    meses: ultimos12Meses(hoy),
    ticket: facturas.size ? r2(netoOdoo / facturas.size) : null,
    facturasOdoo: facturas.size,
    plazo: c.plazo || plazoFicha || "",
    marcas: top(marcas),
    categorias: top(categorias),
    productos: top(productos),
    popRecibido,
    notas,
    avisos: av,
  };
}

// ─── Escritura ──────────────────────────────────────────────────────────────

/** El cliente tiene que estar en la lista del país: no se escribe sobre cualquier id. */
async function fichaDelPais(pais: Pais, partnerId: number) {
  const { clientes } = await base(pais);
  return clientes.find((x) => x.ids.some((i) => i.id === partnerId)) ?? null;
}

export async function guardarRedes(pais: Pais, partnerId: number, redes: Redes, quien: string): Promise<boolean> {
  const c = await fichaDelPais(pais, partnerId);
  if (!c) return false;
  await asegurarTablas();
  // Se guarda en la ficha principal; las otras del mismo RIF se borran para que no tapen esta.
  await query(
    `INSERT INTO cliente_redes (partner_id, company_id, instagram, facebook, tiktok, web, actualizado_por, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE instagram = VALUES(instagram), facebook = VALUES(facebook), tiktok = VALUES(tiktok),
       web = VALUES(web), actualizado_por = VALUES(actualizado_por), updated_at = NOW()`,
    [c.partnerId, c.companyId, redes.instagram || null, redes.facebook || null, redes.tiktok || null, redes.web || null, quien.slice(0, 255)],
  );
  const otros = c.ids.filter((x) => x.id !== c.partnerId);
  if (otros.length) {
    await query(`DELETE FROM cliente_redes WHERE partner_id IN (${otros.map(() => "?").join(",")})`, otros.map((x) => x.id));
  }
  return true;
}

export async function agregarNota(pais: Pais, partnerId: number, texto: string, autor: string): Promise<boolean> {
  const c = await fichaDelPais(pais, partnerId);
  if (!c) return false;
  await asegurarTablas();
  await query("INSERT INTO cliente_notas (partner_id, company_id, autor, texto) VALUES (?, ?, ?, ?)", [
    c.partnerId,
    c.companyId,
    autor.slice(0, 255),
    texto,
  ]);
  return true;
}
