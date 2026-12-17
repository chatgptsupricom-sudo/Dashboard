import { cachear, hoyCaracas, leerSmartbit, leerTodo } from "@/lib/compras/datosOdoo";
import { callOdooRPC } from "@/lib/odoo";
import { sinIntercompania } from "@/lib/intercompania";
import { CORTE_ODOO, normCodigo, rangoSmartbit, SQL_SIN_INTERCOMPANIA } from "@/lib/smartbit";
import { calcularMetasMarca } from "@/lib/metas-marca/calculo";
import { claveMarca } from "@/lib/metas-marca/marcas";
import { leerMetas } from "@/lib/metas-marca/metas";
import { hoyCaracas as hoyCaracasFecha, mesActual, rangoMes, ventasDelMes } from "@/lib/metas-marca/servicio";
import { productosDelAlcance } from "@/lib/gerente-marca/datos";
import {
  rangoAnioAnterior,
  resumirClientes,
  ventanaPrevia,
  type LineaCliente,
} from "@/lib/gerente-marca/comparacion";
import type {
  AnioAnterior,
  Asignacion,
  DatosClientes,
  DatosMetas,
  MetaMarcaGerente,
  VentaAnioAnterior,
} from "@/lib/gerente-marca/tipos";

/**
 * Lo comercial del Gerente de Marca (solo lectura): su meta del mes, lo
 * vendido el año anterior y los clientes y vendedores de sus marcas.
 *
 * - Meta: la de Metas por marca del SuperAdmin (`metas_venta_marca`), que es
 *   por sede, mes y marca entera. Lo vendido es el mismo cálculo de esa
 *   sección (`ventasDelMes` + `calcularMetasMarca`, sin intercompañía), solo
 *   con las marcas del gerente: el cumplimiento sale igual en las dos
 *   pantallas. En las marcas que lleva solo en Cómputo Corporativo se da
 *   aparte lo de su línea.
 * - Año anterior: Odoo desde el corte y Smartbit (`ventas_smartbit`) antes,
 *   empatado por número de parte con los productos de sus marcas (así la
 *   línea de Cómputo también se respeta). En Caracas Smartbit solo daba el
 *   total de cada factura: su reparto por producto es estimado (ver
 *   CLAUDE.md, Corte Smartbit → Odoo).
 * - Clientes y vendedores: facturas de Odoo de los productos de sus marcas,
 *   sin intercompañía, desde el corte.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const LOTE = 2000;

const llaveAlcance = (asignaciones: Asignacion[]) =>
  asignaciones.map((a) => `${a.marcaId}:${a.linea}`).sort().join(",");

// ---------------------------------------------------------------------------
// Año anterior
// ---------------------------------------------------------------------------

/** Lo vendido por marca y sede en [desde, hasta] (Odoo desde el corte, Smartbit antes). */
async function ventasPorMarca(asignaciones: Asignacion[], sedes: number[], desde: string, hasta: string) {
  const productos = await productosDelAlcance(asignaciones);
  const ids = [...productos.keys()];
  const acum = new Map<string, VentaAnioAnterior>();
  const sumar = (marcaId: number, companyId: number, facturado: number, unidades: number) => {
    const k = `${marcaId}|${companyId}`;
    const x = acum.get(k) ?? { marcaId, companyId, facturado: 0, unidades: 0 };
    x.facturado += facturado;
    x.unidades += unidades;
    acum.set(k, x);
  };
  if (ids.length === 0) return { filas: [] as VentaAnioAnterior[], conSmartbit: false };

  // Odoo: desde el corte.
  const ini = desde < CORTE_ODOO ? CORTE_ODOO : desde;
  if (ini <= hasta) {
    const sinIC = await sinIntercompania("move_id.commercial_partner_id");
    for (const companyId of sedes) {
      for (let i = 0; i < ids.length; i += LOTE) {
        const grupos = await callOdooRPC<any[]>(
          "account.move.line",
          "read_group",
          [
            [
              ["move_type", "in", ["out_invoice", "out_refund"]],
              ["parent_state", "=", "posted"],
              ["display_type", "=", "product"],
              ["company_id", "=", companyId],
              ["invoice_date", ">=", ini],
              ["invoice_date", "<=", hasta],
              ["product_id", "in", ids.slice(i, i + LOTE)],
              sinIC,
            ],
            ["balance:sum", "quantity:sum"],
            ["product_id", "move_type"],
          ],
          { lazy: false },
        );
        if (!Array.isArray(grupos)) throw new Error("Odoo no respondió las ventas del año anterior");
        for (const g of grupos) {
          const p = g.product_id ? productos.get(g.product_id[0]) : undefined;
          if (!p) continue;
          const signo = g.move_type === "out_refund" ? -1 : 1;
          sumar(p.marcaId, companyId, -(Number(g.balance) || 0), signo * (Number(g.quantity) || 0));
        }
      }
    }
  }

  // Smartbit: antes del corte, por número de parte.
  const rango = rangoSmartbit(desde, hasta);
  let conSmartbit = false;
  if (rango) {
    conSmartbit = true;
    const porCodigo = new Map<string, number>();
    for (const p of productos.values()) {
      const c = p.codigo ? normCodigo(p.codigo) : "";
      if (c && !porCodigo.has(c)) porCodigo.set(c, p.marcaId);
    }
    const filas = await leerSmartbit(
      `SELECT company_id, UPPER(TRIM(codigo_articulo)) AS codigo, SUM(venta) AS venta, SUM(unidades) AS unidades
         FROM ventas_smartbit
        WHERE company_id IN (${sedes.map(() => "?").join(",")}) AND fecha BETWEEN ? AND ?
          AND codigo_articulo IS NOT NULL AND ${SQL_SIN_INTERCOMPANIA}
        GROUP BY company_id, UPPER(TRIM(codigo_articulo))`,
      [...sedes, rango[0], rango[1]],
    );
    for (const f of filas) {
      const marcaId = porCodigo.get(normCodigo(String(f.codigo || "")));
      if (marcaId) sumar(marcaId, Number(f.company_id), Number(f.venta) || 0, Number(f.unidades) || 0);
    }
  }

  return {
    filas: [...acum.values()].map((x) => ({ ...x, facturado: r2(x.facturado), unidades: r2(x.unidades) })),
    conSmartbit,
  };
}

