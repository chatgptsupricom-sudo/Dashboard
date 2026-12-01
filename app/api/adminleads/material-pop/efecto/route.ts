import { NextRequest, NextResponse } from "next/server";
import { requireAdminLeadsValencia, resolveMaterialPopCids } from "@/lib/adminleads/material-pop/auth";
import { efectoPop } from "@/lib/adminleads/material-pop/sugeridos";
import { conSinIntercompaniaParaBI } from "@/lib/intercompania";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/adminleads/material-pop/efecto
 * Efecto del POP: compras de la marca 90 días antes y 90 después de cada
 * entrega a cliente de los últimos 12 meses (se calcula una vez por día).
 */
async function leerGET(request: NextRequest) {
  const auth = await requireAdminLeadsValencia(request);
  if (auth.error) return auth.error;
  try {
    const cids = resolveMaterialPopCids(auth.payload);
    const datos = await efectoPop(cids, cids === null ? [7, 9, 10] : [cids]);
    return NextResponse.json({ success: true, ...datos });
  } catch (e: any) {
    console.error("Efecto del POP:", e);
    return NextResponse.json({ error: e?.message || "Error" }, { status: 500 });
  }
}

export const GET = conSinIntercompaniaParaBI(leerGET);
