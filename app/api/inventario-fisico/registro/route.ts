import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import { idValido, jornadaDeSesion, requireSupervisor, respuestaError } from "@/lib/inventario-fisico/acceso";
import { ErrorInventario, leerJornada } from "@/lib/inventario-fisico/datos";
import {
  abrirRegistro,
  armarGruposJornada,
  cambiarRol,
  cerrarRegistro,
  configurarRegistro,
  crearReingreso,
  desarmarGrupos,
  devolverPersona,
  estadoRegistro,
  moverPersona,
  nuevaLlave,
  renombrarPersona,
  rutaReingreso,
  sacarPersona,
} from "@/lib/inventario-fisico/registro";
import { getPublicOrigin } from "@/lib/publicOrigin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Registro por QR y grupos (quien dirige).
 * GET ?jornada=   → personas, grupos, revisión y el QR (enlace y SVG)
 * POST {jornada, accion}:
 *   abrir | cerrar | nueva_llave | configurar {esperadas?, num_grupos?}
 *   rol {persona_id, rol} | nombre {persona_id, nombre} | sacar {persona_id, motivo} | devolver {persona_id}
 *   armar {num_grupos?, confirmar_avisos?} | desarmar | mover {persona_id, grupo_id|null}
 *   reingreso {persona_id} → {enlace, qr}: QR de un solo uso para que vuelva
 *     a entrar si se le cerró el navegador (la llave vieja deja de servir)
 */
export async function GET(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  try {
    const jornada = idValido(request.nextUrl.searchParams.get("jornada"));
    if (!jornada) throw new ErrorInventario("Falta la jornada");
    const j = await jornadaDeSesion(sesion!, jornada);
    const registro = await estadoRegistro(j);
    let enlace: string | null = null;
    let qr: string | null = null;
    if (registro.ruta) {
      enlace = `${getPublicOrigin(request)}${registro.ruta}`;
      qr = await QRCode.toString(enlace, { type: "svg", errorCorrectionLevel: "M", margin: 1 });
    }
    return NextResponse.json({ registro, enlace, qr });
  } catch (e) {
    return respuestaError(e, "GET registro");
  }
}

export async function POST(request: NextRequest) {
  const { sesion, error } = await requireSupervisor(request);
  if (error) return error;
  try {
    const body = await request.json().catch(() => ({}));
    const jornada = idValido(body?.jornada);
    if (!jornada) throw new ErrorInventario("Falta la jornada");
    await jornadaDeSesion(sesion!, jornada);
    const por = sesion!.por;
    const persona = () => {
      const id = idValido(body?.persona_id);
      if (!id) throw new ErrorInventario("Falta la persona");
      return id;
    };
    switch (String(body?.accion || "")) {
      case "abrir":
        await abrirRegistro(jornada, por);
        break;
      case "cerrar":
        await cerrarRegistro(jornada, por);
        break;
      case "nueva_llave":
        await nuevaLlave(jornada, por);
        break;
      case "configurar":
        await configurarRegistro(jornada, { esperadas: body?.esperadas, num_grupos: body?.num_grupos }, por);
        break;
      case "rol":
        await cambiarRol(jornada, persona(), body?.rol, por);
        break;
      case "nombre":
        await renombrarPersona(jornada, persona(), body?.nombre, por);
        break;
      case "sacar":
        await sacarPersona(jornada, persona(), body?.motivo, por);
        break;
      case "devolver":
        await devolverPersona(jornada, persona(), por);
        break;
      case "reingreso": {
        const enlace = `${getPublicOrigin(request)}${rutaReingreso(await crearReingreso(jornada, persona(), por))}`;
        const qr = await QRCode.toString(enlace, { type: "svg", errorCorrectionLevel: "M", margin: 1 });
        return NextResponse.json({ ok: true, enlace, qr });
      }
      case "armar":
        await armarGruposJornada(jornada, { num_grupos: body?.num_grupos, confirmar_avisos: body?.confirmar_avisos, modo: body?.modo }, por);
        break;
      case "desarmar":
        await desarmarGrupos(jornada, por);
        break;
      case "mover": {
        const grupo = body?.grupo_id === null ? null : idValido(body?.grupo_id);
        if (body?.grupo_id !== null && !grupo) throw new ErrorInventario("Elige el grupo");
        await moverPersona(jornada, persona(), grupo, por);
        break;
      }
      default:
        throw new ErrorInventario("Acción desconocida");
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respuestaError(e, "POST registro");
  }
}
