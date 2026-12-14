import { requireRoles } from "@/lib/auth/roles";
import { crearEnlaceDemo } from "@/lib/demo/enlace";
import { esDemo } from "@/lib/demo/modo";
import { NextRequest, NextResponse } from "next/server";

/**
 * Botón «Modo demo» del panel real: devuelve el enlace a la demo (otro deploy,
 * `DEMO_URL`) ya firmado, así quien presenta entra sin escribir la clave.
 * Solo el SuperAdmin.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ["superadmin"]);
  if (auth.error) return auth.error;

  const base = (process.env.DEMO_URL || "").replace(/\/$/, "");
  if (esDemo()) {
    return NextResponse.json({ error: "Ya estás en la demo." }, { status: 400 });
  }
  if (!/^https?:\/\//.test(base)) {
    return NextResponse.json(
      { error: "Falta configurar DEMO_URL con la dirección de la demo." },
      { status: 503 },
    );
  }
  const enlace = crearEnlaceDemo();
  const url = new URL(`${base}/es/login`);
  url.searchParams.set("demo", "1");
  if (enlace) url.searchParams.set("enlace", enlace);
  return NextResponse.json({ url: url.toString(), firmado: Boolean(enlace) });
}
