/* SUPRICOM: idioma de la tienda (español / inglés).

   Va en el <head> de cada página, antes que todo lo demás, sin defer. El idioma sale de `?lang=en|es` (se recuerda
   en este navegador), si no de lo elegido antes, si no del idioma del navegador (inglés → en; lo demás, español).

   En español no hace nada más: la página es la de siempre. En inglés carga `en.js`, el diccionario español → inglés
   (`window.SUPRICOM_I18N.cargar({...})`), y traduce en pantalla todo lo que se dibuja: el HTML al cargarse y lo
   que agregan los scripts después (un MutationObserver), en el texto y en placeholder, aria-label, title y alt.
   Así los scripts de la tienda siguen escribiendo en español y no hay que tocar cada texto.
   - Las claves con {0}, {1}… son plantillas: «{0} pedidos» traduce «12 pedidos»; lo que cae en un hueco se traduce
     también si está en el diccionario («{0} {1}» con «pedidos» → «orders»).
   - No se traduce lo que está dentro de [data-no-traducir], <textarea>, <script>, <style> ni lo que escribe el cliente.
   - Mientras traduce el primer pintado, la página queda oculta (solo en inglés), como mucho 2,5 s.
   Los números y fechas usan `SUPRICOM_I18N.locale` y `meses` en los scripts de la tienda. */
