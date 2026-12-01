import { query } from "@/lib/db";
import { clienteExcluido } from "@/lib/gerente_venta/reporteVentas";
import { esVendedorExcluido } from "@/lib/cxc/vendedoresExcluidos";
import { terminosSinIC } from "@/lib/intercompania";
import {
  normalizar,
  productosDeMarcasPop,
  readEnLotes,
  searchReadPaginado,
} from "@/lib/adminleads/material-pop/clientesMarca";
import { reservadoPorProducto } from "@/lib/adminleads/material-pop/requests";
import { CORTE_ODOO } from "@/lib/smartbit";
import {
  DIAS_DESCARTE,
  DIAS_POP_RECIENTE,
  ETIQUETA_MOTIVO,
  PUNTAJE_MINIMO,
  VENTANA_EFECTO,
  motivo,
  percentiles,
  porQue,
  puntaje,
  ratioTendencia,
  resumenEfecto,
  tendenciaDe,
  type Motivo,
  type Tendencia,
} from "@/lib/adminleads/material-pop/sugeridosTipos";

/**
 * Sugeridos de Material POP (a qué clientes darles material de qué marca) y
 * Efecto del POP (si el cliente compró más de la marca después de recibirlo).
 *
 * Ventas: las de `clientesMarca.ts` (facturas y NC de cliente publicadas, sin
 * IVA, sin intercompañía ni vendedores internos). El material de marca
 * SUPRICOM no tiene marca en Odoo: para esa marca cuentan las compras totales
 * del cliente (`account.move`, `amount_untaxed_signed`).
 *
 * La tendencia es la de la marca (90 días contra su promedio trimestral del
 * año, `ratioTendencia`), no la del Semáforo de clientes, que mira al cliente
 * entero.
 */

const MARCA_PROPIA = "SUPRICOM";
const DIA_MS = 86400000;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const diasEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DIA_MS);
const soloFecha = (v: any): string | null => (v ? String(v).split(/[ T]/)[0] : null);

/** Una compra de un cliente: de una marca del POP o, si es la propia, total. */
type Compra = { partnerId: number; marca: string; fecha: string; monto: number; moveId: number; factura: boolean };
type Cliente = { cliente: string; vendedor: string };

/**
 * Compras de las marcas del catálogo POP (y totales para SUPRICOM) entre
 * `desde` y `hasta`. Con `partnerIds`, solo esos clientes.
 */
