import { aplicarLimites } from "@/lib/servicio-tecnico/limites";
import { conSesion, cuerpoJson, sinPermiso } from "@/lib/tienda-web/clientes/http";
import { PERMISOS_INVITADO } from "@/lib/tienda-web/clientes/tipos";
import { avisarInvitacion, hayCorreos } from "@/lib/tienda-web/clientes/avisosCuenta";
import type { SesionCliente } from "@/lib/tienda-web/clientes/cuentas";
import { cambiarInvitado, ErrorUsuarios, invitar, usuariosDe } from "@/lib/tienda-web/clientes/usuarios";
import { conCors, jsonTienda, opcionesTienda } from "@/lib/tienda-web/respuesta";

/**
 * Usuarios de la empresa en Mi cuenta (lib/tienda-web/clientes/usuarios.ts). Solo el titular (correo de la ficha
 * en Odoo).
 * GET   — titulares e invitados, con quién ya entró, y los permisos que se pueden dar.
 * POST  {correo, nombre, permiso} — invita (o vuelve a invitar) a alguien de su empresa.
 * POST  {id, permiso} | {id, quitar: true} — cambia el permiso o lo quita (se le cierran las sesiones).
 *       (POST y no PATCH: la tienda está en otro dominio y su CORS solo deja GET y POST.)
 */
export async function GET(request: Request) {
  return conSesion(request, "usuarios", async (s) => {
    const no = sinPermiso(s, "usuarios");
    if (no) return no;
    return jsonTienda({ usuarios: await usuariosDe(s.cliente), permisos: PERMISOS_INVITADO });
  });
}

const responderError = (e: unknown) => {
  if (e instanceof ErrorUsuarios) return jsonTienda({ error: e.message, campo: e.campo }, { status: e.status });
  throw e;
};

export async function POST(request: Request) {
  const bloqueo = aplicarLimites(request, "tienda-cliente-invitar", [{ max: 60, ventanaSegundos: 3600 }]);
  if (bloqueo) return conCors(bloqueo);
  return conSesion(request, "usuarios-invitar", async (s) => {
    const no = sinPermiso(s, "usuarios");
    if (no) return no;
    const c = (await cuerpoJson(request)) || {};
    if (c.id !== undefined) return cambiar(s, c);
    try {
      const r = await invitar(s, { correo: c.correo, nombre: c.nombre, permiso: c.permiso });
      // El correo de invitación (uno cada 24 h por correo). `correo`: si le llega, para lo que dice la pantalla.
      const anotado = await avisarInvitacion({ correo: r.correo, nombre: r.nombre, empresa: s.cliente.empresa, invitadoPor: s.cliente.nombre || s.correo, idioma: s.idioma })
        .catch((e) => { console.error("[tienda-web/usuarios] invitación:", e?.message); return false; });
      return jsonTienda({ ok: true, ...r, correoEnviado: anotado && hayCorreos(), usuarios: await usuariosDe(s.cliente) });
    } catch (e) {
      return responderError(e);
    }
  });
}

async function cambiar(s: SesionCliente, c: Record<string, unknown>) {
  const id = Number(c.id);
  if (!Number.isInteger(id) || id <= 0) return jsonTienda({ error: "Usuario no encontrado" }, { status: 404 });
  try {
    const ok = await cambiarInvitado(s, id, { permiso: c.permiso, quitar: c.quitar === true });
    if (!ok) return jsonTienda({ error: "Usuario no encontrado" }, { status: 404 });
    return jsonTienda({ ok: true, usuarios: await usuariosDe(s.cliente) });
  } catch (e) {
    return responderError(e);
  }
}

export function OPTIONS() {
  return opcionesTienda();
}
