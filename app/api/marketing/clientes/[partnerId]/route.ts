import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { ROLES_CLIENTES_MARKETING, fueraDeClientes, agregarNota, fichaCliente, guardarRedes } from "@/lib/marketing/clientes";
import { limpiarRedes, paisValido } from "@/lib/marketing/clientesTipos";

export const runtime = "nodejs";
export const maxDuration = 300;

type Ctx = { params: Promise<{ partnerId: string }> };

async function leerId(ctx: Ctx) {
  const id = Number((await ctx.params).partnerId);
  return Number.isInteger(id) && id > 0 ? id : null;
}
const paisDe = (request: NextRequest) => paisValido(new URL(request.url).searchParams.get("pais"));
const quien = (p: any) => String(p?.name || p?.email || "Usuario");

/** GET ?pais=: ficha del cliente. */
export async function GET(request: NextRequest, ctx: Ctx) {
  const auth = await requireRoles(request, ROLES_CLIENTES_MARKETING);
  if (auth.error) return auth.error;
  if (fueraDeClientes(auth.payload)) return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
  const id = await leerId(ctx);
  if (!id) return NextResponse.json({ error: "Cliente no válido" }, { status: 400 });
  try {
    const ficha = await fichaCliente(paisDe(request), id);
    if (!ficha) return NextResponse.json({ error: "Ese cliente no está entre los activos del país" }, { status: 404 });
    return NextResponse.json(ficha);
  } catch (error: any) {
    console.error("[marketing/clientes] ficha:", error);
    return NextResponse.json({ error: error?.message || "No se pudo leer la ficha" }, { status: 500 });
  }
}

/** PUT ?pais= {instagram, facebook, tiktok, web}: guarda las redes. */
export async function PUT(request: NextRequest, ctx: Ctx) {
  const auth = await requireRoles(request, ROLES_CLIENTES_MARKETING);
  if (auth.error) return auth.error;
  if (fueraDeClientes(auth.payload)) return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
  const id = await leerId(ctx);
  if (!id) return NextResponse.json({ error: "Cliente no válido" }, { status: 400 });
  try {
    const body = await request.json().catch(() => ({}));
    const redes = limpiarRedes(body);
    if (!(await guardarRedes(paisDe(request), id, redes, quien(auth.payload)))) {
      return NextResponse.json({ error: "Ese cliente no está entre los activos del país" }, { status: 404 });
    }
    return NextResponse.json({ ok: true, redes });
  } catch (error: any) {
    console.error("[marketing/clientes] redes:", error);
    return NextResponse.json({ error: error?.message || "No se pudieron guardar las redes" }, { status: 500 });
  }
}

/** POST ?pais= {texto}: agrega una nota del equipo. */
export async function POST(request: NextRequest, ctx: Ctx) {
  const auth = await requireRoles(request, ROLES_CLIENTES_MARKETING);
  if (auth.error) return auth.error;
  if (fueraDeClientes(auth.payload)) return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
  const id = await leerId(ctx);
  if (!id) return NextResponse.json({ error: "Cliente no válido" }, { status: 400 });
  try {
    const body = await request.json().catch(() => ({}));
    const texto = String(body?.texto ?? "").trim().slice(0, 2000);
    if (!texto) return NextResponse.json({ error: "Escribe la nota" }, { status: 400 });
    if (!(await agregarNota(paisDe(request), id, texto, quien(auth.payload)))) {
      return NextResponse.json({ error: "Ese cliente no está entre los activos del país" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    console.error("[marketing/clientes] nota:", error);
    return NextResponse.json({ error: error?.message || "No se pudo guardar la nota" }, { status: 500 });
  }
}
