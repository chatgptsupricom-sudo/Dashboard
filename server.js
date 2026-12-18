// const { createServer } = require("http");
// const { Server } = require("socket.io");
// const next = require("next");

// const dev = process.env.NODE_ENV !== "production";
// const app = next({ dev });
// const handle = app.getRequestHandler();

// app.prepare().then(() => {
//   const httpServer = createServer((req, res) => handle(req, res));

//   // Configuración de Socket.io con CORS permitido para desarrollo local
//   const io = new Server(httpServer, {
//     cors: {
//       origin: [
//         "https://dashboard-test-dashboard.larlxe.easypanel.host",
//         "https://panel.supricom.com.ve",
//       ],
//       methods: ["GET", "POST"],
//       credentials: true,
//     },
//   });

//   // Hacemos que la instancia sea global para acceder desde las rutas de API
//   global.io = io;

//   io.on("connection", (socket) => {
//     console.log(`Cliente conectado: ${socket.id}`);

//     // Manejo de desconexión
//     socket.on("disconnect", () => {
//       console.log(`Cliente desconectado: ${socket.id}`);
//     });
//   });

//   // Escuchamos en el puerto 3000
//   const PORT = process.env.PORT || 3000;
//   httpServer.listen(PORT, (err) => {
//     if (err) throw err;
//     console.log(`> Servidor listo en http://localhost:${PORT}`);
//   });
// });
const { createServer } = require("http");
const { Server } = require("socket.io");
const next = require("next");
const jwt = require("jsonwebtoken");

// ==========================================
// MODO DEMO (lib/demo/modo.ts)
// ==========================================
// El deploy de demo (DEMO_MODE=1) muestra el panel con datos inventados. Ahí
// no corre ningún cron (avisos, cierres, correos) y el servidor no puede
// salir a internet: si a ese deploy se le copiaron por error claves reales
// (Meta, OpenAI, n8n, Binance…), igual no llega a usarlas. Odoo no se llama
// (lib/odoo.ts contesta con lib/demo/odooFalso.ts) y la MySQL tiene que ser
// una base cuyo nombre diga «demo» (lib/db.ts).
const MODO_DEMO = process.env.DEMO_MODE === "1";
const cron = MODO_DEMO ? { schedule: () => null } : require("node-cron");
if (MODO_DEMO) {
  const LOCALES = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);
  const hostDe = (destino) => {
    try {
      if (typeof destino === "string") return new URL(destino).hostname;
      if (destino instanceof URL) return destino.hostname;
      if (destino && typeof destino === "object") return destino.hostname || destino.host || "localhost";
    } catch {}
    return "localhost";
  };
  const bloqueado = (host) => !LOCALES.has(String(host || "localhost").replace(/:\d+$/, ""));
  const errorDemo = (host) => new Error(`[demo] sin salida a internet (${host})`);

  for (const mod of [require("http"), require("https")]) {
    for (const nombre of ["request", "get"]) {
      const original = mod[nombre];
      mod[nombre] = function (destino, ...resto) {
        const host = hostDe(destino);
        if (bloqueado(host)) throw errorDemo(host);
        return original.call(this, destino, ...resto);
      };
    }
  }
  const fetchOriginal = globalThis.fetch;
  if (fetchOriginal) {
    globalThis.fetch = (destino, ...resto) => {
      const host = hostDe(destino instanceof Request ? destino.url : destino);
      if (bloqueado(host)) return Promise.reject(errorDemo(host));
      return fetchOriginal(destino, ...resto);
    };
  }
  console.log("> MODO DEMO: datos inventados, sin cron y sin salida a internet.");
}

const dev = process.env.NODE_ENV !== "production";
const app = next({ dev });
const handle = app.getRequestHandler();

// Mismo origen que la pagina que abre el socket, para cualquier deploy de
// EasyPanel (el subdominio de prueba cambia con cada branch/entorno, asi
// que no se puede dejar una lista fija de nombres) mas la produccion real y
// localhost. Antes esto era `origin: true` (cualquier sitio), que con
// `credentials: true` dejaba que una pagina externa abriera el socket
// usando la cookie de sesion de quien la visitara y recibiera sus eventos.
function origenPermitido(origin, callback) {
  if (!origin) return callback(null, true);
  try {
    const host = new URL(origin).hostname;
    const ok =
      host === "localhost" ||
      host.endsWith(".easypanel.host") ||
      host.endsWith(".supricom.com.ve");
    callback(null, ok);
  } catch {
    callback(null, false);
  }
}