async function compras(
  cids: number | null,
  companyIds: number[],
  desde: string,
  hasta: string,
  partnerIds?: number[],
): Promise<{ compras: Compra[]; clientes: Map<number, Cliente>; marcasPop: string[] }> {
  const { marcasPop, marcaDeProducto } = await productosDeMarcasPop(cids);
  const conPropia = marcasPop.some((m) => normalizar(m) === MARCA_PROPIA);
  const out: Compra[] = [];
  const clientes = new Map<number, Cliente>();
  if (partnerIds && partnerIds.length === 0) return { compras: out, clientes, marcasPop };

  const base: any[] = [
    ["move_id.move_type", "in", ["out_invoice", "out_refund"]],
    ["move_id.state", "=", "posted"],
    ["move_id.company_id", "in", companyIds],
    ["move_id.invoice_date", ">=", desde],
    ["move_id.invoice_date", "<=", hasta],
    ...terminosSinIC("move_id.commercial_partner_id"),
  ];
  // Todo por la empresa (commercial_partner_id): el material se le entrega a un
  // contacto y la factura sale a la empresa, o al revés.
  const porPartner = partnerIds ? [["move_id.commercial_partner_id", "in", partnerIds]] : [];

  const anotar = (partnerId: number, nombre: string, vendedor: string, fecha: string | null) => {
    const c = clientes.get(partnerId);
    if (!c) clientes.set(partnerId, { cliente: nombre, vendedor });
    else if (fecha && vendedor) c.vendedor = vendedor;
  };

  if (marcaDeProducto.size) {
    const lineas = await searchReadPaginado(
      "account.move.line",
      [...base, ["display_type", "=", "product"], ["product_id", "in", [...marcaDeProducto.keys()]], ...porPartner],
      ["move_id", "product_id", "price_subtotal"],
    );
    const moves = await readEnLotes("account.move", lineas.map((l) => l.move_id?.[0]), [
      "commercial_partner_id",
      "move_type",
      "invoice_date",
      "invoice_user_id",
      "company_id",
    ]);
    for (const l of lineas) {
      const mv = moves.get(l.move_id?.[0]) || {};
      const pid = mv.commercial_partner_id?.[0];
      if (!pid || clienteExcluido(mv.commercial_partner_id?.[1] || "")) continue;
      if (esVendedorExcluido(mv.invoice_user_id?.[1], mv.company_id?.[0])) continue;
      const fecha = soloFecha(mv.invoice_date);
      if (!fecha) continue;
      const factura = mv.move_type !== "out_refund";
      out.push({
        partnerId: pid,
        marca: marcaDeProducto.get(l.product_id?.[0]) || "Sin marca",
        fecha,
        monto: (factura ? 1 : -1) * (Number(l.price_subtotal) || 0),
        moveId: l.move_id?.[0],
        factura,
      });
      anotar(pid, mv.commercial_partner_id?.[1] || "", mv.invoice_user_id?.[1] || "", fecha);
    }
  }

  if (conPropia) {
    const dominio = base.map((t) => (Array.isArray(t) && typeof t[0] === "string" && t[0].startsWith("move_id.")
      ? [t[0].slice("move_id.".length), t[1], t[2]]
      : t));
    if (partnerIds) dominio.push(["commercial_partner_id", "in", partnerIds]);
    const facturas = await searchReadPaginado("account.move", dominio, [
      "commercial_partner_id",
      "invoice_date",
      "amount_untaxed_signed",
      "move_type",
      "invoice_user_id",
      "company_id",
    ]);
    for (const f of facturas) {
      const pid = f.commercial_partner_id?.[0];
      if (!pid || clienteExcluido(f.commercial_partner_id?.[1] || "")) continue;
      if (esVendedorExcluido(f.invoice_user_id?.[1], f.company_id?.[0])) continue;
      const fecha = soloFecha(f.invoice_date);
      if (!fecha) continue;
      out.push({
        partnerId: pid,
        marca: MARCA_PROPIA,
        fecha,
        monto: Number(f.amount_untaxed_signed) || 0,
        moveId: f.id,
        factura: f.move_type !== "out_refund",
      });
      anotar(pid, f.commercial_partner_id?.[1] || "", f.invoice_user_id?.[1] || "", fecha);
    }
  }
  return { compras: out, clientes, marcasPop };
}

/**
 * Clave de cliente para cruzar el POP con las facturas: el RIF (sin guiones,
 * espacios ni puntos) del contacto o de su empresa; sin RIF, la empresa
 * (`commercial_partner_id`). En Odoo un mismo cliente puede tener dos fichas
 * de empresa (ej. «INVERSIONES H.K. 2309, C.A.» y «… ASTA»): el material se le
 * entrega a una y se le factura a la otra.
 */
async function clavesCliente(ids: number[]): Promise<Map<number, string>> {
  const unicos = [...new Set(ids.filter((x) => Number.isInteger(x) && x > 0))];
  const leidos = await readEnLotes("res.partner", unicos, ["vat", "commercial_partner_id"]);
  const empresas = [...new Set([...leidos.values()].map((p) => Number(p.commercial_partner_id?.[0])).filter((x) => x && !leidos.has(x)))];
  const deEmpresa = empresas.length ? await readEnLotes("res.partner", empresas, ["vat"]) : new Map<number, any>();
  const rif = (v: unknown) => (typeof v === "string" ? v.toUpperCase().replace(/[^A-Z0-9]/g, "") : "");
  const mapa = new Map<number, string>();
  for (const id of unicos) {
    const p = leidos.get(id) || {};
    const empresa = Number(p.commercial_partner_id?.[0]) || id;
    const r = rif(p.vat) || rif((leidos.get(empresa) || deEmpresa.get(empresa))?.vat);
    mapa.set(id, r.length >= 6 ? `R${r}` : `P${empresa}`);
  }
  return mapa;
}

