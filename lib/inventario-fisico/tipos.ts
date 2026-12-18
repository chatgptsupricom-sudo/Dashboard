/**
 * Inventario físico por grupos (dic-2026). Reglas puras: sin base, sin Odoo y
 * sin imports, así las usan la API, las pantallas (también el teléfono, sin
 * señal) y el chequeo `node scripts/check-inventario-fisico.cjs`.
 *
 * Alcance (decidido el 7-dic-2026 para Valencia; el 11-dic-2026 se sumaron
 * Caracas y Panamá, que cuentan el mismo día): en cada sede, solo su almacén
 * principal (Existencias y Entrada). Mal Estado, Exhibición, Consumo Interno,
 * Demo, RMA y los demás almacenes no se cuentan; en Panamá tampoco Colón.
 * Cada sede tiene su jornada (una abierta a la vez por sede), su gente y su
 * QR; quien dirige solo ve la de su sede y el SuperAdmin ve las tres.
 *
 * Cómo va una jornada:
 *   preparacion ─► corte (se lee la foto de Odoo) ─► conteo ─► revision
 *        │                                              │          └─► cerrada
 *        └──────────────────────────────────────────────┴── cancelada (con motivo)
 * En la preparación la gente escanea el QR de la jornada con su teléfono y
 * pone su nombre; quien dirige marca a los almacenistas y el panel arma los
 * grupos (uno por almacenista). En el corte se reparten los productos con
 * existencia por marca entre los grupos. En `conteo` cada contador toma un
 * producto de la lista de su grupo, lo cuenta a ciegas y dice «Listo»; si no
 * cuadra con la foto de Odoo, otro grupo lo recuenta (una sola vez). El
 * resultado no se pasa a Odoo (decidido el 8-dic-2026): al cerrar, el resumen
 * y el inventario final quedan en el panel (pestaña «Resultado»).
 */

/**
 * Lo que se cuenta en cada sede. `raices` se lee con `child_of`: en Valencia
 * la Entrada (93) cuelga de Existencia (92); en Caracas y Panamá la Entrada
 * es hermana de Existencias, así que van las dos. Ids de Odoo de producción
 * (stock.warehouse / stock.location), revisados el 11-dic-2026.
 */
export type SedeInventario = {
  company_id: number;
  nombre: string;
  /** Cómo le dicen al almacén: «Central», «Principal». */
  almacen: string;
  /** stock.warehouse */
  almacen_id: number;
  /** stock.location de Existencia(s) y de la Entrada (recepción en 2 pasos). */
  existencia: number;
  entrada: number;
  raices: number[];
  /** Las ubicaciones en palabras (pantallas, acta, Excel). */
  lugar: string;
  /** Zona horaria de las horas que se muestran y se imprimen. */
  zona: string;
};

export const SEDES_INVENTARIO: Record<number, SedeInventario> = {
  9: {
    company_id: 9,
    nombre: "Valencia",
    almacen: "Central",
    almacen_id: 9,
    existencia: 92,
    entrada: 93,
    raices: [92],
    lugar: "CENT1/Existencia y su Entrada",
    zona: "America/Caracas",
  },
  10: {
    company_id: 10,
    nombre: "Caracas",
    almacen: "Principal",
    almacen_id: 10,
    existencia: 102,
    entrada: 103,
    raices: [102, 103],
    lugar: "PRIN1/Existencias y PRIN1/Entrada",
    zona: "America/Caracas",
  },
  7: {
    company_id: 7,
    nombre: "Panamá",
    almacen: "Central",
    almacen_id: 7,
    existencia: 72,
    entrada: 73,
    raices: [72, 73],
    lugar: "CENT1/Existencias y CENT1/Entrada",
    zona: "America/Panama",
  },
};

/** Orden en que se muestran las sedes. */
export const ORDEN_SEDES_INVENTARIO = [9, 10, 7] as const;

export function sedeInventario(companyId: unknown): SedeInventario | null {
  return SEDES_INVENTARIO[Number(companyId)] ?? null;
}

/** La sede de una jornada. Una jornada de otra compañía no debería existir: es un error. */
export function sedeDeJornada(j: { company_id: number }): SedeInventario {
  const s = sedeInventario(j.company_id);
  if (!s) throw new Error(`La jornada es de una compañía sin inventario físico (${j.company_id})`);
  return s;
}

/** Zona horaria de una sede (la de Caracas si no se sabe). */
export function zonaSede(companyId: unknown): string {
  return sedeInventario(companyId)?.zona || "America/Caracas";
}

/** «Central de Valencia», «Principal de Caracas». */
export function nombreAlmacen(companyId: unknown): string {
  const s = sedeInventario(companyId);
  return s ? `${s.almacen} de ${s.nombre}` : "almacén";
}

/**
 * Quién maneja la jornada (registro, grupos, corte, monitor): el SuperAdmin
 * (entra siempre, a las tres sedes) y el Gerente de Operaciones de cada sede
 * (solo la suya; dic-2026, falta confirmar quién dirige en Caracas y Panamá).
 * Los que cuentan no usan el panel: entran con el QR de la jornada
 * (`/conteo-inventario`).
 */
export const ROLES_ADMIN_INVENTARIO = ["gerente de operaciones"];

/**
 * Mientras la sección se desarrolla, solo la ven estos correos (quien la
 * construye y la prueba), con cualquier rol o sede: páginas, APIs, menú y
 * avisos en vivo. Nadie más, tampoco el SuperAdmin ni Gerente de Operaciones
 * o Almacén. Para abrirla a quien le toca, se deja la lista vacía (y la
 * copia de server.js, `CORREOS_INVENTARIO_EN_DESARROLLO`). Dic-2026: Lino y,
 * desde el 15-dic, Rangel Hernández (IT), Marcos (almacen@, Panamá) y María
 * Fernanda Mugica (contabilidad@, Panamá), cada uno en la sede de su `cids`.
 */
export const CORREOS_EN_DESARROLLO: string[] = [
  "lino@supricom.com.ve",
  "rangel.hernandez@supricom.com.ve",
  "almacen@supricom.com",
  "contabilidad@supricom.com",
  "auditoria@supricom.com.ve",
  "azampetti@supricom.com.ve",
];

export const seccionEnDesarrollo = (): boolean => CORREOS_EN_DESARROLLO.length > 0;

/**
 * Los únicos que eligen la sede del inventario (pedido del usuario,
 * 11-dic-2026: lino@ hace la inducción en las tres sedes). Todos los demás,
 * también el SuperAdmin, trabajan en la sede de su `cids`. Copia en
 * `CORREOS_INVENTARIO_ELIGEN_SEDE` de server.js (el chequeo revisa que sean
 * iguales).
 */
export const CORREOS_ELIGEN_SEDE: string[] = ["lino@supricom.com.ve"];

export function eligeSedeInventario(email: unknown): boolean {
  const correo = String(email || "").toLowerCase().trim();
  return !!correo && CORREOS_ELIGEN_SEDE.some((c) => c.toLowerCase().trim() === correo);
}

export function esDesarrolladorInventario(email: unknown): boolean {
  const correo = String(email || "").toLowerCase().trim();
  return !!correo && CORREOS_EN_DESARROLLO.some((c) => c.toLowerCase().trim() === correo);
}

/**
 * Quién entra a `/inventario-fisico` (middleware y menú): el SuperAdmin y el
 * Gerente de Operaciones de una sede del inventario. Mientras está en desarrollo, solo
 * `CORREOS_EN_DESARROLLO`. Las APIs lo vuelven a revisar
 * (lib/inventario-fisico/acceso.ts).
 */
