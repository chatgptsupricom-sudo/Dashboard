import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROLES_ADMINISTRACION } from "@/lib/administracion/auth";
import {
  ArchivoIlegible,
  asignarMovimiento,
  marcarImpresos,
  borrarMovimientosSemana,
  capturaPorHuella,
  comprobantePorHuella,
  conciliacion,
  semanaValida,
  TODAS_LAS_SEMANAS,
  clienteDelArchivo,
  diaDeCarpeta,
  eliminarComprobante,
  fechaConCarpeta,
  fechaSinComprobante,
  guardarComprobante,
  guardarMovimientos,
  hayIA,
  huella,
  leerComprobante,
  leerEstadoDeCuenta,
  leerEstadoExcel,
  movimientosBorrables,
  NOMBRE_SEDE,
  registradasEnOdoo,
  registrosOdooDePagos,
  posiblesEnOdoo,
  type PosibleOdoo,
  conRegistroOdoo,
  esRolCxC,
  esLado,
  ROL_CXC,
  rangoSemana,
  sedeBinance,
} from "@/lib/administracion/binance";
import { respuestaSedeNoPermitida } from "@/lib/auth/sedeRol";
import { aprenderPagadores } from "@/lib/administracion/binancePagadores";
import { descargarDeDrive, ErrorDrive } from "@/lib/administracion/googleDrive";

const MAX_BYTES = 8 * 1024 * 1024;
const TIPOS = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

// GET /api/administracion/binance?semana=YYYY-MM-DD (lunes)[&lado=salida]
// Comprobantes de la semana cruzados con Binance Pay + pagos sin comprobante.
// lado=salida: los pagos que hicimos nosotros (solo Administracion).
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, [...ROLES_ADMINISTRACION, ROL_CXC]);
  if (auth.error) return auth.error;
  const semana = request.nextUrl.searchParams.get("semana") || "";
  if (!semanaValida(semana)) {
    return NextResponse.json({ error: "La semana debe ser un lunes (YYYY-MM-DD) o «todas»" }, { status: 400 });
  }
  const sede = sedeBinance(auth.payload);
  if (sede === undefined) return respuestaSedeNoPermitida();
  const lado = request.nextUrl.searchParams.get("lado") === "salida" ? "salida" : "entrada";
  if (lado === "salida" && esRolCxC(auth.payload)) {
    return NextResponse.json({ error: "Las salidas las concilia Administración" }, { status: 403 });
  }
  try {
    // ?vista=comprobantes: lo que ve Cuentas por Cobrar al subir, solo los
    // comprobantes de la semana con su estado (sin el estado de cuenta).
    if (request.nextUrl.searchParams.get("vista") === "comprobantes") {
      const { comprobantes } = await conciliacion(semana, sede);
      return NextResponse.json({ success: true, semana, comprobantes: await conRegistroOdoo(comprobantes) });
    }
    // Cuentas por Cobrar ve los conciliados que todavia no registro en Odoo y
    // los pagos de su sede sin comprobante (no los pendientes). ?vista=cxc: la misma vista para
    // el SuperAdmin y Administracion.
    const esCxC = esRolCxC(auth.payload);
    if (esCxC || request.nextUrl.searchParams.get("vista") === "cxc") {
      const { comprobantes, sinComprobante } = await conciliacion(semana, sede);
      const conciliados = comprobantes.filter((c) => c.estado === "conciliado" || c.estado === "manual");
      let registradas: Set<string>;
      // Lo que pudo ser el registro en Odoo de lo que no se halló por el ID de orden: solo para revisar.
      const posibles = new Map<string, PosibleOdoo>();
      const usados = new Set<string>();
      try {
        registradas = await registradasEnOdoo(conciliados, { posibles, usados });
      } catch (e: any) {
        console.error("[binance] pagos en Odoo:", e?.message);
        return NextResponse.json({ error: "No se pudo consultar en Odoo qué pagos ya están registrados" }, { status: 502 });
      }
      // Si Odoo falla aquí, los sin comprobante salen igual con odoo: undefined ("sin dato").
      const enOdoo = await registrosOdooDePagos(sinComprobante).catch((e: any) => {
        console.error("[binance] sin comprobante en Odoo:", e?.message);
        return null;
      });
      // El cliente del cobro de Odoo es de quien pago: se aprende (binance_pagadores).
      if (enOdoo) {
        await aprenderPagadores(
          sinComprobante.flatMap((p) => {
            const r = enOdoo.get(p.id);
            return r?.cliente ? [{ pagador: p.pagador, cliente: r.cliente, companyId: r.companyId ?? null }] : [];
          }),
          "odoo",
        ).catch((e: any) => console.error("[binance] pagadores:", e?.message));
        enOdoo.forEach((r) => usados.add(`${r.modelo}:${r.id}`));
        await posiblesEnOdoo(
          sinComprobante
            .filter((p) => !enOdoo.has(p.id))
            .map((p) => ({ clave: p.id, monto: p.monto, fecha: p.fecha, nombres: p.clientes || [] })),
          usados,
        )
          .then((m) => m.forEach((p, k) => posibles.set(k, p)))
          .catch((e: any) => console.error("[binance] posibles sin comprobante:", e?.message));
      }
      return NextResponse.json({
        success: true,
        semana,
        conciliados: conciliados
          .filter((c) => !registradas.has(c.orderId))
          .map((c) => ({ ...c, posibleOdoo: posibles.get(c.orderId) ?? null })),
        registrados: conciliados.filter((c) => registradas.has(c.orderId)).length,
        // Lineas del estado de cuenta que ningun comprobante tomo: lo que falta
        // pedirle al cliente. La cuenta de Binance es una para las tres sedes y el
        // estado de cuenta lo sube cualquiera (hoy Caracas): no se filtra por sede, salvo lo que otra sede ya registró en Odoo.
        // odoo: el cobro de Odoo de ese pago (registrado sin comprobante), null = no está, undefined = Odoo no respondió.
        // Dos lecturas del mismo pago (una con la hora corrida) dan el mismo cobro de Odoo: va una.
        sinComprobante: sinComprobante
          // posibleOdoo: un cobro o asiento que puede ser el suyo sin el ID de orden (no cuenta como registrado).
          .map((p) => ({ ...p, odoo: enOdoo ? (enOdoo.get(p.id) ?? null) : undefined, posibleOdoo: posibles.get(p.id) ?? null }))
          .filter((p, i, todos) => !p.odoo || todos.findIndex((q) => q.odoo?.modelo === p.odoo!.modelo && q.odoo?.id === p.odoo!.id) === i)
          // Un pago que otra sede ya registró en su Odoo es de esa sede: no se le
          // muestra a esta (dic-2026, Caracas veía los registrados en Valencia).
          // El SuperAdmin (sede null) ve todos.
          .filter((p) => sede === null || !p.odoo || Number(p.odoo.companyId) === Number(sede)),
      });
    }
    const [datos, borrables] = await Promise.all([
      conciliacion(semana, sede, lado),
      // Con todas las semanas no se ofrece borrar el estado de cuenta (se borra por semana).
      semana === TODAS_LAS_SEMANAS ? Promise.resolve(0) : movimientosBorrables(semana, sede),
    ]);
    // Las salidas son pagos nuestros: no llevan el ID de orden en un cobro de Odoo.
    const comprobantes = lado === "entrada" ? await conRegistroOdoo(datos.comprobantes) : datos.comprobantes;
    return NextResponse.json({ success: true, semana, ...datos, comprobantes, borrables });
  } catch (e: any) {
    console.error("[binance] conciliacion:", e?.message);
    return NextResponse.json({ error: "No se pudo cargar la conciliación" }, { status: 500 });
  }
}