// ─── Descartes ───────────────────────────────────────────────────────────────

let tablaLista: Promise<void> | null = null;
function asegurarTablaDescartes(): Promise<void> {
  if (!tablaLista) {
    tablaLista = query(`CREATE TABLE IF NOT EXISTS pop_sugeridos_descartes (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_id INT NOT NULL,
      brand VARCHAR(100) NOT NULL,
      until_date DATE NOT NULL,
      created_by VARCHAR(255) NULL,
      cids INT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cliente (client_id, brand)
    )`).then(() => undefined).catch((e) => {
      tablaLista = null;
      throw e;
    });
  }
  return tablaLista;
}

export async function descartarSugerido(opts: { clientId: number; marca: string; usuario: string; cids: number | null }) {
  await asegurarTablaDescartes();
  await query(
    `INSERT INTO pop_sugeridos_descartes (client_id, brand, until_date, created_by, cids)
     VALUES (?, ?, DATE_ADD(CURDATE(), INTERVAL ? DAY), ?, ?)`,
    [opts.clientId, opts.marca.slice(0, 100), DIAS_DESCARTE, opts.usuario.slice(0, 255), opts.cids],
  );
}

// ─── Sugeridos ───────────────────────────────────────────────────────────────

export type Sugerido = {
  partnerId: number;
  cliente: string;
  rif: string;
  telefono: string;
  email: string;
  ciudad: string;
  vendedor: string;
  marca: string;
  monto90: number;
  monto12: number;
  facturas90: number;
  tendencia: Tendencia;
  /** Variación de 90 días contra su promedio trimestral (+0,3 = +30 %). */
  variacion: number | null;
  ultimoPop: string | null;
  diasSinPop: number | null;
  puntaje: number;
  motivo: Motivo;
  motivoTexto: string;
  porQue: string;
  material: { id: number; nombre: string; libre: number; exhibidor: boolean } | null;
};

const cache = new Map<string, { hasta: number; datos: Sugerido[] }>();
const TTL_MS = 10 * 60 * 1000;

/** Se llama al descartar o al registrar una salida: la lista cambia. */
export function olvidarSugeridos() {
  cache.clear();
}

const esExhibidor = (nombre: string, categoria: string | null) => /exhib/i.test(`${nombre} ${categoria || ""}`);

