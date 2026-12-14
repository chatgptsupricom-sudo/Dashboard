import { ExternalLink } from "lucide-react";

const ODOO_URL = (process.env.NEXT_PUBLIC_ODOO_URL || "https://supricom2.odoo.com").replace(/\/$/, "");

/** Enlace al documento (account.move) en Odoo, en su sede: para revisarlo o corregirlo alla. */
export function VerEnOdoo({ id, companyId }: { id?: number; companyId?: number }) {
  if (!id) return null;
  return (
    <div className="flex justify-end">
      <a
        href={`${ODOO_URL}/web#id=${id}&model=account.move&view_type=form${companyId ? `&cids=${companyId}` : ""}`}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
      >
        <ExternalLink size={12} />
        Ver en Odoo
      </a>
    </div>
  );
}
