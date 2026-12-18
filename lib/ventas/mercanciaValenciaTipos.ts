/**
 * Mercancía que Caracas le compra a Valencia (lib/ventas/mercanciaValencia.ts):
 * Valencia le factura todo a SUPRICOM CCS de una vez, pero la despacha por
 * partes. Lo que queda en Valencia = facturado − despachado de cada línea del
 * pedido. Sin imports: lo prueba `node scripts/check-mercancia-valencia.cjs`.
 */

export interface LineaMercancia {
  lineaId: number;
  pedido: string;
  pedidoId: number;
  /** Facturas de la línea (sin NC), la más vieja primero. */
  facturas: string[];
  /** Fecha de la primera factura (YYYY-MM-DD). */
  fechaFactura: string | null;
  productoId: number;
  codigo: string;
  producto: string;
  marca: string;
  facturado: number;
  despachado: number;
  /** Facturado y todavía en Valencia (nunca negativo). */
  pendiente: number;
  precio: number;
  montoFacturado: number;
  montoPendiente: number;
  /** Días desde la primera factura hasta hoy (solo si queda pendiente). */
  diasEsperando: number | null;
  /** Despacho abierto en Valencia (nombre y fecha prevista), si hay. */
  despachoAbierto: string | null;
  fechaPrevista: string | null;
  /**
   * Cuánto de la línea trae cada factura (sin NC; en la unidad del pedido).
   * Sin esto, la línea entera es de su primera factura.
   */
  piezas?: PiezaFactura[];
}

/** Lo que una factura trae de una línea del pedido. */
export interface PiezaFactura {
  facturaId: number;
  factura: string;
  /** YYYY-MM-DD */
  fecha: string;
  cantidad: number;
}

/** Un producto de una factura: lo facturado, lo que ya salió de Valencia y lo que falta. */
export interface RenglonFactura {
  lineaId: number;
  pedido: string;
  productoId: number;
  codigo: string;
  producto: string;
  marca: string;
  facturado: number;
  entregado: number;
  resta: number;
  montoFacturado: number;
  montoResta: number;
  despachoAbierto: string | null;
  fechaPrevista: string | null;
}

/** Una factura de Valencia a Caracas con lo entregado y lo que resta por entregar. */
export interface FacturaMercancia {
  facturaId: number;
  factura: string;
  fecha: string;
  pedidos: string[];
  facturado: number;
  entregado: number;
  resta: number;
  montoFacturado: number;
  montoResta: number;
  /** % entregado de las unidades facturadas. */
  avance: number;
  /** Días desde la factura (solo si resta algo). */
  diasEsperando: number | null;
  productos: number;
  productosConResta: number;
  renglones: RenglonFactura[];
}

export interface ProductoMercancia {
  productoId: number;
  codigo: string;
  producto: string;
  marca: string;
  facturado: number;
  despachado: number;
  pendiente: number;
  montoPendiente: number;
  pedidos: number;
  /** Factura pendiente más vieja (YYYY-MM-DD). */
  desde: string | null;
  diasEsperando: number | null;
}