export async function sugeridos(cids: number | null, companyIds: number[]): Promise<Sugerido[]> {
  // Con sesión de BI las compras salen sin intercompañía: otra entrada del caché.
  const clave = `${cids}|${companyIds.join(",")}|${terminosSinIC().length}`;
  const ya = cache.get(clave);
  if (ya && ya.hasta > Date.now()) return ya.datos;

  const hoy = iso(new Date());
  const hace90 = iso(new Date(Date.now() - 90 * DIA_MS));
  const hace365 = iso(new Date(Date.now() - 365 * DIA_MS));
  const filtroSede = cids !== null ? "AND cids = ?" : "";
  const p = cids !== null ? [cids] : [];
  await asegurarTablaDescartes();

  const [{ compras: lista, clientes }, pops, abiertas, descartes, productos, reservado] = await Promise.all([
    compras(cids, companyIds, hace365, hoy),
    query(
      `SELECT m.client_id, UPPER(TRIM(p.brand)) AS marca, DATE_FORMAT(MAX(m.movement_date), '%Y-%m-%d') AS ultimo,
              MAX(CASE WHEN LOWER(CONCAT(p.name, ' ', COALESCE(c.name, ''))) LIKE '%exhib%' THEN 1 ELSE 0 END) AS exhibidor
         FROM pop_movements m
         JOIN pop_products p ON p.id = m.product_id
         LEFT JOIN pop_categories c ON c.id = p.category_id
        WHERE m.type = 'exit' AND m.reason_type = 'cliente' AND m.client_id IS NOT NULL ${filtroSede.replace("cids", "m.cids")}
        GROUP BY m.client_id, UPPER(TRIM(p.brand))`,
      p,
    ),
    query(`SELECT DISTINCT client_id FROM pop_requests WHERE status IN ('pendiente','aprobada') AND client_id IS NOT NULL ${filtroSede}`, p),
    query(`SELECT client_id, UPPER(TRIM(brand)) AS marca FROM pop_sugeridos_descartes WHERE until_date >= CURDATE() ${filtroSede}`, p),
    query(
      `SELECT p.id, p.name, UPPER(TRIM(p.brand)) AS marca, c.name AS categoria, COALESCE(SUM(s.quantity), 0) AS stock
         FROM pop_products p
         LEFT JOIN pop_categories c ON c.id = p.category_id
         LEFT JOIN pop_stock s ON s.product_id = p.id
        WHERE p.is_active = 1 AND p.brand IS NOT NULL ${filtroSede.replace("cids", "p.cids")}
        GROUP BY p.id`,
      p,
    ),
    reservadoPorProducto(cids),
  ]);

  // Último POP por cliente (RIF) y marca, y si alguna vez recibió un exhibidor de esa marca.
  const claveDe = await clavesCliente([
    ...[...(pops.rows as any[]), ...(abiertas.rows as any[]), ...(descartes.rows as any[])].map((r) => Number(r.client_id)),
    ...lista.map((c) => c.partnerId),
  ]);
  const cl = (id: number) => claveDe.get(id) ?? `P${id}`;
  const ultimoPop = new Map<string, { fecha: string; exhibidor: boolean }>();
  const popReciente = new Set<string>();
  for (const r of pops.rows as any[]) {
    const id = cl(Number(r.client_id));
    const k = `${id}|${normalizar(r.marca)}`;
    const previo = ultimoPop.get(k);
    ultimoPop.set(k, {
      fecha: previo && previo.fecha > r.ultimo ? previo.fecha : r.ultimo,
      exhibidor: Boolean(previo?.exhibidor) || Number(r.exhibidor) === 1,
    });
    if (r.ultimo && diasEntre(r.ultimo, hoy) < DIAS_POP_RECIENTE) popReciente.add(id);
  }
  const conSolicitud = new Set((abiertas.rows as any[]).map((r) => cl(Number(r.client_id))));
  const descartados = new Set((descartes.rows as any[]).map((r) => `${cl(Number(r.client_id))}|${normalizar(r.marca)}`));

  // Material de cada marca con su stock libre.
  const materiales = new Map<string, { id: number; nombre: string; libre: number; exhibidor: boolean }[]>();
  for (const r of productos.rows as any[]) {
    const libre = Number(r.stock) - (reservado.get(Number(r.id)) || 0);
    const m = normalizar(r.marca);
    materiales.set(m, [
      ...(materiales.get(m) || []),
      { id: Number(r.id), nombre: String(r.name), libre, exhibidor: esExhibidor(String(r.name), r.categoria) },
    ]);
  }

  // Días del año con ventas en Odoo: antes del corte no hay.
  const diasHistoria = diasEntre(hace365 > CORTE_ODOO ? hace365 : CORTE_ODOO, hoy);

  // Montos por cliente y marca.
  type Acum = { partnerId: number; marca: string; m90: number; m12: number; f90: Set<number> };
  const porClave = new Map<string, Acum>();
  for (const c of lista) {
    // Dos fichas con el mismo RIF son un cliente: se suman en la primera que aparece.
    const k = `${cl(c.partnerId)}|${normalizar(c.marca)}`;
    const a = porClave.get(k) || { partnerId: c.partnerId, marca: c.marca, m90: 0, m12: 0, f90: new Set<number>() };
    a.m12 += c.monto;
    if (c.fecha >= hace90) {
      a.m90 += c.monto;
      if (c.factura) a.f90.add(c.moveId);
    }
    porClave.set(k, a);
  }

  // Percentiles dentro de cada marca.
  const porMarca = new Map<string, Acum[]>();
  for (const a of porClave.values()) {
    const m = normalizar(a.marca);
    porMarca.set(m, [...(porMarca.get(m) || []), a]);
  }

  const candidatos: Omit<Sugerido, "rif" | "telefono" | "email" | "ciudad">[] = [];
  for (const [m, filas] of porMarca) {
    const p90 = percentiles(filas.map((f) => f.m90));
    const p12 = percentiles(filas.map((f) => f.m12));
    for (const f of filas) {
      if (!(f.m90 > 0)) continue;
      const id = cl(f.partnerId);
      if (conSolicitud.has(id) || popReciente.has(id)) continue;
      if (descartados.has(`${id}|${m}`)) continue;
      const pop = ultimoPop.get(`${id}|${m}`);
      const ratio = ratioTendencia(f.m90, f.m12, diasHistoria);
      const e = {
        percentil90: p90(f.m90),
        percentil12: p12(f.m12),
        diasSinPop: pop ? diasEntre(pop.fecha, hoy) : null,
        ratio,
        facturas90: f.f90.size,
      };
      const pts = puntaje(e);
      if (pts < PUNTAJE_MINIMO) continue;
      const mot = motivo(e);
      // El material de esa marca con más stock libre; un exhibidor si nunca recibió uno.
      const disp = (materiales.get(m) || []).filter((x) => x.libre > 0).sort((a, b) => b.libre - a.libre);
      const exhib = !pop?.exhibidor ? disp.find((x) => x.exhibidor) : undefined;
      const cli = clientes.get(f.partnerId);
      candidatos.push({
        partnerId: f.partnerId,
        cliente: cli?.cliente || "",
        vendedor: cli?.vendedor || "",
        marca: f.marca,
        monto90: Math.round(f.m90 * 100) / 100,
        monto12: Math.round(f.m12 * 100) / 100,
        facturas90: f.f90.size,
        tendencia: tendenciaDe(ratio),
        variacion: ratio === null ? null : Math.round((ratio - 1) * 1000) / 1000,
        ultimoPop: pop?.fecha || null,
        diasSinPop: e.diasSinPop,
        puntaje: pts,
        motivo: mot,
        motivoTexto: ETIQUETA_MOTIVO[mot],
        porQue: porQue(mot, f.marca, e),
        material: exhib || disp[0] || null,
      });
    }
  }
  candidatos.sort((a, b) => b.puntaje - a.puntaje || b.monto90 - a.monto90);

  const partners = await readEnLotes("res.partner", [...new Set(candidatos.map((c) => c.partnerId))], [
    "vat",
    "phone",
    "mobile",
    "email",
    "city",
  ]);
  const datos: Sugerido[] = candidatos.map((c) => {
    const pr = partners.get(c.partnerId) || {};
    return { ...c, rif: pr.vat || "", telefono: pr.phone || pr.mobile || "", email: pr.email || "", ciudad: pr.city || "" };
  });
  cache.set(clave, { hasta: Date.now() + TTL_MS, datos });
  return datos;
}

