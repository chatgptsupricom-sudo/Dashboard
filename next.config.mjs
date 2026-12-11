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
