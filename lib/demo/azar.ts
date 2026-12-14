/**
 * Azar con semilla para el modo demo: el mismo registro sale igual en cada
 * consulta (el cliente 12 se llama igual en la tarjeta y en el detalle).
 */

export function hash(texto: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // mezcla final (murmur)
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Número en [0, 1) fijo para esa clave. */
export function azar(clave: string): number {
  return hash(clave) / 4294967296;
}

export function elegir<T>(lista: readonly T[], clave: string): T {
  return lista[Math.floor(azar(clave) * lista.length) % lista.length];
}

export function entero(min: number, max: number, clave: string): number {
  return min + Math.floor(azar(clave) * (max - min + 1));
}

/** Entre min y max, cargado hacia los valores chicos (como montos de ventas). */
export function sesgado(min: number, max: number, clave: string, potencia = 2.2): number {
  return min + (max - min) * Math.pow(azar(clave), potencia);
}

export const redondear = (n: number, dec = 2) => Math.round(n * 10 ** dec) / 10 ** dec;

// ---------------------------------------------------------------------------
// Nombres inventados (ninguno es un cliente, proveedor ni marca real)
// ---------------------------------------------------------------------------

export const NOMBRES = [
  "María", "José", "Carlos", "Ana", "Luis", "Gabriela", "Miguel", "Daniela", "Jorge", "Valentina",
  "Andrés", "Carolina", "Ricardo", "Patricia", "Fernando", "Andrea", "Rafael", "Mariana", "Eduardo",
  "Laura", "Alejandro", "Sofía", "Diego", "Isabel", "Manuel", "Paola", "Javier", "Camila", "Héctor", "Lucía",
];

export const APELLIDOS = [
  "Pérez", "González", "Rodríguez", "Hernández", "Martínez", "López", "García", "Díaz", "Sánchez",
  "Romero", "Torres", "Ramírez", "Flores", "Rivas", "Medina", "Castillo", "Mendoza", "Rojas", "Suárez",
  "Vargas", "Morales", "Silva", "Guerrero", "Blanco", "Navas", "Ortega", "Paredes", "Salazar", "Linares", "Peña",
];

const PREFIJOS = [
  "Inversiones", "Distribuidora", "Comercial", "Corporación", "Grupo", "Suministros", "Tecnología",
  "Servicios", "Papelería", "Multiservicios", "Importadora", "Soluciones", "Almacenes", "Representaciones",
];

const NUCLEOS = [
  "Altamar", "Los Andes", "Del Centro", "Horizonte", "Aurora", "Cardenal", "Vértice", "Orinoco", "Brisas",
  "Kronos", "Delta", "Aragua Sur", "Mirador", "Sol de Oriente", "Puerto Azul", "Cumbre", "Avance",
  "Nova", "Prisma", "Atlas", "El Faro", "Llano Alto", "Terra", "Galaxia", "Bahía", "Montecristo",
  "Pionero", "Zafiro", "Imperial", "La Esquina", "Costa Verde", "Ruta 7", "Central", "Bolívar Plaza",
];

const SUFIJOS = [", C.A.", " 2019, C.A.", ", S.A.", " Express, C.A.", " Tech, C.A.", " de Venezuela, C.A.", ", S.R.L.", " Plus, C.A."];

export function nombrePersona(clave: string): string {
  return `${elegir(NOMBRES, clave + "n")} ${elegir(APELLIDOS, clave + "a")}`;
}

export function nombreEmpresa(clave: string): string {
  return `${elegir(PREFIJOS, clave + "p")} ${elegir(NUCLEOS, clave + "c")}${elegir(SUFIJOS, clave + "s")}`.toUpperCase();
}

export function correoDe(nombre: string, dominio = "demo-cliente.com"): string {
  const limpio = nombre
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/,?\s*(c\.a\.|s\.a\.|s\.r\.l\.)/g, "")
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.|\.$/g, "");
  return `${limpio.slice(0, 28)}@${dominio}`;
}

