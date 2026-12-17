/**
 * Cálculos puros del Gerente de Marca para la meta del mes, la comparación con
 * el año anterior y los clientes y vendedores de sus marcas. Sin Odoo ni MySQL
 * (los prueba scripts/check-gerente-marca.cjs) y sin imports: lo usan el
 * servidor y las pantallas.
 */

const DIA_MS = 86_400_000;

const aDia = (d: Date) => d.toISOString().slice(0, 10);
const deDia = (dia: string) => new Date(`${dia}T00:00:00Z`);

/** Un día "YYYY-MM-DD" movido `n` días. */
export function moverDia(dia: string, n: number): string {
  return aDia(new Date(deDia(dia).getTime() + n * DIA_MS));
}

/** Días entre dos fechas "YYYY-MM-DD" (hasta − desde). */
export function diasEntreDias(desde: string, hasta: string): number {
  return Math.round((deDia(hasta).getTime() - deDia(desde).getTime()) / DIA_MS);
}

/** La misma fecha un año antes; el 29 de febrero pasa al 28. */
export function unAnioAntes(dia: string): string {
  const [y, m, d] = dia.split("-").map(Number);
  const ultimo = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  return `${y - 1}-${String(m).padStart(2, "0")}-${String(Math.min(d, ultimo)).padStart(2, "0")}`;
}

/** El mismo rango del año anterior (para el mes en curso, los mismos días: del 1 a la fecha de hoy). */
export function rangoAnioAnterior(desde: string, hasta: string): { desde: string; hasta: string } {
  return { desde: unAnioAntes(desde), hasta: unAnioAntes(hasta) };
}

/** Variación en % de `actual` contra `anterior`; null si antes no hubo nada con qué comparar. */
export function variacion(actual: number, anterior: number | null | undefined): number | null {
  if (anterior == null || !(Math.abs(anterior) > 0.005)) return null;
  return Math.round(((actual - anterior) / Math.abs(anterior)) * 1000) / 10;
}

/**
 * Ventana para "dejaron de comprar": los `dias` antes de que empiece el
 * período, sin pasar del corte (antes no hay clientes de Odoo con qué
 * cruzar). null si no queda nada después del corte.
 */
export function ventanaPrevia(desde: string, corte: string, dias = 180): { desde: string; hasta: string } | null {
  const hasta = moverDia(desde, -1);
  const ini = moverDia(desde, -dias);
  const d = ini < corte ? corte : ini;
  return d <= hasta ? { desde: d, hasta } : null;
}

/** Un renglón de factura o nota de crédito de un producto de las marcas del gerente. */
export interface LineaCliente {
  facturaId: number;
  fecha: string;
  /** Las notas de crédito restan en monto y unidades, pero no son una compra. */
  notaCredito: boolean;
  companyId: number;
  clienteId: number;
  cliente: string;
  vendedorId: number | null;
  vendedor: string;
  marca: string;
  cantidad: number;
  /** Venta sin IVA en USD (negativa en las notas de crédito). */
  ingreso: number;
}

export interface ClienteMarca {
  clienteId: number;
  cliente: string;
  facturado: number;
  unidades: number;
  /** Facturas (sin contar notas de crédito). */
  compras: number;
  marcas: string[];
  sedes: number[];
  /** Vendedor de la mayor parte de lo facturado. */
  vendedor: string;
  ultimaCompra: string | null;
  /** No compró ninguna de estas marcas en la ventana previa. */
  nuevo: boolean;
}

export interface ClientePerdido {
  clienteId: number;
  cliente: string;
  /** Lo que compró de estas marcas en la ventana previa. */
  facturadoPrevio: number;
  compras: number;
  marcas: string[];
  vendedor: string;
  ultimaCompra: string;
  diasSinComprar: number;
}

export interface VendedorMarca {
  vendedorId: number | null;
  vendedor: string;
  facturado: number;
  unidades: number;
  clientes: number;
  compras: number;
  /** Clientes de la ventana previa que este vendedor atendía y no volvieron a comprar. */
  clientesPerdidos: number;
  /** % de lo facturado de las marcas en el período. */
  participacion: number | null;
}

