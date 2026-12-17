import { ROL_MARKETING_ELECTRO } from "@/lib/auth/marketingElectro";

/**
 * Gerente de Marca: cada persona con este rol ve solo las marcas que el
 * SuperAdmin le asigna (tabla `gerente_marca_asignaciones`, por correo), en
 * las sedes de su país: Valencia y Caracas, o Panamá (`sedesDeSesion`).
 *
 * Un vendedor también puede tener marcas (dic-2026, ticket #16: la team leader
 * de Smartbitt en Panamá): sigue siendo vendedor y, si el SuperAdmin le asigna
 * alguna, le sale «Mis marcas» en el menú con estas mismas pantallas.
 *
 * Una marca se asigna entera o solo su línea de **Cómputo Corporativo**
 * (PCs, laptops, monitores y accesorios): la misma marca puede tener otro
 * gerente para impresión (HP impresoras y consumibles no son de quien lleva
 * HP Cómputo). En Odoo no hay una categoría "Cómputo Corporativo": se arma
 * con todo lo de la marca menos impresión (`CATEGORIAS_IMPRESION`), así una
 * categoría nueva de cómputo entra sola.
 *
 * Sin dependencias de servidor: lo importan las pantallas y el sidebar.
 */

export const ROL_GERENTE_MARCA = "gerente de marca";

/** El vendedor entra a estas pantallas solo con marcas asignadas. */
export const ROL_VENDEDOR = "seller";

/**
 * Roles de las pantallas de Inventario y Ventas por marca: el Gerente de Marca
 * y el vendedor (sus marcas asignadas) y Marketing y Electrodomésticos
 * (lib/auth/marketingElectro.ts), que ve todas (`marcasDeLaSesion`).
 */
export const ROLES_CON_MARCAS = [ROL_GERENTE_MARCA, ROL_VENDEDOR, ROL_MARKETING_ELECTRO];

export function esRolVendedor(rol: unknown): boolean {
  const r = String(rol ?? "").toLowerCase().trim();
  return r === ROL_VENDEDOR || r === "vendedor";
}

export function esRolGerenteMarca(rol: unknown): boolean {
  return String(rol ?? "").toLowerCase().trim() === ROL_GERENTE_MARCA;
}

export type Linea = "todo" | "computo";

export const LINEAS: Record<Linea, string> = {
  todo: "Toda la marca",
  computo: "Cómputo Corporativo",
};

/** Categorías de Odoo (nombre normalizado) que no son Cómputo Corporativo. */
export const CATEGORIAS_IMPRESION = ["IMPRESORA", "CONSUMIBLES", "PAPELERIA", "SERVICIO"];