// El "quien sos" de cada socket se resuelve UNA vez, aca, verificando el
// JWT de la cookie de sesion (la misma que ya manda el navegador en el
// handshake por ser mismo origen) — nunca del valor que el cliente decida
// mandar por `join_user_room`. Antes cualquiera podia unirse a la sala de
// notificaciones de otro usuario adivinando su id numerico.
function sesionDelSocket(socket) {
  try {
    const cookieHeader = socket.handshake.headers.cookie || "";
    const crudo = cookieHeader
      .split(";")
      .map((c) => c.trim())
      .find((c) => c.startsWith("token="));
    if (!crudo) return null;
    const token = decodeURIComponent(crudo.slice("token=".length));
    const secret = (process.env.JWT_SECRET || "").trim();
    if (!secret) return null;
    return jwt.verify(token, secret);
  } catch {
    return null;
  }
}

// Sala de Mercancia en vivo de esta sesion.
//
// El movimiento de un camion solo le importa a la sucursal donde pasa, y
// mandarselo a las tres seria contarle a Caracas lo que carga Valencia. La
// sala sale del JWT ya verificado, no de lo que el cliente pida: unirse a la
// sucursal ajena tendria que ser imposible aunque alguien lo intente.
// superadmin escucha `mercancia_todas`, a donde va copia de todo. Compras
// escucha `compras`: carga los packing list de las tres sucursales y quiere
// saber cuando llega y cuando se cierra cada uno.
//
// Almacen entra ademas a `almacen_<cids>`: la recepcion por packing list es
// solo de Almacen (y Compras), y mandarla a `mercancia_<cids>` se la
// contaria tambien a Seguridad, que ya no participa del ingreso.
function salasMercancia(sesion) {
  const rol = String(sesion?.role || "").toLowerCase().trim();
  if (rol === "superadmin") return ["mercancia_todas"];
  if (rol === "compras") return ["compras"];
  if (rol !== "seguridad" && rol !== "almacen") return [];
  const cids = Number(sesion?.cids);
  if (!Number.isFinite(cids) || cids <= 0) return [];
  return rol === "almacen" ? [`mercancia_${cids}`, `almacen_${cids}`] : [`mercancia_${cids}`];
}

// Sala del inventario fisico (lib/inventario-fisico/datos.ts, `avisar`):
// el aviso solo dice "algo cambio" y cada pantalla vuelve a pedir lo suyo
// con su sesion. Cada uno (superadmin, quien dirige y Almacen) escucha
// solo la sala de la sede de su cids: nadie elige sede.
// Mientras la seccion se desarrolla solo escuchan estos correos: copia de
// CORREOS_EN_DESARROLLO de lib/inventario-fisico/tipos.ts (las dos listas
// iguales, lo revisa scripts/check-inventario-fisico.cjs).
const CORREOS_INVENTARIO_EN_DESARROLLO = [
  "lino@supricom.com.ve",
  "rangel.hernandez@supricom.com.ve",
  "almacen@supricom.com",
  "contabilidad@supricom.com",
  "auditoria@supricom.com.ve",
  "azampetti@supricom.com.ve",
];

// Sedes con inventario fisico (SEDES_INVENTARIO de lib/inventario-fisico/tipos.ts):
// Valencia, Caracas y Panama, cada una con su jornada y su sala.
const SEDES_INVENTARIO_FISICO = [9, 10, 7];

// Quien elige la sede del inventario (la induccion en las tres sedes): copia
// de CORREOS_ELIGEN_SEDE de lib/inventario-fisico/tipos.ts (las dos listas
// iguales, lo revisa scripts/check-inventario-fisico.cjs). Escucha las tres.
const CORREOS_INVENTARIO_ELIGEN_SEDE = ["lino@supricom.com.ve"];

function salasInventario(sesion) {
  const rol = String(sesion?.role || "").toLowerCase().trim();
  const cids = Number(sesion?.cids);
  const sedeValida = SEDES_INVENTARIO_FISICO.includes(cids);
  const correo = String(sesion?.email || "").toLowerCase().trim();
  const elige = !!correo && CORREOS_INVENTARIO_ELIGEN_SEDE.includes(correo);
  if (CORREOS_INVENTARIO_EN_DESARROLLO.length) {
    if (!correo || !CORREOS_INVENTARIO_EN_DESARROLLO.includes(correo)) return [];
    if (elige) return SEDES_INVENTARIO_FISICO.map((c) => `inventario_${c}`);
    // Quien desarrolla escucha la de su sede, como la escucharia su rol.
    return sedeValida ? [`inventario_${cids}`] : [];
  }
  if (elige) return SEDES_INVENTARIO_FISICO.map((c) => `inventario_${c}`);
  // Cada uno, tambien el superadmin, escucha solo la sede de su cids.
  if (!sedeValida) return [];
  if (rol !== "superadmin" && rol !== "gerente de operaciones" && rol !== "almacen") return [];
  return [`inventario_${cids}`];
}