// ─── Efecto del POP ──────────────────────────────────────────────────────────

export type EntregaEfecto = {
  fecha: string;
  partnerId: number;
  cliente: string;
  marca: string;
  material: string;
  antes: number;
  despues: number | null;
  /** null = antes no compró (no hay con qué comparar) o aún no se mide. */
  variacion: number | null;
  /** Todavía no pasaron 90 días desde la entrega. */
  pendiente: boolean;
  /** Los 90 días de antes caen antes del corte de Odoo: no hay con qué comparar. */
  sinDatosAntes: boolean;
};

const cacheEfecto = new Map<string, { dia: string; datos: any }>();

/**
 * Salidas a cliente de los últimos 12 meses: compras de la marca del material
 * (SUPRICOM: compras totales) 90 días antes y 90 después de la entrega.
 * Pesado (Odoo de 15 meses): se guarda por día.
 */
export async function efectoPop(cids: number | null, companyIds: number[]) {
  const hoy = iso(new Date());
  // Con sesión de BI las compras salen sin intercompañía: otra entrada del caché.
  const clave = `${cids}|${companyIds.join(",")}|${terminosSinIC().length}`;
  const ya = cacheEfecto.get(clave);
  if (ya && ya.dia === hoy) return ya.datos;

  const desdeEntregas = iso(new Date(Date.now() - 365 * DIA_MS));
  const r = await query(
    `SELECT m.client_id, MAX(m.client_name) AS cliente, UPPER(TRIM(p.brand)) AS marca,
            DATE_FORMAT(m.movement_date, '%Y-%m-%d') AS fecha, GROUP_CONCAT(DISTINCT p.name SEPARATOR ', ') AS material
       FROM pop_movements m
       JOIN pop_products p ON p.id = m.product_id
      WHERE m.type = 'exit' AND m.reason_type = 'cliente' AND m.client_id IS NOT NULL
        AND p.brand IS NOT NULL AND m.movement_date >= ?
        ${cids !== null ? "AND m.cids = ?" : ""}
      GROUP BY m.client_id, UPPER(TRIM(p.brand)), m.movement_date
      ORDER BY m.movement_date DESC`,
    cids !== null ? [desdeEntregas, cids] : [desdeEntregas],
  );
  const entregasDb = r.rows as any[];
  // Las compras se buscan por RIF: el material pudo ir a otra ficha del mismo cliente.
  const claveEntrega = await clavesCliente(entregasDb.map((e) => Number(e.client_id)));
  const rifs = [...new Set([...claveEntrega.values()].filter((k) => k.startsWith("R")).map((k) => k.slice(1)))];
  const conRif = rifs.length
    ? ((await searchReadPaginado("res.partner", [["vat", "!=", false], ["customer_rank", ">", 0]], ["vat"])) as any[])
        .filter((p) => rifs.includes(String(p.vat).toUpperCase().replace(/[^A-Z0-9]/g, "")))
        .map((p) => Number(p.id))
    : [];
  const partnerIds = [...new Set([...entregasDb.map((e) => Number(e.client_id)), ...conRif])];
  const claveDe = await clavesCliente(partnerIds);
  const cl = (id: number) => claveDe.get(id) ?? `P${id}`;
  const empresasDeEntregas = await readEnLotes("res.partner", partnerIds, ["commercial_partner_id"]);
  const comerciales = [...new Set(partnerIds.map((id) => Number(empresasDeEntregas.get(id)?.commercial_partner_id?.[0]) || id))];
  const desdeCompras = iso(new Date(Date.parse(desdeEntregas) - VENTANA_EFECTO * DIA_MS));
  const { compras: lista } = await compras(cids, companyIds, desdeCompras, hoy, comerciales);
  const claveCompra = await clavesCliente(lista.map((c) => c.partnerId));

  const porClienteMarca = new Map<string, Compra[]>();
  for (const c of lista) {
    const k = `${claveCompra.get(c.partnerId) ?? `P${c.partnerId}`}|${normalizar(c.marca)}`;
    porClienteMarca.set(k, [...(porClienteMarca.get(k) || []), c]);
  }
  const suma = (cs: Compra[], desde: string, hasta: string) =>
    cs.filter((c) => c.fecha >= desde && c.fecha < hasta).reduce((s, c) => s + c.monto, 0);

  const entregas: EntregaEfecto[] = entregasDb.map((e) => {
    const cs = porClienteMarca.get(`${cl(Number(e.client_id))}|${normalizar(e.marca)}`) || [];
    const ini = iso(new Date(Date.parse(e.fecha) - VENTANA_EFECTO * DIA_MS));
    const fin = iso(new Date(Date.parse(e.fecha) + VENTANA_EFECTO * DIA_MS));
    const pendiente = fin > hoy;
    const sinDatosAntes = ini < CORTE_ODOO;
    const antes = Math.round(suma(cs, ini, e.fecha) * 100) / 100;
    const despues = pendiente ? null : Math.round(suma(cs, e.fecha, fin) * 100) / 100;
    return {
      fecha: e.fecha,
      partnerId: Number(e.client_id),
      cliente: String(e.cliente || ""),
      marca: String(e.marca),
      material: String(e.material || ""),
      antes,
      despues,
      variacion: despues === null || sinDatosAntes || !(antes > 0) ? null : Math.round((despues / antes - 1) * 1000) / 1000,
      pendiente,
      sinDatosAntes,
    };
  });

  const medidas = entregas.filter((e) => !e.pendiente && !e.sinDatosAntes);
  const datos = {
    entregas,
    resumen: resumenEfecto(medidas.map((e) => ({ material: e.material, antes: e.antes, despues: e.despues ?? 0 }))),
  };
  cacheEfecto.set(clave, { dia: hoy, datos });
  return datos;
}