export function puedeEntrarInventario(rol: unknown, cids: unknown, email: unknown): boolean {
  if (seccionEnDesarrollo()) return esDesarrolladorInventario(email);
  if (eligeSedeInventario(email)) return true;
  const r = String(rol || "").toLowerCase().trim();
  // El inventario es del almacén de la sede de su `cids`: sin sede, nadie
  // (tampoco el SuperAdmin) tiene un almacén que contar.
  if (!sedeInventario(cids)) return false;
  return r === "superadmin" || ROLES_ADMIN_INVENTARIO.includes(r);
}

/**
 * Un teléfono que no da señal en este tiempo sale en alerta en el monitor si
 * tiene productos tomados.
 */
export const MINUTOS_SIN_SENAL = 10;
/**
 * El bombillo de cada persona (Registro y Monitor) se apaga a los 15 s sin
 * señal y queda en el Historial (pedido del usuario, 14-dic-2026). El
 * teléfono pregunta cada 5 s: 15 s son tres preguntas seguidas sin llegar.
 */
export const SEGUNDOS_SIN_SENAL = 15;
/** Cuánto vale el QR de «Volver a entrar» de una persona. */
export const MINUTOS_REINGRESO = 15;
/**
 * Cabecera con la llave del teléfono (la recibe al escanear el QR). Es lo
 * único con que entra: los que cuentan no tienen usuario del panel.
 */
export const CABECERA_TELEFONO = "x-inventario-telefono";
/** Productos que una persona puede tener tomados a la vez. */
export const MAX_TOMADAS_POR_PERSONA = 10;
/**
 * La foto de Odoo exige este silencio en el Central: si un movimiento se hizo
 * en los 2 minutos de antes o mientras se leía, se vuelve a leer (una
 * validación larga que empezó antes del corte y terminó después no se escapa).
 */
export const SILENCIO_CORTE_SEG = 120;
/** Intentos de la foto antes de rendirse y pedir que paren los movimientos. */
export const INTENTOS_CORTE = 3;

export const ESTADOS_JORNADA = ["preparacion", "corte", "conteo", "revision", "cerrada", "cancelada"] as const;
export type EstadoJornada = (typeof ESTADOS_JORNADA)[number];

/** Estados en los que la jornada sigue abierta (una por sede a la vez). */
export const ESTADOS_ABIERTOS: readonly EstadoJornada[] = ["preparacion", "corte", "conteo", "revision"];
/**
 * Desde el corte el Central queda congelado en el panel: no se carga una
 * recepción en Odoo ni se valida un despacho (salvo jornadas de práctica o
 * con el congelamiento apagado).
 */
export const ESTADOS_CONGELAN: readonly EstadoJornada[] = ["corte", "conteo", "revision"];

export const ETIQUETA_ESTADO: Record<EstadoJornada, string> = {
  preparacion: "Preparación",
  corte: "Tomando la foto de Odoo",
  conteo: "Conteo",
  revision: "Conteo terminado",
  cerrada: "Cerrada",
  cancelada: "Cancelada",
};

export function esEstadoJornada(v: unknown): v is EstadoJornada {
  return typeof v === "string" && (ESTADOS_JORNADA as readonly string[]).includes(v);
}

export type AccionJornada = "corte" | "terminar_conteo" | "reabrir_conteo" | "cerrar" | "cancelar";

const TRANSICIONES: Record<AccionJornada, { desde: readonly EstadoJornada[]; hacia: EstadoJornada }> = {
  corte: { desde: ["preparacion"], hacia: "corte" },
  terminar_conteo: { desde: ["conteo"], hacia: "revision" },
  reabrir_conteo: { desde: ["revision"], hacia: "conteo" },
  // Real o práctica, se cierra sin productos por decidir (la API lo revisa).
  cerrar: { desde: ["revision"], hacia: "cerrada" },
  cancelar: { desde: ["preparacion", "conteo", "revision"], hacia: "cancelada" },
};

/** Estado al que lleva la acción, o null si no se puede desde ese estado. */
export function transicion(estado: EstadoJornada, accion: AccionJornada): EstadoJornada | null {
  const t = TRANSICIONES[accion];
  return t && t.desde.includes(estado) ? t.hacia : null;
}

// ─── Registro por QR, personas y grupos ──────────────────────────────────

/**
 * Cada persona escanea el QR de la jornada con su teléfono y escribe su
 * nombre. No necesita usuario del panel: el teléfono queda con su propia
 * llave (token, se guarda solo su hash). Quien dirige marca quiénes son
 * almacenistas; los demás son contadores. Al terminar el registro el panel
 * arma los grupos: uno por almacenista, con los contadores repartidos parejo.
 *
 * El almacenista guía al grupo por el galpón (no anota); los contadores
 * cuentan y anotan, cada uno en su teléfono.
 */
export const ROLES_PERSONA = ["contador", "almacenista"] as const;
export type RolPersona = (typeof ROLES_PERSONA)[number];

export const ETIQUETA_ROL: Record<RolPersona, string> = { contador: "Contador", almacenista: "Almacenista" };

export function esRolPersona(v: unknown): v is RolPersona {
  return typeof v === "string" && (ROLES_PERSONA as readonly string[]).includes(v);
}

/** Tope de personas por jornada (si el QR se reenvía, no se llena la tabla). */
export const MAX_PERSONAS = 200;
/** Tope de grupos. */
export const MAX_GRUPOS = 50;

/** Llave del QR: la que va en el enlace. Letras, números, guion y guion bajo. */
export function tokenRegistroValido(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(v);
}

/** Llave del teléfono: 64 caracteres hexadecimales. */
export function tokenTelefonoValido(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
}

export type PersonaRegistro = {
  id: number;
  nombre: string | null;
  rol: RolPersona;
  grupo_id: number | null;
  /** false = la sacaron. */
  activa: boolean;
};

export type RevisionRegistro = {
  /** No dejan armar los grupos. */
  errores: string[];
  /** Dejan, pero quien arma tiene que confirmar que los vio. */
  avisos: string[];
  registradas: number;
  sinNombre: number;
  almacenistas: number;
  contadores: number;
};

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** Nombre para comparar repetidos: sin acentos, mayúsculas ni espacios de más. */
const normalizarNombre = (v: unknown) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/**
 * Lo que falta para terminar el registro y armar `numGrupos` grupos. Cada
 * grupo lleva un almacenista y al menos un contador. `esperadas` es cuántas
 * personas dijo quien dirige que vendrían (opcional): no frena, avisa.
 */
