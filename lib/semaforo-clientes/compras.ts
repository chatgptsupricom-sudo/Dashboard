import type { ConfigSemaforo } from "./tipos";

/**
 * Qué compra cada cliente, por marca y por producto, y hace cuánto no lo
 * compra (ticket #20). Lógica pura: los datos los trae ./comprasDatos.ts.
 *
 * - Una nota de crédito anula la compra más reciente de ese producto: si lo
 *   devolvió todo, ese día no cuenta como compra (dic-2026: ~99 % de las NC
 *   son devoluciones a precio completo). Una NC a menos de la mitad del precio
 *   es un ajuste de precio: resta del monto, no borra la compra.
 * - «Compra cada» = mediana de días entre compras, como en el Semáforo, y el
 *   estado usa los mismos umbrales (`factorAmarillo`, `factorRojo`, `diasMinimos`).
 *   Con menos de `minCompras` (3) no se juzga: «Pocas compras».
 */

export type EstadoCompra = "dejo" | "atrasado" | "al_dia" | "pocas";

export const ESTADOS_COMPRA: { value: EstadoCompra; label: string; color: string; fondo: string }[] = [
  { value: "dejo", label: "Dejó de comprar", color: "#dc2626", fondo: "bg-red-50 text-red-700 border-red-200" },
  { value: "atrasado", label: "Ya le tocaba", color: "#eab308", fondo: "bg-amber-50 text-amber-800 border-amber-200" },
  { value: "al_dia", label: "Al día", color: "#16a34a", fondo: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  { value: "pocas", label: "Pocas compras", color: "#94a3b8", fondo: "bg-slate-50 text-slate-600 border-slate-200" },
];

/** Lo que un cliente compró (o devolvió) de un producto en un día, en positivo. USD sin IVA. */
export interface Movimiento {
  clienteId: number;
  producto: string;
  dia: string; // YYYY-MM-DD
  unidades: number;
  monto: number;
  devolucion: boolean;
}

export interface InfoProducto {
  codigo: string;
  nombre: string;
  marca: string;
}

export interface FilaCompra {
  companyId: number;
  clienteId: number;
  marca: string;
  /** Vacíos en las filas por marca. */
  codigo: string;
  producto: string;
  estado: EstadoCompra;
  ultimaCompra: string;
  dias: number;
  /** Mediana de días entre compras; null con una sola. */
  frecuencia: number | null;
  /** Días distintos en que lo compró, en los 18 meses. */
  veces: number;
  unidades12m: number;
  monto12m: number;
}

export interface RespuestaCompras {
  hoy: string;
  desde: string;
  marcas: FilaCompra[];
  productos: FilaCompra[];
  sinSmartbit: boolean;
}

const dia0 = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Días en que compró y se quedó con algo, de un mismo cliente y producto. */
export function diasConCompra(movs: Movimiento[]): string[] {
  const porDia = new Map<string, { unidades: number; monto: number; quedan: number }>();
  for (const m of movs) {
    if (m.devolucion || m.unidades <= 0) continue;
    const d = porDia.get(m.dia) ?? { unidades: 0, monto: 0, quedan: 0 };
    d.unidades += m.unidades;
    d.monto += m.monto;
    d.quedan += m.unidades;
    porDia.set(m.dia, d);
  }
  const dias = [...porDia.keys()].sort();
  const devoluciones = movs.filter((m) => m.devolucion && m.unidades > 0).sort((a, b) => a.dia.localeCompare(b.dia));
  for (const nc of devoluciones) {
    let faltan = nc.unidades;
    for (let i = dias.length - 1; i >= 0 && faltan > 1e-6; i--) {
      const d = porDia.get(dias[i])!;
      if (dias[i] > nc.dia || d.quedan <= 0) continue;
      if (nc.monto / nc.unidades < (d.monto / d.unidades) * 0.5) break; // ajuste de precio
      const toma = Math.min(d.quedan, faltan);
      d.quedan -= toma;
      faltan -= toma;
    }
  }
  return dias.filter((d) => porDia.get(d)!.quedan > 1e-6);
}

export function medianaEntre(dias: string[]): number | null {
  if (dias.length < 2) return null;
  const s = dias.slice(1).map((d, i) => dia0(d) - dia0(dias[i])).sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
}

type Umbrales = Pick<ConfigSemaforo, "factorAmarillo" | "factorRojo" | "diasMinimos" | "minCompras">;

export function estadoCompra(dias: number, frecuencia: number | null, veces: number, u: Umbrales): EstadoCompra {
  if (frecuencia === null || veces < u.minCompras) return "pocas";
  if (dias > Math.max(u.factorRojo * frecuencia, 2 * u.diasMinimos)) return "dejo";
  if (dias > Math.max(u.factorAmarillo * frecuencia, u.diasMinimos)) return "atrasado";
  return "al_dia";
}

/** Una fila por cliente y producto, y una por cliente y marca. */
export function resumirCompras(
  movs: Movimiento[],
  info: Map<string, InfoProducto>,
  hoy: string,
  u: Umbrales,
  companyId: number,
): { marcas: FilaCompra[]; productos: FilaCompra[] } {
  const porProducto = new Map<string, Movimiento[]>();
  for (const m of movs) {
    const k = `${m.clienteId}|${m.producto}`;
    const l = porProducto.get(k);
    if (l) l.push(m);
    else porProducto.set(k, [m]);
  }

  const fila = (clienteId: number, marca: string, codigo: string, producto: string, dias: string[], unidades: number, monto: number): FilaCompra => {
    const ultimaCompra = dias[dias.length - 1];
    const sin = dia0(hoy) - dia0(ultimaCompra);
    const frecuencia = medianaEntre(dias);
    return {
      companyId, clienteId, marca, codigo, producto, ultimaCompra, dias: sin, frecuencia, veces: dias.length,
      estado: estadoCompra(sin, frecuencia, dias.length, u), unidades12m: r2(unidades), monto12m: r2(monto),
    };
  };

  const productos: FilaCompra[] = [];
  const porMarca = new Map<string, { clienteId: number; marca: string; dias: Set<string>; unidades: number; monto: number }>();
  for (const lista of porProducto.values()) {
    const { clienteId, producto } = lista[0];
    const p = info.get(producto) ?? { codigo: producto, nombre: producto, marca: "SIN MARCA" };
    const dias = diasConCompra(lista);
    let unidades = 0;
    let monto = 0;
    for (const m of lista) {
      if (dia0(hoy) - dia0(m.dia) >= 365) continue;
      unidades += m.devolucion ? -m.unidades : m.unidades;
      monto += m.devolucion ? -m.monto : m.monto;
    }
    // Lo devolvió todo: no lo compra. Su monto (normalmente 0) sí queda en la marca.
    if (dias.length) productos.push(fila(clienteId, p.marca, p.codigo, p.nombre, dias, unidades, monto));
    const k = `${clienteId}|${p.marca}`;
    const x = porMarca.get(k) ?? { clienteId, marca: p.marca, dias: new Set<string>(), unidades: 0, monto: 0 };
    for (const d of dias) x.dias.add(d);
    x.unidades += unidades;
    x.monto += monto;
    porMarca.set(k, x);
  }

  const marcas = [...porMarca.values()]
    .filter((x) => x.dias.size)
    .map((x) => fila(x.clienteId, x.marca, "", "", [...x.dias].sort(), x.unidades, x.monto));
  return { marcas, productos };
}
