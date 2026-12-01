import { NextRequest, NextResponse } from "next/server";
import { requireAdminLeadsValencia, resolveMaterialPopCids } from "@/lib/adminleads/material-pop/auth";
import { descartarSugerido, olvidarSugeridos, sugeridos } from "@/lib/adminleads/material-pop/sugeridos";
import { conSinIntercompaniaParaBI } from "@/lib/intercompania";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Material POP es de Valencia (cids 9); el SuperAdmin ve las tres sedes. */
const sedes = (cids: number | null) => (cids === null ? [7, 9, 10] : [cids]);

/**
 * GET /api/adminleads/material-pop/sugeridos?marca=&ciudad=
 * A qué clientes darles material POP de qué marca, con su puntaje y motivo
 * (lib/adminleads/material-pop/sugeridos.ts).
 */
async function leerGET(request: NextRequest) {
  const auth = await requireAdminLeadsValencia(request);
  if (auth.error) return auth.error;
  try {
    const cids = resolveMaterialPopCids(auth.payload);
    const { searchParams } = new URL(request.url);
    if (searchParams.get("refrescar") === "1") olvidarSugeridos();
    const todos = await sugeridos(cids, sedes(cids));
    const marca = (searchParams.get("marca") || "").trim().toUpperCase();
    const ciudad = (searchParams.get("ciudad") || "").trim().toUpperCase();
    const lista = todos.filter(
      (s) => (!marca || s.marca.toUpperCase() === marca) && (!ciudad || s.ciudad.toUpperCase() === ciudad),
    );
    const unicos = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));
    return NextResponse.json({
      success: true,
      sugeridos: lista,
      marcas: unicos(todos.map((s) => s.marca)),
      ciudades: unicos(todos.map((s) => s.ciudad)),
    });
  } catch (e: any) {
    console.error("Sugeridos de Material POP:", e);
    return NextResponse.json({ error: e?.message || "Error" }, { status: 500 });
  }
}

// Inteligencia de Negocio: sin intercompañía (lib/intercompania.ts).
export const GET = conSinIntercompaniaParaBI(leerGET);

/** POST {clientId, marca}: «Descartar 30 días». */
export async function POST(request: NextRequest) {
  const auth = await requireAdminLeadsValencia(request);
  if (auth.error) return auth.error;
  try {
    const body = await request.json();
    const clientId = Number(body?.clientId);
    const marca = String(body?.marca || "").trim();
    if (!Number.isInteger(clientId) || clientId <= 0 || !marca) {
      return NextResponse.json({ error: "Falta el cliente o la marca" }, { status: 400 });
    }
    await descartarSugerido({
      clientId,
      marca,
      usuario: String(auth.payload?.name || auth.payload?.email || "Usuario"),
      cids: resolveMaterialPopCids(auth.payload),
    });
    olvidarSugeridos();
    return NextResponse.json({ success: true });
  } catch (e: any) {
    console.error("Descartar sugerido POP:", e);
    return NextResponse.json({ error: e?.message || "Error" }, { status: 500 });
  }
}