export function revisarRegistro(
  personas: PersonaRegistro[],
  numGrupos: unknown,
  esperadas: number | null,
): RevisionRegistro {
  const activas = personas.filter((p) => p.activa);
  const conNombre = activas.filter((p) => !!p.nombre);
  const sinNombre = activas.length - conNombre.length;
  const almacenistas = conNombre.filter((p) => p.rol === "almacenista").length;
  const contadores = conNombre.length - almacenistas;
  const errores: string[] = [];
  const avisos: string[] = [];
  const g = Number(numGrupos);

  if (!Number.isInteger(g) || g < 1) errores.push("Escribe cuántos grupos quieres");
  else if (g > MAX_GRUPOS) errores.push(`Son demasiados grupos (máximo ${MAX_GRUPOS})`);
  if (sinNombre > 0) {
    errores.push(
      `${plural(sinNombre, "persona escaneó", "personas escanearon")} el QR y todavía no ${sinNombre === 1 ? "pone" : "ponen"} su nombre. Espéralas o sácalas de la lista.`,
    );
  }
  if (Number.isInteger(g) && g >= 1) {
    if (almacenistas !== g) {
      errores.push(
        almacenistas < g
          ? `Pediste ${plural(g, "grupo", "grupos")} y hay ${plural(almacenistas, "almacenista marcado", "almacenistas marcados")}: falta${g - almacenistas === 1 ? "" : "n"} ${g - almacenistas}. Cada grupo lleva uno.`
          : `Pediste ${plural(g, "grupo", "grupos")} y hay ${plural(almacenistas, "almacenista marcado", "almacenistas marcados")}: sobra${almacenistas - g === 1 ? "" : "n"} ${almacenistas - g}. Cada grupo lleva solo uno.`,
      );
    }
    if (contadores < g) {
      errores.push(`Cada grupo necesita al menos un contador: hay ${plural(contadores, "contador", "contadores")} para ${plural(g, "grupo", "grupos")}.`);
    }
  }
  const vistos = new Map<string, number>();
  for (const p of conNombre) {
    const k = normalizarNombre(p.nombre);
    vistos.set(k, (vistos.get(k) || 0) + 1);
  }
  const repetidos = conNombre
    .filter((p, i, l) => (vistos.get(normalizarNombre(p.nombre)) || 0) > 1 && l.findIndex((x) => normalizarNombre(x.nombre) === normalizarNombre(p.nombre)) === i)
    .map((p) => String(p.nombre));
  if (repetidos.length) {
    avisos.push(`Hay nombres repetidos (${repetidos.join(", ")}): puede ser alguien que escaneó dos veces. Saca el que sobra.`);
  }
  if (esperadas !== null && esperadas > 0) {
    if (conNombre.length < esperadas) {
      avisos.push(`Esperabas ${esperadas} personas y hay ${conNombre.length} con su nombre: falta${esperadas - conNombre.length === 1 ? "" : "n"} ${esperadas - conNombre.length}.`);
    } else if (conNombre.length > esperadas) {
      avisos.push(`Esperabas ${esperadas} personas y hay ${conNombre.length}: revisa que no entró nadie de más.`);
    }
  }
  return { errores, avisos, registradas: conNombre.length, sinNombre, almacenistas, contadores };
}

/**
 * Arma los grupos: el almacenista i va al grupo i (por orden de registro) y
 * los contadores se reparten en `ordenContadores` (el panel lo baraja al
 * azar) uno a cada grupo, en ronda. Así los grupos quedan parejos: a lo
 * sumo uno de diferencia. Devuelve, por persona, el índice de su grupo
 * (0 … numGrupos-1). Solo personas activas y con nombre.
 */
export function armarGrupos(personas: PersonaRegistro[], numGrupos: number, ordenContadores: number[]): Map<number, number> {
  const listas = personas.filter((p) => p.activa && !!p.nombre);
  const almacenistas = listas.filter((p) => p.rol === "almacenista").sort((a, b) => a.id - b.id);
  const contadores = new Map(listas.filter((p) => p.rol === "contador").map((p) => [p.id, p]));
  const asignacion = new Map<number, number>();
  almacenistas.forEach((p, i) => asignacion.set(p.id, i % numGrupos));
  // El orden barajado manda; los que no vengan en él van al final por id.
  const orden = [...new Set(ordenContadores.filter((id) => contadores.has(id)))];
  for (const id of [...contadores.keys()].sort((a, b) => a - b)) if (!orden.includes(id)) orden.push(id);
  orden.forEach((id, i) => asignacion.set(id, i % numGrupos));
  return asignacion;
}

// ─── Reparto de productos por marca ──────────────────────────────────────

/**
 * El galpón no tiene ubicaciones por rack en Odoo (todo está en
 * CENT1/Existencia), así que cada grupo cuenta una lista de productos, y la
 * lista se arma por marca: lo de una marca suele estar junto. Si una marca
 * pesa más que lo que le toca a un grupo, se parte por categoría, y si una
 * categoría todavía pesa más, en partes por código.
 *
 * El trabajo de un producto (`pesoProducto`) crece con las unidades, pero
 * no en proporción (se cuentan por cajas): 1 unidad pesa 2; 15, 5; 255, 9;
 * 2.000, ~12.
 */
export function pesoProducto(cantidad: number): number {
  const c = Number.isFinite(cantidad) ? Math.max(0, cantidad) : 0;
  return Math.round((1 + Math.log2(1 + c)) * 1000) / 1000;
}

export type ProductoReparto = {
  product_id: number;
  codigo: string;
  marca: string;
  categoria: string;
  peso: number;
};

export type BloqueReparto = { nombre: string; productos: ProductoReparto[]; peso: number };

export const SIN_MARCA = "Sin marca";

/** "All / Saleable / Accesorios / Mouse" → "Mouse". */
export function categoriaCorta(v: string): string {
  const partes = String(v || "")
    .split("/")
    .map((x) => x.trim())
    .filter(Boolean);
  return partes[partes.length - 1] || "Sin categoría";
}

const sumaPeso = (l: ProductoReparto[]) => Math.round(l.reduce((s, p) => s + p.peso, 0) * 1000) / 1000;
const porCodigo = (a: ProductoReparto, b: ProductoReparto) =>
  a.codigo.localeCompare(b.codigo, "es", { numeric: true, sensitivity: "base" }) || a.product_id - b.product_id;

/** Los bloques que se reparten (marca, o marca · categoría, o partes). */
export function bloquesDeReparto(productos: ProductoReparto[], numGrupos: number): BloqueReparto[] {
  const total = sumaPeso(productos);
  const meta = numGrupos > 0 ? total / numGrupos : total;
  const porMarca = new Map<string, ProductoReparto[]>();
  for (const p of productos) {
    const m = p.marca.trim() || SIN_MARCA;
    if (!porMarca.has(m)) porMarca.set(m, []);
    porMarca.get(m)!.push(p);
  }
  const bloques: BloqueReparto[] = [];
  for (const [marca, lista] of porMarca) {
    const peso = sumaPeso(lista);
    if (numGrupos <= 1 || peso <= meta) {
      bloques.push({ nombre: marca, productos: [...lista].sort(porCodigo), peso });
      continue;
    }
    const porCategoria = new Map<string, ProductoReparto[]>();
    for (const p of lista) {
      const c = categoriaCorta(p.categoria);
      if (!porCategoria.has(c)) porCategoria.set(c, []);
      porCategoria.get(c)!.push(p);
    }
    for (const [categoria, sub] of porCategoria) {
      const nombre = `${marca} · ${categoria}`;
      const pesoSub = sumaPeso(sub);
      if (pesoSub <= meta) {
        bloques.push({ nombre, productos: [...sub].sort(porCodigo), peso: pesoSub });
        continue;
      }
      // Partes seguidas por código, cada una sin pasar de lo que le toca a un grupo.
      const ordenados = [...sub].sort(porCodigo);
      const partes: ProductoReparto[][] = [];
      let actual: ProductoReparto[] = [];
      let pesoActual = 0;
      for (const p of ordenados) {
        if (actual.length && pesoActual + p.peso > meta) {
          partes.push(actual);
          actual = [];
          pesoActual = 0;
        }
        actual.push(p);
        pesoActual += p.peso;
      }
      if (actual.length) partes.push(actual);
      partes.forEach((parte, i) =>
        bloques.push({ nombre: partes.length > 1 ? `${nombre} (parte ${i + 1})` : nombre, productos: parte, peso: sumaPeso(parte) }),
      );
    }
  }
  return bloques;
}

