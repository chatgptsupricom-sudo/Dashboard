import { notFound } from "next/navigation";
import { SECCIONES_MERCADO } from "@/lib/inteligencia-negocio/comercial/secciones";

// La sección la dibuja el layout, según la dirección.
export default async function SeccionMercadoPage({ params }: { params: Promise<{ seccion: string }> }) {
  const { seccion } = await params;
  if (!SECCIONES_MERCADO.some((s) => s.slug === seccion)) notFound();
  return null;
}