(function () {
    "use strict";
    var VERSION = "20261201b";
    var CLAVE = "supricom-idioma";
    var raiz = document.documentElement;
    var pedido = null;
    try { pedido = new URLSearchParams(location.search).get("lang"); } catch (e) { /* navegador viejo */ }
    var idioma = pedido === "en" || pedido === "es" ? pedido : null;
    if (idioma) { try { localStorage.setItem(CLAVE, idioma); } catch (e) { /* sin almacenamiento */ } }
    if (!idioma) { try { idioma = localStorage.getItem(CLAVE); } catch (e) { /* sin almacenamiento */ } }
    if (idioma !== "en" && idioma !== "es") idioma = /^en\b/i.test(navigator.language || "") ? "en" : "es";
    raiz.lang = idioma;

    var EN = idioma === "en";
    var I = (window.SUPRICOM_I18N = {
        idioma: idioma,
        locale: EN ? "en-US" : "es-VE",
        meses: EN ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] : ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
        mesesLargos: EN
            ? ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
            : ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
        /** Traduce un texto suelto (los que no van al DOM: título de una ventana, texto copiado). En español, igual. */
        t: function (s) { return s; },
        /** Cambia de idioma y recarga la página en el otro (con ?lang= para que el enlace también sirva). */
        cambiar: function (nuevo) {
            try { localStorage.setItem(CLAVE, nuevo); } catch (e) { /* sin almacenamiento: va en el enlace */ }
            var u = new URL(location.href);
            u.searchParams.set("lang", nuevo);
            location.href = u.toString();
        },
        cargar: function () { /* solo en inglés, abajo */ },
    });

    // Versiones en cada idioma para los buscadores (la misma página con ?lang=).
    try {
        var alterna = function (lang) { var u = new URL(location.href); u.searchParams.set("lang", lang); u.hash = ""; return u.toString(); };
        document.write('<link rel="alternate" hreflang="es" href="' + alterna("es").replace(/"/g, "&quot;") + '">'
            + '<link rel="alternate" hreflang="en" href="' + alterna("en").replace(/"/g, "&quot;") + '">');
    } catch (e) { /* sin document.write: no pasa nada */ }
    if (!EN) return;

    /* ---------------------------------------------------------------- Inglés */
    raiz.classList.add("i18n-cargando");
    document.write('<style>html.i18n-cargando body{visibility:hidden}</style>');
    var mostrar = function () { raiz.classList.remove("i18n-cargando"); };
    setTimeout(mostrar, 2500);

    var exactos = new Map();
    var patrones = [];
    var memo = new Map();
    var norm = function (s) { return String(s).replace(/\s+/g, " ").trim(); };
    var escapar = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); };

    // Lo que cae en un hueco solo se traduce si está tal cual en el diccionario: así un nombre de producto
    // («… Estación de energía …») nunca se parte ni se traduce a pedazos.
    // Conserva los espacios de los bordes (en el HTML, los textos van entre saltos de línea y sangría).
    var conBordes = function (orig, t) {
        var a = /^\s*/.exec(orig)[0];
        var b = /\s*$/.exec(orig)[0];
        return a + t + b;
    };
    var valor = function (v) {
        var k = norm(v);
        if (!k) return v;
        var e = exactos.get(k);
        return e != null ? conBordes(v, e) : v;
    };
    var porPatron = function (k) {
        for (var i = 0; i < patrones.length; i++) {
            var p = patrones[i];
            if (p.ancla && k.indexOf(p.ancla) < 0) continue;
            var m = p.re.exec(k);
            if (!m) continue;
            var cambio = false;
            var out = p.en.replace(/\{(\d+)\}/g, function (_, n) {
                var g = m[p.grupos[n]];
                if (g == null) return "";
                var t = valor(g);
                if (t !== g) cambio = true;
                return t;
            });
            // Una plantilla sin texto propio («{0} · {1}») solo sirve si tradujo alguna parte.
            if (!p.soloHuecos || cambio) return out;
        }
        return null;
    };
    var traducir = function (s) {
        var k = norm(s);
        if (!k || !/[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(k)) return null;
        if (memo.has(k)) return memo.get(k);
        var r = exactos.has(k) ? exactos.get(k) : porPatron(k);
        if (memo.size > 5000) memo.clear();
        memo.set(k, r);
        return r;
    };
    I.t = function (s) { var r = traducir(s); return r == null ? s : r; };

    var ATRIBUTOS = ["placeholder", "aria-label", "title", "alt"];
    var SALTAR = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, NOSCRIPT: 1, CODE: 1 };
    var saltar = function (el) {
        for (var x = el; x && x !== raiz; x = x.parentNode) {
            if (x.nodeType !== 1) continue;
            if (SALTAR[x.tagName] || x.isContentEditable || (x.hasAttribute && x.hasAttribute("data-no-traducir"))) return true;
        }
        return false;
    };
    var texto = function (n) {
        if (!n.parentNode || saltar(n.parentNode)) return;
        var r = traducir(n.data);
        if (r != null) { var nuevo = conBordes(n.data, r); if (nuevo !== n.data) n.data = nuevo; }
    };
    var atributo = function (el, a) {
        var v = el.getAttribute(a);
        if (!v) return;
        var r = traducir(v);
        if (r != null && r !== v) el.setAttribute(a, r);
    };
    var meta = function (el) {
        var n = el.getAttribute("name") || el.getAttribute("property") || "";
        if (/^(description|og:title|og:description|og:image:alt|twitter:title|twitter:description)$/.test(n)) atributo(el, "content");
        if (n === "og:locale") el.setAttribute("content", "en_US");
    };
    var elemento = function (el) {
        if (saltar(el)) return;
        if (el.tagName === "META") { meta(el); return; }
        for (var i = 0; i < ATRIBUTOS.length; i++) if (el.hasAttribute(ATRIBUTOS[i])) atributo(el, ATRIBUTOS[i]);
        if (el.tagName === "INPUT" && /^(button|submit)$/i.test(el.type)) atributo(el, "value");
        var hijos = el.querySelectorAll("*");
        for (var j = 0; j < hijos.length; j++) {
            var h = hijos[j];
            if (h.tagName === "META") { meta(h); continue; }
            for (var k = 0; k < ATRIBUTOS.length; k++) if (h.hasAttribute(ATRIBUTOS[k])) atributo(h, ATRIBUTOS[k]);
        }
        var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        var lista = [];
        while (w.nextNode()) lista.push(w.currentNode);
        for (var m = 0; m < lista.length; m++) texto(lista[m]);
    };

    I.cargar = function (dic) {
        Object.keys(dic).forEach(function (es) {
            var en = dic[es];
            if (en == null || en === "") return;
            var k = norm(es);
            if (!/\{\d+\}/.test(k)) { exactos.set(k, en); return; }
            // Una plantilla que empieza con un hueco necesita texto propio (4 letras, o un «:» o «·»): «{0} de {1}»
            // calzaría con cualquier nombre de producto («Estación de energía…» → «Estación of energía…»).
            var letras = k.replace(/\{\d+\}/g, "").replace(/[^A-Za-zÁÉÍÓÚáéíóúÑñ]/g, "").length;
            if (/^\{\d+\}/.test(k) && !/[:·]/.test(k) && letras < 4) return;
            var partes = k.split(/\{(\d+)\}/);
            var re = "^";
            var grupos = {};
            var g = 0;
            var literal = "";
            for (var i = 0; i < partes.length; i++) {
                if (i % 2 === 0) { re += escapar(partes[i]); if (norm(partes[i]).length > literal.length) literal = norm(partes[i]); }
                else { re += "(.+?)"; grupos[partes[i]] = ++g; }
            }
            patrones.push({ re: new RegExp(re + "$"), en: en, grupos: grupos, ancla: literal, peso: letras, soloHuecos: !letras });
        });
        // Primero las plantillas con más texto propio: son las más específicas («Escribirle a {0} por WhatsApp» antes
        // que «Escribirle a {0}»).
        patrones.sort(function (a, b) { return b.peso - a.peso || b.ancla.length - a.ancla.length; });
        new MutationObserver(function (cambios) {
            for (var i = 0; i < cambios.length; i++) {
                var c = cambios[i];
                if (c.type === "characterData") texto(c.target);
                else if (c.type === "attributes") { if (c.target.nodeType === 1 && !saltar(c.target)) atributo(c.target, c.attributeName); }
                else for (var j = 0; j < c.addedNodes.length; j++) {
                    var n = c.addedNodes[j];
                    if (n.nodeType === 3) texto(n);
                    else if (n.nodeType === 1) elemento(n);
                }
            }
        }).observe(raiz, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATRIBUTOS });
        var listo = function () { elemento(raiz); mostrar(); };
        if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", listo);
        else listo();
    };
    document.write('<script src="en.js?v=' + VERSION + '"><\/script>');
})();
