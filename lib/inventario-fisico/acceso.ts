import { NextRequest, NextResponse } from "next/server";
import { requireRoles, requireSession } from "@/lib/auth/roles";
import {
  CABECERA_TELEFONO,
  ORDEN_SEDES_INVENTARIO,
  ROLES_ADMIN_INVENTARIO,
  esDesarrolladorInventario,
  seccionEnDesarrollo,
  sedeInventario,
} from "@/lib/inventario-fisico/tipos";
import { ErrorInventario, asegurarTablas, leerJornada, type Jornada } from "@/lib/inventario-fisico/datos";
import { contextoTelefono, esContexto, type ContextoTelefono } from "@/lib/inventario-fisico/registro";
import { aplicarLimites, limitar, respuesta429 } from "@/lib/servicio-tecnico/limites";

/**
 * Quién entra al inventario físico. Las APIs no pasan por el guard del
 * middleware: cada ruta llama a uno de estos.
 *
 * - Quien dirige (`requireSupervisor`): SuperAdmin (las tres sedes) y el
 *   Gerente de Operaciones de Valencia, Caracas o Panamá (solo la suya, por
 *   su `cids`). Arma la jornada, el registro y los grupos, hace el corte y ve
 *   el monitor. Cada ruta que recibe una jornada la pide con
 *   `jornadaDeSesion`: la de otra sede responde 404, como si no existiera.
 * - El teléfono (`requireTelefono`): no tiene usuario del panel. Entra con la
 *   llave que recibió al escanear el QR (cabecera `x-inventario-telefono`).
 *
 * Mientras la sección se desarrolla (`CORREOS_EN_DESARROLLO` de tipos.ts)
 * entran solo esos correos, con cualquier rol, y los demás reciben 403; la
 * sede se respeta igual (SuperAdmin o sin sede del inventario = las tres; si
 * no, la de su `cids`), así se prueba como lo verá cada gerente.
 */

export type Sesion = {
  payload: any;
  por: string;
  rol: string;
  /** Sedes (company_id) cuyas jornadas ve y maneja. */
  sedes: number[];
  /** Elige sede en la pantalla (SuperAdmin). */
  eligeSede: boolean;
};

function rolDe(payload: any): string {
  return String(payload?.role || "").toLowerCase().trim();
}

function deSede(payload: any): boolean {
  return rolDe(payload) === "superadmin" || !!sedeInventario(payload?.cids);
}

/** Las sedes que ve: el SuperAdmin todas; los demás la de su `cids`. */
function sedesDe(payload: any, desarrollo: boolean): { sedes: number[]; eligeSede: boolean } {
  const todas = [...ORDEN_SEDES_INVENTARIO] as number[];
  if (rolDe(payload) === "superadmin") return { sedes: todas, eligeSede: true };
  const propia = sedeInventario(payload?.cids);
  if (propia) return { sedes: [propia.company_id], eligeSede: false };
  // Solo llega aquí quien desarrolla la sección con un usuario sin sede.
  return desarrollo ? { sedes: todas, eligeSede: true } : { sedes: [], eligeSede: false };
}

function sesionDe(payload: any, desarrollo: boolean): Sesion {
  return { payload, por: quien(payload), rol: rolDe(payload), ...sedesDe(payload, desarrollo) };
}

function quien(payload: any): string {
  const nombre = String(payload?.name || "").trim();
  const correo = String(payload?.email || "").trim();
  return (nombre && correo ? `${nombre} (${correo})` : nombre || correo || "usuario").slice(0, 200);
}