export type CargaGrupo = { grupo_id: number; peso: number; productos: number; bloques: string[] };

/**
 * Reparte los bloques entre los grupos: del más pesado al más liviano, cada
 * uno al grupo que lleva menos trabajo (empate: el primero). Siempre da lo
 * mismo con los mismos datos.
 */
export function repartirProductos(
  productos: ProductoReparto[],
  grupoIds: number[],
): { asignacion: Map<number, { grupo_id: number; bloque: string }>; cargas: CargaGrupo[] } {
  const asignacion = new Map<number, { grupo_id: number; bloque: string }>();
  const cargas: CargaGrupo[] = grupoIds.map((id) => ({ grupo_id: id, peso: 0, productos: 0, bloques: [] }));
  if (!grupoIds.length) return { asignacion, cargas };
  const bloques = bloquesDeReparto(productos, grupoIds.length).sort(
    (a, b) => b.peso - a.peso || a.nombre.localeCompare(b.nombre, "es"),
  );
  for (const b of bloques) {
    let elegido = cargas[0];
    for (const c of cargas) if (c.peso < elegido.peso - 1e-9) elegido = c;
    elegido.peso = Math.round((elegido.peso + b.peso) * 1000) / 1000;
    elegido.productos += b.productos.length;
    elegido.bloques.push(b.nombre);
    for (const p of b.productos) asignacion.set(p.product_id, { grupo_id: elegido.grupo_id, bloque: b.nombre });
  }
  return { asignacion, cargas };
}

// ─── Tareas: cada producto que cuenta un grupo ───────────────────────────

/**
 * Una tarea = un producto que cuenta un grupo. `conteo` es el primero;
 * `reconteo`, el de otro grupo cuando el primero no cuadró con Odoo.
 *   pendiente ─(un contador la toma)─► tomada ─(«Listo»)─► lista
 * Mientras está tomada solo anota quien la tomó: dos personas no cuentan el
 * mismo producto. Quien dirige la puede liberar o reabrir, con motivo.
 */
export const TIPOS_TAREA = ["conteo", "reconteo"] as const;
export type TipoTarea = (typeof TIPOS_TAREA)[number];
export const ESTADOS_TAREA = ["pendiente", "tomada", "lista"] as const;
export type EstadoTarea = (typeof ESTADOS_TAREA)[number];

export const ETIQUETA_TAREA: Record<EstadoTarea, string> = {
  pendiente: "Pendiente",
  tomada: "Contando",
  lista: "Lista",
};

export function esEstadoTarea(v: unknown): v is EstadoTarea {
  return typeof v === "string" && (ESTADOS_TAREA as readonly string[]).includes(v);
}

/** Bloque de lo que un contador encontró y no estaba en ninguna lista. */
export const BLOQUE_ENCONTRADOS = "Encontrados (no estaban en ninguna lista)";

/**
 * Error al tomar una tarea, o null si se puede. Toma un contador activo del
 * mismo grupo; un reconteo no lo toma quien hizo el primer conteo de ese
 * producto (en un inventario de un solo grupo pasa a otra persona).
 */
export function errorTomar(
  tarea: { estado: EstadoTarea; grupo_id: number; tipo: TipoTarea; persona_id: number | null },
  persona: { id: number; rol: RolPersona; grupo_id: number | null; activa: boolean },
  contoPrimero: number | null,
): string | null {
  if (!persona.activa) return "Te sacaron de este inventario: habla con quien lo dirige";
  if (persona.rol !== "contador") return "El almacenista guía al grupo; anotan los contadores";
  if (persona.grupo_id !== tarea.grupo_id) return "Ese producto no es de tu grupo";
  if (tarea.estado === "lista") return "Ese producto ya está listo";
  if (tarea.estado === "tomada") return tarea.persona_id === persona.id ? null : "Ese producto ya lo está contando otra persona";
  if (tarea.tipo === "reconteo" && contoPrimero !== null && contoPrimero === persona.id) {
    return "Este reconteo lo tiene que hacer otra persona (tú contaste este producto la primera vez)";
  }
  return null;
}

/**
 * A qué grupo va un reconteo: a otro grupo, el que tiene menos trabajo
 * pendiente (empate: el primero de la lista). Con un solo grupo, a ese
 * mismo (y lo cuenta otra persona, ver `errorTomar`).
 */
export function grupoParaReconteo(grupoOrigen: number, cargas: Array<{ grupo_id: number; pendiente: number }>): number {
  let elegido: { grupo_id: number; pendiente: number } | null = null;
  for (const c of cargas) {
    if (c.grupo_id === grupoOrigen) continue;
    if (!elegido || c.pendiente < elegido.pendiente - 1e-9) elegido = c;
  }
  return elegido ? elegido.grupo_id : grupoOrigen;
}

// ─── Resultado de cada producto ──────────────────────────────────────────

/**
 * Cualquier diferencia con la foto de Odoo, aunque sea de 1 unidad, manda el
 * producto a reconteo (decidido dic-2026). Con el reconteo hay tres números:
 *   - reconteo = primer conteo → «Confirmado»: queda lo contado (Odoo estaba mal).
 *   - reconteo = Odoo          → «Corregido»: queda Odoo (el primer conteo estaba mal).
 *   - los tres distintos       → «Por decidir»: lo decide quien dirige (puede ir a verlo).
 * Un solo reconteo: nunca un tercero.
 */
export const ESTADOS_PRODUCTO = [
  "pendiente",
  "contando",
  "cuadra",
  "en_reconteo",
  "confirmado",
  "corregido",
  "decidir",
  "decidido",
  "sin_codigo",
] as const;
export type EstadoProducto = (typeof ESTADOS_PRODUCTO)[number];

export const ETIQUETA_PRODUCTO: Record<EstadoProducto, string> = {
  pendiente: "Sin contar",
  contando: "Contando",
  cuadra: "Cuadra",
  en_reconteo: "En reconteo",
  confirmado: "Confirmado (diferencia)",
  corregido: "Corregido en el reconteo",
  decidir: "Por decidir",
  decidido: "Decidido",
  sin_codigo: "Sin código (para revisar)",
};

/**
 * Mientras un producto no se terminó de contar, quien dirige no ve la cantidad
 * de Odoo (puede estar en el galpón al lado de quien cuenta). Desde que el
 * grupo dice «Listo» sí la ve, también si se está recontando: dic-2026, quien
 * dirige pidió comparar en cada grupo lo contado con Odoo. El reconteo sigue a
 * ciegas en los teléfonos.
 */
export const ESTADOS_SIN_ODOO: readonly EstadoProducto[] = ["pendiente", "contando"];

const igual = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** ¿Hay que recontar? Cualquier diferencia con Odoo. */
export function necesitaReconteo(odoo: number, conteo: number): boolean {
  return !igual(odoo, conteo);
}

export function resolverProducto(d: {
  odoo: number;
  conteo: number | null;
  conteoEstado: EstadoTarea;
  reconteo: number | null;
  decision: number | null;
}): { estado: EstadoProducto; resultado: number | null; diferencia: number | null } {
  if (d.conteo === null) {
    return { estado: d.conteoEstado === "tomada" ? "contando" : "pendiente", resultado: null, diferencia: null };
  }
  if (!necesitaReconteo(d.odoo, d.conteo)) return { estado: "cuadra", resultado: d.odoo, diferencia: 0 };
  if (d.reconteo === null) return { estado: "en_reconteo", resultado: null, diferencia: null };
  if (igual(d.reconteo, d.conteo)) return { estado: "confirmado", resultado: d.conteo, diferencia: d.conteo - d.odoo };
  if (igual(d.reconteo, d.odoo)) return { estado: "corregido", resultado: d.odoo, diferencia: 0 };
  if (d.decision !== null) return { estado: "decidido", resultado: d.decision, diferencia: d.decision - d.odoo };
  return { estado: "decidir", resultado: null, diferencia: null };
}