/** Lo vendido en el mismo rango del año anterior, por marca y sede (30 min en memoria: no cambia). */
export function ventasAnioAnterior(asignaciones: Asignacion[], sedes: number[], desde: string, hasta: string): Promise<AnioAnterior> {
  const r = rangoAnioAnterior(desde, hasta);
  return cachear(
    `gm-anio|${llaveAlcance(asignaciones)}|${sedes.join(",")}|${r.desde}|${r.hasta}`,
    async () => ({ ...r, ...(await ventasPorMarca(asignaciones, sedes, r.desde, r.hasta)) }),
    30 * 60 * 1000,
  );
}

// ---------------------------------------------------------------------------
// Meta del mes
// ---------------------------------------------------------------------------

const pct = (a: number, b: number | null) => (b && b > 0 ? Math.round((a / b) * 1000) / 10 : null);

export async function metasGerente(asignaciones: Asignacion[], sedes: number[], mes: string): Promise<DatosMetas> {
  const claveDe = new Map(asignaciones.map((a) => [claveMarca(a.marca), a]));
  const [ventas, metas, productos] = await Promise.all([
    Promise.all(sedes.map((s) => ventasDelMes(s, mes))),
    leerMetas(sedes, mes),
    productosDelAlcance(asignaciones),
  ]);
  const lineas = ventas.flatMap((v) => v.lineas).filter((l) => !l.intercompania && claveDe.has(l.clave));
  const metasMias = metas.filter((m) => claveDe.has(m.clave));
  const resumen = calcularMetasMarca(mes, metasMias, lineas, [], hoyCaracasFecha());

  // Año anterior: en el mes en curso, los mismos días (del 1 a hoy). Con la
  // marca entera, como lo vendido contra la meta (no solo la línea de Cómputo).
  const hoy = hoyCaracas();
  const { desde, hasta: finMes } = rangoMes(mes);
  const hasta = mes === mesActual() && hoy < finMes ? hoy : finMes;
  const enteras = asignaciones.map((a) => ({ ...a, linea: "todo" as const }));
  const anterior = resumen.periodo.estado === "futuro"
    ? null
    : await ventasAnioAnterior(enteras, sedes, desde, hasta).catch((e) => {
        console.error("[gerente-marca] año anterior:", e?.message);
        return null;
      });

  const companyDeFactura = new Map<number, number>();
  for (const v of ventas) for (const f of v.facturas) companyDeFactura.set(f.id, v.companyId);

  const marcas: MetaMarcaGerente[] = asignaciones.map((a) => {
    const clave = claveMarca(a.marca);
    const fila = resumen.marcas.find((m) => m.clave === clave);
    const mias = lineas.filter((l) => l.clave === clave);
    const vendidoLinea = a.linea === "computo"
      ? r2(mias.filter((l) => l.productoId != null && productos.has(l.productoId)).reduce((s, l) => s + l.ingreso, 0))
      : null;
    const porSede = sedes.map((companyId) => {
      const meta = metasMias.find((m) => m.clave === clave && m.companyId === companyId)?.meta ?? null;
      const vendido = r2(mias.filter((l) => companyDeFactura.get(l.facturaId) === companyId).reduce((s, l) => s + l.ingreso, 0));
      return { companyId, meta, vendido, cumplimiento: pct(vendido, meta) };
    });
    const ant = anterior?.filas.filter((x) => x.marcaId === a.marcaId) ?? [];
    return {
      marcaId: a.marcaId,
      marca: a.marca,
      linea: a.linea,
      meta: fila?.meta ?? null,
      vendido: fila?.vendido ?? 0,
      vendidoLinea,
      unidades: fila?.unidades ?? 0,
      cumplimiento: fila?.cumplimiento ?? null,
      metaAlDia: fila?.metaAlDia ?? null,
      cumplimientoAlDia: fila?.cumplimientoAlDia ?? null,
      proyeccion: fila?.proyeccion ?? null,
      proyeccionPct: fila?.proyeccionPct ?? null,
      falta: fila?.falta ?? null,
      ritmoNecesario: fila?.ritmoNecesario ?? null,
      estado: fila?.estado ?? "sin_meta",
      porSede,
      anioAnterior: anterior ? r2(ant.reduce((s, x) => s + x.facturado, 0)) : null,
      unidadesAnioAnterior: anterior ? r2(ant.reduce((s, x) => s + x.unidades, 0)) : null,
    };
  });
  marcas.sort((x, y) => (y.meta ?? -1) - (x.meta ?? -1) || y.vendido - x.vendido);

  const t = resumen.totales;
  return {
    asignaciones,
    sedes,
    mes,
    periodo: resumen.periodo,
    marcas,
    totales: {
      meta: t.metaTotal,
      vendidoConMeta: t.vendidoConMeta,
      vendido: r2(marcas.reduce((s, m) => s + m.vendido, 0)),
      cumplimiento: t.cumplimiento,
      cumplimientoAlDia: t.cumplimientoAlDia,
      proyeccion: t.marcasConMeta > 0 ? t.proyeccion : null,
      falta: t.falta,
      ritmoNecesario: t.ritmoNecesario,
      marcasConMeta: t.marcasConMeta,
      anioAnterior: anterior ? r2(anterior.filas.reduce((s, x) => s + x.facturado, 0)) : null,
    },
    anioAnterior: anterior ? { desde: anterior.desde, hasta: anterior.hasta, conSmartbit: anterior.conSmartbit } : null,
  };
}