/** Mensaje de un comprobante repetido: de otra sede no se dice quien lo subio (la tabla es de las tres). */
function respuestaRepetido(
  orderId: string,
  previo: { subidoPor: string; companyId: number | null },
  cids: number | null,
  mismoArchivo: boolean,
) {
  const otraSede = previo.companyId !== null && previo.companyId !== cids;
  const error = otraSede
    ? `El ID de orden ${orderId} ya está cargado en ${NOMBRE_SEDE[previo.companyId!] || "otra sede"}: ` +
      "puede que el cliente haya pasado el mismo comprobante en otra sede"
    : mismoArchivo
      ? `Este archivo ya estaba cargado (ID de orden ${orderId}, ${previo.subidoPor})`
      : `El ID de orden ${orderId} ya estaba cargado (${previo.subidoPor})`;
  return NextResponse.json({ error, repetido: true, otraSede }, { status: 409 });
}

// POST /api/administracion/binance (multipart: archivo [, tipo=estado] [, lado=salida]) — un
// archivo por llamada: la pantalla manda varios a la vez y muestra el avance.
// Con tipo=estado se sube un estado de cuenta (captura, PDF o reporte Excel).
// Un archivo que ya se subio (misma huella SHA-256) no se vuelve a leer con la
// IA: al subir otra vez una carpeta entera solo se paga lo nuevo.
export async function POST(request: NextRequest) {
  // Los comprobantes los sube Cuentas por Cobrar (y Administracion como respaldo);
  // el estado de cuenta, solo Administracion.
  const auth = await requireRoles(request, [...ROLES_ADMINISTRACION, ROL_CXC]);
  if (auth.error) return auth.error;
  const sede = sedeBinance(auth.payload);
  if (sede === undefined) return respuestaSedeNoPermitida();
  const cidsToken = Number(auth.payload?.cids);
  const cids = Number.isInteger(cidsToken) ? cidsToken : null;
  const email = String(auth.payload?.email || "");
  try {
    const form = await request.formData();
    const esEstado = form.get("tipo") === "estado";
    if (esEstado && esRolCxC(auth.payload)) {
      return NextResponse.json({ error: "El estado de cuenta lo sube Administración" }, { status: 403 });
    }
    // drive_id: el archivo esta en la carpeta de Google Drive que se pego; se baja aca.
    const driveId = form.get("drive_id");
    let archivo: { name: string; type: string };
    let datos: Buffer;
    if (typeof driveId === "string" && driveId) {
      const d = await descargarDeDrive(driveId);
      archivo = { name: d.nombre, type: d.mime };
      datos = d.datos;
    } else {
      const subido = form.get("archivo");
      if (!(subido instanceof File) || subido.size === 0) {
        return NextResponse.json({ error: "Falta el archivo" }, { status: 400 });
      }
      if (subido.size > MAX_BYTES) {
        return NextResponse.json({ error: "El archivo pesa más de 8 MB" }, { status: 413 });
      }
      archivo = subido;
      datos = Buffer.from(await subido.arrayBuffer());
    }
    const esExcel = esEstado && /\.xlsx$/i.test(archivo.name);
    if (!esExcel && !TIPOS.has(archivo.type)) {
      const error = esEstado ? "Solo fotos (JPG, PNG, WEBP), PDF o Excel (.xlsx)" : "Solo fotos (JPG, PNG, WEBP) o PDF";
      return NextResponse.json({ error }, { status: 415 });
    }
    if (!esExcel && !hayIA()) {
      return NextResponse.json({ error: "Falta configurar OPENAI_API_KEY en el servidor" }, { status: 503 });
    }
    const sha = huella(datos);
    if (esEstado) {
      // Uno subido antes de guardar las salidas se vuelve a leer, para sacarle los pagos enviados.
      const previo = await capturaPorHuella(sha);
      // El Excel se puede volver a aplicar para recuperar filas borradas de una semana o una carga parcial.
      if (previo?.conSalidas && !esExcel) {
        return NextResponse.json({ success: true, estado: true, yaEstaba: true, recibidos: 0, enviados: 0, nuevos: 0, repetidos: 0 });
      }
      const lectura = esExcel ? leerEstadoExcel(datos) : null;
      const { movs, leidas, captura } = lectura
        ? { movs: lectura, leidas: lectura.length, captura: null }
        : await leerEstadoDeCuenta(datos, archivo.type);
      if (!leidas) {
        return NextResponse.json({ error: "No parece un estado de cuenta de Binance Pay" }, { status: 422 });
      }
      // SuperAdmin (sede null): sus pagos solo los borra el SuperAdmin.
      const r = await guardarMovimientos(
        movs,
        { email, sede },
        { datos, nombre: archivo.name, sha, captura },
        previo?.id ?? null,
      );
      return NextResponse.json({ success: true, estado: true, leidas, ...r });
    }
    const lado = form.get("lado") === "salida" ? "salida" : "entrada";
    if (lado === "salida" && esRolCxC(auth.payload)) {
      return NextResponse.json({ error: "Los comprobantes de las salidas los sube Administración" }, { status: 403 });
    }
    const mismo = await comprobantePorHuella(sha);
    if (mismo) return respuestaRepetido(mismo.orderId, mismo, cids, true);
    const leido = await leerComprobante(datos, archivo.type);
    // Una captura recortada puede no traer la fecha: se toma el dia de la carpeta
    // ("02-10-2026/Cliente.jpg") con la hora del reloj del telefono si se ve, y
    // si tampoco hay carpeta con fecha, va a la semana elegida.
    let fecha: { fechaMs: number; estimada: boolean; soloDia: boolean; horaTelefono: boolean };
    const dia = diaDeCarpeta(String(form.get("carpeta") || ""));
    if (leido.fechaMs !== null) {
      fecha = { fechaMs: leido.fechaMs, estimada: false, soloDia: false, horaTelefono: false };
    } else if (dia !== null) {
      fecha = fechaConCarpeta(dia, leido.horaTelefono);
    } else {
      const enSemana = await fechaSinComprobante(leido.orderId, String(form.get("semana") || ""), lado);
      if (!enSemana) {
        return NextResponse.json({ error: "El comprobante no trae la fecha y falta la semana" }, { status: 400 });
      }
      fecha = { ...enSemana, soloDia: false, horaTelefono: false };
    }
    const r = await guardarComprobante(
      { ...leido, ...fecha },
      { nombre: archivo.name, mime: archivo.type, datos },
      { email, cids },
      lado,
    );
    if ("repetido" in r) return respuestaRepetido(leido.orderId, r.repetido, cids, false);
    return NextResponse.json({
      success: true,
      id: r.id,
      orderId: leido.orderId,
      monto: leido.monto,
      moneda: leido.moneda,
      fecha: new Date(fecha.fechaMs).toISOString(),
      fechaEstimada: fecha.estimada,
      soloDia: fecha.soloDia,
      horaTelefono: fecha.horaTelefono,
      cliente: clienteDelArchivo(archivo.name),
    });
  } catch (e: any) {
    if (e instanceof ArchivoIlegible || e instanceof ErrorDrive) {
      return NextResponse.json({ error: e.message }, { status: 422 });
    }
    // Saturada aun despues de los reintentos del SDK: 429 para que la pantalla
    // espere y lo vuelva a mandar.
    if (e?.status === 429 && !/quota|billing|credit/i.test(String(e?.message))) {
      return NextResponse.json({ error: "La IA está saturada, se reintenta en unos segundos" }, { status: 429 });
    }
    // Error de la API de OpenAI o de Claude (los dos SDK traen `status`): sin
    // saldo, key mala, saturada... el mensaje del proveedor dice cual.
    if (typeof e?.status === "number") {
      return NextResponse.json(
        { error: `La IA no pudo leer el archivo: ${String(e.message).slice(0, 200)}` },
        { status: 422 },
      );
    }
    console.error("[binance] subir archivo:", e?.message);
    // Pantalla interna: el detalle ayuda a saber si fallo la IA o la base.
    return NextResponse.json(
      { error: `No se pudo procesar el archivo (${String(e?.message || "error").slice(0, 160)})` },
      { status: 500 },
    );
  }
}

