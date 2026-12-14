import { generateToken } from "@/lib/jwt";
import { claveDemoValida, enlaceDemoValido } from "@/lib/demo/enlace";
import { COOKIE_DEMO, esDemo, ROLES_DEMO, SEDES_DEMO } from "@/lib/demo/modo";
import { nombreUsuarioDemo, sembrarDemo, usuarioDemoDe, PRIMER_VENDEDOR } from "@/lib/demo/semilla";
import { correoDe } from "@/lib/demo/azar";
import { inicioPorRol } from "@/lib/auth/inicioPorRol";
import { aplicarLimites, consultarLimite, registrarUso } from "@/lib/servicio-tecnico/limites";
import { NextResponse } from "next/server";

/**
 * Entrada a la demo (`lib/demo/modo.ts`). Solo sirve en el deploy de demo.
 *
 * GET  → `{activo: false}` en el panel real (el login muestra el formulario
 *        normal); en la demo, qué roles y sedes se pueden elegir y si pide clave.
 * POST → en el panel real, 404.
 * POST {role, sede, clave? | enlace?} → abre la sesión con un usuario inventado.
 *        Con `DEMO_CLAVE` definida hay que escribirla, o venir con el enlace
 *        firmado del panel real (`/api/demo/enlace`).
 */

const FALLOS = { max: 10, ventanaSegundos: 3600 };

export async function GET() {
  if (!esDemo()) return NextResponse.json({ activo: false });
  return NextResponse.json({
    activo: true,
    pideClave: Boolean(process.env.DEMO_CLAVE),
    roles: ROLES_DEMO,
    sedes: SEDES_DEMO,
  });
}

export async function POST(req: Request) {
  if (!esDemo()) return NextResponse.json({ error: "No disponible" }, { status: 404 });

  const rafaga = aplicarLimites(req, "demo-entrar", [{ max: 30, ventanaSegundos: 60 }]);
  if (rafaga) return rafaga;
  const bloqueo = consultarLimite(req, "demo-fallos", FALLOS);
  if (bloqueo) return bloqueo;

  const cuerpo = await req.json().catch(() => ({}));
  const rol = ROLES_DEMO.find((r) => r.role === cuerpo?.role);
  if (!rol) return NextResponse.json({ error: "Elige un rol" }, { status: 400 });

  if (process.env.DEMO_CLAVE && !claveDemoValida(cuerpo?.clave) && !enlaceDemoValido(cuerpo?.enlace)) {
    registrarUso(req, "demo-fallos", FALLOS);
    return NextResponse.json({ error: "La clave de la demo no es correcta" }, { status: 401 });
  }

  const sede = SEDES_DEMO.find((s) => s.id === Number(cuerpo?.sede))?.id ?? 9;
  const id = usuarioDemoDe(rol.role);
  const nombre = nombreUsuarioDemo(id);
  // Usuario de Odoo (falso): el vendedor 1 tiene su cartera en el Odoo de la demo.
  const uid = rol.role === "seller" ? id - PRIMER_VENDEDOR + 1 : 30 - id;

  const user = {
    id,
    uid,
    email: correoDe(nombre, "demo-panel.com"),
    name: nombre,
    role: rol.role,
    role_id: id,
    cids: rol.sede ? sede : null,
    activo: 1,
    demo: true,
  };

  // Llena las tablas vacías de la base de demo; no hace esperar la entrada.
  void sembrarDemo();

  // `as any`: en esta rama JWTPayload tipa role como UserRole y cids sin null.
  const token = generateToken({
    sub: String(user.id),
    uid: user.uid,
    email: user.email,
    role: user.role,
    role_id: user.role_id,
    name: user.name,
    cids: user.cids,
  } as any);

  const res = NextResponse.json({ user, ruta: inicioPorRol(user.role) });
  const opciones = {
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 60 * 60 * 12,
  };
  res.cookies.set("token", token, { ...opciones, httpOnly: true });
  res.cookies.set(COOKIE_DEMO, "1", { ...opciones, httpOnly: false });
  return res;
}
