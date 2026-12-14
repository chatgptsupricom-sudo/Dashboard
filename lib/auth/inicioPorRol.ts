import { esRolMarketingContenido, INICIO_MARKETING_CONTENIDO } from "@/lib/auth/marketingContenido";

/** Pantalla donde entra cada rol al iniciar sesión (sin el idioma delante). */
export function inicioPorRol(rolCrudo: string): string {
  const role = String(rolCrudo || "").toLowerCase().trim();
  if (role === "superadmin") return "/superadmin";
  if (role === "seller" || role === "vendedor") return "/vendedores";
  if (role === "adminleads") return "/adminleads";
  if (esRolMarketingContenido(role)) return INICIO_MARKETING_CONTENIDO;
  if (role === "gerencia de ventas" || role === "asistente de ventas") return "/gerente_venta";
  if (role.includes("gerente de operaciones")) return "/gerente_operaciones";
  if (role === "recursos humanos") return "/recursos_humanos";
  if (role === "compras") return "/compras";
  if (role === "cuentas por cobrar") return "/cuentas-por-cobrar";
  // Entra a Salud Administrativa: /dashboard es el tablero de ventas del SuperAdmin.
  if (role === "administración") return "/administracion";
  if (role === "rma") return "/rma";
  if (role === "seguridad") return "/seguridad";
  if (role === "diseñador") return "/disenador/dashboard";
  if (role === "procesos") return "/manuales";
  // IT preaprueba notas de crédito: entra directo ahí.
  if (role === "it") return "/notas-credito";
  if (role === "inteligencia de negocio") return "/inteligencia_negocio";
  if (role === "gerente de marca") return "/gerente_marca";
  if (role === "marketing y electrodomesticos") return "/marketing_electrodomesticos";
  return "/dashboard";
}