/**
 * Detalle de un grupo para quien dirige: lo que contó (o recontó) el grupo
 * contra Odoo, producto por producto. Solo compara lo que el grupo ya dio por
 * «Listo»; mientras cuenta se ve lo que lleva, sin Odoo.
 */
export type Comparacion = "sin_contar" | "contando" | "coincide" | "no_coincide" | "sin_odoo";

export const ETIQUETA_COMPARACION: Record<Comparacion, string> = {
  sin_contar: "Sin contar",
  contando: "Contando",
  coincide: "Coincide con Odoo",
  no_coincide: "No coincide",
  sin_odoo: "No está en Odoo",
};

export function comparacion(d: {
  product_id: number | null;
  contado: number | null;
  estado: EstadoTarea | null;
  odoo: number | null;
}): Comparacion {
  if (d.contado === null) return d.estado === "tomada" ? "contando" : "sin_contar";
  if (d.product_id === null || d.odoo === null) return "sin_odoo";
  return igual(d.contado, d.odoo) ? "coincide" : "no_coincide";
}

export type ResumenComparacion = Record<Comparacion, number> & {
  total: number;
  /** Unidades de lo ya contado que se puede comparar, y lo que dice Odoo de eso mismo. */
  unidades_contadas: number;
  unidades_odoo: number;
};

export function resumenComparacion(
  filas: Array<{ product_id: number | null; contado: number | null; estado: EstadoTarea | null; odoo: number | null }>,
): ResumenComparacion {
  const r: ResumenComparacion = {
    total: filas.length,
    sin_contar: 0,
    contando: 0,
    coincide: 0,
    no_coincide: 0,
    sin_odoo: 0,
    unidades_contadas: 0,
    unidades_odoo: 0,
  };
  for (const f of filas) {
    const c = comparacion(f);
    r[c]++;
    if (c === "coincide" || c === "no_coincide") {
      r.unidades_contadas += f.contado ?? 0;
      r.unidades_odoo += f.odoo ?? 0;
    }
  }
  return r;
}

/** Lo que decide quien dirige: un entero ≥ 0 (puede ser 0: no hay). */
export function errorDecision(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return "Escribe la cantidad que queda";
  const n = Number(String(v).replace(",", "."));
  if (!Number.isFinite(n) || !Number.isInteger(n)) return "La cantidad va en números enteros";
  if (n < 0) return "La cantidad no puede ser negativa";
  if (n > MAX_CANTIDAD) return "La cantidad es demasiado grande";
  return null;
}

/**
 * Al decir «Listo» el teléfono manda los uuid de todo lo que creó y anuló en
 * ese producto; si al servidor le falta alguno (quedó en la cola, se perdió
 * una respuesta) no se cierra hasta reenviarlo. `sobran` son entradas que el
 * teléfono ya no tiene en su registro (se borró el navegador).
 */
export type FaltantesCierre = { faltanCrear: string[]; faltanAnular: string[]; sobran: string[] };

export function revisarCierre(
  telefono: { creadas: string[]; anuladas: string[] },
  servidor: { creadas: string[]; anuladas: string[] },
): FaltantesCierre {
  const enServidor = new Set(servidor.creadas);
  const anuladasServidor = new Set(servidor.anuladas);
  const enTelefono = new Set(telefono.creadas);
  return {
    faltanCrear: [...enTelefono].filter((u) => !enServidor.has(u)),
    faltanAnular: [...new Set(telefono.anuladas)].filter((u) => !anuladasServidor.has(u)),
    sobran: [...enServidor].filter((u) => !enTelefono.has(u)),
  };
}

/**
 * Cuadra si al servidor no le falta nada del teléfono. Lo que sobra (el
 * teléfono perdió su registro) se acepta: está en el servidor y se ve.
 */
export function cuadraCierre(f: FaltantesCierre): boolean {
  return f.faltanCrear.length === 0 && f.faltanAnular.length === 0;
}

export type ProgresoTareas = { total: number; listas: number; tomadas: number; pendientes: number };

export function progresoTareas(tareas: Array<{ estado: EstadoTarea }>): ProgresoTareas {
  return {
    total: tareas.length,
    listas: tareas.filter((t) => t.estado === "lista").length,
    tomadas: tareas.filter((t) => t.estado === "tomada").length,
    pendientes: tareas.filter((t) => t.estado === "pendiente").length,
  };
}

// ─── Cantidades ──────────────────────────────────────────────────────────

/** Tope de una sola entrada: más que eso es un error de dedo. */
export const MAX_CANTIDAD = 1_000_000;
/** A partir de aquí el teléfono pide confirmar la cantidad (no dice nada de Odoo). */
export const CONFIRMAR_DESDE = 500;
/** Productos con serial: suelen ser equipos, una entrada grande es rara. */
export const CONFIRMAR_DESDE_SERIAL = 50;

/**
 * Cantidad de una entrada: entero mayor que 0. Todo lo del Central está en
 * "Unidades" en Odoo (en el papel bond, una unidad es un bulto), así que no
 * se aceptan decimales.
 */
export function errorCantidad(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return "Escribe la cantidad";
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  if (!Number.isFinite(n)) return "La cantidad no es un número";
  if (!Number.isInteger(n)) return "La cantidad va sin decimales";
  if (n <= 0) return "La cantidad tiene que ser mayor que 0";
  if (n > MAX_CANTIDAD) return `La cantidad no puede pasar de ${MAX_CANTIDAD.toLocaleString("es-VE")}`;
  return null;
}

export function aCantidad(v: unknown): number | null {
  return errorCantidad(v) ? null : Number(String(v).replace(",", "."));
}

/** Entero ≥ 0 o null si viene vacío; "invalido" si no es eso. */
function enteroOpcional(v: unknown): number | null | "invalido" {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= MAX_CANTIDAD ? n : "invalido";
}

/**
 * Ayuda para contar cajas cerradas: cajas × unidades por caja + sueltas.
 * Devuelve el total o un error. Hace falta al menos una caja completa con su
 * contenido, o unidades sueltas.
 */
export function totalCajas(
  cajas: unknown,
  porCaja: unknown,
  sueltas: unknown,
): { total: number } | { error: string } {
  const c = enteroOpcional(cajas);
  const p = enteroOpcional(porCaja);
  const s = enteroOpcional(sueltas);
  if (c === "invalido" || p === "invalido" || s === "invalido") {
    return { error: "Cajas, unidades por caja y sueltas van en números enteros" };
  }
  if ((c ?? 0) > 0 && !(p && p > 0)) return { error: "Falta cuántas unidades trae cada caja" };
  const total = (c ?? 0) * (p ?? 0) + (s ?? 0);
  if (total <= 0) return { error: "No hay nada que sumar" };
  if (total > MAX_CANTIDAD) return { error: "La cantidad es demasiado grande" };
  return { total };
}

export function pideConfirmar(cantidad: number, seguimiento: string | null | undefined): boolean {
  return cantidad >= (seguimiento === "serial" ? CONFIRMAR_DESDE_SERIAL : CONFIRMAR_DESDE);
}

