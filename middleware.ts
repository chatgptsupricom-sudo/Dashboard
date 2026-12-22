import { jwtVerify } from "jose";
import createMiddleware from "next-intl/middleware";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { routing } from "./i18n.config";
import { jwtSecretBytes } from "@/lib/secretos";
import { puedeVerReportesComerciales } from "@/lib/reportes-comerciales/acceso";
import { esHostNC, RUTA_INTERNA, RUTA_PUBLICA } from "@/lib/notas-credito/hostCliente";
import { puedeEditarPoliticas, puedeVerPoliticas } from "@/lib/politicas/permisos";
import { puedeVerSolicitudesPersonal } from "@/lib/solicitudes-personal/tipos";
import { puedeVerSemaforo } from "@/lib/semaforo-clientes/acceso";
import { puedeVerPerfilesClientes } from "@/lib/tienda-web/clientes/accesoPanel";
import { puedeVerCupo } from "@/lib/cupo-credito/acceso";
import { puedeVerRotacion } from "@/lib/rotacion-inventario/acceso";
import { puedeVerPreciosFaltantes } from "@/lib/tienda-web/preciosFaltantesTipos";
import { payloadSesion } from "@/lib/adminleads/sucursal";
import { veMapaClientes } from "@/lib/mapaClientes/acceso";
import { esRolMarketingContenido, INICIO_MARKETING_CONTENIDO, RUTAS_MARKETING_CONTENIDO } from "@/lib/auth/marketingContenido";
import { puedeEntrarInventario } from "@/lib/inventario-fisico/tipos";

const intlMiddleware = createMiddleware(routing);

const JWT_SECRET = jwtSecretBytes();

/**
 * Subdominios de cara al cliente. Quien entre por acá va al portal de servicio
 * técnico, no al login del panel: es la dirección que se publica en
 * supricom.com.ve y el cliente no tiene nada que hacer en el panel interno.
 *
 * Se configura con PORTAL_HOSTS (separados por coma) para no tener que tocar
 * código al agregar o cambiar un dominio.
 */
const HOSTS_DEL_PORTAL = (
  process.env.PORTAL_HOSTS || "servicio.supricom.com.ve,soporte.supricom.com.ve"
)
  .split(",")
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);

const METODOS_ESCRITURA = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Mismo criterio que origenPermitido() en server.js (ahi para el handshake
// de Socket.io, aca para el header Origin de fetch/XHR/form): localhost,
// *.easypanel.host, *.supricom.com.ve.
function origenDePanelPermitido(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host.endsWith(".easypanel.host") ||
      host.endsWith(".supricom.com.ve")
    );
  } catch {
    return false;
  }
}

/**
 * Defensa en profundidad contra CSRF para /api/*: el matcher de abajo
 * excluye /api del resto del middleware (auth por cookie de sesion + rol,
 * pensado para paginas), asi que hoy ninguna API tiene chequeo de Origin —
 * la unica proteccion contra un POST/PUT/PATCH/DELETE forjado desde otro
 * sitio es que la cookie de sesion usa sameSite=lax (ver
 * app/api/auth/login/route.ts). Es agregado, no reemplazo: sameSite=lax
 * sigue siendo la barrera principal.
 *
 * Solo bloquea cuando el header Origin SI viene y NO matchea el allowlist
 * — si el header no viene (curl, llamada servidor-a-servidor, navegador
 * viejo) se deja pasar, igual que origenPermitido() en server.js, para no
 * arriesgar romper trafico legitimo por un falso negativo. GET/HEAD no se
 * tocan: no hay ninguna ruta GET que mute datos (confirmado en el estudio
 * de seguridad), asi que no hay nada que este chequeo proteja ahi.
 */
// La tienda web (odoo/landing) vive en los dominios de cada sede y manda a
// /api/tienda-web/* la solicitud de cuenta. Solo esas rutas aceptan además
// estos orígenes; no usan cookies, así que no hay sesión que forjar.
function origenDeTiendaPermitido(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase().replace(/^www\./, "");
    return ["supricom.com.ve", "supricom.com.pa", "supricom.com"].some(
      (d) => host === d || host.endsWith(`.${d}`),
    );
  } catch {
    return false;
  }
}