export interface ResumenClientes {
  clientes: ClienteMarca[];
  dejaron: ClientePerdido[];
  vendedores: VendedorMarca[];
  totales: { facturado: number; clientes: number; nuevos: number; dejaron: number; facturadoPerdido: number };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

interface Acum {
  clienteId: number;
  cliente: string;
  facturado: number;
  unidades: number;
  facturas: Set<number>;
  marcas: Map<string, number>;
  sedes: Set<number>;
  porVendedor: Map<string, number>;
  ultima: string | null;
}

function acumular(lineas: LineaCliente[]): Map<number, Acum> {
  const mapa = new Map<number, Acum>();
  for (const l of lineas) {
    if (!l.clienteId) continue;
    const a = mapa.get(l.clienteId) ?? {
      clienteId: l.clienteId, cliente: l.cliente, facturado: 0, unidades: 0, facturas: new Set<number>(),
      marcas: new Map<string, number>(), sedes: new Set<number>(), porVendedor: new Map<string, number>(), ultima: null,
    };
    a.facturado += l.ingreso;
    a.unidades += l.cantidad;
    a.sedes.add(l.companyId);
    if (!l.notaCredito) {
      a.facturas.add(l.facturaId);
      a.marcas.set(l.marca, (a.marcas.get(l.marca) ?? 0) + l.ingreso);
      a.porVendedor.set(l.vendedor || "Sin vendedor", (a.porVendedor.get(l.vendedor || "Sin vendedor") ?? 0) + l.ingreso);
      if (!a.ultima || l.fecha > a.ultima) a.ultima = l.fecha;
    }
    mapa.set(l.clienteId, a);
  }
  return mapa;
}

const mayor = (m: Map<string, number>) => [...m.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "Sin vendedor";
const ordenMarcas = (m: Map<string, number>) => [...m.entries()].sort((x, y) => y[1] - x[1]).map(([k]) => k);

/**
 * Clientes del período, clientes que dejaron de comprar y vendedores.
 *
 * - Un cliente "compró" si tiene al menos una factura (no nota de crédito) de
 *   un producto de estas marcas en el rango.
 * - Dejó de comprar: compró en la ventana previa y no tiene ninguna factura
 *   de estas marcas en el período. Se ordenan por lo que compraban.
 * - Nuevo: compró en el período y no en la ventana previa.
 * - Vendedor: el de cada factura (`invoice_user_id`); los perdidos se le
 *   cuentan al vendedor que más le facturaba al cliente en la ventana previa.
 */
export function resumirClientes(
  lineas: LineaCliente[],
  periodo: { desde: string; hasta: string },
  previa: { desde: string; hasta: string } | null,
): ResumenClientes {
  const enPeriodo = lineas.filter((l) => l.fecha >= periodo.desde && l.fecha <= periodo.hasta);
  const enPrevia = previa ? lineas.filter((l) => l.fecha >= previa.desde && l.fecha <= previa.hasta) : [];
  const actuales = acumular(enPeriodo);
  const previos = acumular(enPrevia);

  const clientes: ClienteMarca[] = [...actuales.values()]
    .filter((a) => a.facturas.size > 0)
    .map((a) => ({
      clienteId: a.clienteId,
      cliente: a.cliente,
      facturado: r2(a.facturado),
      unidades: r2(a.unidades),
      compras: a.facturas.size,
      marcas: ordenMarcas(a.marcas),
      sedes: [...a.sedes].sort((x, y) => x - y),
      vendedor: mayor(a.porVendedor),
      ultimaCompra: a.ultima,
      nuevo: previa != null && !(previos.get(a.clienteId)?.facturas.size),
    }))
    .sort((x, y) => y.facturado - x.facturado);

  const compraronAhora = new Set(clientes.map((c) => c.clienteId));
  const dejaron: ClientePerdido[] = [...previos.values()]
    .filter((a) => a.facturas.size > 0 && a.facturado > 0 && !compraronAhora.has(a.clienteId))
    .map((a) => ({
      clienteId: a.clienteId,
      cliente: a.cliente,
      facturadoPrevio: r2(a.facturado),
      compras: a.facturas.size,
      marcas: ordenMarcas(a.marcas),
      vendedor: mayor(a.porVendedor),
      ultimaCompra: a.ultima!,
      diasSinComprar: diasEntreDias(a.ultima!, periodo.hasta),
    }))
    .sort((x, y) => y.facturadoPrevio - x.facturadoPrevio);

  const total = enPeriodo.reduce((s, l) => s + l.ingreso, 0);
  const vend = new Map<string, { vendedorId: number | null; facturado: number; unidades: number; clientes: Set<number>; facturas: Set<number> }>();
  for (const l of enPeriodo) {
    const nombre = l.vendedor || "Sin vendedor";
    const v = vend.get(nombre) ?? { vendedorId: l.vendedorId, facturado: 0, unidades: 0, clientes: new Set<number>(), facturas: new Set<number>() };
    v.facturado += l.ingreso;
    v.unidades += l.cantidad;
    if (!l.notaCredito) {
      v.facturas.add(l.facturaId);
      if (l.clienteId) v.clientes.add(l.clienteId);
    }
    vend.set(nombre, v);
  }
  const perdidosPor = new Map<string, number>();
  for (const d of dejaron) perdidosPor.set(d.vendedor, (perdidosPor.get(d.vendedor) ?? 0) + 1);
  for (const nombre of perdidosPor.keys()) {
    if (!vend.has(nombre)) vend.set(nombre, { vendedorId: null, facturado: 0, unidades: 0, clientes: new Set(), facturas: new Set() });
  }
  const vendedores: VendedorMarca[] = [...vend.entries()]
    .map(([vendedor, v]) => ({
      vendedorId: v.vendedorId,
      vendedor,
      facturado: r2(v.facturado),
      unidades: r2(v.unidades),
      clientes: v.clientes.size,
      compras: v.facturas.size,
      clientesPerdidos: perdidosPor.get(vendedor) ?? 0,
      participacion: Math.abs(total) > 0.005 ? Math.round((v.facturado / total) * 1000) / 10 : null,
    }))
    .sort((x, y) => y.facturado - x.facturado);

  return {
    clientes,
    dejaron,
    vendedores,
    totales: {
      facturado: r2(total),
      clientes: clientes.length,
      nuevos: clientes.filter((c) => c.nuevo).length,
      dejaron: dejaron.length,
      facturadoPerdido: r2(dejaron.reduce((s, d) => s + d.facturadoPrevio, 0)),
    },
  };
}