// ─── Textos ──────────────────────────────────────────────────────────────

/** Texto libre recortado; null si queda vacío. */
export function texto(v: unknown, max: number): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
}

export function errorMotivo(v: unknown): string | null {
  const s = texto(v, 500);
  return s && s.length >= 3 ? null : "Escribe el motivo";
}

/** Producto que no aparece en la lista: hace falta decir qué es. */
export function errorDescripcion(v: unknown): string | null {
  const s = texto(v, 300);
  return s && s.length >= 3 ? null : "Describe el producto (marca, modelo, lo que diga la caja)";
}

/** Quien usa el teléfono: va en cada entrada para saber quién contó qué. */
export function errorPersona(v: unknown): string | null {
  const s = texto(v, 80);
  return s && s.length >= 2 ? null : "Escribe tu nombre";
}

/**
 * Serial para comparar: sin espacios ni guiones y en mayúsculas. En Odoo hay
 * seriales con espacios al final ("250442530076    ") y con guiones, y el
 * contador escribe lo que ve en la etiqueta.
 */
export function normalizarSerial(v: unknown): string {
  return String(v ?? "")
    .toUpperCase()
    .replace(/[\s-]+/g, "");
}

/** UUID v4 en minúsculas (el que genera cada teléfono por entrada). */
export function uuidValido(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
}

// ─── Fechas ──────────────────────────────────────────────────────────────

/** Fecha y hora UTC en el formato de Odoo, al segundo: "2026-12-07 14:05:09". */
export function aFechaOdoo(d: Date): string {
  return d.toISOString().slice(0, 19).replace("T", " ");
}