app.prepare().then(() => {
  const httpServer = createServer((req, res) => handle(req, res));

  const io = new Server(httpServer, {
    cors: {
      origin: origenPermitido,
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  // Hacemos que la instancia sea global para acceder desde las rutas de API
  global.io = io;

  io.on("connection", (socket) => {
    console.log(`Cliente conectado: ${socket.id}`);
    const sesion = sesionDelSocket(socket);
    socket.data.userId = sesion?.sub || null;

    // Mercancia en vivo: la sala se resuelve al conectar, sin que el cliente
    // pida nada — asi el listado, el detalle y los dashboards se enteran de
    // una carga o una verificacion sin recargar la pagina.
    const salas = [...salasMercancia(sesion), ...salasInventario(sesion)];
    if (salas.length) {
      socket.join(salas);
      console.log(`Socket ${socket.id} unido a sala(s) ${salas.join(", ")}`);
    }

    socket.on("join_user_room", () => {
      if (!socket.data.userId) return;
      const room = `user_${socket.data.userId}`;
      socket.join(room);
      console.log(`Socket ${socket.id} unido a sala ${room}`);
    });

    // Manejo de desconexión
    socket.on("disconnect", () => {
      console.log(`Cliente desconectado: ${socket.id}`);
    });
  });

  const PORT = process.env.PORT || 3000;

  // ==========================================
  // CONFIGURACIÓN DE STOPLIGHT REPORTS (CRON)
  // ==========================================

  // Se ejecuta Miércoles (3) y Viernes (5) a las 20:00 (8:00 PM)
  cron.schedule(
    "0 20 * * 3,5",
    async () => {
      console.log(
        `[${new Date().toISOString()}] Ejecutando cron de KPIs (Miércoles/Viernes 8 PM)...`,
      );

      try {
        const response = await fetch(
          `http://localhost:${PORT}/api/cron/calculate-kpis`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${process.env.CRON_SECRET}`,
            },
          },
        );

        const data = await response.json();

        if (response.ok) {
          console.log("KPIs actualizados exitosamente:", data);
          // Opcional: Emitir evento por socket para refrescar el panel en tiempo real
          if (global.io) {
            global.io.emit("kpis_updated", {
              message: "Nuevos KPIs calculados",
            });
          }
        } else {
          console.error("Fallo al actualizar KPIs:", data);
        }
      } catch (error) {
        console.error(
          "Error de red al intentar ejecutar el cron:",
          error.message,
        );
      }
    },
    {
      scheduled: true,
      timezone: "America/Caracas",
    },
  );

  // ==========================================
  // ALERTA DE EQUIPOS PENDIENTES DE DESPACHO (CRON) - issue #37
  // ==========================================

  // Todos los dias habiles a las 10:00. Diario alcanza: el umbral se mide en
  // dias, revisarlo mas seguido solo repetiria el mismo aviso. Y de lunes a
  // viernes porque el almacen no despacha el fin de semana, asi que avisar
  // sabado y domingo seria ruido que ademas ensena a ignorar la alerta.
  cron.schedule(
    "0 10 * * 1-5",
    async () => {
      console.log(
        `[${new Date().toISOString()}] Revisando ingresos pendientes de despacho...`,
      );

      try {
        const response = await fetch(
          `http://localhost:${PORT}/api/cron/check-ingresos-pendientes`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${process.env.CRON_SECRET}`,
            },
          },
        );

        const data = await response.json();

        if (response.ok) {
          console.log("Revision de pendientes lista:", data);
        } else {
          console.error("Fallo la revision de pendientes:", data);
        }
      } catch (error) {
        console.error(
          "Error de red al revisar ingresos pendientes:",
          error.message,
        );
      }
    },
    {
      scheduled: true,
      timezone: "America/Caracas",
    },
  );

  // ==========================================
  // PLAZOS DEL TALLER DE RMA POR CORREO (lib/rma/alertasCorreo.ts)
  // ==========================================

  // Cada hora de 8:00 a 18:00, lo que vencio y no se aviso (equipo que no
  // llega -> cliente; diagnostico de 48 h -> RMA de la sede; 7.o dia habil ->
  // RMA de la sede y Super Admin). A las 8:00 ademas, el resumen de cada sede
  // a su RMA. De lunes a viernes, como los plazos; lo que vence de noche o en
  // fin de semana sale a las 8:00 del dia habil siguiente.
  const avisarPlazosRma = async (query) => {
    try {
      const response = await fetch(
        `http://localhost:${PORT}/api/cron/alertas-plazos-rma?${query}`,
        { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } },
      );
      const data = await response.json();
      if (response.ok) console.log("Plazos de RMA:", data);
      else console.error("Fallo el aviso de plazos de RMA:", data);
    } catch (error) {
      console.error("Error de red al avisar plazos de RMA:", error.message);
    }
  };
  cron.schedule("0 8-18 * * 1-5", () => avisarPlazosRma("modo=avisos"), {
    scheduled: true,
    timezone: "America/Caracas",
  });
  cron.schedule("5 8 * * 1-5", () => avisarPlazosRma("modo=resumen"), {
    scheduled: true,
    timezone: "America/Caracas",
  });
  console.log(
    "> Cron programado: plazos de RMA por correo, L-V cada hora 8-18 (avisos) y 8:05 (resumen) (America/Caracas)",
  );

  // ==========================================
  // CIERRE AUTOMATICO DEL REPORTE DE VENTAS TRIMESTRAL
  // (sedes/marcas segun REPORTES_COMERCIALES_CRON, default 7:EZVIZ = Panama)
  // ==========================================

  // Dia 5 de enero/abril/julio/octubre a las 06:00: genera el reporte del
  // trimestre que acaba de cerrar, lo guarda y (si hay webhook) lo manda a n8n.
  // El dia 5 da margen para que entren facturas rezagadas antes de congelar.
  cron.schedule(
    "0 6 5 1,4,7,10 *",
    async () => {
      console.log(
        `[${new Date().toISOString()}] Generando cierre del reporte trimestral...`,
      );
      try {
        const response = await fetch(
          `http://localhost:${PORT}/api/cron/reporte-trimestral`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
          },
        );
        const data = await response.json();
        if (response.ok) {
          console.log("Cierre trimestral listo:", JSON.stringify(data));
        } else {
          console.error("Fallo el cierre trimestral:", data);
        }
      } catch (error) {
        console.error("Error de red en el cierre trimestral:", error.message);
      }
    },
    {
      scheduled: true,
      timezone: "America/Caracas",
    },
  );

  // ==========================================
  // AUTO-REFRESH DE VENTAS: detección de cambios en Odoo
  // ==========================================

  // Cada minuto: consulta a Odoo si hubo altas/ediciones recientes de facturas
  // de cliente u órdenes de venta en las sedes. La ruta emite por Socket.io el
  // evento `ventas_actualizado` cuando los hay, y las vistas abiertas
  // (Reporte Diario, Dashboard, Reporte Trimestral, Reporte de Ventas) se
  // refrescan solas. Es UNA consulta liviana por minuto, no una por pestaña.
  cron.schedule(
    "* * * * *",
    async () => {
      try {
        const response = await fetch(
          `http://localhost:${PORT}/api/ventas/detectar-cambios`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
          },
        );
        if (!response.ok) {
          console.error(
            "detectar-cambios respondió",
            response.status,
            await response.text().catch(() => ""),
          );
        }
      } catch (error) {
        console.error("Error en detectar-cambios:", error.message);
      }
    },
    {
      scheduled: true,
      timezone: "America/Caracas",
    },
  );

  // ==========================================
  // INICIO DEL SERVIDOR
  // ==========================================
  httpServer.listen(PORT, (err) => {
    if (err) throw err;
    console.log(`> Servidor listo en http://localhost:${PORT}`);
    console.log(
      `> Cron programado: Miércoles y Viernes a las 8:00 PM (America/Caracas)`,
    );
    console.log(
      `> Cron programado: alerta de pendientes de despacho, L-V 10:00 AM (America/Caracas)`,
    );
    console.log(
      `> Cron programado: cierre del reporte trimestral, dia 5 de ene/abr/jul/oct 06:00 (America/Caracas)`,
    );
  });
});
