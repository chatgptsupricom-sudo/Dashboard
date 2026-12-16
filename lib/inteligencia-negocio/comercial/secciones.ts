/**
 * Secciones del tablero de Inteligencia Comercial, que van en el desplegable
 * «Inteligencia de Mercado» del menú lateral. `vista` es el nombre con que el
 * HTML llama a cada una (`#view-<vista>`): una sección nueva del tablero se
 * agrega aquí o no sale en el menú. Inicio y Modificaciones se quitaron del
 * menú (dic-2026) pero sus páginas siguen abriendo: `fueraDelMenu`.
 */
export const RUTA_MERCADO = "/inteligencia_negocio/precios";

export const SECCIONES_MERCADO = [
  { vista: "inicio", slug: "", nombre: "Inicio", fueraDelMenu: true },
  { vista: "comparativo", slug: "benchmark", nombre: "Benchmark" },
  { vista: "evolucion", slug: "evolucion", nombre: "Evolución de precios" },
  { vista: "margenes", slug: "estructura", nombre: "Estructura de precios" },
  { vista: "modificaciones", slug: "modificaciones", nombre: "Modificaciones", fueraDelMenu: true },
  { vista: "surtido", slug: "surtido", nombre: "Surtido" },
  { vista: "competencia", slug: "portafolio", nombre: "Portafolio" },
  { vista: "demanda", slug: "demanda", nombre: "Demanda" },
  { vista: "cargas", slug: "cargas", nombre: "Cargas de datos" },
] as const;

/** Las que salen en el menú lateral. */
export const SECCIONES_MENU = SECCIONES_MERCADO.filter((s) => !("fueraDelMenu" in s));

export type VistaMercado = (typeof SECCIONES_MERCADO)[number]["vista"];

/** Ruta de una sección, sin el idioma. */
export const rutaDeVista = (vista: string): string | null => {
  const s = SECCIONES_MERCADO.find((x) => x.vista === vista);
  return s ? RUTA_MERCADO + (s.slug && `/${s.slug}`) : null;
};

/** La vista que toca en una dirección del panel; una que no existe abre Inicio. */
export const vistaDeRuta = (ruta: string): VistaMercado => {
  const slug = ruta.split(RUTA_MERCADO)[1]?.split("/")[1] ?? "";
  return SECCIONES_MERCADO.find((x) => x.slug === slug)?.vista ?? "inicio";
};
