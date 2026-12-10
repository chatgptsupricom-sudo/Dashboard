# AGENTS.md

Las instrucciones del proyecto (comandos, arquitectura, variables de entorno y
las trampas de Odoo y de cada módulo) están en **`CLAUDE.md`**, en esta misma
carpeta. Léelo entero antes de tocar código; no se mantiene una copia aquí.

Lo mínimo:

- Arranque: `pnpm dev` (corre `server.js`; nunca `next dev` ni `next start`).
- Antes de un PR: `pnpm check` (tipos + chequeos de `scripts/check-*.cjs`).
- El build valida tipos: un error de TypeScript rompe el deploy.
