/**
 * Modo demo del panel (dic-2026): una copia aparte del panel (otro deploy en
 * EasyPanel, otra base MySQL) para presentarlo a quien quiera comprarlo, con
 * datos inventados.
 *
 * Se prende con `DEMO_MODE=1` en ESE deploy, nunca en el de producción. Con el
 * modo demo:
 *  - Odoo no se llama nunca: `lib/odoo.ts` contesta con `lib/demo/odooFalso.ts`.
 *  - El login real (Odoo) se apaga; se entra con «Entrar a la demo»
 *    (`/api/auth/demo`), eligiendo rol y sede.
 *  - La MySQL tiene que ser una base cuyo nombre diga «demo» (`DB_NAME`); si
 *    no, `lib/db.ts` no se conecta (para no escribir datos falsos en la real).
 *  - `server.js` no corre los cron y no deja salir el servidor a internet.
 *
 * Por qué una copia y no un botón en producción: el panel guarda en memoria
 * del proceso lo que lee de Odoo (cientos de cachés de 10 min); en el mismo
 * proceso una demo podía mostrar datos reales guardados ahí, o un usuario real
 * ver datos inventados.
 */

export function esDemo(): boolean {
  return process.env.DEMO_MODE === "1";
}

/** Nombre de la base permitido en modo demo: tiene que decir «demo». */
export function baseDemoValida(nombre: string | undefined): boolean {
  return /demo/i.test(String(nombre || ""));
}

export const SEDES_DEMO = [
  { id: 9, nombre: "Valencia" },
  { id: 10, nombre: "Caracas" },
  { id: 7, nombre: "Panamá" },
] as const;

/**
 * Roles que se pueden elegir al entrar a la demo. `role` es el nombre de la
 * tabla `roles` (lo que viaja en el token); `sede` = si el rol va con sede.
 */
export const ROLES_DEMO: { role: string; etiqueta: string; sede: boolean }[] = [
  { role: "superAdmin", etiqueta: "Dirección (SuperAdmin)", sede: false },
  { role: "Gerencia De Ventas", etiqueta: "Gerencia de Ventas", sede: true },
  { role: "seller", etiqueta: "Vendedor", sede: true },
  { role: "Gerente de Operaciones", etiqueta: "Gerente de Operaciones", sede: true },
  { role: "cuentas por cobrar", etiqueta: "Cuentas por Cobrar", sede: true },
  { role: "administración", etiqueta: "Administración", sede: true },
  { role: "compras", etiqueta: "Compras", sede: true },
  { role: "inteligencia de negocio", etiqueta: "Inteligencia de Negocio", sede: false },
  { role: "adminLeads", etiqueta: "Marketing y Leads", sede: true },
  { role: "rma", etiqueta: "Servicio técnico (RMA)", sede: true },
  { role: "almacen", etiqueta: "Almacén", sede: true },
  { role: "seguridad", etiqueta: "Seguridad", sede: true },
  { role: "recursos humanos", etiqueta: "Recursos Humanos", sede: true },
];

/** Cookie que no es httpOnly: la pantalla la lee para mostrar el aviso de demo. */
export const COOKIE_DEMO = "modo_demo";
