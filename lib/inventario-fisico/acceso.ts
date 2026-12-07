import { NextRequest, NextResponse } from "next/server";
import { requireRoles, requireSession } from "@/lib/auth/roles";
import {
  CABECERA_TELEFONO,
  ROLES_ADMIN_INVENTARIO,
  SEDE_INVENTARIO,
  esDesarrolladorInventario,
  seccionEnDesarrollo,
} from "@/lib/inventario-fisico/tipos";
import { ErrorInventario, asegurarTablas } from "@/lib/inventario-fisico/datos";
import { contextoTelefono, esContexto, type ContextoTelefono } from "@/lib/inventario-fisico/registro";
import { aplicarLimites, limitar, respuesta429 } from "@/lib/servicio-tecnico/limites";

/**
 * Quién entra al inventario físico. Las APIs no pasan por el guard del
 * middleware: cada ruta llama a uno de estos.
 *
 * - Quien dirige (`requireSupervisor`): SuperAdmin y Gerente de Operaciones
 *   de Valencia. Arma la jornada, el registro y los grupos, hace el corte y
 *   ve el monitor. Un usuario de otra sede no entra aunque tenga el rol.
 * - El teléfono (`requireTelefono`): no tiene usuario del panel. Entra con la
 *   llave que recibió al escanear el QR (cabecera `x-inventario-telefono`).
 *
 * Mientras la sección se desarrolla (`CORREOS_EN_DESARROLLO` de tipos.ts) no
 * cuenta nada de lo de arriba: entran solo esos correos, a todo, con
 * cualquier rol o sede, y los demás reciben 403.
 */

export type Sesion = { payload: any; por: string; rol: string };

function deSede(payload: any): boolean {
  const rol = String(payload?.role || "").toLowerCase().trim();
  return rol === "superadmin" || Number(payload?.cids) === SEDE_INVENTARIO;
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
    return {
      sesion: { payload: auth.payload, por: quien(auth.payload), rol: String(auth.payload?.role || "").toLowerCase().trim() },
    };
  }
  const auth = await requireRoles(request, roles);
  if (auth.error) return { error: auth.error };
  if (!deSede(auth.payload)) {
    return { error: NextResponse.json({ error: "El inventario físico es de Valencia" }, { status: 403 }) };
  }
  await asegurarTablas();
  return {
    sesion: { payload: auth.payload, por: quien(auth.payload), rol: String(auth.payload?.role || "").toLowerCase().trim() },
  };
}

export const requireSupervisor = (request: NextRequest) => exigir(request, ROLES_ADMIN_INVENTARIO);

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
