import TableroComercial from "@/components/inteligencia-negocio/TableroComercial";

export const metadata = {
  title: "Inteligencia de Mercado | Inteligencia de Negocio",
  description: "Precios de la competencia, surtido, demanda y modificaciones de precio de Supricom",
};

/**
 * El tablero vive en el layout y no en cada página: así, al pasar de una
 * sección a otra desde el menú, sigue abierto y no vuelve a leer ni a calcular.
 */
export default function MercadoLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <TableroComercial />
      {children}
    </>
  );
}
