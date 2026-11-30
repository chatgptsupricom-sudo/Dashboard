/**
 * Usuarios de una empresa en «Mi cuenta» de la tienda web.
 *
 * - **Titular**: un correo de las fichas de la empresa en Odoo (`clientePorCorreo`). Lo carga su vendedor y entra
 *   sin invitación. Es el único que invita, cambia permisos y quita.
 * - **Invitado**: alguien de la empresa que el titular agrega desde Perfil › Usuarios (tabla `tienda_invitados`,
 *   se crea sola). Ve las mismas empresas que el titular (las fichas que él veía al invitarlo y las de su mismo
 *   RIF/RUC en las otras sedes) con su permiso (`PermisoInvitado` en tipos.ts). **No se escribe en Odoo.**
 *   Para entrar crea su acceso como cualquiera: «¿Primera vez? Crea tu contraseña» con su correo y el código que le llega.
 *
 * El permiso se lee en cada petición (no se guarda en el token): quitar a alguien o cambiarle el permiso vale
 * desde la siguiente vez que pide algo. Se escribe con `db.execute` directo.
 */
import { db } from "@/lib/db";
import { clientePorCorreo, clientePorEmpresas, contactosConCorreo, type ClienteOdoo } from "./odoo";
import {
  claveDocumento, esCorreoInterno, esPermisoInvitado, MAX_INVITADOS, nombreInvitado, normalizarCorreo,
  type PermisoInvitado, type RolCliente,
} from "./tipos";

let tablaLista: Promise<void> | null = null;
function asegurarTabla(): Promise<void> {
  if (!tablaLista) {
    tablaLista = db.execute(`
      CREATE TABLE IF NOT EXISTS tienda_invitados (
        id INT AUTO_INCREMENT PRIMARY KEY,
        correo VARCHAR(160) NOT NULL UNIQUE,
        nombre VARCHAR(80) NOT NULL,
        permiso VARCHAR(20) NOT NULL DEFAULT 'pedidos',
        empresa_clave VARCHAR(40) NOT NULL,
        empresas VARCHAR(400) NOT NULL,
        invitado_por VARCHAR(160) NOT NULL,
        creado_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        actualizado_at DATETIME NULL,
        quitado_at DATETIME NULL,
        quitado_por VARCHAR(160) NULL,
        KEY idx_empresa (empresa_clave, quitado_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `).then(() => undefined).catch((e) => { tablaLista = null; throw e; });
  }
  return tablaLista;
}

/** La empresa como llave: su RIF/RUC (así la ven todas sus sedes); sin documento, su ficha. */
export const claveEmpresa = (c: ClienteOdoo) => claveDocumento(c.documento) || `p${Math.min(...c.partners)}`;

export interface Acceso { cliente: ClienteOdoo; rol: RolCliente }

/**
 * Con qué entra un correo: titular si está en una ficha de Odoo (va primero: si el vendedor lo carga en Odoo,
 * deja de depender de la invitación); si no, la invitación vigente. null = no puede entrar.
 */
export async function accesoPorCorreo(correo: string): Promise<Acceso | null> {
  const titular = await clientePorCorreo(correo);
  if (titular) return { cliente: titular, rol: "titular" };
  if (esCorreoInterno(correo)) return null;
  await asegurarTabla();
  const [filas]: any = await db.execute(
    "SELECT nombre, permiso, empresas FROM tienda_invitados WHERE correo = ? AND quitado_at IS NULL", [correo],
  );
  const f = filas?.[0];
  if (!f || !esPermisoInvitado(f.permiso)) return null;
  const empresas = String(f.empresas || "").split(",").map(Number).filter((x) => Number.isInteger(x) && x > 0);
  const cliente = await clientePorEmpresas(empresas, String(f.nombre || ""));
  return cliente ? { cliente, rol: f.permiso } : null;
}

export interface UsuarioEmpresa {
  id: number | null;
  nombre: string;
  correo: string;
  rol: RolCliente;
  /** Ya creó su acceso a Mi cuenta. */
  activo: boolean;
  ultimoIngreso: string;
  invitadoPor: string;
  invitadoEl: string;
}

async function accesos(correos: string[]): Promise<Map<string, string>> {
  if (!correos.length) return new Map();
  const [filas]: any = await db.execute(
    `SELECT correo, DATE_FORMAT(ultimo_ingreso, '%Y-%m-%d %H:%i') AS ultimo FROM tienda_clientes WHERE correo IN (${correos.map(() => "?").join(",")})`,
    correos,
  );
  return new Map((filas || []).map((f: any) => [String(f.correo), String(f.ultimo || "")]));
}

