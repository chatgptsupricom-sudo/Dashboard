import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ErrorFlyer, aprobarSolicitud, crearSolicitud, listarSolicitudes, pendientesPorRevisar, porDisenar } from "@/lib/banco-imagenes/solicitudes";
import { datosDelPedido } from "@/lib/banco-imagenes/cuerpoSolicitud";
import { esPais, paisDeCids } from "@/lib/banco-imagenes/tiposFlyer";
import { ROLES_ADMIN_FLYERS, nombreDe, sedeDe, sedeUnica, vendedorDe } from "@/lib/banco-imagenes/accesoSolicitudes";

export const dynamic = "force-dynamic";

/** Bandeja de solicitudes de flyers de la sede (SuperAdmin: todas). */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_ADMIN_FLYERS);
  if (auth.error) return auth.error;
  try {
    const cids = sedeDe(auth.payload);
    const url = new URL(request.url);
    // «Por diseñar» de Diseño: lo aprobado y sin hacer.
    if (url.searchParams.get("vista") === "por_disenar") {
      return NextResponse.json({ success: true, trabajos: await porDisenar(cids, true) });
    }
    // Contador del menú de Diseño: cuántos flyers tiene por diseñar.
    if (url.searchParams.get("vista") === "conteo") {
      return NextResponse.json({ success: true, porDisenar: (await porDisenar(cids)).length });
    }
    const estado = url.searchParams.get("estado");
    const [solicitudes, pendientes] = await Promise.all([
      listarSolicitudes({ cids, estado: estado && estado !== "todas" ? estado : null }),
      pendientesPorRevisar(cids),
    ]);
    return NextResponse.json({ success: true, solicitudes, pendientes });
  } catch (e: any) {
    console.error("Bandeja de solicitudes de flyers:", e);
    return NextResponse.json({ error: e?.message || "Error" }, { status: 500 });
  }
}

/**
 * Quien atiende el banco le pide flyers a Diseño (ej. desde Rotación de
 * productos o Packing List): la solicitud queda a su nombre y nace aprobada,
 * así va directo a "en desarrollo" sin pasar por la bandeja.
 */
export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_ADMIN_FLYERS);
  if (auth.error) return auth.error;
  const uid = vendedorDe(auth.payload);
  if (!uid) return NextResponse.json({ error: "Sesión sin usuario" }, { status: 403 });
  try {
    const body = await request.json();
    const nombre = nombreDe(auth.payload);
    const cids = sedeDe(auth.payload);
    const creada = await crearSolicitud({
      ...datosDelPedido(body),
      // Nace en la sede de quien pide (Marketing y Contenido ve las dos de Venezuela).
      cids: sedeUnica(auth.payload),
      vendedorId: uid,
      vendedorNombre: nombre,
      // Marketing elige el país; sin elegir, el de su sede.
      pais: esPais(body?.pais) ? body.pais : paisDeCids(auth.payload?.cids),
    });
    if (creada.estado === "pendiente") await aprobarSolicitud({ id: creada.id, cids, usuario: nombre });
    return NextResponse.json({ success: true, id: creada.id, codigo: creada.codigo });
  } catch (e: any) {
    if (e instanceof ErrorFlyer) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("Pedir flyer desde el panel:", e);
    return NextResponse.json({ error: e?.message || "Error" }, { status: 500 });
  }
}