// PATCH /api/administracion/binance {id, movimiento_id} — amarrar a mano un
// comprobante con un pago del estado de cuenta (movimiento_id null = soltarlo).
// PATCH {impresos: [id...]} — se imprimieron las hojas de esos conciliados.
export async function PATCH(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_ADMINISTRACION);
  if (auth.error) return auth.error;
  const b = await request.json().catch(() => ({}));
  if (Array.isArray(b?.impresos)) {
    const ids = b.impresos.map(Number);
    if (ids.length > 1000 || !ids.every((n: number) => Number.isInteger(n) && n > 0)) {
      return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
    }
    const sede = sedeBinance(auth.payload);
    if (sede === undefined) return respuestaSedeNoPermitida();
    await marcarImpresos(ids, sede, String(auth.payload?.email || ""));
    return NextResponse.json({ success: true });
  }
  const id = Number(b?.id);
  const mov = b?.movimiento_id === null ? null : Number(b?.movimiento_id);
  if (!Number.isInteger(id) || id <= 0 || (mov !== null && (!Number.isInteger(mov) || mov <= 0))) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }
  const sede = sedeBinance(auth.payload);
  if (sede === undefined) return respuestaSedeNoPermitida();
  try {
    await asignarMovimiento(id, mov, sede, b?.aprobar === true);
    return NextResponse.json({ success: true });
  } catch (e: any) {
    if (e instanceof ArchivoIlegible) return NextResponse.json({ error: e.message }, { status: 409 });
    console.error("[binance] asignar:", e?.message);
    return NextResponse.json({ error: "No se pudo guardar" }, { status: 500 });
  }
}

