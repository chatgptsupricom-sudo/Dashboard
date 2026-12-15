import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin(
  "./i18n/request.ts", // Esta es la ruta al archivo de configuración
);

/** @type {import('next').NextConfig} */
const nextConfig = {
  // El build valida los tipos: un error de TypeScript no llega a producción.
  // `pnpm check` hace lo mismo (más los chequeos de scripts/) sin compilar.
  typescript: {
    ignoreBuildErrors: false,
  },
  experimental: {
    // Con middleware.ts, Next guarda en memoria el cuerpo de cada petición hasta este
    // tope (10 MB por defecto) y corta lo que sobra sin avisar: la ruta recibe el
    // archivo a medias. Los adjuntos de tickets llegan a 10 MB más el envoltorio
    // de la subida (lib/tickets/tipos.ts, MB_ADJUNTO).
    proxyClientMaxBodySize: "12mb",
  },
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "hebbkx1anhila5yf.public.blob.vercel-storage.com",
      },
    ],
  },
};

export default withNextIntl(nextConfig);