export const normalizarCategoria = (c: string) =>
  String(c || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();

export const esComputo = (categoria: string) => !CATEGORIAS_IMPRESION.includes(normalizarCategoria(categoria));

export interface Asignacion {
  /** `spiff.brand` de Odoo (la marca de Metas por marca). */
  marcaId: number;
  marca: string;
  linea: Linea;
}

/** "HP · Cómputo Corporativo" / "APC". */
export const etiquetaAsignacion = (a: Pick<Asignacion, "marca" | "linea">) =>
  a.linea === "computo" ? `${a.marca} · ${LINEAS.computo}` : a.marca;

/** Las sedes de las pantallas de marca: las dos de Venezuela y Panamá. */
export const SEDES_GERENTE = [
  { id: 9, nombre: "Valencia" },
  { id: 10, nombre: "Caracas" },
  { id: 7, nombre: "Panamá" },
] as const;

const VENEZUELA = [9, 10];
const TODAS = SEDES_GERENTE.map((s) => s.id as number);

/**
 * Sedes que puede ver una sesión: el SuperAdmin y Marketing y
 * Electrodomésticos, las tres; los demás, las de su país por su `cids`
 * (Panamá = 7; Valencia, Caracas o sin sede = las dos de Venezuela, como
 * siempre lo vio el Gerente de Marca).
 */
export function sedesDeSesion(rol: unknown, cids: unknown): number[] {
  const r = String(rol ?? "").toLowerCase().trim();
  if (r === "superadmin" || r === ROL_MARKETING_ELECTRO) return [...TODAS];
  return Number(cids) === 7 ? [7] : [...VENEZUELA];
}

/**
 * Lo que pide la pantalla (`?sede=`): `ambas` (o nada) = las de Venezuela que
 * puede ver, o todas las suyas si no ve ninguna de Venezuela (Panamá); un id =
 * esa sede si la puede ver. Vacío = sede no permitida.
 */
export function sedesElegidas(permitidas: number[], param: string | null | undefined): number[] {
  if (!param || param === "ambas") {
    const ve = permitidas.filter((s) => VENEZUELA.includes(s));
    return ve.length ? ve : [...permitidas];
  }
  return permitidas.filter((s) => String(s) === param);
}

/** "Valencia y Caracas", "Panamá"… */
export function nombreSedes(sedes: number[]): string {
  const n = sedes.map((s) => SEDES_GERENTE.find((x) => x.id === s)?.nombre ?? `Sede ${s}`);
  return n.length <= 1 ? n.join("") : `${n.slice(0, -1).join(", ")} y ${n[n.length - 1]}`;
}

export const nombreSedeGerente = (id: number) => SEDES_GERENTE.find((s) => s.id === id)?.nombre ?? `Sede ${id}`;

/**
 * Antigüedad del inventario. La carga inicial de Odoo (lo que venía de
 * Smartbit) quedó con fecha de entrada del 4 al 6 de abril de 2026: de esas
 * unidades no se sabe cuánto tenían de antes, solo que es al menos desde ahí.
 * Por eso van en su propio tramo y no se mezclan con los días reales.
 */
export const FIN_CARGA_INICIAL = "2026-04-07";

export type Tramo = "0-30" | "31-60" | "61-90" | "91-180" | "180+" | "inicial";

export const TRAMOS: { id: Tramo; label: string }[] = [
  { id: "0-30", label: "0-30 días" },
  { id: "31-60", label: "31-60 días" },
  { id: "61-90", label: "61-90 días" },
  { id: "91-180", label: "91-180 días" },
  { id: "180+", label: "Más de 180 días" },
  { id: "inicial", label: "Antes de Odoo" },
];

export function tramoDe(dias: number, cargaInicial: boolean): Tramo {
  if (cargaInicial) return "inicial";
  if (dias <= 30) return "0-30";
  if (dias <= 60) return "31-60";
  if (dias <= 90) return "61-90";
  if (dias <= 180) return "91-180";
  return "180+";
}

/** Lo de un producto en una sede. */
export interface SedeProducto {
  companyId: number;
  /** Unidades en el almacén principal (Existencias + Entrada). */
  fisico: number;
  reservado: number;
  disponible: number;
  /** Por llegar: recepciones de órdenes de compra pendientes. */
  transito: number;
  /** Costo unitario de la sede (USD; 0 = sin costo en Odoo). */
  costo: number;
  /** Unidades por tramo de antigüedad (solo las que hay en el almacén). */
  tramos: Partial<Record<Tramo, number>>;
  /** Día de entrada de la unidad más vieja (Caracas). */
  entradaMasVieja: string | null;
  /** Días promedio en inventario, ponderado por unidades. */
  diasPromedio: number | null;
  vendidasMes: number;
  /** Suma de `vendidasPorMes`: el mes en curso y los 5 anteriores. */
  vendidas6m: number;
  /** Unidades vendidas en cada mes de `DatosInventario.meses` (mismo orden). */
  vendidasPorMes: number[];
  ultimaVenta: string | null;
}

export interface ProductoGerente {
  id: number;
  codigo: string;
  nombre: string;
  marcaId: number;
  marca: string;
  categoria: string;
  activo: boolean;
  sedes: SedeProducto[];
}

export interface DatosInventario {
  asignaciones: Asignacion[];
  sedes: number[];
  hoy: string;
  /** Rango de "vendidas en el mes en curso" y "últimos 6 meses". */
  mes: { desde: string; hasta: string };
  /** Del día 1 de hace 5 meses a hoy: los mismos 6 meses de `meses`. */
  seisMeses: { desde: string; hasta: string };
  /** "YYYY-MM" del más viejo al mes en curso (6). */
  meses: string[];
  productos: ProductoGerente[];
}

export interface VentaProducto {
  productoId: number;
  codigo: string;
  nombre: string;
  marcaId: number;
  marca: string;
  categoria: string;
  companyId: number;
  unidades: number;
  /** Venta sin IVA en USD (las notas de crédito restan). */
  facturado: number;
  /** Parte de lo facturado que ya se cobró (proporcional al pago de cada factura). */
  cobrado: number;
  facturas: number;
}

export interface DatosVentas {
  asignaciones: Asignacion[];
  sedes: number[];
  desde: string;
  hasta: string;
  filas: VentaProducto[];
  /** Lo vendido en el mismo rango del año anterior (null si no se pudo leer). */
  anioAnterior?: AnioAnterior | null;
}

/** Lo vendido de una marca en una sede en el rango del año anterior. */
export interface VentaAnioAnterior {
  marcaId: number;
  companyId: number;
  /** Venta sin IVA en USD (las notas de crédito restan). */
  facturado: number;
  unidades: number;
}

export interface AnioAnterior {
  desde: string;
  hasta: string;
  filas: VentaAnioAnterior[];
  /** Parte del rango cae antes del corte de Odoo y sale del histórico de Smartbit. */
  conSmartbit: boolean;
}

/** Estado de una marca contra su meta (el mismo de Metas por marca). */
export type EstadoMeta = "cumplida" | "en_ritmo" | "atencion" | "riesgo" | "sin_meta" | "pendiente";

export const ESTADOS_META: Record<EstadoMeta, { etiqueta: string; clase: string }> = {
  cumplida: { etiqueta: "Cumplida", clase: "bg-emerald-100 text-emerald-700" },
  en_ritmo: { etiqueta: "En ritmo", clase: "bg-sky-100 text-sky-700" },
  atencion: { etiqueta: "Atención", clase: "bg-amber-100 text-amber-700" },
  riesgo: { etiqueta: "En riesgo", clase: "bg-red-100 text-red-700" },
  sin_meta: { etiqueta: "Sin meta", clase: "bg-slate-100 text-slate-500" },
  pendiente: { etiqueta: "Por empezar", clase: "bg-slate-100 text-slate-500" },
};

export interface MetaSede {
  companyId: number;
  meta: number | null;
  vendido: number;
  cumplimiento: number | null;
}

/**
 * Una marca del gerente contra su meta del mes. La meta se pone en Metas por
 * marca a la marca entera en la sede: cuando el gerente lleva solo su línea de
 * Cómputo Corporativo, `vendido` sigue siendo el de toda la marca (es contra
 * lo que se mide la meta) y `vendidoLinea`, lo de su línea.
 */
export interface MetaMarcaGerente {
  marcaId: number;
  marca: string;
  linea: Linea;
  meta: number | null;
  vendido: number;
  vendidoLinea: number | null;
  unidades: number;
  cumplimiento: number | null;
  metaAlDia: number | null;
  cumplimientoAlDia: number | null;
  proyeccion: number | null;
  proyeccionPct: number | null;
  falta: number | null;
  ritmoNecesario: number | null;
  estado: EstadoMeta;
  porSede: MetaSede[];
  /** Lo vendido de la marca entera (también en las de Cómputo) en el mismo período del año anterior. */
  anioAnterior: number | null;
  unidadesAnioAnterior: number | null;
}

export interface DatosMetas {
  asignaciones: Asignacion[];
  sedes: number[];
  mes: string;
  periodo: { diasHabiles: number; diasTranscurridos: number; diasRestantes: number; avance: number; estado: "en_curso" | "cerrado" | "futuro" };
  marcas: MetaMarcaGerente[];
  totales: {
    meta: number;
    vendidoConMeta: number;
    vendido: number;
    cumplimiento: number | null;
    cumplimientoAlDia: number | null;
    proyeccion: number | null;
    falta: number | null;
    ritmoNecesario: number | null;
    marcasConMeta: number;
    anioAnterior: number | null;
  };
  /** Rango del año anterior con que se compara (del 1 a la misma fecha en el mes en curso). */
  anioAnterior: { desde: string; hasta: string; conSmartbit: boolean } | null;
}

export interface DatosClientes {
  asignaciones: Asignacion[];
  sedes: number[];
  desde: string;
  hasta: string;
  /** Ventana con que se cruza "dejaron de comprar" y "nuevo" (null: el período empieza en el corte). */
  previa: { desde: string; hasta: string } | null;
  clientes: import("./comparacion").ClienteMarca[];
  dejaron: import("./comparacion").ClientePerdido[];
  vendedores: import("./comparacion").VendedorMarca[];
  totales: import("./comparacion").ResumenClientes["totales"];
}
