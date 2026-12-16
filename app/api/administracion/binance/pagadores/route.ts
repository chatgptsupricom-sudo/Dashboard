import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROLES_ADMINISTRACION } from "@/lib/administracion/auth";
import { ROL_CXC, sedeBinance } from "@/lib/administracion/binance";
import { respuestaSedeNoPermitida } from "@/lib/auth/sedeRol";
import { agregarPagador, descartarPagador, listarPagadores, soltarPagador } from "@/lib/administracion/binancePagadores";

// Quien paga en Binance y de que cliente es (`binance_pagadores`). Una lista
// para las tres sedes, como la cuenta de Binance: la ven y la corrigen
// Administracion y Cuentas por Cobrar.
const ROLES = [...ROLES_ADMINISTRACION, ROL_CXC];

// GET /api/administracion/binance/pagadores
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ROLES);
  if (auth.error) return auth.error;
  if (sedeBinance(auth.payload) === undefined) return respuestaSedeNoPermitida();
  return NextResponse.json({ success: true, pagadores: await listarPagadores() });
}

// POST {pagador, cliente} — agregar a mano.
export async function POST(request: NextRequest) {
  const auth = await requireRoles(request, ROLES);
  if (auth.error) return auth.error;
  const sede = sedeBinance(auth.payload);
  if (sede === undefined) return respuestaSedeNoPermitida();
  const b = await request.json().catch(() => ({}));
  try {
    await agregarPagador(String(b?.pagador || ""), String(b?.cliente || ""), String(auth.payload?.email || ""), sede);
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Datos inválidos" }, { status: 400 });
  }
  return NextResponse.json({ success: true, pagadores: await listarPagadores() });
}

// PATCH {id, descartado} — "no es de ese cliente" (o volver a usarlo).
// PATCH {pagador, suelto} — paga por varios clientes (un cambista): no se le asigna ninguno.
export async function PATCH(request: NextRequest) {
  const auth = await requireRoles(request, ROLES);
  if (auth.error) return auth.error;
  if (sedeBinance(auth.payload) === undefined) return respuestaSedeNoPermitida();
  const b = await request.json().catch(() => ({}));
  const quien = String(auth.payload?.email || "");
  if (typeof b?.suelto === "boolean") {
    try {
      await soltarPagador(String(b?.pagador || ""), b.suelto, quien);
    } catch (e: any) {
      return NextResponse.json({ error: e?.message || "Datos inválidos" }, { status: 400 });
    }
    return NextResponse.json({ success: true, pagadores: await listarPagadores() });
  }
  const id = Number(b?.id);
  if (!Number.isInteger(id) || id <= 0 || typeof b?.descartado !== "boolean") {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }
  await descartarPagador(id, b.descartado, quien);
  return NextResponse.json({ success: true, pagadores: await listarPagadores() });
}