/** "2026-12-07 14:05:09" (UTC, de Odoo o de MySQL) → ISO con Z. */
export function utcAIso(v: string | null | undefined): string | null {
  if (!v) return null;
  const s = String(v).trim().replace(" ", "T");
  return /Z$|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`;
}

// ─── Catálogo y búsqueda en el teléfono ─────────────────────────────────

export type Seguimiento = "serial" | "lot" | "none";

/**
 * Producto del catálogo de la jornada (lo que baja el teléfono). Nombres
 * cortos para que pese poco: ~4.000 productos.
 * c = código, n = nombre, b = código de barras, t = seguimiento,
 * a = activo (false = archivado en Odoo), u = cómo se cuenta (nota del
 * supervisor, ej. "1 = un bulto de 10 resmas"), m = marca, g = número del
 * grupo que lo cuenta (0 = no está en ninguna lista).
 */
export type ProductoCatalogo = {
  id: number;
  c: string;
  n: string;
  b: string;
  t: Seguimiento;
  a: boolean;
  u: string;
  m: string;
  g: number;
};

/** Minúsculas, sin acentos, un solo espacio. */
export function normalizarTexto(v: unknown): string {
  return String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Código para comparar: mayúsculas, sin espacios, guiones, puntos ni barras. */
export function claveCodigo(v: unknown): string {
  return String(v ?? "")
    .toUpperCase()
    .replace(/[\s\-./_]+/g, "");
}

export type ProductoIndexado = ProductoCatalogo & { _texto: string; _codigo: string; _barras: string };

export function indexarCatalogo(catalogo: ProductoCatalogo[]): ProductoIndexado[] {
  return catalogo.map((p) => ({
    ...p,
    _texto: normalizarTexto(`${p.c} ${p.n} ${p.m}`),
    _codigo: claveCodigo(p.c),
    _barras: claveCodigo(p.b),
  }));
}

/**
 * Busca por código, código de barras o palabras del nombre (en cualquier
 * orden). Primero el código exacto, después los que empiezan con lo escrito,
 * después los que lo contienen, y al final por nombre.
 */
export function buscarProductos(indice: ProductoIndexado[], consulta: string, limite = 30): ProductoIndexado[] {
  const q = normalizarTexto(consulta);
  const qc = claveCodigo(consulta);
  if (!q) return [];
  const palabras = q.split(" ").filter(Boolean);
  const puntuados: Array<{ p: ProductoIndexado; puntos: number }> = [];
  for (const p of indice) {
    let puntos = -1;
    if (qc && (p._codigo === qc || (p._barras && p._barras === qc))) puntos = 0;
    else if (qc.length >= 2 && p._codigo.startsWith(qc)) puntos = 1;
    else if (qc.length >= 3 && p._codigo.includes(qc)) puntos = 2;
    else if (palabras.every((w) => p._texto.includes(w))) puntos = 3;
    if (puntos >= 0) puntuados.push({ p, puntos });
  }
  puntuados.sort(
    (a, b) =>
      a.puntos - b.puntos ||
      Number(b.p.a) - Number(a.p.a) ||
      a.p._codigo.localeCompare(b.p._codigo) ||
      a.p.id - b.p.id,
  );
  return puntuados.slice(0, limite).map((x) => x.p);
}

// ─── Chequeo previo ──────────────────────────────────────────────────────

/**
 * `bloquea` no deja hacer el corte; `aviso` deja, pero quien corta tiene que
 * confirmar que lo revisó; `info` y `ok` solo informan.
 */
export type NivelChequeo = "ok" | "info" | "aviso" | "bloquea";

export type ItemChequeo = {
  id: string;
  titulo: string;
  nivel: NivelChequeo;
  detalle: string;
  lista?: string[];
};

export function resumenChequeo(items: ItemChequeo[]): { bloqueos: number; avisos: number; puedeCortar: boolean } {
  const bloqueos = items.filter((i) => i.nivel === "bloquea").length;
  const avisos = items.filter((i) => i.nivel === "aviso").length;
  return { bloqueos, avisos, puedeCortar: bloqueos === 0 };
}

/**
 * En una jornada de práctica no se congela ni se aplica nada: lo que en una
 * real bloquea, ahí solo avisa.
 */
export function nivelSegunJornada(nivel: NivelChequeo, esPrueba: boolean): NivelChequeo {
  return esPrueba && nivel === "bloquea" ? "aviso" : nivel;
}

// ─── Entradas del conteo ─────────────────────────────────────────────────

/**
 * Una entrada = "conté N de este producto" dentro de la tarea que tomó el
 * contador. Se guarda sin sumar ni pisar: varias entradas de la misma tarea
 * se suman (cajas en dos racks, por ejemplo). Corregir es anular la entrada
 * (con motivo) y cargar otra.
 */
export type EntradaNueva = {
  uuid: string;
  /** null = el producto no estaba en la lista: va `descripcion`. */
  product_id: number | null;
  descripcion: string | null;
  cantidad: number;
  /** Se contó, pero está golpeado/mojado/abierto: después se pasa a Mal Estado. */
  danado: boolean;
  nota: string | null;
  /** Si usó la ayuda de cajas: cómo llegó al total. */
  cajas: number | null;
  por_caja: number | null;
  sueltas: number | null;
  /** Hora del teléfono al guardarla (ISO). */
  contado_at: string | null;
};

const MAX_DESFASE_RELOJ_MS = 24 * 3600 * 1000;

function enteroONulo(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= MAX_CANTIDAD ? n : null;
}

/**
 * Valida lo que manda el teléfono. `ahora` es la hora del servidor: una hora
 * del teléfono a más de un día de distancia se descarta (reloj mal puesto),
 * no la entrada.
 */
export function validarEntrada(v: any, ahora: Date): { entrada: EntradaNueva } | { error: string } {
  if (!v || typeof v !== "object") return { error: "Entrada vacía" };
  if (!uuidValido(v.uuid)) return { error: "La entrada no trae un identificador válido" };

  const pid = v.product_id === null || v.product_id === undefined || v.product_id === "" ? null : Number(v.product_id);
  if (pid !== null && !(Number.isInteger(pid) && pid > 0)) return { error: "Producto inválido" };
  const descripcion = pid === null ? texto(v.descripcion, 300) : null;
  if (pid === null) {
    const e = errorDescripcion(v.descripcion);
    if (e) return { error: e };
  }

  const eCant = errorCantidad(v.cantidad);
  if (eCant) return { error: eCant };
  const cantidad = Number(String(v.cantidad).replace(",", "."));

  const cajas = enteroONulo(v.cajas);
  const porCaja = enteroONulo(v.por_caja);
  const sueltas = enteroONulo(v.sueltas);
  if (cajas !== null || porCaja !== null || sueltas !== null) {
    const r = totalCajas(cajas, porCaja, sueltas);
    if ("error" in r) return { error: r.error };
    if (r.total !== cantidad) return { error: "Las cajas no suman la cantidad" };
  }

  let contado: string | null = null;
  if (typeof v.contado_at === "string" && v.contado_at) {
    const d = new Date(v.contado_at);
    if (!Number.isNaN(d.getTime()) && Math.abs(d.getTime() - ahora.getTime()) <= MAX_DESFASE_RELOJ_MS) {
      contado = d.toISOString();
    }
  }

  return {
    entrada: {
      uuid: v.uuid,
      product_id: pid,
      descripcion,
      cantidad,
      danado: v.danado === true,
      nota: texto(v.nota, 300),
      cajas,
      por_caja: porCaja,
      sueltas,
      contado_at: contado,
    },
  };
}

/** Clave para sumar: el producto, o la descripción si no estaba en la lista. */
export function claveEntrada(e: { product_id: number | null; descripcion: string | null }): string {
  return e.product_id ? `p${e.product_id}` : `d:${normalizarTexto(e.descripcion)}`;
}

export type TotalProducto = {
  clave: string;
  product_id: number | null;
  descripcion: string | null;
  cantidad: number;
  /** De esa cantidad, cuántas se marcaron en mal estado. */
  danadas: number;
  entradas: number;
};

/** Suma las entradas vigentes (las anuladas no cuentan) por producto. */
export function totalesPorProducto(
  entradas: Array<{
    product_id: number | null;
    descripcion: string | null;
    cantidad: number;
    danado: boolean;
    anulada: boolean;
  }>,
): TotalProducto[] {
  const mapa = new Map<string, TotalProducto>();
  for (const e of entradas) {
    if (e.anulada) continue;
    const clave = claveEntrada(e);
    const t =
      mapa.get(clave) ??
      { clave, product_id: e.product_id, descripcion: e.descripcion, cantidad: 0, danadas: 0, entradas: 0 };
    t.cantidad += e.cantidad;
    if (e.danado) t.danadas += e.cantidad;
    t.entradas += 1;
    mapa.set(clave, t);
  }
  return [...mapa.values()];
}

/** El teléfono no da señal hace más de `segundos` (por defecto, el bombillo: 15 s). */
export function sinSenal(vistoIso: string | null, ahora: Date, segundos: number = SEGUNDOS_SIN_SENAL): boolean {
  if (!vistoIso) return true;
  const t = new Date(vistoIso).getTime();
  return Number.isNaN(t) || ahora.getTime() - t > segundos * 1000;
}

/** «42 s», «3 min 5 s», «1 h 12 min». */
export function textoDuracion(segundos: number): string {
  const s = Math.max(0, Math.round(segundos));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

// ─── Chat con quien dirige ───────────────────────────────────────────────

/**
 * Cada grupo tiene su chat con quien dirige el inventario: lo escriben y lo
 * leen todos los del grupo (contadores y almacenista) y quien dirige, desde la
 * pestaña Chat. Cada mensaje sale con el nombre de quien lo mandó. Quien
 * todavía no tiene grupo escribe en «Sin grupo» (sala 0), que leen todos los
 * que están sin grupo. La sala es el número del grupo, no su id: al deshacer y
 * volver a armar los grupos los mensajes no se pierden.
 */
export const MAX_TEXTO_CHAT = 500;

/** Atajos del teléfono para no escribir lo de siempre. */
export const FRASES_CHAT = ["Necesito ayuda", "No encuentro un producto", "Hay algo dañado", "Ya terminé mi lista"] as const;

/** Sin espacios de más ni más de una línea en blanco seguida; respeta los saltos de línea. */
export function limpiarTextoChat(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v)
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function errorTextoChat(v: unknown): string | null {
  const s = limpiarTextoChat(v);
  if (!s) return "Escribe el mensaje";
  if (s.length > MAX_TEXTO_CHAT) return `Máximo ${MAX_TEXTO_CHAT} caracteres (llevas ${s.length})`;
  return null;
}

export const tituloSala = (sala: number) => (sala > 0 ? `Grupo ${sala}` : "Sin grupo");

/** Quién lee: quien dirige (todos los supervisores comparten lo leído) o un teléfono. */
export const lectorPanel = "panel";
export const lectorTelefono = (personaId: number) => `p${personaId}`;

/** Lo que el teléfono muestra como autor de lo que escribe quien dirige: solo el nombre, sin el correo. */
export function nombreResponsable(por: string | null | undefined): string {
  const s = String(por ?? "").replace(/\s*\([^)]*@[^)]*\)\s*$/, "").trim();
  return s || "Responsable del inventario";
}

// ─── Resultado final ─────────────────────────────────────────────────────
//
// Decidido el 8-dic-2026: el resultado no se pasa a Odoo. Al terminar, el
// resumen y el inventario final se ven en el panel (pestaña «Resultado») y se
// bajan en Excel. Todo se compara contra la foto de Odoo del corte.

/** Ya tiene cantidad final (contra Odoo). Los «sin código» se cuentan aparte. */
export const ESTADOS_RESUELTOS: readonly EstadoProducto[] = ["cuadra", "confirmado", "corregido", "decidido"];

export type FilaParaResumen = {
  estado: EstadoProducto;
  /** Foto de Odoo del corte (null mientras no se ve o si no está en Odoo). */
  odoo: number | null;
  resultado: number | null;
  /** Costo de Odoo al corte (null = sin costo o quien mira no ve costos). */
  costo: number | null;
  danadas: number;
  encontrada: boolean;
};

export type LadoDiferencia = { productos: number; unidades: number; valor: number };

export type ResumenResultado = {
  productos: number;
  resueltos: number;
  /** Sin contar, contando o en reconteo. */
  pendientes: number;
  por_decidir: number;
  sin_codigo: number;
  unidades_sin_codigo: number;
  /** Resueltos cuya cantidad final es la de Odoo. */
  cuadran: number;
  con_diferencia: number;
  /** % de los resueltos que cuadran (null si no hay ninguno resuelto). */
  exactitud: number | null;
  sobrantes: LadoDiferencia;
  /** Unidades y valor en positivo. */
  faltantes: LadoDiferencia;
  unidades_odoo: number;
  unidades_final: number;
  valor_odoo: number;
  valor_final: number;
  /** Resueltos sin costo: no suman en los valores. */
  sin_costo: number;
  danadas: number;
  encontrados: number;
};

const redondear = (n: number) => Math.round(n * 10_000) / 10_000;
const dinero = (n: number) => Math.round(n * 100) / 100;

/** Diferencia final contra Odoo de un producto resuelto (null si no lo está). */
export function diferenciaFinal(f: Pick<FilaParaResumen, "estado" | "odoo" | "resultado">): number | null {
  if (!ESTADOS_RESUELTOS.includes(f.estado) || f.odoo === null || f.resultado === null) return null;
  return redondear(f.resultado - f.odoo);
}

export function resumenResultado(filas: FilaParaResumen[]): ResumenResultado {
  const r: ResumenResultado = {
    productos: filas.length,
    resueltos: 0,
    pendientes: 0,
    por_decidir: 0,
    sin_codigo: 0,
    unidades_sin_codigo: 0,
    cuadran: 0,
    con_diferencia: 0,
    exactitud: null,
    sobrantes: { productos: 0, unidades: 0, valor: 0 },
    faltantes: { productos: 0, unidades: 0, valor: 0 },
    unidades_odoo: 0,
    unidades_final: 0,
    valor_odoo: 0,
    valor_final: 0,
    sin_costo: 0,
    danadas: 0,
    encontrados: 0,
  };
  for (const f of filas) {
    r.danadas += f.danadas;
    if (f.encontrada) r.encontrados++;
    if (f.estado === "sin_codigo") {
      r.sin_codigo++;
      r.unidades_sin_codigo += f.resultado ?? 0;
      continue;
    }
    if (f.estado === "decidir") {
      r.por_decidir++;
      continue;
    }
    const dif = diferenciaFinal(f);
    if (dif === null) {
      r.pendientes++;
      continue;
    }
    r.resueltos++;
    r.unidades_odoo += f.odoo!;
    r.unidades_final += f.resultado!;
    const costo = f.costo;
    if (costo === null) r.sin_costo++;
    else {
      r.valor_odoo += f.odoo! * costo;
      r.valor_final += f.resultado! * costo;
    }
    if (igual(dif, 0)) {
      r.cuadran++;
      continue;
    }
    r.con_diferencia++;
    const lado = dif > 0 ? r.sobrantes : r.faltantes;
    lado.productos++;
    lado.unidades += Math.abs(dif);
    if (costo !== null) lado.valor += Math.abs(dif) * costo;
  }
  r.exactitud = r.resueltos ? Math.round((r.cuadran / r.resueltos) * 1000) / 10 : null;
  r.unidades_odoo = redondear(r.unidades_odoo);
  r.unidades_final = redondear(r.unidades_final);
  r.unidades_sin_codigo = redondear(r.unidades_sin_codigo);
  r.valor_odoo = dinero(r.valor_odoo);
  r.valor_final = dinero(r.valor_final);
  for (const l of [r.sobrantes, r.faltantes]) {
    l.unidades = redondear(l.unidades);
    l.valor = dinero(l.valor);
  }
  return r;
}

/** Filtros de la tabla del inventario final. */
export const FILTROS_RESULTADO = ["todos", "diferencias", "sobrantes", "faltantes", "danadas", "encontrados", "sin_codigo", "sin_terminar"] as const;
export type FiltroResultado = (typeof FILTROS_RESULTADO)[number];

export const ETIQUETA_FILTRO_RESULTADO: Record<FiltroResultado, string> = {
  todos: "Todos",
  diferencias: "Con diferencia",
  sobrantes: "Sobran",
  faltantes: "Faltan",
  danadas: "Con dañados",
  encontrados: "Encontrados fuera de lista",
  sin_codigo: "Sin código",
  sin_terminar: "Sin terminar",
};

export function pasaFiltroResultado(f: FilaParaResumen, filtro: FiltroResultado): boolean {
  const dif = diferenciaFinal(f);
  switch (filtro) {
    case "todos":
      return true;
    case "diferencias":
      return dif !== null && !igual(dif, 0);
    case "sobrantes":
      return dif !== null && dif > 0 && !igual(dif, 0);
    case "faltantes":
      return dif !== null && dif < 0 && !igual(dif, 0);
    case "danadas":
      return f.danadas > 0;
    case "encontrados":
      return f.encontrada;
    case "sin_codigo":
      return f.estado === "sin_codigo";
    case "sin_terminar":
      return f.estado !== "sin_codigo" && dif === null;
  }
}

// ─── Movidos en Odoo durante el conteo ───────────────────────────────────
//
// Solo se LEE Odoo (decidido el 8-dic-2026: el inventario no escribe nada
// allá). Si un producto se movió en Odoo entre el corte y el fin del conteo,
// la foto ya no es lo que había en el galpón cuando se contó: su diferencia
// puede venir de eso. Con el Central congelado no debería haber ninguno.

export type MovimientoParaEfecto = {
  product_id: number | null;
  cantidad: number;
  /** Ubicación de origen y de destino (ids de stock.location). */
  desde_id: number | null;
  hacia_id: number | null;
  referencia: string;
};

export type MovidoEnOdoo = {
  /** Lo que entró al Central menos lo que salió (puede dar 0 con movimientos). */
  neto: number;
  entradas: number;
  salidas: number;
  movimientos: number;
  /** Referencias de Odoo, sin repetir (máx. 6). */
  referencias: string[];
};

/**
 * Lo que cambió en Odoo cada producto del Central. Un movimiento entre dos
 * ubicaciones del Central (Entrada → Existencia) no cambia lo que hay: no cuenta.
 */
export function efectoMovimientos(movs: MovimientoParaEfecto[], ubicaciones: readonly number[]): Record<number, MovidoEnOdoo> {
  const dentro = new Set(ubicaciones);
  const r: Record<number, MovidoEnOdoo> = {};
  for (const m of movs) {
    if (m.product_id === null || !Number.isFinite(m.cantidad) || m.cantidad === 0) continue;
    const entra = m.hacia_id !== null && dentro.has(m.hacia_id);
    const sale = m.desde_id !== null && dentro.has(m.desde_id);
    if (entra === sale) continue;
    const p = (r[m.product_id] ??= { neto: 0, entradas: 0, salidas: 0, movimientos: 0, referencias: [] });
    if (entra) p.entradas = redondear(p.entradas + m.cantidad);
    else p.salidas = redondear(p.salidas + m.cantidad);
    p.neto = redondear(p.entradas - p.salidas);
    p.movimientos++;
    const ref = m.referencia.trim();
    if (ref && !p.referencias.includes(ref) && p.referencias.length < 6) p.referencias.push(ref);
  }
  return r;
}

/**
 * Desde cuándo y hasta cuándo se miran los movimientos de Odoo: del corte al
 * fin del conteo. Mientras se cuenta, hasta ahora (hasta = null). Sin corte, nada.
 */
export function ventanaMovidos(j: {
  estado: EstadoJornada;
  corte_at: string | null;
  terminado_at: string | null;
  cancelada_at: string | null;
}): { desde: string; hasta: string | null } | null {
  if (!j.corte_at) return null;
  if (j.estado === "conteo" || j.estado === "corte") return { desde: j.corte_at, hasta: null };
  if (j.estado === "cancelada") return { desde: j.corte_at, hasta: j.terminado_at ?? j.cancelada_at };
  return { desde: j.corte_at, hasta: j.terminado_at };
}

/** Texto corto de lo que se movió: «+5», «−3», «entró 2 y salió 2». */
export function textoMovido(m: MovidoEnOdoo): string {
  const n = (x: number) => x.toLocaleString("es-VE", { maximumFractionDigits: 4 });
  if (igual(m.neto, 0)) return `entró ${n(m.entradas)} y salió ${n(m.salidas)}`;
  return `${m.neto > 0 ? "+" : "−"}${n(Math.abs(m.neto))}`;
}
