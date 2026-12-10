# Panel SUPRICOM: puesta en marcha

Guía corta para dejar el panel corriendo en una máquina nueva. Todo lo demás
(arquitectura, roles, módulos, trampas de Odoo) está en `CLAUDE.md`.

## Requisitos

- Node.js 20 o más nuevo (producción corre en `node:20-alpine`) y **pnpm** (`npm install -g pnpm`). No usar npm para
  instalar: el lockfile que vale es `pnpm-lock.yaml`.
- Acceso a la MySQL del panel. La de producción tiene allowlist por IP: desde
  una máquina de desarrollo hay que pedir que agreguen la IP o usar una copia.
- Una API key de Odoo (usuario técnico) para la sede.

## Instalar

```bash
pnpm install
```

## Variables de entorno

Crear `.env.local` en la raíz. Lo mínimo para arrancar:

```env
DB_HOST=...
DB_USER=...
DB_PASSWORD=...
DB_NAME=supricom_panel

NEXT_PUBLIC_ODOO_URL=https://...
ODOO_DB=...
ODOO_API_KEY=...

JWT_SECRET=...          # largo y aleatorio; el mismo en todas las instancias
JWT_EXPIRATION=7d
CRON_SECRET=...
NEXT_PUBLIC_SOCKET_URL=http://localhost:3000
```

Sin `JWT_SECRET` u `ODOO_API_KEY` el panel no tiene un valor por defecto: falla
cerrado y lo dice en el log. Las demás variables (n8n, OpenAI/Anthropic,
Binance, Smartbit, Meta, Google…) son de módulos puntuales y están explicadas
en `CLAUDE.md`, sección "Variables de entorno"; sin ellas cada módulo degrada
o avisa.

## Correr

```bash
pnpm dev                 # desarrollo: server.js arranca Next + Socket.io + crons
pnpm build && pnpm start # producción
```

Nunca `next dev` ni `next start`: sin `server.js` no hay Socket.io ni crons.

## Antes de subir un cambio

```bash
pnpm check
```

Corre `tsc --noEmit` y todos los chequeos de `scripts/check-*.cjs`. El build
también valida tipos, así que un error de TypeScript rompe el deploy.

## Base de datos

Casi todas las tablas nuevas se crean solas la primera vez que se usan. Las
migraciones que no, están en `sql/` y se corren a mano en el phpMyAdmin de
EasyPanel (ver la skill `migracion-phpmyadmin` y la nota de `CLAUDE.md`: ahí
no se puede leer `information_schema`).
