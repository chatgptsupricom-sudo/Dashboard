import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { hayIA, leerConIA } from "@/lib/administracion/binance";

export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024 * 1024;
const TIPOS = ["image/jpeg", "image/png", "image/webp"];

const INSTRUCCIONES = `Eres el asistente de RMA (servicio técnico) de un mayorista de tecnología.
Te mandan la foto de la etiqueta o la caja de un equipo. Lee lo que está impreso:
- serial: el número de serie del equipo. Suele ir después de "SN", "S/N", "Serial No.", "Serial Number" o "SN:". No lo confundas con "Lot No", "Material Code", "P/N", "Part No", "EAN", "UPC", "MAC" ni con la fecha. Sin espacios. Si hay varios equipos (varios SN), el primero aquí y los demás en otros_seriales.
- otros_seriales: otros SN, IMEI o números de serie distintos al principal; vacío si no hay.
- modelo: el modelo o número de parte del equipo (ej. "DS-3WR30X", "C11CJ67301", "L3250"), tal cual.
- marca: la marca (ej. "HIKVISION", "EPSON", "HP").
- descripcion: qué equipo es, en pocas palabras (ej. "Router inalámbrico").
No inventes: lo que no se lee con claridad va vacío. Si la foto no es de una etiqueta o caja de un equipo, todo vacío.`;

const ESQUEMA = {
  type: "object",
  additionalProperties: false,
  required: ["serial", "otros_seriales", "modelo", "marca", "descripcion"],
  properties: {
    serial: { type: "string" },
    otros_seriales: { type: "array", items: { type: "string" } },
    modelo: { type: "string" },
    marca: { type: "string" },
    descripcion: { type: "string" },
  },
} as const;

const limpioSerial = (s: unknown) =>
  String(s || "")
    .replace(/\s/g, "")
    .replace(/[^A-Za-z0-9\-/.]/g, "")
    .slice(0, 60);
const texto = (s: unknown, max = 120) => String(s || "").trim().slice(0, max);

/**
 * POST /api/rma/buscar-factura/etiqueta  (multipart, campo `foto`)
 *
 * Buscar Factura de RMA: lee con IA la foto de la etiqueta o la caja del
 * equipo (serial, modelo y marca) para buscarlo sin
 * transcribir. Solo lee: la pantalla pone el serial en el buscador y busca.
 * La IA es la del resto del panel (OpenAI si hay OPENAI_API_KEY, si no Claude;
 * `leerConIA` de lib/administracion/binance.ts).
 */
export async function POST(request: NextRequest) {
  // El vendedor también lee la etiqueta (/vendedores/buscar-factura); no devuelve datos de ninguna sede.
  const auth = await requireRoles(request, ["rma", "vendedor", "seller"]);
  if (auth.error) return auth.error;

  if (!hayIA()) {
    return NextResponse.json({ error: "La lectura de fotos no está configurada en el servidor." }, { status: 503 });
  }

  let foto: File | null = null;
  try {
    const form = await request.formData();
    const f = form.get("foto");
    foto = f instanceof File ? f : null;
  } catch {
    foto = null;
  }
  if (!foto) return NextResponse.json({ error: "Falta la foto." }, { status: 400 });
  if (!TIPOS.includes(foto.type)) {
    return NextResponse.json({ error: "La foto tiene que ser JPG, PNG o WEBP." }, { status: 400 });
  }
  if (foto.size > MAX_BYTES) {
    return NextResponse.json({ error: "La foto pesa más de 8 MB." }, { status: 400 });
  }

  try {
    const data = Buffer.from(await foto.arrayBuffer()).toString("base64");
    const leido = await leerConIA(INSTRUCCIONES, ESQUEMA, [{ mime: foto.type, data }], "Lee esta etiqueta.", 600);
    if (!leido) return NextResponse.json({ error: "No se pudo leer la foto. Intenta con otra más nítida." }, { status: 422 });
    const serial = limpioSerial(leido.serial);
    const otros = (Array.isArray(leido.otros_seriales) ? leido.otros_seriales : [])
      .map(limpioSerial)
      .filter((s: string) => s && s !== serial)
      .slice(0, 10);
    return NextResponse.json({
      serial,
      otros_seriales: otros,
      modelo: texto(leido.modelo, 60),
      marca: texto(leido.marca, 40),
      descripcion: texto(leido.descripcion),
    });
  } catch (e: any) {
    console.error("[rma/buscar-factura/etiqueta]", e?.message);
    return NextResponse.json({ error: "No se pudo leer la foto. Intenta de nuevo." }, { status: 502 });
  }
}