async function exigir(request: NextRequest, roles: string[]): Promise<{ sesion?: Sesion; error?: NextResponse }> {
  if (seccionEnDesarrollo()) {
    const auth = await requireSession(request);
    if (auth.error) return { error: auth.error };
    if (!esDesarrolladorInventario(auth.payload?.email)) {
      return { error: NextResponse.json({ error: "Permisos insuficientes" }, { status: 403 }) };
    }
    await asegurarTablas();
    return { sesion: sesionDe(auth.payload, true) };
  }
  const auth = await requireRoles(request, roles);
  if (auth.error) return { error: auth.error };
  if (!deSede(auth.payload)) {
    return {
      error: NextResponse.json({ error: "El inventario físico es de Valencia, Caracas y Panamá: tu usuario no tiene sede" }, { status: 403 }),
    };
  }
  await asegurarTablas();
  return { sesion: sesionDe(auth.payload, false) };
}

export const requireSupervisor = (request: NextRequest) => exigir(request, ROLES_ADMIN_INVENTARIO);

export function veSede(sesion: Sesion, companyId: unknown): boolean {
  return sesion.sedes.includes(Number(companyId));
}

/**
 * La jornada, si es de una sede que la sesión ve. La de otra sede responde
 * 404 igual que una que no existe (no se dice que hay otra).
 */
export async function jornadaDeSesion(sesion: Sesion, id: number): Promise<Jornada> {
  const j = await leerJornada(id);
  if (!j || !veSede(sesion, j.company_id)) throw new ErrorInventario("La jornada no existe", 404);
  return j;
}

/**
 * La sede pedida (`?sede=` o `{sede}`): quien elige puede pedir cualquiera
 * de las suyas; los demás siempre trabajan en la suya.
 */
export function sedePedida(sesion: Sesion, pedida: unknown): number {
  const n = Number(pedida);
  if (sesion.eligeSede && sesion.sedes.includes(n)) return n;
  if (!sesion.sedes.length) throw new ErrorInventario("Tu usuario no tiene sede del inventario", 403);
  return sesion.sedes[0];
}

/**
 * Límite por IP de las rutas del teléfono. Generoso: todos los teléfonos del
 * galpón salen por la misma IP (el wifi de la empresa) y cada uno consulta
 * cada pocos segundos.
 */
export function limiteTelefono(request: NextRequest, nombre: string, porMinuto = 900): NextResponse | null {
  return aplicarLimites(request, `inventario-${nombre}`, [{ max: porMinuto, ventanaSegundos: 60 }]);
}

/**
 * Por IP el tope es amplio: en el galpón todos los teléfonos salen por la
 * misma IP del WiFi (60 teléfonos sondeando cada 5 s ya son ~720 por minuto).
 * Lo que frena a un teléfono que se descontrola es el tope por llave.
 */
const POR_IP_MINUTO = 9000;
const POR_TELEFONO_MINUTO = 300;

/** El teléfono con su llave del QR. Sin llave válida, 401 con el motivo. */
export async function requireTelefono(request: NextRequest): Promise<{ ctx?: ContextoTelefono; error?: NextResponse }> {
  const limite = limiteTelefono(request, "telefono", POR_IP_MINUTO);
  if (limite) return { error: limite };
  const llave = request.headers.get(CABECERA_TELEFONO);
  if (llave) {
    const r = limitar(`inventario-llave:60:${llave.slice(0, 24)}`, { max: POR_TELEFONO_MINUTO, ventanaSegundos: 60 });
    if (!r.ok) return { error: respuesta429(r.esperaSegundos) };
  }
  await asegurarTablas();
  const c = await contextoTelefono(request.headers.get(CABECERA_TELEFONO));
  if (!esContexto(c)) {
    return { error: NextResponse.json({ error: c.mensaje, codigo: c.motivo }, { status: 401 }) };
  }
  return { ctx: c };
}

/** Respuesta de error uniforme: ErrorInventario con su estado, lo demás 500. */
export function respuestaError(e: unknown, contexto: string): NextResponse {
  if (e instanceof ErrorInventario) {
    return NextResponse.json({ error: e.message, codigo: e.codigo, ...(e.extra || {}) }, { status: e.status });
  }
  const msg = (e as any)?.message || String(e);
  console.error(`[inventario] ${contexto}:`, msg);
  return NextResponse.json({ error: "Error del servidor. Vuelve a intentar." }, { status: 500 });
}

export function idValido(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}