/** Los titulares (de Odoo) y los invitados de la empresa, con quién ya entró. */
export async function usuariosDe(c: ClienteOdoo): Promise<UsuarioEmpresa[]> {
  await asegurarTabla();
  const [titulares, [invitados]]: [any[], any] = await Promise.all([
    contactosConCorreo(c),
    db.execute(
      `SELECT id, correo, nombre, permiso, invitado_por, DATE_FORMAT(creado_at, '%Y-%m-%d') AS creado
         FROM tienda_invitados WHERE empresa_clave = ? AND quitado_at IS NULL ORDER BY nombre`,
      [claveEmpresa(c)],
    ),
  ]);
  const deOdoo = new Set(titulares.map((t) => t.correo));
  const lista = [
    ...titulares.map((t) => ({ id: null, nombre: t.nombre, correo: t.correo, rol: "titular" as RolCliente, invitadoPor: "", invitadoEl: "" })),
    ...(invitados || []).filter((f: any) => !deOdoo.has(String(f.correo))).map((f: any) => ({
      id: Number(f.id), nombre: String(f.nombre), correo: String(f.correo), rol: f.permiso as RolCliente,
      invitadoPor: String(f.invitado_por || ""), invitadoEl: String(f.creado || ""),
    })),
  ];
  const ingreso = await accesos(lista.map((u) => u.correo));
  return lista.map((u) => ({ ...u, activo: ingreso.has(u.correo), ultimoIngreso: ingreso.get(u.correo) || "" }));
}

export class ErrorUsuarios extends Error {
  constructor(message: string, public status = 400, public campo?: string) { super(message); }
}

/** Invita (o vuelve a invitar) a alguien de la empresa. Solo el titular (lo revisa la ruta). */
export async function invitar(titular: { correo: string; cliente: ClienteOdoo }, datos: { correo: unknown; nombre: unknown; permiso: unknown }) {
  const correo = normalizarCorreo(datos.correo);
  if (!correo) throw new ErrorUsuarios("Escribe un correo válido.", 400, "correo");
  const nombre = nombreInvitado(datos.nombre);
  if (!nombre) throw new ErrorUsuarios("Escribe el nombre de la persona.", 400, "nombre");
  if (!esPermisoInvitado(datos.permiso)) throw new ErrorUsuarios("Elige qué puede ver.", 400, "permiso");
  if (esCorreoInterno(correo)) throw new ErrorUsuarios("Ese es un correo de SUPRICOM: no puede ser usuario de un cliente.", 400, "correo");
  if (correo === titular.correo) throw new ErrorUsuarios("Ese es tu correo.", 400, "correo");
  const enOdoo = await clientePorCorreo(correo);
  if (enOdoo) {
    const misma = enOdoo.partners.some((p) => titular.cliente.partners.includes(p));
    throw new ErrorUsuarios(misma ? "Ese correo ya está en la ficha de tu empresa: ya puede entrar con «¿Primera vez? Crea tu contraseña»." : "Ese correo es de otro cliente de SUPRICOM: no se puede invitar.", 409, "correo");
  }
  await asegurarTabla();
  const clave = claveEmpresa(titular.cliente);
  const [previo]: any = await db.execute("SELECT empresa_clave, quitado_at FROM tienda_invitados WHERE correo = ?", [correo]);
  const p = previo?.[0];
  if (p && !p.quitado_at && String(p.empresa_clave) !== clave) throw new ErrorUsuarios("Ese correo ya es usuario de otra empresa.", 409, "correo");
  const [cuantos]: any = await db.execute(
    "SELECT COUNT(*) AS n FROM tienda_invitados WHERE empresa_clave = ? AND quitado_at IS NULL AND correo <> ?", [clave, correo],
  );
  if (Number(cuantos?.[0]?.n) >= MAX_INVITADOS) throw new ErrorUsuarios(`Tu empresa puede tener hasta ${MAX_INVITADOS} usuarios invitados.`, 409);
  const empresas = titular.cliente.partners.slice(0, 40).join(",");
  await db.execute(
    `INSERT INTO tienda_invitados (correo, nombre, permiso, empresa_clave, empresas, invitado_por) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE nombre = VALUES(nombre), permiso = VALUES(permiso), empresa_clave = VALUES(empresa_clave),
       empresas = VALUES(empresas), invitado_por = VALUES(invitado_por), creado_at = IF(quitado_at IS NULL, creado_at, NOW()),
       actualizado_at = NOW(), quitado_at = NULL, quitado_por = NULL`,
    [correo, nombre, datos.permiso, clave, empresas, titular.correo],
  );
  return { correo, nombre, permiso: datos.permiso as PermisoInvitado };
}

/** Cambia el permiso o quita a un invitado de su empresa. false = no es de su empresa. */
export async function cambiarInvitado(titular: { correo: string; cliente: ClienteOdoo }, id: number, cambio: { permiso?: unknown; quitar?: boolean }): Promise<boolean> {
  await asegurarTabla();
  const clave = claveEmpresa(titular.cliente);
  if (cambio.quitar) {
    const [r]: any = await db.execute(
      "UPDATE tienda_invitados SET quitado_at = NOW(), quitado_por = ? WHERE id = ? AND empresa_clave = ? AND quitado_at IS NULL",
      [titular.correo, id, clave],
    );
    if (!Number(r?.affectedRows)) return false;
    // Cierra sus sesiones abiertas (además, sin invitación ya no pasa `sesionDe`).
    await db.execute("UPDATE tienda_clientes SET version = version + 1 WHERE correo = (SELECT correo FROM tienda_invitados WHERE id = ?)", [id]);
    return true;
  }
  if (!esPermisoInvitado(cambio.permiso)) throw new ErrorUsuarios("Elige qué puede ver.", 400, "permiso");
  const [r]: any = await db.execute(
    "UPDATE tienda_invitados SET permiso = ?, actualizado_at = NOW() WHERE id = ? AND empresa_clave = ? AND quitado_at IS NULL",
    [cambio.permiso, id, clave],
  );
  return Number(r?.affectedRows) > 0;
}
