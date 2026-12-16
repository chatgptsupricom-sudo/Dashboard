/**
 * «cambios_precio» del tablero, escrita para que Odoo no la haga 65 segundos.
 *
 * La del HTML vuelve a leer todas las ventas en cada subconsulta de cada cambio
 * de precio; esta las lee una vez y las cruza (dic-2026: ~7 s). Devuelve lo mismo
 * y en el mismo orden de campos: producto, día, ventana, precio nuevo, unidades /
 * monto / pedidos antes y después, 3 complementarios (`id:antes:después|…`),
 * sustitutos (antes, después, cuántos) y días con existencia antes y después.
 * Comparada con la del HTML en los 226 cambios del 16-dic-2026: igual en todo,
 * salvo en 7 el tercer complementario, donde había empate y la de antes tomaba
 * uno cualquiera (aquí, el de id menor).
 *
 * `ventas` y `cambios` son fechas ya validadas (AAAA-MM-DD): desde cuándo se
 * leen las ventas y desde cuándo los cambios de precio.
 */
export const sqlCambiosPrecio = (ventas: string, cambios: string) => `
SELECT '<<<'||coalesce(string_agg(z.s,';'),'')||'>>>' FROM (
WITH ev AS MATERIALIZED (SELECT row_number() OVER () n, x.* FROM (SELECT pp.id p, (pi.write_date AT TIME ZONE 'UTC' AT TIME ZONE 'America/Caracas')::date d, LEAST(42, (now() AT TIME ZONE 'America/Caracas')::date - (pi.write_date AT TIME ZONE 'UTC' AT TIME ZONE 'America/Caracas')::date) w, round(pi.fixed_price::numeric,2) np, pt.categ_id c FROM product_pricelist_item pi JOIN product_product pp ON pp.product_tmpl_id=pi.product_tmpl_id JOIN product_template pt ON pt.id=pi.product_tmpl_id WHERE pi.pricelist_id=15866 AND pi.product_tmpl_id IS NOT NULL AND pi.fixed_price>0.05 AND pi.write_date>=pi.create_date+interval '1 day' AND pi.write_date>='${cambios}' AND EXISTS (SELECT 1 FROM sale_order_line s2 JOIN sale_order o2 ON o2.id=s2.order_id WHERE s2.product_id=pp.id AND o2.state='sale' AND o2.company_id IN (9,10) AND o2.date_order>=pi.write_date-interval '42 days')) x),
l AS MATERIALIZED (SELECT sol.product_id p, sol.order_id o, (so.date_order AT TIME ZONE 'UTC' AT TIME ZONE 'America/Caracas')::date d, sol.product_uom_qty q, sol.price_subtotal v, pt.categ_id c FROM sale_order_line sol JOIN sale_order so ON so.id=sol.order_id JOIN res_partner p ON p.id=so.partner_id JOIN product_product pp ON pp.id=sol.product_id JOIN product_template pt ON pt.id=pp.product_tmpl_id WHERE so.state='sale' AND so.company_id IN (9,10) AND so.date_order>='${ventas}' AND sol.display_type IS NULL AND sol.product_uom_qty>0 AND sol.price_unit>0.01 AND p.commercial_partner_id NOT IN (SELECT partner_id FROM res_company) AND p.name !~* '(SUPRICOM|OFFICE SOLUTIONS CENTER|OFIMASTER)'),
own AS (SELECT ev.n, round(sum(l.q) FILTER (WHERE l.d<ev.d)::numeric,1) qa, round(sum(l.v) FILTER (WHERE l.d<ev.d)::numeric,0) va, count(DISTINCT l.o) FILTER (WHERE l.d<ev.d) oa, round(sum(l.q) FILTER (WHERE l.d>=ev.d)::numeric,1) qb, round(sum(l.v) FILTER (WHERE l.d>=ev.d)::numeric,0) vb, count(DISTINCT l.o) FILTER (WHERE l.d>=ev.d) ob FROM ev JOIN l ON l.p=ev.p AND l.d>=ev.d-ev.w AND l.d<ev.d+ev.w GROUP BY ev.n),
op AS MATERIALIZED (SELECT DISTINCT l.o, l.p, l.c FROM l),
par AS (SELECT a.p, b.p q, count(*) k, row_number() OVER (PARTITION BY a.p ORDER BY count(*) DESC, b.p) r FROM (SELECT DISTINCT ev.p FROM ev) t JOIN op a ON a.p=t.p JOIN op b ON b.o=a.o AND b.p<>a.p AND b.c<>a.c GROUP BY a.p, b.p HAVING count(*)>=3),
comp AS (SELECT y.n, string_agg(y.q||':'||y.a||':'||y.b,'|') s FROM (SELECT ev.n, par.q, sum(CASE WHEN l.d<ev.d THEN l.q ELSE 0 END)::int a, sum(CASE WHEN l.d>=ev.d THEN l.q ELSE 0 END)::int b FROM ev JOIN par ON par.p=ev.p AND par.r<=3 JOIN l ON l.p=par.q AND l.d>=ev.d-ev.w AND l.d<ev.d+ev.w GROUP BY ev.n, par.q) y GROUP BY y.n),
sus AS (SELECT ev.n, sum(CASE WHEN l.d<ev.d THEN l.q ELSE 0 END)::int||','||sum(CASE WHEN l.d>=ev.d THEN l.q ELSE 0 END)::int||','||count(DISTINCT l.p) s FROM ev JOIN l ON l.c=ev.c AND l.p<>ev.p AND l.d>=ev.d-ev.w AND l.d<ev.d+ev.w GROUP BY ev.n),
mv AS MATERIALIZED (SELECT sm.product_id p, (sm.date AT TIME ZONE 'UTC' AT TIME ZONE 'America/Caracas')::date d, sum(CASE WHEN ld.usage='internal' THEN sm.product_qty ELSE 0 END - CASE WHEN ls.usage='internal' THEN sm.product_qty ELSE 0 END) q FROM stock_move sm JOIN stock_location ls ON ls.id=sm.location_id JOIN stock_location ld ON ld.id=sm.location_dest_id WHERE sm.state='done' AND sm.company_id IN (9,10) AND sm.product_id IN (SELECT ev.p FROM ev) AND (ls.usage='internal')<>(ld.usage='internal') GROUP BY 1,2),
lim AS (SELECT min(ev.d-ev.w) a, max(ev.d+ev.w) b FROM ev),
ini AS (SELECT mv.p, sum(mv.q) q FROM mv, lim WHERE mv.d<lim.a GROUP BY mv.p),
dia AS MATERIALIZED (SELECT t.p, g.day::date d, coalesce(ini.q,0)+sum(coalesce(mv.q,0)) OVER (PARTITION BY t.p ORDER BY g.day) b1, coalesce(mv.q,0) q FROM (SELECT DISTINCT ev.p FROM ev) t CROSS JOIN lim CROSS JOIN LATERAL generate_series(lim.a::timestamp, lim.b::timestamp, interval '1 day') g(day) LEFT JOIN mv ON mv.p=t.p AND mv.d=g.day::date LEFT JOIN ini ON ini.p=t.p),
dis AS (SELECT ev.n, count(*) FILTER (WHERE dia.d<ev.d AND (dia.b1>0 OR dia.b1-dia.q>0))||','||count(*) FILTER (WHERE dia.d>=ev.d AND (dia.b1>0 OR dia.b1-dia.q>0)) s FROM ev JOIN dia ON dia.p=ev.p AND dia.d>=ev.d-ev.w AND dia.d<ev.d+ev.w GROUP BY ev.n)
SELECT ev.p||','||ev.d||','||ev.w||','||ev.np||','||own.qa||','||own.va||','||own.oa||','||coalesce(own.qb||','||own.vb||','||own.ob,'0,0,0')||','||coalesce(comp.s,'')||','||coalesce(sus.s,'0,0,0')||','||coalesce(dis.s,'0,0') s FROM ev JOIN own ON own.n=ev.n AND own.qa>0 LEFT JOIN comp ON comp.n=ev.n LEFT JOIN sus ON sus.n=ev.n LEFT JOIN dis ON dis.n=ev.n) z`;