// ---------------------------------------------------------------------------
// Clientes y vendedores
// ---------------------------------------------------------------------------

/** Renglones de factura de los productos de sus marcas en [desde, hasta], con cliente y vendedor. */
async function lineasClientes(asignaciones: Asignacion[], sedes: number[], desde: string, hasta: string): Promise<LineaCliente[]> {
  const productos = await productosDelAlcance(asignaciones);
  const ids = [...productos.keys()];
  if (ids.length === 0 || desde > hasta) return [];
  const sinIC = await sinIntercompania("move_id.commercial_partner_id");
  const salida: LineaCliente[] = [];
  for (const companyId of sedes) {
    const lineas: any[] = [];
    for (let i = 0; i < ids.length; i += LOTE) {
      lineas.push(
        ...(await leerTodo(
          "account.move.line",
          [
            ["move_type", "in", ["out_invoice", "out_refund"]],
            ["parent_state", "=", "posted"],
            ["display_type", "=", "product"],
            ["company_id", "=", companyId],
            ["invoice_date", ">=", desde],
            ["invoice_date", "<=", hasta],
            ["product_id", "in", ids.slice(i, i + LOTE)],
            sinIC,
          ],
          ["move_id", "product_id", "quantity", "balance", "move_type", "invoice_date"],
        )),
      );
    }
    const moveIds = [...new Set(lineas.map((l) => l.move_id?.[0]).filter(Boolean))] as number[];
    const movs = new Map<number, any>();
    for (let i = 0; i < moveIds.length; i += LOTE) {
      for (const m of await leerTodo("account.move", [["id", "in", moveIds.slice(i, i + LOTE)]], ["commercial_partner_id", "invoice_user_id"])) {
        movs.set(m.id, m);
      }
    }
    for (const l of lineas) {
      const p = l.product_id ? productos.get(l.product_id[0]) : undefined;
      const m = movs.get(l.move_id?.[0]);
      if (!p || !m) continue;
      const nc = l.move_type === "out_refund";
      salida.push({
        facturaId: m.id,
        fecha: String(l.invoice_date || "").slice(0, 10),
        notaCredito: nc,
        companyId,
        clienteId: m.commercial_partner_id ? m.commercial_partner_id[0] : 0,
        cliente: m.commercial_partner_id ? String(m.commercial_partner_id[1] || "").trim() : "",
        vendedorId: m.invoice_user_id ? m.invoice_user_id[0] : null,
        vendedor: m.invoice_user_id ? String(m.invoice_user_id[1] || "").trim() : "",
        marca: p.marca,
        cantidad: (nc ? -1 : 1) * (Number(l.quantity) || 0),
        ingreso: -(Number(l.balance) || 0),
      });
    }
  }
  return salida;
}

/**
 * Clientes, clientes que dejaron de comprar y vendedores de sus marcas en
 * [desde, hasta] (desde el corte). "Dejaron de comprar" mira los 180 días
 * antes del período.
 */
export function clientesGerente(asignaciones: Asignacion[], sedes: number[], desde: string, hasta: string): Promise<DatosClientes> {
  const ini = desde < CORTE_ODOO ? CORTE_ODOO : desde;
  const previa = ventanaPrevia(ini, CORTE_ODOO);
  return cachear(`gm-clientes|${llaveAlcance(asignaciones)}|${sedes.join(",")}|${ini}|${hasta}`, async () => {
    const lineas = await lineasClientes(asignaciones, sedes, previa?.desde ?? ini, hasta);
    const r = resumirClientes(lineas, { desde: ini, hasta }, previa);
    return { asignaciones, sedes, desde: ini, hasta, previa, ...r };
  });
}