function verificarOrigenApi(request: NextRequest): NextResponse {
  if (!METODOS_ESCRITURA.has(request.method.toUpperCase())) {
    return NextResponse.next();
  }
  const origin = request.headers.get("origin");
  if (!origin) return NextResponse.next();
  const deTienda = request.nextUrl.pathname.startsWith("/api/tienda-web/") && origenDeTiendaPermitido(origin);
  if (!deTienda && !origenDePanelPermitido(origin)) {
    return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
  }
  return NextResponse.next();
}

export default async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/api/")) {
    return verificarOrigenApi(request);
  }

  const host = (request.headers.get("host") || "").toLowerCase().split(":")[0];

  // Servicio de notas de crédito para clientes en su propio dominio
  // (lib/notas-credito/hostCliente.ts): /es/notas-credito/... se sirve desde
  // /es/credito-clientes/..., la raíz va ahí, y nada más existe (404, como en
  // el portal de servicio técnico). Va antes de todo: en el panel,
  // /notas-credito es una ruta protegida.
  if (esHostNC(host)) {
    const m = pathname.match(/^\/(es|en)(\/.*)?$/);
    const idioma = m?.[1] || "es";
    const resto = m ? m[2] || "" : pathname;
    if (resto === "" || resto === "/") {
      return NextResponse.redirect(new URL(`/${idioma}${RUTA_PUBLICA}`, request.url));
    }
    if (resto === RUTA_PUBLICA || resto.startsWith(`${RUTA_PUBLICA}/`)) {
      const destino = `/${idioma}${RUTA_INTERNA}${resto.slice(RUTA_PUBLICA.length)}`;
      // Sin idioma en la URL: se le pone, para que el enlace quede estable.
      if (!m) return NextResponse.redirect(new URL(`/${idioma}${resto}`, request.url));
      return NextResponse.rewrite(new URL(destino + request.nextUrl.search, request.url));
    }
    return new NextResponse(null, { status: 404 });
  }

  const response = intlMiddleware(request);

  if (HOSTS_DEL_PORTAL.includes(host)) {
    // Raíz de un subdominio de clientes -> portal, no login.
    const esRaiz = pathname === "/" || /^\/(es|en)\/?$/.test(pathname);
    if (esRaiz) {
      const idioma = /^\/(es|en)/.test(pathname)
        ? pathname.split("/")[1]
        : "es";
      return NextResponse.redirect(
        new URL(`/${idioma}/servicio-tecnico`, request.url),
      );
    }

    // Fuera del portal, nada más existe en este dominio.
    //
    // El panel no queda expuesto —el guard de JWT ya impedía entrar— pero su
    // pantalla de login se servía completa en la dirección que se publica en
    // supricom.com.ve. Un cliente curioso llegaba al login de la empresa, y
    // quien escanee el dominio encontraba el panel.
    //
    // Se responde 404 y no 403: un 403 confirmaría que ahí hay algo.
    //
    // OJO: esto cubre las páginas. Las rutas de /api quedan fuera del matcher
    // de este middleware (ver config abajo), así que las APIs del panel siguen
    // respondiendo en este dominio. El login ya tiene su propio límite de
    // intentos; el resto sigue igual de alcanzable en panel.supricom.com.ve.
    if (!pathname.includes("/servicio-tecnico")) {
      return new NextResponse(null, { status: 404 });
    }
  }
  const token = request.cookies.get("token")?.value;
  const locale = pathname.split("/")[1] || "es";

  // Agregamos /recursos_humanos, /compras y /seguridad a las rutas protegidas
  const isProtectedPath =
    pathname.includes("/dashboard") ||
    pathname.includes("/superadmin") ||
    pathname.includes("/vendedores") ||
    pathname.includes("/adminleads") ||
    pathname.includes("/gerente_venta") ||
    pathname.includes("/gerente_operaciones") ||
    pathname.includes("/recursos_humanos") ||
    // Cuentas por Cobrar: sin esto la pantalla abría sin sesión y sus APIs
    // respondían "No autorizado"; además no corría el guard por rol de abajo.
    pathname.includes("/cuentas-por-cobrar") ||
    // Inteligencia de Negocio (lib/auth/inteligenciaNegocio.ts).
    pathname.includes("/inteligencia_negocio") ||
    // Gerente de Marca (lib/gerente-marca/).
    pathname.includes("/gerente_marca") ||
    // Marketing y Electrodomésticos (lib/auth/marketingElectro.ts).
    pathname.includes("/marketing_electrodomesticos") ||
    pathname.includes("/compras") ||
    pathname.includes("/rma") ||
    pathname.includes("/disenador") ||
    pathname.includes("/administracion") ||
    pathname.includes("/seguridad") ||
    pathname.includes("/gestion") ||
    pathname.includes("/reportes-comerciales") ||
    // Agente IA de los roles habilitados por el SuperAdmin (lib/agenteia/acceso.ts).
    pathname.includes("/agente-ia") ||
    // Manuales y tutoriales de cada rol (escribe Procesos, lib/manuales/).
    pathname.includes("/manuales") ||
    // Organigrama con las actividades de cada cargo (SuperAdmin, Procesos y RRHH).
    pathname.includes("/organigrama") ||
    // Flujogramas de procesos (SuperAdmin, Procesos y RRHH).
    pathname.includes("/flujogramas") ||
    // Políticas y Acuerdos: publican Procesos y SuperAdmin, leen los roles
    // administrativos (lib/politicas/permisos.ts).
    pathname.includes("/politicas") ||
    // Notas de crédito: entra quien sea responsable de un paso, por correo
    // (lib/notas-credito/acceso.ts); aquí solo se exige la sesión.
    pathname.includes("/notas-credito") ||
    // Solicitudes de personal: gerentes, RRHH y SuperAdmin (lib/solicitudes-personal/tipos.ts).
    pathname.includes("/solicitudes-personal") ||
    // Semáforo de clientes: vendedores, Gerencia de Ventas, SuperAdmin y BI (lib/semaforo-clientes/acceso.ts).
    pathname.includes("/semaforo-clientes") ||
    // Perfiles de clientes de la tienda web: vendedores, gerencia comercial y SuperAdmin (lib/tienda-web/clientes/accesoPanel.ts).
    pathname.includes("/perfiles-clientes") ||
    // Cupo de crédito: vendedores, Gerencia comercial, SuperAdmin y BI (lib/cupo-credito/acceso.ts).
    pathname.includes("/cupo-credito") ||
    // Rotación de inventario: SuperAdmin, BI, Gerencia de Ventas y Oscar de Compras (lib/rotacion-inventario/acceso.ts).
    pathname.includes("/rotacion-inventario") ||
    // Precios faltantes de la tienda web: SuperAdmin, Compras, BI y Gerencia de Ventas (lib/tienda-web/preciosFaltantesTipos.ts).
    pathname.includes("/precios-tienda") ||
    // Tickets de soporte del panel: entra cualquier rol, aquí solo se exige la sesión (lib/tickets/).
    /^\/[a-z]{2}\/tickets(\/|$)/.test(pathname) ||
    // Mapa de clientes (solo cantidades): Diseñador, AdminLeads y SuperAdmin (lib/mapaClientes/acceso.ts).
    /^\/[a-z]{2}\/mapa-clientes(\/|$)/.test(pathname) ||
    // Inventario físico de Valencia, Caracas y Panamá: lo dirige Gerente de Operaciones de cada sede (lib/inventario-fisico/tipos.ts).
    // Los que cuentan usan /conteo-inventario, público: entran con el QR de la jornada.
    /^\/[a-z]{2}\/inventario-fisico(\/|$)/.test(pathname);

  if (isProtectedPath) {
    if (!token) {
      return NextResponse.redirect(new URL(`/${locale}/login`, request.url));
    }

    try {
      // AdminLeads de Panamá con Venezuela elegida entra como Valencia (lib/adminleads/sucursal.ts).
      const payload = payloadSesion(request, (await jwtVerify(token, JWT_SECRET)).payload);

      // Aseguramos que sea string y normalizamos
      const userRole = ((payload.role as string) || "").toLowerCase().trim();
      console.log("DEBUG: Rol detectado en token:", userRole);

      // Definición clara de las constantes de rol
      const isVendedor = userRole === "vendedor" || userRole === "seller";
      const isSuperAdmin = userRole === "superadmin";
      const isAdminLeads = userRole === "adminleads";
      const isGerenciaVentas = userRole === "gerencia de ventas";
      const isGerenciaOperaciones = userRole === "gerente de operaciones";
      const isRecursosHumanos = userRole === "recursos humanos"; // Ajustado a minúsculas por el .toLowerCase()

      // Nueva constante para el rol de Compras
      const isCompras = userRole === "compras";

      // Nueva constante para el rol de RMA (Servicio Técnico)
      const isRma = userRole === "rma";
      // Nueva constante para el rol de Cuentas por Cobrar
      const isCxC = userRole === "cuentas por cobrar";
      // Nueva constante para el rol de Diseñador
      const isDisenador = userRole === "diseñador";
      // Nueva constante para Asistente de Ventas
      const isAsistenteVentas = userRole === "asistente de ventas";
      // Nueva constante para Administración
      const isAdministracion = userRole === "administración";
      // Nueva constante para el rol de Seguridad (Almacén / Control de acceso)
      const isSeguridad = userRole === "seguridad";
      // Rol Almacen (issue #42): prepara el egreso de mercancia y se lo
      // entrega a Seguridad. Vive dentro de /seguridad, no en una ruta propia
      // — sin esto, el guard de la seccion 11 lo redirige antes de llegar a
      // ninguna pantalla del modulo.
      const isAlmacen = userRole === "almacen";
      // Rol Procesos: arma los manuales de procedimiento.
      const isProcesos = userRole === "procesos";
      // Rol IT: entra a Notas de credito (preaprueba).
      const isIt = userRole === "it";
      // Inteligencia de Negocio: tableros de las tres sedes, solo lectura.
      const isBI = userRole === "inteligencia de negocio";
      // Gerente de Marca: solo sus marcas (lib/gerente-marca/).
      const isGerenteMarca = userRole === "gerente de marca";
      // Marketing y Electrodomésticos: solo lee (lib/auth/marketingElectro.ts).
      const isMarketingElectro = userRole === "marketing y electrodomesticos";
      // Marketing y Contenido: AdminLeads sin Leads (lib/auth/marketingContenido.ts).
      const isMarketingContenido = esRolMarketingContenido(userRole);

      // 1. Lógica para Vendedores
      if (pathname.includes("/vendedores") && !isVendedor && !isSuperAdmin) {
        return NextResponse.redirect(
          new URL(`/${locale}/dashboard`, request.url),
        );
      }

      // 2. Lógica para SuperAdmin (solo rutas que NO son stoplight)
      if (pathname.includes("/superadmin") && !pathname.includes("/stoplight") && !isSuperAdmin) {
        return NextResponse.redirect(
          new URL(`/${locale}/dashboard`, request.url),
        );
      }

      // 2b. Lógica para Stoplight Reports (superAdmin + CxC + gerenciaventas + gerenciaoperaciones)
      if (pathname.includes("/superadmin/stoplight") && !isSuperAdmin && !isCxC && !isGerenciaVentas && !isGerenciaOperaciones) {
        return NextResponse.redirect(
          new URL(`/${locale}/dashboard`, request.url),
        );
      }

      // 3. Lógica para Gerente de Ventas (también accede Asistente de Ventas)
      if (
        pathname.includes("/gerente_venta") &&
        !isGerenciaVentas &&
        !isAsistenteVentas &&
        !isSuperAdmin
      ) {
        return NextResponse.redirect(
          new URL(`/${locale}/dashboard`, request.url),
        );
      }

      // 3b. Reportes Comerciales (seccion propia). La encargada es una vendedora
      // que conserva su rol `vendedor`, pero no todos los vendedores entran:
      // acceso = superadmin / gerencia de ventas, o correo en
      // NEXT_PUBLIC_REPORTES_COMERCIALES_EMAILS (ver lib/reportes-comerciales/acceso.ts).
      if (
        pathname.includes("/reportes-comerciales") &&
        !puedeVerReportesComerciales({
          role: userRole,
          email: (payload.email as string) || "",
        })
      ) {
        return NextResponse.redirect(
          new URL(`/${locale}/dashboard`, request.url),
        );
      }

      // 4. Lógica para Gerente de Operaciones
      if (
        pathname.includes("/gerente_operaciones") &&
        !isGerenciaOperaciones &&
        !isSuperAdmin
      ) {
        return NextResponse.redirect(
          new URL(`/${locale}/dashboard`, request.url),
        );
      }

      // 4b. Inteligencia de Negocio: sus páginas son las del SuperAdmin, en
      // /inteligencia_negocio.
      if (pathname.includes("/inteligencia_negocio") && !isBI && !isSuperAdmin) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }

      // 4c. Gerente de Marca. La configuración (qué marcas lleva cada uno)
      // es solo del SuperAdmin.
      if (pathname.includes("/gerente_marca") && !isGerenteMarca && !isSuperAdmin) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }
      // 4d. Marketing y Electrodomésticos.
      if (pathname.includes("/marketing_electrodomesticos") && !isMarketingElectro && !isSuperAdmin) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }
      if (pathname.includes("/gerente_marca/configuracion") && !isSuperAdmin) {
        return NextResponse.redirect(new URL(`/${locale}/gerente_marca`, request.url));
      }

      // 5. Lógica para AdminLeads (BI entra a leer: desplegable Leads y Material POP)
      if (pathname.includes("/adminleads") && !isAdminLeads && !isSuperAdmin && !isGerenciaOperaciones && !isBI && !isMarketingContenido) {
        return NextResponse.redirect(
          new URL(`/${locale}/dashboard`, request.url),
        );
      }
      // 5a. Marketing y Contenido: de /adminleads solo lo que no es de Leads.
      if (pathname.includes("/adminleads") && isMarketingContenido && !RUTAS_MARKETING_CONTENIDO.test(pathname)) {
        return NextResponse.redirect(new URL(`/${locale}${INICIO_MARKETING_CONTENIDO}`, request.url));
      }
      // 5a-bis. Clientes de mercadeo (facturación y crédito): Marketing y Contenido, AdminLeads menos el de Caracas y el SuperAdmin.
      if (/\/adminleads\/clientes(\/|$)/.test(pathname) && !isMarketingContenido && !isSuperAdmin && !(isAdminLeads && Number(payload.cids) !== 10)) {
        return NextResponse.redirect(new URL(`/${locale}/adminleads`, request.url));
      }

      // 5b. Lógica para Diseñador / Productos (acceso: diseñador, adminleads de Valencia cids=9, superAdmin).
      // El AdminLeads de Caracas (cids=10) entra solo a Llegadas (5b-bis), no al resto de /disenador.
      if (pathname.includes("/disenador")) {
        const userCids = Number(payload.cids);
        const adminLeadsLlegadasCaracas = isAdminLeads && userCids === 10 && pathname.includes("/disenador/llegadas");
        // Marketing y Contenido entra solo a Llegadas (Packing List), no a Productos ni al resto.
        const contenidoLlegadas = isMarketingContenido && pathname.includes("/disenador/llegadas");
        if (!isDisenador && !isSuperAdmin && !(isAdminLeads && userCids === 9) && !adminLeadsLlegadasCaracas && !contenidoLlegadas) {
          return NextResponse.redirect(
            new URL(`/${locale}/dashboard`, request.url),
          );
        }
      }

      // 5b-bis. Llegadas (calendario de mercancia): solo Diseñador y AdminLeads
      // de Valencia (cids=9) o Caracas (cids=10), cada uno ve su sede, y
      // superAdmin. Su API ya rechaza otra sede; esto evita que un Diseñador
      // de otra sede abra la pantalla vacia por URL.
      if (pathname.includes("/disenador/llegadas")) {
        const userCids = Number(payload.cids);
        if (!isSuperAdmin && !((isDisenador || isAdminLeads || isMarketingContenido) && (userCids === 9 || userCids === 10))) {
          return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
        }
      }

      // 5b-ter. Mapa de clientes del Diseñador: el AdminLeads de Valencia entra
      // a /disenador, pero esta pantalla es solo del Diseñador (y superAdmin).
      if (pathname.includes("/disenador/mapa-clientes") && !isDisenador && !isSuperAdmin) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }

      // 5b-quater. Mapa de clientes común (/mapa-clientes): Diseñador, AdminLeads
      // y SuperAdmin (lib/mapaClientes/acceso.ts).
      if (/^\/[a-z]{2}\/mapa-clientes(\/|$)/.test(pathname) && !veMapaClientes(userRole)) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }

      // 5c. Lógica para Material POP (acceso: adminleads de Valencia cids=9, superAdmin)
      if (pathname.includes("/adminleads/material-pop")) {
        const userCids = Number(payload.cids);
        if (!isSuperAdmin && !isBI && !((isAdminLeads || isMarketingContenido) && userCids === 9)) {
          return NextResponse.redirect(
            new URL(`/${locale}/dashboard`, request.url),
          );
        }
      }

      // 5d. Solicitudes de Material POP del vendedor: mismo corte por sede que
      // el módulo (Valencia, cids=9).
      if (pathname.includes("/vendedores/material-pop")) {
        const userCids = Number(payload.cids);
        if (!isSuperAdmin && !(isVendedor && userCids === 9)) {
          return NextResponse.redirect(
            new URL(`/${locale}/dashboard`, request.url),
          );
        }
      }

      // 6. Lógica para Recursos Humanos
      if (
        pathname.includes("/recursos_humanos") &&
        !isRecursosHumanos &&
        !isSuperAdmin
      ) {
        return NextResponse.redirect(
          new URL(`/${locale}/dashboard`, request.url),
        );
      }

      // 7. Lógica para Compras. Por carpeta exacta: con `.includes("/compras")`
      // también caía /adminleads/compras-mes (Clientes del mes) y AdminLeads
      // terminaba en el Dashboard.
      // Marketing y Electrodomésticos entra solo a rotación y tendencia.
      const esComprasDeMarketing = isMarketingElectro && /\/compras\/(mayor_rotacion|menor_rotacion|tendencia)(\/|$)/.test(pathname);
      if (/\/compras(\/|$)/.test(pathname) && !isCompras && !isSuperAdmin && !esComprasDeMarketing) {
        return NextResponse.redirect(
          new URL(`/${locale}/dashboard`, request.url),
        );
      }

      // 8. Lógica para RMA (Servicio Técnico)
      if (pathname.includes("/rma") && !isRma && !isSuperAdmin) {
        return NextResponse.redirect(
          new URL(`/${locale}/dashboard`, request.url),
        );
      }

      // 9. Lógica para Cuentas por Cobrar
      // Administracion tambien tiene todas las secciones de CxC (sus APIs la
      // dejan en la sede de su cids, lib/auth/sedeRol.ts).
      // Inteligencia de Negocio (y Marketing y Electrodomésticos, que tiene sus
      // vistas) solo tiene cuatro de sus secciones.
      const esCxCDeBI = /\/cuentas-por-cobrar\/(contado-credito|incobrables|tiempo-cobro|sobregiro)(\/|$)/.test(pathname);
      if (pathname.includes("/cuentas-por-cobrar") && !isCxC && !isSuperAdmin && !isGerenciaOperaciones && !isAdministracion && !((isBI || isMarketingElectro) && esCxCDeBI)) {
        return NextResponse.redirect(
          new URL(`/${locale}/dashboard`, request.url),
        );
      }

      // 10. Lógica para Administración
      if (pathname.includes("/administracion") && !isAdministracion && !isSuperAdmin) {
        return NextResponse.redirect(
          new URL(`/${locale}/dashboard`, request.url),
        );
      }

      // 10b. Manuales: cualquier rol lee los manuales y tutoriales publicados
      // para él (lo filtra /api/manuales); crear y editar, Procesos y el SuperAdmin.
      if (/\/manuales\/(nuevo|[^/]+\/editar)(\/|$)/.test(pathname) && !isProcesos && !isSuperAdmin) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }

      // 10c. Organigrama: SuperAdmin, Procesos y RRHH (los tres lo editan).
      if (pathname.includes("/organigrama") && !isProcesos && !isSuperAdmin && !isRecursosHumanos) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }

      // 10c-bis. Flujogramas: igual que el Organigrama (SuperAdmin, Procesos y RRHH editan).
      if (pathname.includes("/flujogramas") && !isProcesos && !isSuperAdmin && !isRecursosHumanos) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }

      // 10d. Políticas y Acuerdos: leen los roles administrativos; crear y
      // editar, solo Procesos y SuperAdmin.
      if (pathname.includes("/politicas")) {
        if (!puedeVerPoliticas(userRole))
          return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
        if (/\/politicas\/(nuevo|\d+\/editar)(\/|$)/.test(pathname) && !puedeEditarPoliticas(userRole))
          return NextResponse.redirect(new URL(`/${locale}/politicas`, request.url));
      }

      // 10e. Solicitudes de personal: los gerentes que piden, RRHH y SuperAdmin.
      if (pathname.includes("/solicitudes-personal") && !puedeVerSolicitudesPersonal(userRole)) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }

      // 10f. Semáforo de clientes: el vendedor ve su cartera, la gerencia su sede, la dirección todo.
      if (pathname.includes("/semaforo-clientes") && !puedeVerSemaforo(userRole)) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }

      // 10f-ter. Perfiles de clientes de la tienda web: el vendedor los suyos, la gerencia su sede, el SuperAdmin todo.
      if (pathname.includes("/perfiles-clientes") && !puedeVerPerfilesClientes(userRole)) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }

      // 10f-bis. Cupo de crédito: el vendedor ve su cartera, la gerencia su sede, la dirección todo.
      if (pathname.includes("/cupo-credito") && !puedeVerCupo(userRole)) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }

      // 10g. Rotación de inventario: de Compras solo entra Oscar (por correo, lib/rotacion-inventario/acceso.ts).
      if (pathname.includes("/rotacion-inventario") && !puedeVerRotacion(userRole, payload.email)) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }

      // 10h. Precios faltantes de la tienda web: SuperAdmin, Compras, BI y Gerencia de Ventas.
      if (pathname.includes("/precios-tienda") && !puedeVerPreciosFaltantes(userRole)) {
        return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
      }

      // 10i. Inventario físico: solo quien lo dirige (los que cuentan usan /conteo-inventario con el QR).
      // Mientras se desarrolla, solo los correos de CORREOS_EN_DESARROLLO (lib/inventario-fisico/tipos.ts).
      if (/^\/[a-z]{2}\/inventario-fisico(\/|$)/.test(pathname)) {
        if (!puedeEntrarInventario(userRole, payload.cids, payload.email)) {
          return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
        }
      }

      // 11. Lógica para Seguridad (Almacén / Control de acceso)
      // El modulo vive en /seguridad y NO en el dashboard principal.
      // Por eso redirigimos al login del modulo (no al /dashboard comun).
      // Al integrarse al panel hay un solo login: /es/login. El
      // /seguridad/login dedicado se eliminó — con el módulo protegido, esa
      // ruta nunca llegaba a renderizarse (el guard de arriba redirige antes
      // de alcanzar la excepción), así que era código muerto.
      // RMA entra solo al detalle de UN ingreso (llama al cliente y verifica
      // que el acta tenga las 4 firmas y los 4 checks antes de intervenir el
      // equipo) — no al resto del modulo de Seguridad. Por eso no se suma
      // `isRma` al gate general como Almacen: eso abriria tambien el listado
      // de ingresos, despachos y mercancia, que no le corresponden.
      const esIngresoDetalleRma = /^\/(es|en)\/seguridad\/ingreso\/\d+(\/|$)/.test(pathname);
      if (
        pathname.includes("/seguridad") &&
        !isSeguridad &&
        !isAlmacen &&
        !isSuperAdmin &&
        !(isRma && esIngresoDetalleRma)
      ) {
        return NextResponse.redirect(
          new URL(`/${locale}/login`, request.url),
        );
      }
      // Ademas, si Seguridad o Almacen estan logueados e intentan entrar al
      // /dashboard comun, los devolvemos a su modulo (no tienen nada que
      // hacer ahi). El gate de arriba solo cubre entrada al modulo; este
      // cubre la salida hacia el panel general.
      //
      // Match exacto de `/dashboard` como ruta, NO `.includes()`: Almacen
      // ahora tiene su propio dashboard en /seguridad/mercancia/dashboard, que
      // TAMBIEN contiene la substring "/dashboard" — con `.includes()` esta
      // regla se disparaba sobre su propio destino y quedaba en loop infinito
      // de redirect (307 a si misma).
      //
      // Almacen NO va a `/seguridad` (ese es el home de Seguridad para RMA:
      // ingresos/despachos, con un dashboard que llama a
      // /api/seguridad/dashboard, exclusivo de Seguridad). Almacen tiene su
      // propio dashboard (KPIs de sus egresos) en /seguridad/mercancia/dashboard.
      const esDashboardComun = /^\/(es|en)\/dashboard(\/|$)/.test(pathname);
      if (esDashboardComun && isAlmacen) {
        return NextResponse.redirect(
          new URL(`/${locale}/seguridad/mercancia/dashboard`, request.url),
        );
      }
      if (esDashboardComun && isSeguridad) {
        return NextResponse.redirect(
          new URL(`/${locale}/seguridad`, request.url),
        );
      }
      // RMA tiene su propio dashboard en /rma (el item "Dashboard" de su
      // sidebar ya apunta ahi); el general le mostraba KPIs de ventas en 0.
      if (esDashboardComun && isRma) {
        return NextResponse.redirect(new URL(`/${locale}/rma`, request.url));
      }
      // El Diseñador tiene su propio dashboard en /disenador/dashboard: el
      // general no es su inicio (no hay loop: el regex es de /dashboard exacto).
      if (esDashboardComun && isProcesos) {
        return NextResponse.redirect(new URL(`/${locale}/manuales`, request.url));
      }
      // IT no tiene dashboard: su inicio es Notas de credito.
      if (esDashboardComun && isIt) {
        return NextResponse.redirect(new URL(`/${locale}/notas-credito`, request.url));
      }
      // Inteligencia de Negocio tiene su Dashboard en /inteligencia_negocio.
      if (esDashboardComun && isBI) {
        return NextResponse.redirect(new URL(`/${locale}/inteligencia_negocio`, request.url));
      }
      // El Gerente de Marca tiene su Dashboard en /gerente_marca.
      if (esDashboardComun && isGerenteMarca) {
        return NextResponse.redirect(new URL(`/${locale}/gerente_marca`, request.url));
      }
      if (esDashboardComun && isMarketingElectro) {
        return NextResponse.redirect(new URL(`/${locale}/marketing_electrodomesticos`, request.url));
      }
      if (esDashboardComun && isDisenador) {
        return NextResponse.redirect(
          new URL(`/${locale}/disenador/dashboard`, request.url),
        );
      }
      // El gate de la seccion 11 deja pasar a Almacen por CUALQUIER ruta bajo
      // /seguridad (incluida la bare /seguridad), asi que no basta con
      // atajar el /dashboard -> /seguridad de arriba: si Almacen entra
      // directo a /seguridad (link viejo, favorito, historial), cae en el
      // mismo home de RMA que no le corresponde. Solo la ruta exacta, no sus
      // subrutas (/seguridad/mercancia/... si deben renderizar).
      if (/^\/(es|en)\/seguridad\/?$/.test(pathname) && isAlmacen) {
        return NextResponse.redirect(
          new URL(`/${locale}/seguridad/mercancia/dashboard`, request.url),
        );
      }
    } catch (e) {
      console.error("Error en middleware:", e);
      return NextResponse.redirect(new URL(`/${locale}/login`, request.url));
    }
  }

  return response;
}

export const config = {
  // Las paginas siguen excluyendo /api (ese tramo del middleware es
  // auth-por-cookie con redirects, pensado para paginas). /api/:path* es un
  // segundo matcher aparte, solo para el chequeo de Origin de
  // verificarOrigenApi() — ver el branch al inicio de middleware().
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)", "/api/:path*"],
};