export const MARCAS = [
  "Nexora", "Voltix", "Printa", "Kubo", "Lumen", "Arcadia", "Zentra", "Optimo", "Brixel", "Corvus",
  "Helix", "Polar", "Teknia", "Vira", "Quanta", "Omnix",
];

export const CATEGORIAS = [
  "Cómputo / Laptops", "Cómputo / Desktops", "Cómputo / Monitores", "Periféricos / Mouse y teclados",
  "Impresión / Impresoras", "Impresión / Tóner y tinta", "Papelería / Papel bond", "Redes / Routers",
  "Energía / UPS y reguladores", "Energía / Estaciones portátiles", "Audio / Audífonos", "Audio / Cornetas",
  "Almacenamiento / Discos y memorias", "Electrodomésticos / Pequeños",
];

const TIPOS_POR_CATEGORIA: Record<string, string[]> = {
  "Cómputo / Laptops": ["LAPTOP 14\"", "LAPTOP 15.6\"", "NOTEBOOK 13\""],
  "Cómputo / Desktops": ["DESKTOP TORRE", "MINI PC", "ALL IN ONE 24\""],
  "Cómputo / Monitores": ["MONITOR 22\"", "MONITOR 24\" IPS", "MONITOR 27\" QHD"],
  "Periféricos / Mouse y teclados": ["MOUSE INALÁMBRICO", "TECLADO USB", "COMBO TECLADO + MOUSE"],
  "Impresión / Impresoras": ["IMPRESORA LÁSER", "MULTIFUNCIONAL TINTA", "IMPRESORA TÉRMICA"],
  "Impresión / Tóner y tinta": ["TÓNER NEGRO", "BOTELLA DE TINTA", "CARTUCHO COLOR"],
  "Papelería / Papel bond": ["PAPEL BOND CARTA", "PAPEL BOND OFICIO", "RESMA A4"],
  "Redes / Routers": ["ROUTER WIFI 6", "SWITCH 8 PUERTOS", "ACCESS POINT"],
  "Energía / UPS y reguladores": ["UPS 1000VA", "REGULADOR 2000VA", "UPS 650VA"],
  "Energía / Estaciones portátiles": ["ESTACIÓN PORTÁTIL 1000W", "PANEL SOLAR 200W", "POWER BANK 20000MAH"],
  "Audio / Audífonos": ["AUDÍFONOS BLUETOOTH", "AUDÍFONOS GAMER", "HEADSET USB"],
  "Audio / Cornetas": ["CORNETA BLUETOOTH", "BARRA DE SONIDO", "CORNETA PORTÁTIL"],
  "Almacenamiento / Discos y memorias": ["SSD 512GB", "PENDRIVE 64GB", "DISCO EXTERNO 1TB"],
  "Electrodomésticos / Pequeños": ["LICUADORA", "CAFETERA", "FREIDORA DE AIRE"],
};

export function tiposDe(categoria: string): string[] {
  return TIPOS_POR_CATEGORIA[categoria] || ["PRODUCTO"];
}

/** Estados de Venezuela y provincias de Panamá: el mapa de clientes cruza por nombre. */
export const ESTADOS = [
  "Carabobo", "Distrito Capital", "Miranda", "Aragua", "Lara", "Zulia", "Anzoátegui", "Bolívar",
  "Táchira", "Mérida", "Falcón", "Portuguesa", "Monagas", "Sucre", "Barinas", "Yaracuy", "Guárico",
  "Cojedes", "Nueva Esparta", "La Guaira", "Trujillo", "Apure", "Delta Amacuro", "Amazonas",
  "Panamá", "Panamá Oeste", "Colón", "Chiriquí", "Coclé", "Veraguas", "Herrera", "Los Santos",
];

export const CIUDADES = [
  "Valencia", "Caracas", "Maracay", "Barquisimeto", "Maracaibo", "Puerto La Cruz", "San Cristóbal",
  "Mérida", "Puerto Ordaz", "Los Teques", "Guacara", "Naguanagua", "San Diego", "Panamá", "David",
];