// DELETE /api/administracion/binance?id= — quitar un comprobante subido por error.
// DELETE /api/administracion/binance?estado=YYYY-MM-DD — borrar el estado de
// cuenta de esa semana: solo lo que subio esta sede y nadie mas (el SuperAdmin, todo).
export async function DELETE(request: NextRequest) {
  const auth = await requireRoles(request, [...ROLES_ADMINISTRACION, ROL_CXC]);
  if (auth.error) return auth.error;
  const sede = sedeBinance(auth.payload);
  if (sede === undefined) return respuestaSedeNoPermitida();
  const p = request.nextUrl.searchParams;
  try {
    const semana = p.get("estado");
    if (semana !== null) {
      // Cuentas por Cobrar borra comprobantes, no el estado de cuenta.
      if (esRolCxC(auth.payload)) return NextResponse.json({ error: "No autorizado" }, { status: 403 });
      if (!rangoSemana(semana)) return NextResponse.json({ error: "Semana inválida" }, { status: 400 });
      return NextResponse.json({ success: true, borrados: await borrarMovimientosSemana(semana, sede) });
    }
  } catch (e: any) {
    console.error("[binance] borrar estado de cuenta:", e?.message);
    return NextResponse.json({ error: "No se pudo borrar el estado de cuenta" }, { status: 500 });
  }
  const id = Number(request.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "id inválido" }, { status: 400 });
  await eliminarComprobante(id, sede, esRolCxC(auth.payload));
  return NextResponse.json({ success: true });
}
