import { conSesion } from "@/lib/tienda-web/clientes/http";
import { resumenDe, vendedoresDe } from "@/lib/tienda-web/clientes/odoo";
import { puede } from "@/lib/tienda-web/clientes/tipos";
import { cabeceraDe } from "@/lib/tienda-web/clientes/perfil";
import { jsonTienda, opcionesTienda } from "@/lib/tienda-web/respuesta";

/**
 * GET /api/tienda-web/clientes/yo — quién es y el resumen de su cuenta (pedidos abiertos, últimos y lo que
 * debe). `perfil` = el nombre y el logo que puso en su perfil (null si no lo ha guardado): si la MySQL falla,
 * la cabecera sigue con lo de Odoo.
 */
export async function GET(request: Request) {
  return conSesion(request, "yo", async (s) => {
    // Sus vendedores por sede (para escribirles directo); si fallan, Mi cuenta sigue sin ellos.
    const [resumen, perfil, vendedores] = await Promise.all([
      resumenDe(s.cliente), cabeceraDe(s.cliente).catch(() => null), vendedoresDe(s.cliente).catch(() => []),
    ]);
    // `rol` y `permisos`: qué muestra Mi cuenta (titular o invitado, lib/tienda-web/clientes/usuarios.ts).
    const permisos = { estadoCuenta: puede(s.rol, "estado_cuenta"), editarPerfil: puede(s.rol, "editar_perfil"), usuarios: puede(s.rol, "usuarios") };
    return jsonTienda({
      cliente: { correo: s.correo, nombre: s.cliente.nombre, empresa: s.cliente.empresa, documento: s.cliente.documento },
      rol: s.rol,
      permisos,
      perfil,
      vendedores,
      ...resumen,
      estadoDeCuenta: permisos.estadoCuenta ? resumen.estadoDeCuenta : null,
    });
  });
}

export function OPTIONS() {
  return opcionesTienda();
}
