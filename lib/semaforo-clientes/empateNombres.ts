/**
 * De quién es cada cliente de Smartbit. Puro: chequeo
 * `node scripts/check-smartbit-nombres.cjs`.
 *
 * Valencia y Caracas guardan el RIF en `codigo_cliente`. Panamá guarda un
 * número interno de Smartbit ("1234"), que Odoo no tiene (dic-2026: 957 de 959
 * clientes), así que ahí se empata por nombre. Los clientes pasaron a Odoo con
 * casi el mismo nombre: cambian la puntuación, el orden o dónde va el negocio
 * y dónde la persona ("VARIEDADES EL SOL (ANA PEREZ)" = "ANA PEREZ").
 *
 * Cada regla exige un único candidato. Con dos parecidos no se empata: una
 * compra de otro cliente es peor que una que falta.
 */

export interface ClienteOdoo {
  id: number;
  nombre: string;
  rif: string;
}

const LEGALES = /\b(S[.,\s]*A|S[.,\s]*DE\s*R[.,\s]*L|S[.,\s]*R[.,\s]*L|INC|CORP|CORPORATION|LTD|LTDA)\b[.,]*/g;
const CONECTORES = new Set(["DE", "LA", "EL", "Y", "LOS", "LAS", "DEL", "E", "NO", "N"]);
const MIN_PARTE = 6;
const MIN_PALABRAS = 3;
const PARECIDO = 0.92;
const VENTAJA = 0.2;

const soloAlfanum = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** RIF o RUC comparable; el dígito verificador del RUC ("DV84") a veces viene y a veces no. */
const claveRif = (s: string) => soloAlfanum(s).replace(/DV\d*$/, "");
/** Número interno de Smartbit, no un RIF ni un RUC. */
export const esCodigoInterno = (codigo: string) => /^\d{1,5}$/.test(soloAlfanum(codigo));

const limpio = (s: string) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(LEGALES, " ")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
const pegado = (s: string) => limpio(s).replace(/ /g, "");
const palabras = (s: string) => [...new Set(limpio(s).split(" ").filter((w) => w && !CONECTORES.has(w)))];
const partes = (s: string) => [...new Set(String(s || "").split(/[/()]/).map(pegado).filter((p) => p.length >= MIN_PARTE))];
const numeros = (s: string) => (limpio(s).match(/\d+/g) || []).sort().join(",");

function bigramas(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1);
  return m;
}

interface Texto { largo: number; bi: Map<string, number> }
const texto = (s: string): Texto => ({ largo: s.length - 1, bi: bigramas(s) });

/** Dice de bigramas (0 a 1). */
function parecido(a: Texto, b: Texto): number {
  const total = a.largo + b.largo;
  // Con largos tan distintos no llega ni a competir (ver VENTAJA).
  if (a.largo < 4 || b.largo < 4 || (2 * Math.min(a.largo, b.largo)) / total < PARECIDO - VENTAJA) return 0;
  let iguales = 0;
  for (const [g, n] of a.bi) iguales += Math.min(n, b.bi.get(g) ?? 0);
  return (2 * iguales) / total;
}

/** (codigo, nombre) de Smartbit → id del cliente en Odoo, o null si no se sabe de quién es. */
export function crearEmpate(clientes: ClienteOdoo[]): (codigo: string, nombre: string) => number | null {
  const porRif = new Map<string, number>();
  const indices = [new Map<string, Set<number>>(), new Map<string, Set<number>>(), new Map<string, Set<number>>()];
  const claves: ((s: string) => string[])[] = [
    (s) => [pegado(s)], // mismo nombre
    (s) => [palabras(s).sort().join(" ")], // mismas palabras en otro orden
    partes, // el negocio o la persona
  ];
  for (const c of clientes) {
    const rif = claveRif(c.rif);
    if (rif.length >= 5 && !porRif.has(rif)) porRif.set(rif, c.id);
    claves.forEach((clave, i) => {
      for (const k of clave(c.nombre)) {
        if (k.length < 3) continue;
        const ids = indices[i].get(k) ?? new Set<number>();
        indices[i].set(k, ids.add(c.id));
      }
    });
  }

  // Solo hace falta para lo que no sale por las tres claves.
  let fichas: { id: number; palabras: Set<string>; numeros: string; textos: Texto[] }[] | null = null;
  const leerFichas = () =>
    (fichas ??= clientes.map((c) => ({
      id: c.id,
      palabras: new Set(palabras(c.nombre)),
      numeros: numeros(c.nombre),
      textos: [...new Set([pegado(c.nombre), ...partes(c.nombre)])].map(texto),
    })));

  const porNombre = (nombre: string): number | null => {
    for (let i = 0; i < claves.length; i++) {
      const ids = new Set<number>();
      for (const k of claves[i](nombre)) for (const id of indices[i].get(k) ?? []) ids.add(id);
      if (ids.size === 1) return [...ids][0];
      if (ids.size > 1) return null;
    }

    const nums = numeros(nombre);
    const mias = palabras(nombre);
    // Todas las palabras de uno están en el otro ("ELECTRONICA LUZ PEDRO SOTO RIOS" = "PEDRO SOTO RIOS").
    const contenidos = leerFichas().filter((f) => {
      const menor = Math.min(mias.length, f.palabras.size);
      if (menor < MIN_PALABRAS || (nums && f.numeros && nums !== f.numeros)) return false;
      return mias.filter((w) => f.palabras.has(w)).length === menor;
    });
    if (contenidos.length) return contenidos.length === 1 ? contenidos[0].id : null;

    // Una letra de diferencia ("SERVICIO RAPIDO SUPLIES"), sin otro cliente que se le acerque.
    const mios = [...new Set([pegado(nombre), ...partes(nombre)])].map(texto);
    let mejor = { id: 0, n: 0, numeros: "" };
    let segundo = 0;
    for (const f of leerFichas()) {
      let n = 0;
      for (const a of mios) for (const b of f.textos) n = Math.max(n, parecido(a, b));
      if (n > mejor.n) {
        segundo = mejor.n;
        mejor = { id: f.id, n, numeros: f.numeros };
      } else segundo = Math.max(segundo, n);
    }
    return mejor.n >= PARECIDO && mejor.n - segundo >= VENTAJA && mejor.numeros === nums ? mejor.id : null;
  };

  return (codigo, nombre) => (esCodigoInterno(codigo) ? porNombre(nombre) : (porRif.get(claveRif(codigo)) ?? null));
}

/** Código de Smartbit → cliente. Si un código cambió de nombre, manda el más reciente que se reconozca. */
export function clientesPorCodigo(
  clientes: ClienteOdoo[],
  filas: { codigo: string; nombre: string; dia: string }[],
): Map<string, number> {
  const empatar = crearEmpate(clientes);
  const nombres = new Map<string, Map<string, string>>();
  for (const f of filas) {
    const m = nombres.get(f.codigo) ?? new Map<string, string>();
    if (f.dia > (m.get(f.nombre) ?? "")) m.set(f.nombre, f.dia);
    nombres.set(f.codigo, m);
  }
  const salida = new Map<string, number>();
  for (const [codigo, m] of nombres) {
    for (const [nombre] of [...m].sort((a, b) => b[1].localeCompare(a[1]))) {
      const id = empatar(codigo, nombre);
      if (id) {
        salida.set(codigo, id);
        break;
      }
    }
  }
  return salida;
}