export interface ResumenMercancia {
  facturado: number;
  despachado: number;
  pendiente: number;
  montoFacturado: number;
  montoPendiente: number;
  pedidos: number;
  productosPendientes: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

const diasEntre = (desde: string, hoy: string) =>
  Math.max(0, Math.round((Date.parse(hoy) - Date.parse(desde)) / 86_400_000));

/** Arma la línea con lo que queda en Valencia. `hoy` = YYYY-MM-DD. */
export function armarLinea(
  base: Omit<LineaMercancia, "pendiente" | "montoFacturado" | "montoPendiente" | "diasEsperando">,
  hoy: string,
): LineaMercancia {
  const despachado = Math.min(base.facturado, Math.max(0, base.despachado));
  const pendiente = r2(base.facturado - despachado);
  return {
    ...base,
    despachado,
    pendiente,
    montoFacturado: r2(base.facturado * base.precio),
    montoPendiente: r2(pendiente * base.precio),
    diasEsperando: pendiente > 0 && base.fechaFactura ? diasEntre(base.fechaFactura, hoy) : null,
  };
}

/** Líneas facturadas en el mes (YYYY-MM); "todos" = todas. */
export function delMes(lineas: LineaMercancia[], mes: string): LineaMercancia[] {
  if (mes === "todos") return lineas;
  return lineas.filter((l) => (l.fechaFactura || "").startsWith(mes));
}

export function resumir(lineas: LineaMercancia[]): ResumenMercancia {
  const s = { facturado: 0, despachado: 0, pendiente: 0, montoFacturado: 0, montoPendiente: 0 };
  for (const l of lineas) {
    s.facturado += l.facturado;
    s.despachado += l.despachado;
    s.pendiente += l.pendiente;
    s.montoFacturado += l.montoFacturado;
    s.montoPendiente += l.montoPendiente;
  }
  return {
    facturado: r2(s.facturado),
    despachado: r2(s.despachado),
    pendiente: r2(s.pendiente),
    montoFacturado: r2(s.montoFacturado),
    montoPendiente: r2(s.montoPendiente),
    pedidos: new Set(lineas.map((l) => l.pedidoId)).size,
    productosPendientes: new Set(lineas.filter((l) => l.pendiente > 0).map((l) => l.productoId)).size,
  };
}

/** Lo pendiente agrupado por producto (varios pedidos del mismo producto suman). */
export function porProducto(lineas: LineaMercancia[], hoy: string): ProductoMercancia[] {
  const mapa = new Map<number, ProductoMercancia & { _pedidos: Set<number> }>();
  for (const l of lineas) {
    if (l.pendiente <= 0) continue;
    let p = mapa.get(l.productoId);
    if (!p) {
      p = {
        productoId: l.productoId, codigo: l.codigo, producto: l.producto, marca: l.marca,
        facturado: 0, despachado: 0, pendiente: 0, montoPendiente: 0, pedidos: 0,
        desde: null, diasEsperando: null, _pedidos: new Set(),
      };
      mapa.set(l.productoId, p);
    }
    p.facturado += l.facturado;
    p.despachado += l.despachado;
    p.pendiente += l.pendiente;
    p.montoPendiente += l.montoPendiente;
    p._pedidos.add(l.pedidoId);
    if (l.fechaFactura && (!p.desde || l.fechaFactura < p.desde)) p.desde = l.fechaFactura;
  }
  return [...mapa.values()]
    .map(({ _pedidos, ...p }) => ({
      ...p,
      facturado: r2(p.facturado),
      despachado: r2(p.despachado),
      pendiente: r2(p.pendiente),
      montoPendiente: r2(p.montoPendiente),
      pedidos: _pedidos.size,
      diasEsperando: p.desde ? diasEntre(p.desde, hoy) : null,
    }))
    .sort((a, b) => b.montoPendiente - a.montoPendiente);
}

/**
 * Reparte una línea entre sus facturas. Odoo anota lo despachado por línea de
 * pedido, no por factura: las NC restan de la factura más nueva y lo despachado
 * se asigna a la más vieja primero (lo normal es una factura por pedido, y ahí
 * sale exacto).
 */
export function repartirPorFactura(linea: LineaMercancia): { pieza: PiezaFactura; facturado: number; entregado: number; resta: number }[] {
  const piezas: PiezaFactura[] = linea.piezas?.length
    ? [...linea.piezas].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.facturaId - b.facturaId)
    : linea.fechaFactura
      ? [{ facturaId: 0, factura: linea.facturas[0] ?? "", fecha: linea.fechaFactura, cantidad: linea.facturado }]
      : [];
  const netas = piezas.map((p) => Math.max(0, p.cantidad));
  // Lo que sobra entre las piezas y lo facturado neto de la línea son NC: salen de la más nueva.
  let devolver = Math.max(0, netas.reduce((s, n) => s + n, 0) - linea.facturado);
  for (let i = netas.length - 1; i >= 0 && devolver > 1e-9; i--) {
    const quita = Math.min(netas[i], devolver);
    netas[i] -= quita;
    devolver -= quita;
  }
  let porAsignar = linea.despachado;
  return piezas
    .map((pieza, i) => {
      const facturado = r2(netas[i]);
      const entregado = r2(Math.min(facturado, Math.max(0, porAsignar)));
      porAsignar -= entregado;
      return { pieza, facturado, entregado, resta: r2(facturado - entregado) };
    })
    .filter((x) => x.facturado > 0);
}

/** Las facturas de Valencia a Caracas, cada una con lo entregado y lo que resta por entregar. */
export function porFactura(lineas: LineaMercancia[], hoy: string): FacturaMercancia[] {
  const mapa = new Map<string, FacturaMercancia & { _pedidos: Set<string> }>();
  for (const linea of lineas) {
    for (const { pieza, facturado, entregado, resta } of repartirPorFactura(linea)) {
      const clave = pieza.facturaId ? String(pieza.facturaId) : pieza.factura;
      let f = mapa.get(clave);
      if (!f) {
        f = {
          facturaId: pieza.facturaId, factura: pieza.factura, fecha: pieza.fecha, pedidos: [],
          facturado: 0, entregado: 0, resta: 0, montoFacturado: 0, montoResta: 0, avance: 0,
          diasEsperando: null, productos: 0, productosConResta: 0, renglones: [], _pedidos: new Set(),
        };
        mapa.set(clave, f);
      }
      f._pedidos.add(linea.pedido);
      f.renglones.push({
        lineaId: linea.lineaId, pedido: linea.pedido, productoId: linea.productoId,
        codigo: linea.codigo, producto: linea.producto, marca: linea.marca,
        facturado, entregado, resta,
        montoFacturado: r2(facturado * linea.precio),
        montoResta: r2(resta * linea.precio),
        despachoAbierto: resta > 0 ? linea.despachoAbierto : null,
        fechaPrevista: resta > 0 ? linea.fechaPrevista : null,
      });
    }
  }
  return [...mapa.values()]
    .map(({ _pedidos, ...f }) => {
      const t = f.renglones.reduce(
        (s, r) => ({
          facturado: s.facturado + r.facturado, entregado: s.entregado + r.entregado, resta: s.resta + r.resta,
          montoFacturado: s.montoFacturado + r.montoFacturado, montoResta: s.montoResta + r.montoResta,
        }),
        { facturado: 0, entregado: 0, resta: 0, montoFacturado: 0, montoResta: 0 },
      );
      const resta = r2(t.resta);
      return {
        ...f,
        pedidos: [..._pedidos].sort(),
        facturado: r2(t.facturado),
        entregado: r2(t.entregado),
        resta,
        montoFacturado: r2(t.montoFacturado),
        montoResta: r2(t.montoResta),
        avance: t.facturado > 0 ? Math.round((t.entregado / t.facturado) * 1000) / 10 : 0,
        diasEsperando: resta > 0 ? diasEntre(f.fecha, hoy) : null,
        productos: new Set(f.renglones.map((r) => r.productoId)).size,
        productosConResta: new Set(f.renglones.filter((r) => r.resta > 0).map((r) => r.productoId)).size,
        renglones: f.renglones.sort((a, b) => b.resta - a.resta || a.producto.localeCompare(b.producto)),
      };
    })
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || b.factura.localeCompare(a.factura));
}
