/* SUPRICOM: «Mi cuenta» (mi-cuenta.html). Entrar con correo y contraseña, crear o recuperar la contraseña
   con un código que llega al correo, y con la sesión: resumen, pedidos (con su detalle y «Repetir») y
   facturas con el estado de cuenta. Todo lo lee de la API del panel (app/api/tienda-web/clientes/*) con
   el token en `Authorization`; no hay cookies. Lo que se muestra se escribe siempre como texto. */
(() => {
    "use strict";
    const P = window.SUPRICOM_PAGINA;
    if (!P) return;
    const T = window.SUPRICOM;
    const $ = (s, el = document) => el.querySelector(s);
    const $$ = (s, el = document) => [...el.querySelectorAll(s)];
    const crear = P.crear;

    const pedida = new URLSearchParams(location.search).get("api");
    const api = (pedida === "no" ? "" : pedida || T.api || "").replace(/\/+$/, "");
    const CLAVE = "supricom-cliente-token";
    const leerToken = () => { try { return localStorage.getItem(CLAVE) || sessionStorage.getItem(CLAVE) || ""; } catch (e) { return ""; } };
    const guardarToken = (t, recordar) => {
        try {
            localStorage.removeItem(CLAVE); sessionStorage.removeItem(CLAVE);
            (recordar ? localStorage : sessionStorage).setItem(CLAVE, t);
        } catch (e) { /* sin almacenamiento: la sesión dura lo que la página */ }
        tokenEnMemoria = t;
    };
    let tokenEnMemoria = leerToken();
    const borrarToken = () => { tokenEnMemoria = ""; try { localStorage.removeItem(CLAVE); sessionStorage.removeItem(CLAVE); } catch (e) { /* */ } };

    /* ---------------------------------------------------------------- Formatos */
    const I18N = window.SUPRICOM_I18N || { idioma: "es", locale: "es-VE", t: (x) => x };
    const LOCALE = I18N.locale || "es-VE";
    const MESES = I18N.meses || ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
    const fecha = (f) => (f && /^\d{4}-\d{2}-\d{2}/.test(f) ? `${Number(f.slice(8, 10))} ${MESES[Number(f.slice(5, 7)) - 1]} ${f.slice(0, 4)}` : "—");
    const dinero = (n, moneda = "USD") => {
        const codigo = /^[A-Z]{3}$/.test(moneda) ? (moneda === "VEF" ? "VES" : moneda) : "USD";
        try { return new Intl.NumberFormat(LOCALE, { style: "currency", currency: codigo, currencyDisplay: "narrowSymbol", minimumFractionDigits: 2 }).format(Number(n) || 0); } catch (e) { return `${(Number(n) || 0).toFixed(2)} ${moneda}`; }
    };
    const cantidad = (n) => (Number(n) || 0).toLocaleString(LOCALE, { maximumFractionDigits: 2 });
    const iniciales = (t) => String(t || "").trim().split(/\s+/).slice(0, 2).map((p) => p.charAt(0)).join("").toUpperCase() || "S";

    /* ---------------------------------------------------------------- Llamadas a la API */
    const llamar = async (ruta, { metodo = "GET", cuerpo, sesion = true } = {}) => {
        if (!api) return { ok: false, status: 0, datos: { error: "La cuenta no está disponible en este momento." } };
        // El idioma de la página: con él salen sus correos (código, avisos, reclamos).
        const headers = { "X-Idioma": I18N.idioma === "en" ? "en" : "es" };
        if (cuerpo) headers["Content-Type"] = "application/json";
        if (sesion && tokenEnMemoria) headers.Authorization = `Bearer ${tokenEnMemoria}`;
        try {
            const r = await fetch(`${api}/clientes/${ruta}`, { method: metodo, headers, body: cuerpo ? JSON.stringify(cuerpo) : undefined, credentials: "omit" });
            const datos = await r.json().catch(() => ({}));
            if (r.status === 401 && sesion) { borrarToken(); mostrarAcceso(datos.error || "Tu sesión terminó. Vuelve a entrar."); }
            return { ok: r.ok, status: r.status, datos };
        } catch (e) {
            return { ok: false, status: 0, datos: { error: "No pudimos conectar. Revisa tu conexión e intenta de nuevo." } };
        }
    };

    /* ---------------------------------------------------------------- Acceso */
    const acceso = $(".acceso");
    /* ---- Supri en el acceso: un estudio 3D que se inclina con el puntero y Supri en video que habla cada vez que le
       dice algo al cliente (alterna sus tres videos; sin mensajes nuevos, vuelve a hablar cada tanto). Persianas que se
       cierran mientras escribe la contraseña (a medias si la muestra), niega si hay un error y salta al cambiar de paso
       o si lo tocan; los cubos giran rápido al tocarlos. Decoración (aria-hidden): el formulario tiene sus avisos.
       Con «reducir movimiento» no se mueve ni reproduce video (queda el primer cuadro). */
    const supri = (() => {
        const escena = $(".supri-escena");
        if (!escena) return { decir() {}, estado() {}, hablar() {} };
        const escenario = $(".supri-escenario", escena);
        const globo = $(".supri-globo", escena);
        const videos = $$(".supri-video", escena);
        const quieto = window.matchMedia("(prefers-reduced-motion: reduce)");
        const FRASES = {
            hola: "¡Hola! Soy Supri. Entra y te muestro tus pedidos y facturas.",
            correo: "Escribe el correo de tu empresa.",
            correoListo: "¡Perfecto! Ahora tu contraseña.",
            clave: "Tranquilo, no estoy mirando.",
            ver: "¡Ups! Ahora sí se ve… me tapo los ojos.",
            entrando: "Buscando tu cuenta…",
            error: "Uy, algo no cuadró. Revisa y prueba otra vez.",
            sesion: "Tu sesión se cerró. ¡Entra de nuevo y seguimos!",
            codigo: "Te mando un código a tu correo para confirmar que eres tú.",
            codigoListo: "¡Llegó! Escribe los 6 números que te mandé.",
            nueva: "Una contraseña con letras y números, ¡y listo!",
            toque: ["¡Grrr! Digo… ¡hola!", "Soy el aliado que respalda tu tienda.", "¿Sabías que puedes repetir un pedido con un clic?", "Con tu cuenta ves tus precios de distribuidor."],
        };

        // Video: uno visible a la vez; cada mensaje lo hace hablar (otro video que el anterior) y al terminar vuelve a
        // su primer cuadro, que es la misma pose del final.
        let actual = 0;
        let espera = 0;
        // Supri recortado: cada cuadro del video se dibuja en un canvas con WebGL y el fondo gris del estudio se vuelve
        // transparente (cada píxel se compara con el fondo de su misma fila, que trae un degradé, con borde suave).
        // La esquina de la marca de agua y el piso bajo los zapatos quedan fuera. Sin WebGL, queda el video tal cual.
        const lienzo = $(".supri-lienzo", escena);
        const recorte = (() => {
            const gl = lienzo && lienzo.getContext("webgl", { premultipliedAlpha: false, alpha: true, antialias: false });
            if (!gl) return null;
            const sombreador = (tipo, codigo) => { const s = gl.createShader(tipo); gl.shaderSource(s, codigo); gl.compileShader(s); return s; };
            const prog = gl.createProgram();
            gl.attachShader(prog, sombreador(gl.VERTEX_SHADER, "attribute vec2 p; varying vec2 uv; void main() { uv = vec2((p.x + 1.0) / 2.0, (1.0 - p.y) / 2.0); gl_Position = vec4(p, 0.0, 1.0); }"));
            gl.attachShader(prog, sombreador(gl.FRAGMENT_SHADER, [
                "precision mediump float; uniform sampler2D t; varying vec2 uv;",
                "void main() {",
                "  vec4 c = texture2D(t, uv);",
                "  vec3 fondo = mix(texture2D(t, vec2(0.02, uv.y)).rgb, texture2D(t, vec2(0.98, uv.y)).rgb, uv.x);",
                "  float a = smoothstep(0.05, 0.12, distance(c.rgb, fondo));",
                "  a *= 1.0 - smoothstep(0.945, 0.965, uv.y);",              // el piso bajo los zapatos
                "  if (uv.x > 0.78 && uv.y > 0.9) a = 0.0;",                 // la marca de agua
                "  gl_FragColor = vec4(c.rgb, a);",
                "}",
            ].join("\n")));
            gl.linkProgram(prog);
            if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
            gl.useProgram(prog);
            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            const loc = gl.getAttribLocation(prog, "p");
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
            let cuadro = 0;
            const dibujar = () => {
                const v = videos[actual];
                if (v && v.readyState >= 2) {
                    try {
                        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v);
                        gl.viewport(0, 0, lienzo.width, lienzo.height);
                        gl.clearColor(0, 0, 0, 0);
                        gl.clear(gl.COLOR_BUFFER_BIT);
                        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                    } catch (e) { /* un cuadro que no se pudo leer: se salta */ }
                }
                cuadro = !v || v.paused ? 0 : requestAnimationFrame(dibujar);
            };
            escena.classList.add("supri-recortado");
            return { dibujar: () => { cancelAnimationFrame(cuadro); dibujar(); } };
        })();
        const mostrarVideo = (v) => { for (const x of videos) x.hidden = x !== v; };
        for (const v of videos) v.addEventListener("loadeddata", () => v.classList.add("supri-lista"), { once: true });
        // Cuando el primero ya cargó, se bajan los otros dos de a poco (para que el cambio sea inmediato).
        if (videos[0]) videos[0].addEventListener("canplaythrough", () => setTimeout(() => {
            for (const v of videos) if (!v.getAttribute("src") && v.dataset.src) { v.preload = "auto"; v.src = v.dataset.src; v.load(); }
        }, 1500), { once: true });
        if (videos[0] && videos[0].readyState >= 2) videos[0].classList.add("supri-lista");
        const hablar = () => {
            if (quieto.matches || !videos.length || document.hidden) return;
            const siguiente = videos.length > 1 ? (actual + 1 + Math.floor(Math.random() * (videos.length - 1))) % videos.length : 0;
            const v = videos[siguiente];
            if (!v.getAttribute("src") && v.dataset.src) { v.src = v.dataset.src; v.load(); }
            actual = siguiente;
            v.currentTime = 0;
            // El que se ve sigue hasta que el nuevo está listo (así no se congela mientras carga).
            const empezar = () => {
                for (const x of videos) if (x !== v) x.pause();
                mostrarVideo(v);
                v.play().catch(() => { /* el navegador no deja reproducir: queda la foto */ });
            };
            if (v.readyState >= 2) empezar(); else v.addEventListener("loadeddata", empezar, { once: true });
            clearTimeout(espera);
            espera = setTimeout(hablar, 16000); // si nadie hace nada, vuelve a hablar
        };
        for (const v of videos) v.addEventListener("ended", () => { v.currentTime = 0; });
        // Cada cuadro al canvas mientras habla; quieto, el cuadro en que quedó.
        if (recorte) for (const v of videos) for (const ev of ["play", "loadeddata", "seeked"]) v.addEventListener(ev, () => { if (v === videos[actual]) recorte.dibujar(); });

        let toques = 0;
        const decir = (clave) => {
            const texto = Array.isArray(FRASES[clave]) ? FRASES[clave][toques++ % FRASES[clave].length] : FRASES[clave];
            if (!texto || globo.textContent === texto) return;
            globo.textContent = texto;
            globo.classList.remove("supri-habla");
            void globo.offsetWidth; // reinicia la animación
            globo.classList.add("supri-habla");
            hablar();
        };
        const mover = (clase, ms) => {
            escena.classList.remove(clase);
            void escena.offsetWidth;
            escena.classList.add(clase);
            setTimeout(() => escena.classList.remove(clase), ms);
        };
        const estado = (que) => {
            escena.classList.toggle("supri-esconde", que === "esconde");
            escena.classList.toggle("supri-asoma", que === "asoma");
            if (que === "salta") mover("supri-salta", 650);
            if (que === "niega") mover("supri-niega", 550);
        };

        // Inclinación 3D con el puntero (en todo el acceso, no solo encima del escenario).
        let pendiente = 0;
        acceso.addEventListener("pointermove", (ev) => {
            if (quieto.matches || ev.pointerType === "touch") return;
            cancelAnimationFrame(pendiente);
            pendiente = requestAnimationFrame(() => {
                const r = escenario.getBoundingClientRect();
                const x = Math.max(-1, Math.min(1, (ev.clientX - (r.left + r.width / 2)) / (window.innerWidth / 2)));
                const y = Math.max(-1, Math.min(1, (ev.clientY - (r.top + r.height / 2)) / (window.innerHeight / 2)));
                escenario.style.setProperty("--ry", `${(x * 14).toFixed(2)}deg`);
                escenario.style.setProperty("--rx", `${(-y * 9).toFixed(2)}deg`);
            });
        });
        acceso.addEventListener("pointerleave", () => { escenario.style.setProperty("--rx", "0deg"); escenario.style.setProperty("--ry", "0deg"); });
        $(".supri-marco", escena).addEventListener("click", () => { estado("salta"); decir("toque"); });
        for (const c of $$(".supri-cubo", escena)) {
            c.addEventListener("click", () => { c.classList.add("supri-gira"); setTimeout(() => c.classList.remove("supri-gira"), 2400); });
        }

        // Lo que va haciendo el cliente en los campos del acceso
        const correo = $("#a-correo");
        const clave = $("#a-clave");
        correo.addEventListener("focus", () => { estado(""); decir(correo.value.includes("@") ? "correoListo" : "correo"); });
        correo.addEventListener("input", () => { if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(correo.value.trim())) decir("correoListo"); });
        clave.addEventListener("focus", () => { estado(clave.type === "text" ? "asoma" : "esconde"); decir(clave.type === "text" ? "ver" : "clave"); });
        clave.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== clave && !document.activeElement?.classList.contains("clave-ver")) estado(""); }, 0));
        // Después del botón de siempre (que cambia el tipo del campo): por eso en el siguiente turno.
        $(".clave-ver", clave.parentElement).addEventListener("click", () => setTimeout(() => {
            const visible = clave.type === "text";
            estado(visible ? "asoma" : "esconde");
            decir(visible ? "ver" : "clave");
        }, 0));
        for (const id of ["#c-clave", "#c-clave2"]) {
            const x = $(id);
            if (x) { x.addEventListener("focus", () => { estado("esconde"); decir("nueva"); }); x.addEventListener("blur", () => estado("")); }
        }
        // Saluda al aparecer (el navegador deja reproducir videos sin sonido).
        setTimeout(hablar, 600);
        return { decir, estado, hablar };
    })();

    // Carrusel del acceso: lo que trae la cuenta. Cambia solo cada 6 s (no con «reducir movimiento», ni con el
    // puntero encima); los puntos lo mueven. En cada cambio Supri habla.
    (() => {
        const slides = $$(".acceso-slide");
        const puntos = $$(".acceso-puntos button");
        if (!slides.length) return;
        let i = 0;
        let quieto = false;
        const ir = (n, hablar = true) => {
            i = (n + slides.length) % slides.length;
            slides.forEach((s, k) => { s.classList.toggle("activa", k === i); s.setAttribute("aria-hidden", String(k !== i)); });
            puntos.forEach((p, k) => { p.classList.toggle("activo", k === i); p.setAttribute("aria-current", String(k === i)); });
            if (hablar) supri.hablar();
        };
        puntos.forEach((p, k) => p.addEventListener("click", () => ir(k)));
        const carrusel = $(".acceso-carrusel");
        carrusel.addEventListener("pointerenter", () => { quieto = true; });
        carrusel.addEventListener("pointerleave", () => { quieto = false; });
        setInterval(() => {
            if (quieto || acceso.hidden || document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
            ir(i + 1);
        }, 6000);
    })();

    const panel = $(".panel-cliente");
    const pasos = $$(".acceso-paso");
    let modo = "crear";
    let correoCodigo = "";
    const irPaso = (nombre, enfocar = true) => {
        for (const p of pasos) p.hidden = p.dataset.paso !== nombre;
        const p = pasos.find((x) => x.dataset.paso === nombre);
        for (const f of $$(".cuenta-fallo", p)) f.hidden = true;
        if (enfocar) $("input:not([type=checkbox])", p)?.focus();
        supri.estado(nombre === "entrar" ? "" : "salta");
        supri.decir(nombre === "codigo" ? "codigo" : nombre === "clave" ? "codigoListo" : "hola");
    };
    const fallo = (form, texto) => { const f = $(".cuenta-fallo", form); f.textContent = texto; f.hidden = !texto; if (texto) { const sesion = /sesi[oó]n/i.test(texto); if (!sesion) supri.estado("niega"); supri.decir(sesion ? "sesion" : "error"); } };
    const ocupado = (form, si, texto) => {
        const b = $(".cuenta-boton", form);
        b.disabled = si;
        b.classList.toggle("enviando", si);
        if (texto) $(".cuenta-boton-texto", b).textContent = texto;
    };
    for (const b of $$("[data-a-paso]")) {
        b.addEventListener("click", () => {
            if (b.dataset.modo) {
                modo = b.dataset.modo;
                $(".acceso-codigo-titulo").textContent = modo === "recuperar" ? "Recupera tu contraseña" : "Crea tu contraseña";
            }
            const correo = $("#a-correo").value.trim();
            if (b.dataset.aPaso === "codigo" && correo && !$("#c-correo2").value) $("#c-correo2").value = correo;
            irPaso(b.dataset.aPaso);
        });
    }
    // Mostrar u ocultar la contraseña.
    for (const b of $$(".clave-ver")) {
        b.addEventListener("click", () => {
            const campo = b.previousElementSibling;
            const ver = campo.type === "password";
            campo.type = ver ? "text" : "password";
            b.setAttribute("aria-pressed", String(ver));
            b.textContent = ver ? "Ocultar" : "Mostrar";
            b.setAttribute("aria-label", ver ? "Ocultar la contraseña" : "Mostrar la contraseña");
            campo.focus();
        });
    }
    // Reglas de la contraseña nueva, en vivo.
    const reglas = (v) => ({ largo: v.length >= 8, mezcla: /[a-zA-ZáéíóúñÁÉÍÓÚÑ]/.test(v) && /\d/.test(v) });
    $("#c-clave").addEventListener("input", (ev) => {
        const r = reglas(ev.target.value);
        for (const li of $$("#reglas-clave li")) li.classList.toggle("cumple", r[li.dataset.regla]);
    });
    // El código solo admite números (y si se pega con espacios, se limpian).
    $("#c-codigo").addEventListener("input", (ev) => { ev.target.value = ev.target.value.replace(/\D/g, "").slice(0, 6); });

    const entrarCon = (token, recordar) => {
        guardarToken(token, recordar);
        for (const a of $$("[data-cuenta-entrar]")) a.textContent = "Mi cuenta";
        for (const a of $$(".cabecera-cta")) a.hidden = true; // ya es cliente: no se le ofrece pedir cuenta
        mostrarPanel();
    };

    // Entrar
    const formEntrar = $('[data-paso="entrar"]');
    formEntrar.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const correo = $("#a-correo").value.trim();
        const clave = $("#a-clave").value;
        if (!correo || !clave) { fallo(formEntrar, "Escribe tu correo y tu contraseña."); return; }
        fallo(formEntrar, "");
        ocupado(formEntrar, true, "Entrando…");
        supri.decir("entrando");
        const r = await llamar("entrar", { metodo: "POST", cuerpo: { correo, clave, recordar: formEntrar.recordar.checked }, sesion: false });
        ocupado(formEntrar, false, "Entrar");
        if (r.ok && r.datos.token) { $("#a-clave").value = ""; entrarCon(r.datos.token, formEntrar.recordar.checked); return; }
        fallo(formEntrar, r.datos.error || "No pudimos iniciar tu sesión.");
    });

    // Pedir el código
    const formCodigo = $('[data-paso="codigo"]');
    const formClave = $('[data-paso="clave"]');
    const reenviar = $(".acceso-reenviar");
    let relojReenvio = 0;
    const esperarReenvio = (segundos) => {
        clearInterval(relojReenvio);
        let s = segundos;
        reenviar.disabled = true;
        const pintar = () => { reenviar.textContent = s > 0 ? `Reenviar el código (${s} s)` : "Reenviar el código"; reenviar.disabled = s > 0; };
        pintar();
        relojReenvio = setInterval(() => { s -= 1; pintar(); if (s <= 0) clearInterval(relojReenvio); }, 1000);
    };
    const pedirCodigo = async (form) => {
        const r = await llamar("codigo", { metodo: "POST", cuerpo: { correo: correoCodigo }, sesion: false });
        if (!r.ok) { fallo(form, r.datos.error || "No pudimos enviar el código."); return false; }
        $(".acceso-enviado").replaceChildren("Si ", crear("strong", { text: correoCodigo }), " está en la ficha de un cliente, te llegó un código de 6 números. Vence en 15 minutos.");
        esperarReenvio(60);
        return true;
    };
    formCodigo.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const correo = $("#c-correo2").value.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(correo)) { fallo(formCodigo, "Escribe un correo válido."); return; }
        correoCodigo = correo;
        fallo(formCodigo, "");
        ocupado(formCodigo, true, "Enviando…");
        const bien = await pedirCodigo(formCodigo);
        ocupado(formCodigo, false, "Enviar código");
        if (bien) { irPaso("clave"); }
    });
    reenviar.addEventListener("click", async () => { fallo(formClave, ""); await pedirCodigo(formClave); });

    // Código + contraseña nueva
    formClave.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const codigo = $("#c-codigo").value.trim();
        const clave = $("#c-clave").value;
        const r0 = reglas(clave);
        if (!/^\d{6}$/.test(codigo)) { fallo(formClave, "El código tiene 6 números."); $("#c-codigo").focus(); return; }
        if (!r0.largo || !r0.mezcla) { fallo(formClave, "La contraseña necesita al menos 8 caracteres, con letras y números."); $("#c-clave").focus(); return; }
        fallo(formClave, "");
        ocupado(formClave, true, "Guardando…");
        const r = await llamar("clave", { metodo: "POST", cuerpo: { correo: correoCodigo, codigo, clave, recordar: formClave.recordar.checked }, sesion: false });
        ocupado(formClave, false, "Guardar y entrar");
        if (r.ok && r.datos.token) { $("#c-clave").value = ""; $("#c-codigo").value = ""; entrarCon(r.datos.token, formClave.recordar.checked); return; }
        fallo(formClave, r.datos.error || "No pudimos guardar tu contraseña.");
    });

    function mostrarAcceso(aviso) {
        cerrarDetalle(false);
        panel.hidden = true;
        acceso.hidden = false;
        for (const a of $$("[data-cuenta-entrar]")) a.textContent = "Entrar";
        for (const a of $$(".cabecera-cta")) a.hidden = false;
        // El correo de invitación de un usuario de la empresa trae `?crear=1`: abre directo en «Crea tu contraseña».
        const desdeInvitacion = !aviso && new URLSearchParams(location.search).get("crear") === "1";
        if (desdeInvitacion) {
            modo = "crear";
            $(".acceso-codigo-titulo").textContent = "Crea tu contraseña";
        }
        irPaso(desdeInvitacion ? "codigo" : "entrar", false);
        if (aviso) fallo(formEntrar, aviso);
        document.title = "Mi cuenta · SUPRICOM";
    }

    /* ---------------------------------------------------------------- Panel */
    const SEDES = Object.entries(T.sedes).map(([id, s]) => ({ id, nombre: s.nombre }));
    for (const sel of [$("#f-pedido-sede"), $("#f-factura-sede")]) for (const s of SEDES) sel.append(crear("option", { value: s.id, text: s.nombre }));
    const aviso = $(".panel-aviso");
    const avisar = (t) => { aviso.textContent = t || ""; aviso.hidden = !t; };

    const insignia = (clase, texto) => crear("span", { class: `insignia insignia-${clase}`, text: texto });
    const esqueletoFilas = (n) => Array.from({ length: n }, () => crear("div", { class: "fila fila-esqueleto", "aria-hidden": "true" }, [
        crear("span", { class: "esqueleto esq-linea media" }), crear("span", { class: "esqueleto esq-linea corta" }),
    ]));

    // Una fila de la tabla de pedidos: toda la fila abre el detalle. Cada dato en su columna; en el teléfono
    // las columnas se acomodan como una tarjeta (mi-cuenta.css). Lleva las fotos de los primeros productos,
    // cuántos son y, si está confirmado, cuánto se ha despachado.
    const celda = (clase, hijos) => crear("span", { class: `celda ${clase}`, role: "cell" }, hijos);
    const MESES_LARGOS = I18N.mesesLargos || ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
    const mesDe = (f) => (f ? `${MESES_LARGOS[Number(f.slice(5, 7)) - 1]} ${f.slice(0, 4)}` : "");
    const pilaFotos = (ids) => crear("span", { class: "fotos-pila", "aria-hidden": "true" },
        (ids && ids.length ? ids : [0]).map((id) => (id ? crear("img", { src: P.foto(id, 128), alt: "", loading: "lazy" }) : crear("span", { class: "foto-vacia" }))));
    const filaPedido = (p) => {
        const detalle = p.productos ? `${p.productos} ${p.productos === 1 ? "producto" : "productos"} · ${cantidad(p.unidades)} u.` : "";
        const estado = [insignia(p.etapa, p.etapaNombre)];
        if (p.etapa === "confirmado" && p.productos) {
            estado.push(crear("span", { class: "avance" }, [
                crear("span", { class: "avance-barra" }, [crear("span", { style: `width:${Math.max(4, p.avance)}%` })]),
                crear("small", { text: `${p.avance}% despachado` }),
            ]));
        }
        const b = crear("button", { type: "button", class: "fila fila-pedido", role: "row", "aria-label": `Pedido ${p.numero} del ${fecha(p.fecha)}, ${p.sede.nombre}, ${p.etapaNombre}, ${dinero(p.total, p.moneda)}. Ver el detalle` }, [
            celda("c-numero", [pilaFotos(p.fotos), crear("span", { class: "c-numero-texto" }, [
                crear("strong", { text: p.numero }),
                crear("small", { text: [detalle, p.referencia ? `Ref. ${p.referencia}` : ""].filter(Boolean).join(" · ") }),
            ])]),
            celda("c-fecha", [fecha(p.fecha)]),
            celda("c-sede", [p.sede.nombre]),
            celda("c-estado", estado),
            celda("c-monto", [dinero(p.total, p.moneda)]),
            crear("span", { class: "celda c-ir", "aria-hidden": "true" }, [P.icono("ir", "icono-ir")]),
        ]);
        b.addEventListener("click", () => abrirDetalle(p.id, b));
        return b;
    };
    // La factura en PDF, como la imprime Odoo (app/api/tienda-web/clientes/facturas/<id>/pdf). Va con el token: se
    // baja con fetch y se abre en otra pestaña (en el teléfono, se descarga). Odoo tarda unos segundos la primera vez.
    const botonPdf = (f) => {
        const b = crear("button", { type: "button", class: "boton-pdf", "aria-label": `Descargar la factura ${f.numero} en PDF`, title: "Descargar en PDF" }, [
            crear("span", { class: "boton-pdf-icono", "aria-hidden": "true", text: "PDF" }),
        ]);
        b.addEventListener("click", async () => {
            if (b.classList.contains("cargando")) return;
            b.classList.add("cargando");
            b.setAttribute("aria-busy", "true");
            // La pestaña se abre ya (si no, el navegador bloquea la ventana que abre después de esperar).
            const ventana = window.matchMedia("(max-width: 640px)").matches ? null : window.open("", "_blank");
            try {
                const r = await fetch(`${api}/clientes/facturas/${f.id}/pdf`, { headers: { Authorization: `Bearer ${tokenEnMemoria}` }, credentials: "omit" });
                if (r.status === 401) { if (ventana) ventana.close(); borrarToken(); mostrarAcceso("Tu sesión terminó. Vuelve a entrar."); return; }
                if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "No pudimos generar el PDF");
                const url = URL.createObjectURL(await r.blob());
                if (ventana) ventana.location.href = url;
                else {
                    const a = crear("a", { href: url, download: `${f.numero.replace(/[^\w.-]+/g, "_")}.pdf` });
                    document.body.append(a); a.click(); a.remove();
                }
                setTimeout(() => URL.revokeObjectURL(url), 60000);
            } catch (e) {
                if (ventana) ventana.close();
                avisoListo(e.message || "No pudimos generar el PDF. Intenta de nuevo.");
            } finally {
                b.classList.remove("cargando");
                b.removeAttribute("aria-busy");
            }
        });
        return b;
    };
    const filaFactura = (f) => crear("div", { class: "fila fila-factura", role: "row" }, [
        celda("c-numero", [crear("span", { class: "c-numero-texto" }, [crear("strong", { text: f.numero }), crear("small", { text: [f.sede.nombre, f.pedido ? `Pedido ${f.pedido}` : ""].filter(Boolean).join(" · ") })])]),
        celda("c-fecha", [fecha(f.fecha)]),
        celda("c-vence", [f.estado === "nota" || !f.vence ? "—" : fecha(f.vence)]),
        celda("c-estado", [insignia(f.estado, f.estado === "vencida" && f.atraso ? `Vencida · ${f.atraso} ${f.atraso === 1 ? "día" : "días"}` : f.estadoNombre)]),
        celda("c-monto", [dinero(f.total)]),
        celda(`c-saldo${f.saldo > 0.009 ? " con-saldo" : ""}`, [f.saldo > 0.009 ? dinero(f.saldo) : "—"]),
        celda("c-pdf", [botonPdf(f)]),
    ]);

    // Antigüedad de la deuda: una barra con un tramo por color y su leyenda.
    const TRAMOS = [["porVencer", "Por vencer"], ["d1_30", "1 a 30 días"], ["d31_60", "31 a 60 días"], ["d61_90", "61 a 90 días"], ["d90", "Más de 90 días"]];
    const barraTramos = (tramos, conLeyenda) => {
        const total = TRAMOS.reduce((a, [k]) => a + Math.max(0, Number(tramos?.[k]) || 0), 0);
        const barra = crear("div", { class: "tramos-barra", role: "img", "aria-label": TRAMOS.filter(([k]) => tramos?.[k] > 0).map(([k, n]) => `${I18N.t(n)}: ${dinero(tramos[k])}`).join("; ") || "Sin deuda" },
            TRAMOS.filter(([k]) => tramos?.[k] > 0).map(([k]) => crear("span", { class: `tramo-${k}`, style: `width:${(tramos[k] / total) * 100}%` })));
        if (!conLeyenda) return barra;
        return crear("div", { class: "tramos" }, [barra, crear("ul", { class: "tramos-leyenda" }, TRAMOS.map(([k, n]) => crear("li", { class: tramos?.[k] > 0 ? "" : "vacio" }, [
            crear("span", { class: `tramo-punto tramo-${k}`, "aria-hidden": "true" }), crear("span", { text: n }), crear("strong", { text: dinero(tramos?.[k] || 0) }),
        ])))]);
    };

    const tarjetasCuenta = (estado, pedidosAbiertos) => {
        const tarjetas = [];
        const deudas = (estado || []).filter((s) => Math.abs(s.saldo) >= 0.01);
        if (!deudas.length && estado !== null) {
            tarjetas.push(crear("div", { class: "tarjeta-resumen tarjeta-ok" }, [
                crear("p", { class: "tarjeta-titulo", text: "Estado de cuenta" }),
                crear("p", { class: "tarjeta-cifra", text: "Al día" }),
                crear("p", { class: "tarjeta-nota", text: "No tienes facturas por pagar." }),
            ]));
        }
        for (const s of deudas) {
            const t = crear("button", { type: "button", class: `tarjeta-resumen tarjeta-boton${s.vencido > 0.009 ? " tarjeta-alerta" : ""}` }, [
                crear("p", { class: "tarjeta-titulo", text: `Debes en ${s.sede.nombre}` }),
                crear("p", { class: "tarjeta-cifra", text: dinero(s.saldo) }),
                barraTramos(s.tramos, false),
                crear("p", { class: "tarjeta-nota", text: s.vencido > 0.009
                    ? `${dinero(s.vencido)} vencido · la más vieja, hace ${s.masVieja} ${s.masVieja === 1 ? "día" : "días"}`
                    : `${s.facturasAbiertas} ${s.facturasAbiertas === 1 ? "factura abierta" : "facturas abiertas"}, nada vencido` }),
            ]);
            t.addEventListener("click", () => irVista("facturas"));
            tarjetas.push(t);
        }
        if (pedidosAbiertos !== undefined) {
            const t = crear("button", { type: "button", class: "tarjeta-resumen tarjeta-boton tarjeta-pedidos" }, [
                crear("p", { class: "tarjeta-titulo", text: "Pedidos en curso" }),
                crear("p", { class: "tarjeta-cifra", text: String(pedidosAbiertos) }),
                crear("p", { class: "tarjeta-nota", text: pedidosAbiertos ? "Confirmados y todavía sin facturar completos" : "No tienes pedidos en curso" }),
            ]);
            t.addEventListener("click", () => { $("#f-pedido-etapa").value = "abiertos"; estadoLista.pedidos.pagina = 1; irVista("pedidos"); });
            tarjetas.push(t);
        }
        return tarjetas;
    };

    // Crédito por sede: cuánto usó, cuánto le queda, su plazo y cuándo vence lo próximo (lib/tienda-web/clientes/odoo.ts,
    // `creditoDe`). Sin cupo en la sede = compra de contado.
    const tarjetasCredito = (credito) => (credito || []).map((k) => {
        const proximo = k.proximo;
        const filaProximo = proximo
            ? crear("p", { class: "credito-proximo" }, [
                crear("span", { text: "Tu próximo vencimiento" }),
                crear("strong", { text: `${dinero(proximo.saldo)} ${I18N.idioma === "en" ? "on" : "el"} ${fecha(proximo.vence)}` }),
                crear("small", { text: `Factura ${proximo.numero}` }),
            ])
            : crear("p", { class: "credito-proximo" }, [crear("span", { text: "Tu próximo vencimiento" }), crear("strong", { text: k.vencido > 0.009 ? "Lo abierto ya está vencido" : "No tienes facturas por vencer" })]);
        if (!k.conCredito) {
            return crear("section", { class: "credito-sede sin-credito", "aria-label": `Crédito en ${k.sede.nombre}` }, [
                crear("p", { class: "tarjeta-titulo", text: `Crédito en ${k.sede.nombre}` }),
                crear("p", { class: "credito-contado", text: "Compras de contado" }),
                crear("p", { class: "tarjeta-nota", text: k.usado > 0.009 ? `Tienes ${dinero(k.usado)} por pagar. Si quieres crédito, pídeselo a tu vendedor.` : "No tienes un cupo de crédito asignado en esta sede. Si lo necesitas, pídeselo a tu vendedor." }),
                ...(k.usado > 0.009 ? [filaProximo] : []),
            ]);
        }
        const pct = Math.min(100, k.usoPct || 0);
        const nivel = k.excedido > 0.009 ? "excedido" : pct >= 80 ? "alto" : "normal";
        return crear("section", { class: `credito-sede credito-${nivel}`, "aria-label": `Crédito en ${k.sede.nombre}` }, [
            crear("div", { class: "credito-cabeza" }, [
                crear("p", { class: "tarjeta-titulo", text: `Crédito en ${k.sede.nombre}` }),
                k.plazo ? crear("span", { class: "credito-plazo", text: `Plazo: ${k.plazo}` }) : null,
            ].filter(Boolean)),
            crear("div", { class: "credito-cifras" }, [
                crear("div", {}, [crear("small", { text: "Disponible" }), crear("strong", { class: "credito-disponible", text: dinero(k.disponible) })]),
                crear("div", {}, [crear("small", { text: "Usado" }), crear("strong", { text: dinero(k.usado) })]),
                crear("div", {}, [crear("small", { text: "Tu cupo" }), crear("strong", { text: dinero(k.cupo) })]),
            ]),
            crear("div", { class: "credito-barra", role: "img", "aria-label": `Usaste el ${k.usoPct} % de tu cupo` }, [crear("span", { style: `width:${pct}%` })]),
            crear("p", { class: "tarjeta-nota" }, [
                k.excedido > 0.009
                    ? `Te pasaste ${dinero(k.excedido)} de tu cupo: tus pedidos nuevos esperan a que abones.`
                    : `Usaste el ${String(k.usoPct).replace(".", ",")} % de tu cupo.`,
                k.vencido > 0.009 ? ` Tienes ${dinero(k.vencido)} vencido.` : "",
            ].join("")),
            filaProximo,
            botonVendedor(k.sede.id, `Hola, te escribo por mi estado de cuenta en ${k.sede.nombre}.`, "boton boton-claro credito-contacto"),
        ].filter(Boolean));
    });

    // Estado de cuenta: una tarjeta por sede con el saldo, lo vencido, la antigüedad y lo próximo a vencer.
    const estadoCuenta = (estado) => {
        const deudas = (estado || []).filter((s) => Math.abs(s.saldo) >= 0.01);
        if (!deudas.length) {
            return [crear("div", { class: "cuenta-sede cuenta-al-dia" }, [
                crear("div", { class: "cuenta-al-dia-icono", "aria-hidden": "true" }, [P.icono("listo")]),
                crear("div", {}, [crear("p", { class: "cuenta-sede-cifra", text: "Estás al día" }), crear("p", { class: "tarjeta-nota", text: "No tienes facturas por pagar en ninguna sede." })]),
            ])];
        }
        return deudas.map((s) => crear("section", { class: `cuenta-sede${s.vencido > 0.009 ? " con-vencido" : ""}`, "aria-label": `Estado de cuenta en ${s.sede.nombre}` }, [
            crear("div", { class: "cuenta-sede-cabeza" }, [
                crear("div", {}, [
                    crear("p", { class: "tarjeta-titulo", text: `Sede ${s.sede.nombre}` }),
                    crear("p", { class: "cuenta-sede-cifra", text: dinero(s.saldo) }),
                    crear("p", { class: "tarjeta-nota", text: `${s.facturasAbiertas} ${s.facturasAbiertas === 1 ? "factura abierta" : "facturas abiertas"}` }),
                ]),
                s.vencido > 0.009
                    ? crear("div", { class: "cuenta-vencido" }, [crear("small", { text: "Vencido" }), crear("strong", { text: dinero(s.vencido) }), crear("small", { text: `la más vieja, hace ${s.masVieja} ${s.masVieja === 1 ? "día" : "días"}` })])
                    : crear("div", { class: "cuenta-vencido cuenta-sin-vencido" }, [crear("small", { text: "Vencido" }), crear("strong", { text: dinero(0) }), crear("small", { text: "nada vencido" })]),
            ]),
            crear("div", { class: "cuenta-sede-cuerpo" }, [
                crear("div", {}, [crear("h3", { class: "cuenta-sub", text: "Antigüedad de la deuda" }), barraTramos(s.tramos, true)]),
                crear("div", {}, [
                    crear("h3", { class: "cuenta-sub", text: "Próximos vencimientos" }),
                    s.proximos && s.proximos.length
                        ? crear("ul", { class: "proximos" }, s.proximos.map((x) => crear("li", {}, [
                            crear("span", { class: "proximo-fecha" }, [crear("strong", { text: fecha(x.vence).split(" ").slice(0, 2).join(" ") }), crear("small", { text: x.vence.slice(0, 4) })]),
                            crear("span", { class: "proximo-numero", text: x.numero }),
                            crear("strong", { class: "proximo-monto", text: dinero(x.saldo) }),
                        ])))
                        : crear("p", { class: "tarjeta-nota", text: "No hay facturas por vencer: lo abierto ya está vencido." }),
                ]),
            ]),
        ]));
    };
    // Imprimir o guardar en PDF: el nombre del archivo sale del título de la página (empresa y fecha).
    $(".imprimir-cuenta").addEventListener("click", () => {
        const antes = document.title;
        const empresa = $(".panel-empresa")?.textContent?.trim() || "SUPRICOM";
        document.title = `Estado de cuenta - ${empresa} - ${new Date().toISOString().slice(0, 10)}`;
        window.print();
        setTimeout(() => { document.title = antes; }, 1000);
    });

    // Resumen
    let datosYo = null;
    const cargarResumen = async () => {
        $(".tarjetas-resumen").replaceChildren(...Array.from({ length: 3 }, () => crear("div", { class: "tarjeta-resumen esqueleto", "aria-hidden": "true" })));
        $(".resumen-pedidos").replaceChildren(...esqueletoFilas(4));
        const r = await llamar("yo");
        if (!r.ok) { if (r.status !== 401) avisar(r.datos.error || "No pudimos leer tu cuenta."); return; }
        avisar("");
        datosYo = r.datos;
        aplicarPermisos(r.datos.permisos);
        const c = r.datos.cliente || {};
        const nombre = (c.nombre || "").split(/\s+/)[0] || "";
        const pf = r.datos.perfil;
        pintarAvatar(pf && pf.logo, (pf && pf.nombre) || c.empresa || c.nombre);
        $(".panel-empresa").textContent = (pf && pf.nombre) || c.empresa || "";
        $(".panel-saludo").textContent = nombre ? `Hola, ${nombre.charAt(0)}${nombre.slice(1).toLowerCase()}` : "Hola";
        $(".panel-datos").replaceChildren(...[c.documento, c.correo].filter(Boolean).map((t) => crear("span", { text: t })));
        $(".resumen-nota").textContent = `Esto es lo que pasa en la cuenta de ${c.empresa || "tu empresa"}: ${permisosCuenta.estadoCuenta ? "lo que debes, " : ""}los pedidos en curso y lo último que pidieron.`;
        document.title = `Mi cuenta · ${c.empresa || "SUPRICOM"}`;
        $(".tarjetas-resumen").replaceChildren(...tarjetasCuenta(r.datos.estadoDeCuenta, r.datos.pedidosAbiertos));
        const ult = r.datos.ultimosPedidos || [];
        $(".resumen-pedidos").replaceChildren(...(ult.length ? ult.map(filaPedido) : [crear("p", { class: "lista-vacia", text: "Todavía no tienes pedidos con nosotros." })]));
    };

    // Listas con filtros y páginas
    const estadoLista = { pedidos: { pagina: 1 }, facturas: { pagina: 1 } };
    const paginas = (tipo, total, pagina, porPagina, alElegir) => {
        const cont = $(`[data-paginas="${tipo}"]`);
        const n = Math.ceil(total / porPagina);
        if (n <= 1) { cont.replaceChildren(); return; }
        const boton = (texto, p, actual = false) => {
            const b = crear("button", { type: "button", class: "pagina", text: texto, disabled: p < 1 || p > n || actual });
            if (actual) b.setAttribute("aria-current", "page");
            b.addEventListener("click", () => (alElegir ? alElegir(p) : (estadoLista[tipo].pagina = p, cargarLista(tipo, true))));
            return b;
        };
        const nums = [...new Set([1, pagina - 1, pagina, pagina + 1, n])].filter((p) => p >= 1 && p <= n).sort((a, b) => a - b);
        const partes = [boton("Anterior", pagina - 1)];
        nums.forEach((p, i) => { if (i && p - nums[i - 1] > 1) partes.push(crear("span", { class: "pagina-salto", text: "…" })); partes.push(boton(String(p), p, p === pagina)); });
        partes.push(boton("Siguiente", pagina + 1));
        cont.replaceChildren(...partes);
    };
    // Filtros de estado de los pedidos: pastillas con cuántos hay en cada uno.
    const ETAPAS_FILTRO = [["", "Todos", "todos"], ["abiertos", "En curso", "abiertos"], ["cotizacion", "Cotizaciones", "cotizacion"], ["facturado", "Facturados", "facturado"], ["anulado", "Anulados", "anulado"]];
    const pintarChips = (porEtapa) => {
        const actual = $("#f-pedido-etapa").value;
        $(".chips-etapa").replaceChildren(...ETAPAS_FILTRO.map(([valor, nombre, clave]) => {
            const n = porEtapa ? porEtapa[clave] : null;
            const b = crear("button", { type: "button", class: "chip-etapa", "aria-pressed": String(valor === actual) }, [crear("span", { text: nombre }), ...(n !== null && n !== undefined ? [crear("span", { class: "chip-n", text: n.toLocaleString(LOCALE) })] : [])]);
            b.addEventListener("click", () => { $("#f-pedido-etapa").value = valor; estadoLista.pedidos.pagina = 1; cargarLista("pedidos"); });
            return b;
        }));
        // La pestaña elegida, a la vista; y el desvanecido en el borde que tiene más pestañas.
        const elegida = $(".chip-etapa[aria-pressed=true]", fila);
        if (elegida && fila.scrollWidth > fila.clientWidth) fila.scrollLeft = Math.max(0, elegida.offsetLeft - 24);
        bordesChips();
    };
    const fila = $(".chips-etapa");
    const bordesChips = () => {
        const sobra = fila.scrollWidth - fila.clientWidth;
        fila.classList.toggle("mas-izquierda", sobra > 1 && fila.scrollLeft > 1);
        fila.classList.toggle("mas-derecha", sobra > 1 && fila.scrollLeft < sobra - 1);
    };
    fila.addEventListener("scroll", bordesChips, { passive: true });
    window.addEventListener("resize", bordesChips);
    let pedidoLista = 0;
    const cargarLista = async (tipo, subir = false) => {
        const form = $(`[data-filtros="${tipo}"]`);
        const vista = $(`#vista-${tipo}`);
        const lista = $(tipo === "pedidos" ? ".pedidos-lista" : ".facturas-lista");
        const conteo = $(".panel-conteo", vista);
        const q = new URLSearchParams();
        for (const [k, v] of new FormData(form)) if (String(v).trim()) q.set(k, String(v).trim());
        q.set("pagina", String(estadoLista[tipo].pagina));
        const mio = ++pedidoLista;
        lista.setAttribute("aria-busy", "true");
        lista.replaceChildren(...esqueletoFilas(6));
        if (tipo === "pedidos") pintarChips(null);
        if (tipo === "facturas") $(".estado-cuenta").replaceChildren(crear("div", { class: "cuenta-sede esqueleto", "aria-hidden": "true" }));
        const r = await llamar(`${tipo}?${q}`);
        if (mio !== pedidoLista) return; // llegó otra búsqueda después
        lista.removeAttribute("aria-busy");
        if (!r.ok) { if (r.status !== 401) { lista.replaceChildren(crear("p", { class: "lista-vacia", text: r.datos.error || "No pudimos leer la lista." })); } return; }
        const d = r.datos;
        const filas = tipo === "pedidos" ? d.pedidos : d.facturas;
        if (tipo === "facturas") {
            const credito = tarjetasCredito(d.credito);
            $(".estado-cuenta").replaceChildren(...(credito.length ? [crear("div", { class: "credito-grilla" }, credito)] : []), ...estadoCuenta(d.estadoDeCuenta));
        }
        if (tipo === "pedidos") pintarChips(d.porEtapa);
        conteo.textContent = tipo === "pedidos"
            ? `${d.total.toLocaleString(LOCALE)} ${d.total === 1 ? "pedido" : "pedidos"} con estos filtros. Toca uno para ver su detalle y repetirlo.`
            : "Tu crédito disponible, lo que debes en cada sede, cuándo vence y tus facturas. Montos en dólares.";
        const contenido = [];
        let mesAnterior = "";
        for (const x of filas) {
            // Los pedidos van agrupados por mes.
            if (tipo === "pedidos" && mesDe(x.fecha) !== mesAnterior) {
                mesAnterior = mesDe(x.fecha);
                contenido.push(crear("div", { class: "fila-mes", role: "row" }, [crear("span", { role: "cell", text: mesAnterior })]));
            }
            contenido.push(tipo === "pedidos" ? filaPedido(x) : filaFactura(x));
        }
        lista.replaceChildren(...(contenido.length ? contenido
            : [crear("p", { class: "lista-vacia", text: tipo === "pedidos" ? "No hay pedidos con estos filtros." : "No hay facturas con estos filtros." })]));
        paginas(tipo, d.total, d.pagina, d.porPagina);
        if (subir) vista.scrollIntoView({ behavior: P.QUIETO ? "auto" : "smooth", block: "start" });
    };
    for (const tipo of ["pedidos", "facturas"]) {
        const form = $(`[data-filtros="${tipo}"]`);
        let espera = 0;
        form.addEventListener("input", (ev) => {
            if (ev.target.type !== "search") return;
            clearTimeout(espera);
            espera = setTimeout(() => { estadoLista[tipo].pagina = 1; cargarLista(tipo); }, 350);
        });
        form.addEventListener("change", (ev) => { if (ev.target.tagName === "SELECT") { estadoLista[tipo].pagina = 1; cargarLista(tipo); } });
        form.addEventListener("submit", (ev) => { ev.preventDefault(); estadoLista[tipo].pagina = 1; cargarLista(tipo); });
    }

    /* ---------------------------------------------------------------- Perfil */
    const enlaceWhatsapp = (tel, texto = "", sede = "") => {
        let d = String(tel || "").replace(/\D/g, "");
        if (!d) return "";
        if (d.startsWith("0")) d = `58${d.slice(1)}`;
        else if (sede === "panama" && d.length === 8) d = `507${d}`;
        return d.length >= 10 ? `https://wa.me/${d}${texto ? `?text=${encodeURIComponent(texto)}` : ""}` : "";
    };
    // Su vendedor en una sede (de `yo`, que se pide al abrir Mi cuenta) y un botón para escribirle con un texto ya puesto.
    const vendedorDe = (sedeId) => ((datosYo && datosYo.vendedores) || []).find((v) => v.sede && v.sede.id === sedeId) || null;
    const botonVendedor = (sedeId, texto, clase = "boton boton-claro") => {
        const v = vendedorDe(sedeId);
        if (!v) return null;
        const wa = enlaceWhatsapp(v.telefono, texto, sedeId);
        if (wa) return crear("a", { class: `${clase} boton-whatsapp`, href: wa, target: "_blank", rel: "noopener", text: `Escribirle a ${v.nombre.split(/\s+/)[0]} por WhatsApp` });
        if (v.correo) return crear("a", { class: clase, href: `mailto:${v.correo}?subject=${encodeURIComponent(texto.slice(0, 80))}&body=${encodeURIComponent(texto)}`, text: `Escribirle a ${v.nombre.split(/\s+/)[0]}` });
        return null;
    };
    const filasDatos = (pares) => pares.filter(([, v]) => v).map(([k, v]) => crear("div", {}, [crear("dt", { text: k }), crear("dd", { text: v })]));

    // Íconos fijos (texto propio, nunca datos del cliente): se pueden poner con innerHTML.
    const ICONOS_PERFIL = {
        instagram: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r=".7"/>',
        facebook: '<path d="M14 21v-8h3l.5-3.5H14V7.8c0-1 .4-1.8 1.8-1.8h1.8V3.2A22 22 0 0 0 15 3c-2.6 0-4.4 1.6-4.4 4.5v2H8V13h2.6v8"/>',
        tiktok: '<path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5M14 3c.4 2.6 2.2 4.4 5 4.6"/>',
        x: '<path d="M4 4h4.5L20 20h-4.5zM19.5 4l-6.6 7.4M4.5 20l6.6-7.4"/>',
        linkedin: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M8 10.5V16M8 7.8v.2M11.5 16v-5.5M11.5 13c0-1.6 1-2.6 2.4-2.6S16 11.4 16 13v3"/>',
        web: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.3 2.5 3.4 5.3 3.4 8.5s-1.1 6-3.4 8.5c-2.3-2.5-3.4-5.3-3.4-8.5s1.1-6 3.4-8.5z"/>',
        persona: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
        telefono: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
        lugar: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
        mas: '<path d="M12 5v14M5 12h14"/>',
        quitar: '<path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
        subir: '<path d="M12 16V4M7 9l5-5 5 5M4 16v4h16v-4"/>',
        editar: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
        mira: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="8"/>',
        buscar: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
        chispa: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
        listo: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
        cerrar: '<path d="M6 6l12 12M18 6 6 18"/>',
        edificio: '<path d="M4 21V5l8-2v18M12 21V9l8 2v10M3 21h18M7 8h2M7 12h2M7 16h2M15 13h2M15 17h2"/>',
    };
    const iconoFijo = (nombre, clase = "icono-linea") => {
        const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        s.setAttribute("viewBox", "0 0 24 24");
        s.setAttribute("aria-hidden", "true");
        s.setAttribute("class", clase);
        s.innerHTML = ICONOS_PERFIL[nombre] || "";
        return s;
    };
    const boton = (clase, hijos, accion, extra = {}) => {
        const b = crear("button", { type: "button", class: clase, ...extra }, hijos);
        if (accion) b.addEventListener("click", accion);
        return b;
    };
    const REDES = [
        ["instagram", "Instagram", "@tuempresa"], ["facebook", "Facebook", "facebook.com/tuempresa"], ["tiktok", "TikTok", "@tuempresa"],
        ["x", "X (Twitter)", "@tuempresa"], ["linkedin", "LinkedIn", "linkedin.com/company/tuempresa"],
    ];
    const HOSTS_RED = { instagram: ["instagram.com"], facebook: ["facebook.com", "fb.com"], tiktok: ["tiktok.com"], x: ["x.com", "twitter.com"], linkedin: ["linkedin.com"] };
    // De qué red es un enlace pegado (para moverlo a su campo si lo pegaron en otro).
    const redDeEnlace = (v) => {
        const t = String(v || "").trim();
        if (!/[./]/.test(t)) return null;
        let host = "";
        try { host = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).hostname.toLowerCase().replace(/^(www\.|m\.)/, ""); } catch (e) { return null; }
        for (const [id, hosts] of Object.entries(HOSTS_RED)) if (hosts.some((h) => host === h || host.endsWith(`.${h}`))) return id;
        return null;
    };
    const textoRed = (id, url) => {
        try {
            const u = new URL(url);
            if (id === "web") return (u.host + u.pathname).replace(/^www\./, "").replace(/\/$/, "");
            const ultimo = u.pathname.split("/").filter(Boolean).pop() || u.host;
            return `@${ultimo.replace(/^@/, "")}`;
        } catch (e) { return url; }
    };
    const claveRif = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    // «j123456789» → «J-12345678-9» mientras escribe; un RUC de Panamá queda como está.
    const formatearRif = (v) => {
        const t = String(v || "").toUpperCase().replace(/[\s.]/g, "");
        const m = t.match(/^([VJEGP])-?(\d{5,8})-?(\d)?$/);
        return m ? `${m[1]}-${m[2]}${m[3] ? `-${m[3]}` : ""}` : t;
    };
    const pintarAvatar = (logo, texto) => {
        for (const a of $$(".panel-avatar")) {
            a.classList.toggle("con-logo", Boolean(logo));
            a.style.backgroundImage = logo ? `url("${logo}")` : "";
            a.textContent = logo ? "" : iniciales(texto);
        }
    };
    const copia = (x) => JSON.parse(JSON.stringify(x));
    const datosDe = (e) => copia({ nombre: e.nombre, razones: e.razones, redes: e.redes });

    // Un aviso corto abajo («Sucursal guardada»).
    let avisoListoT = 0;
    const avisoListo = (texto) => {
        let n = $(".perfil-toast");
        if (!n) { n = crear("div", { class: "perfil-toast", role: "status" }); document.body.append(n); }
        n.replaceChildren(iconoFijo("listo"), crear("span", { text: texto }));
        n.classList.add("visible");
        clearTimeout(avisoListoT);
        avisoListoT = setTimeout(() => n.classList.remove("visible"), 2600);
    };

    /* ---- Mapas: Leaflet con los mapas de OpenStreetMap; direcciones con Nominatim (desde el navegador) */
    let leaflet = null;
    const cargarLeaflet = () => {
        if (window.L) return Promise.resolve(window.L);
        if (leaflet) return leaflet;
        leaflet = new Promise((ok) => {
            const css = crear("link", { rel: "stylesheet", href: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", integrity: "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=", crossOrigin: "" });
            const js = crear("script", { src: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", integrity: "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=", crossOrigin: "" });
            const t = setTimeout(() => ok(null), 9000);
            js.onload = () => { clearTimeout(t); ok(window.L || null); };
            js.onerror = () => { clearTimeout(t); leaflet = null; ok(null); };
            document.head.append(css, js);
        });
        return leaflet;
    };
    const NOMINATIM = "https://nominatim.openstreetmap.org";
    const direccionCorta = (r) => {
        const a = r.address || {};
        const calle = [a.road || a.pedestrian || a.footway, a.house_number].filter(Boolean).join(" ");
        const partes = [a.building || a.shop || a.office || a.amenity, calle, a.neighbourhood || a.suburb || a.quarter, a.city || a.town || a.village || a.municipality || a.county, a.state]
            .filter(Boolean);
        return [...new Set(partes)].join(", ") || String(r.display_name || "").split(",").slice(0, 4).join(",").trim();
    };
    const buscarLugares = async (q) => {
        try {
            const r = await fetch(`${NOMINATIM}/search?${new URLSearchParams({ format: "jsonv2", q, countrycodes: "ve,pa", limit: "5", addressdetails: "1", "accept-language": "es" })}`);
            if (!r.ok) return [];
            return (await r.json()).map((x) => ({ nombre: direccionCorta(x), completo: String(x.display_name || ""), lat: Number(x.lat), lng: Number(x.lon) }));
        } catch (e) { return []; }
    };
    const lugarDe = async (lat, lng) => {
        try {
            const r = await fetch(`${NOMINATIM}/reverse?${new URLSearchParams({ format: "jsonv2", lat: String(lat), lon: String(lng), zoom: "18", addressdetails: "1", "accept-language": "es" })}`);
            if (!r.ok) return "";
            return direccionCorta(await r.json());
        } catch (e) { return ""; }
    };
    const redondeo = (n) => Math.round(n * 1e6) / 1e6;
    const CENTRO_SEDE = { valencia: [10.162, -68.0077], caracas: [10.4806, -66.9036], panama: [8.9824, -79.5199] };
    // Vista fija del mapa (3×3 mosaicos de OpenStreetMap) con el pin al centro: liviana, sin cargar Leaflet.
    const miniMapa = (lat, lng) => {
        const z = 16;
        const n = 2 ** z;
        const xt = ((lng + 180) / 360) * n;
        const r = (lat * Math.PI) / 180;
        const yt = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
        const tx = Math.floor(xt);
        const ty = Math.floor(yt);
        const px = (xt - tx) * 256 + 256;
        const py = (yt - ty) * 256 + 256;
        const rejilla = crear("div", { class: "mini-mapa-rejilla", style: `left:calc(50% - ${px.toFixed(1)}px);top:calc(50% - ${py.toFixed(1)}px)` });
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            rejilla.append(crear("img", { src: `https://tile.openstreetmap.org/${z}/${tx + dx}/${ty + dy}.png`, alt: "", loading: "lazy", draggable: false }));
        }
        return crear("a", { class: "mini-mapa", href: `https://www.google.com/maps?q=${lat},${lng}`, target: "_blank", rel: "noopener", "aria-label": "Ver la sucursal en el mapa" }, [
            rejilla, crear("span", { class: "pin-mapa", "aria-hidden": "true" }), crear("span", { class: "mini-mapa-credito", text: "© OpenStreetMap" }),
        ]);
    };

    /* ---- Imágenes: el logo se achica en el navegador (máximo 512 px, WebP o PNG) antes de mandarlo */
    const achicarImagen = async (src) => {
        const img = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = mal; i.src = src; });
        let lado = 512;
        let dato = "";
        for (let intento = 0; intento < 4; intento++) {
            const escala = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
            const lienzo = crear("canvas", { width: Math.max(1, Math.round(img.naturalWidth * escala)), height: Math.max(1, Math.round(img.naturalHeight * escala)) });
            lienzo.getContext("2d").drawImage(img, 0, 0, lienzo.width, lienzo.height);
            dato = lienzo.toDataURL("image/webp", 0.9);
            if (!dato.startsWith("data:image/webp")) dato = lienzo.toDataURL("image/png");
            if (dato.length * 0.75 <= 380 * 1024) return dato;
            lado = Math.round(lado * 0.75);
        }
        return null;
    };

    /* ---- Datos y guardado */
    let perfilDatos = null;
    let editable = null;
    // Guarda el perfil entero (la API lo pide así) y deja `editable` al día. 409 = otra persona lo cambió: se relee.
    const guardar = async (datos, logo) => {
        const cuerpo = { version: editable.version, ...datos };
        if (logo !== undefined) cuerpo.logo = logo;
        const r = await llamar("perfil", { metodo: "POST", cuerpo });
        if (r.ok) {
            editable = { ...r.datos.editable, conocidas: editable.conocidas };
            pintarTodo();
            pintarAvatar(editable.logo, editable.nombre);
            $(".panel-empresa").textContent = editable.nombre;
            return { ok: true };
        }
        if (r.status === 409) setTimeout(cargarPerfil, 2200);
        return { ok: false, error: r.datos.error || "No pudimos guardar. Intenta de nuevo.", campo: r.datos.campo || "" };
    };

    /* ---- Lo que falta para completar el perfil (guía, no traba) */
    const pasosPerfil = (e) => {
        const sucursales = e.razones.flatMap((r, i) => r.sucursales.map((s, j) => ({ s, i, j })));
        const sinMapa = sucursales.filter(({ s }) => typeof s.lat !== "number");
        return [
            { id: "guardar", hecho: e.guardado, texto: "Confirma tus datos", accion: () => confirmarPropuesta() },
            { id: "logo", hecho: Boolean(e.logo), texto: "Sube tu logo", accion: () => { irPestanaPerfil("empresa"); editarEmpresa("logo"); } },
            { id: "redes", hecho: Object.keys(e.redes || {}).length > 0, texto: "Agrega tus redes", accion: () => { irPestanaPerfil("empresa"); editarEmpresa("web"); } },
            { id: "mapa", hecho: sucursales.length > 0 && !sinMapa.length, texto: sinMapa.length > 1 ? `Ubica ${sinMapa.length} sucursales en el mapa` : "Ubica tu sucursal en el mapa", accion: () => { irPestanaPerfil("sucursales"); if (sinMapa[0]) abrirSucursal(sinMapa[0].i, sinMapa[0].j); } },
        ];
    };

    const pintarHero = () => {
        const e = editable;
        const sucursales = e.razones.reduce((a, r) => a + r.sucursales.length, 0);
        const redes = [...REDES, ["web", "Página web"]].filter(([id]) => e.redes[id]);
        const pasos = pasosPerfil(e);
        const hechos = pasos.filter((p) => p.hecho).length;
        const pct = Math.round((hechos / pasos.length) * 100);
        const logo = boton("perfil-logo-boton", [
            e.logo ? crear("img", { class: "perfil-logo", src: e.logo, alt: `Logo de ${e.nombre}` }) : crear("span", { class: "perfil-logo perfil-logo-vacio", text: iniciales(e.nombre) }),
            crear("span", { class: "perfil-logo-lapiz", "aria-hidden": "true" }, [iconoFijo(e.logo ? "editar" : "subir")]),
        ], () => { irPestanaPerfil("empresa"); editarEmpresa("logo"); }, { "aria-label": e.logo ? "Cambiar el logo" : "Subir el logo" });
        $(".perfil-hero").replaceChildren(
            crear("div", { class: "perfil-hero-fondo", "aria-hidden": "true" }),
            crear("div", { class: "perfil-hero-cuerpo" }, [
                logo,
                crear("div", { class: "perfil-hero-texto" }, [
                    crear("h2", { class: "perfil-nombre", text: e.nombre }),
                    crear("p", { class: "tarjeta-nota", text: `${e.razones.length} ${e.razones.length === 1 ? "razón social" : "razones sociales"} · ${sucursales} ${sucursales === 1 ? "sucursal" : "sucursales"}` }),
                    redes.length ? crear("ul", { class: "perfil-redes", "aria-label": "Redes sociales" }, redes.map(([id, nombre]) => crear("li", {}, [
                        crear("a", { href: e.redes[id], target: "_blank", rel: "noopener nofollow", "aria-label": `${nombre}: ${textoRed(id, e.redes[id])}`, title: textoRed(id, e.redes[id]) }, [iconoFijo(id)]),
                    ]))) : crear("span"),
                ]),
                crear("div", { class: "perfil-avance", "aria-label": `Perfil completo al ${pct} %` }, [
                    crear("div", { class: "perfil-avance-cabeza" }, [crear("span", { text: pct === 100 ? "Perfil completo" : "Tu perfil" }), crear("strong", { text: `${pct} %` })]),
                    crear("div", { class: "perfil-avance-barra" }, [crear("span", { style: `width:${Math.max(4, pct)}%` })]),
                    pct < 100
                        ? crear("div", { class: "perfil-avance-pasos" }, pasos.filter((p) => !p.hecho).map((p) => boton("perfil-paso", [iconoFijo(p.id === "mapa" ? "lugar" : p.id === "logo" ? "subir" : p.id === "redes" ? "instagram" : "listo"), crear("span", { text: p.texto })], p.accion)))
                        : crear("p", { class: "tarjeta-nota", text: e.actualizadoEl ? `Actualizado el ${fecha(e.actualizadoEl)} por ${e.actualizadoPor}` : "" }),
                ]),
            ]),
        );
    };

    /* ---- Pestañas del perfil */
    const pestanasPerfil = $$(".perfil-pestanas [role=tab]");
    function irPestanaPerfil(id) {
        for (const t of pestanasPerfil) {
            const activa = t.dataset.pt === id;
            t.setAttribute("aria-selected", String(activa));
            t.tabIndex = activa ? 0 : -1;
            $(`#pp-${t.dataset.pt}`).hidden = !activa;
        }
        if (id === "usuarios") cargarUsuarios();
    }
    for (const t of pestanasPerfil) {
        t.addEventListener("click", () => irPestanaPerfil(t.dataset.pt));
        t.addEventListener("keydown", (ev) => {
            const visibles = pestanasPerfil.filter((x) => !x.hidden);
            const i = visibles.indexOf(t);
            const n = ev.key === "ArrowRight" ? i + 1 : ev.key === "ArrowLeft" ? i - 1 : null;
            if (n === null) return;
            ev.preventDefault();
            const sig = visibles[(n + visibles.length) % visibles.length];
            irPestanaPerfil(sig.dataset.pt);
            sig.focus();
        });
    }

    /* ---- Usuarios de la empresa (Perfil › Usuarios): el titular —correo de la ficha en Odoo— invita a otros de su
       empresa con un permiso (app/api/tienda-web/clientes/usuarios). Cada invitado entra con «¿Primera vez? Crea tu contraseña». */
    const NOMBRE_ROL = { titular: "Titular", todo: "Todo", pedidos: "Pedidos y cotizaciones" };
    let permisosInvitado = [];
    const textoInvitacion = (u) => {
        const empresa = (datosYo && datosYo.cliente && datosYo.cliente.empresa) || "mi empresa";
        const enlace = location.origin + location.pathname;
        return `Hola ${u.nombre.split(" ")[0]}, te agregué como usuario de ${empresa} en la tienda de SUPRICOM. Entra en ${enlace}, toca «¿Primera vez? Crea tu contraseña» y escribe tu correo ${u.correo}: te llega un código para ponerla.`;
    };
    const copiarTexto = async (texto) => {
        try { await navigator.clipboard.writeText(texto); return true; } catch (e) { return false; }
    };
    const accionesInvitacion = (u) => crear("div", { class: "usuario-invitar" }, [
        crear("a", { class: "boton boton-claro boton-whatsapp", href: `https://wa.me/?text=${encodeURIComponent(I18N.t(textoInvitacion(u)))}`, target: "_blank", rel: "noopener", text: "Mandar la invitación por WhatsApp" }),
        boton("boton boton-claro", ["Copiar la invitación"], async () => {
            avisoListo((await copiarTexto(I18N.t(textoInvitacion(u)))) ? "Copiamos la invitación: pégala donde quieras" : "No pudimos copiarla: escríbele el enlace de Mi cuenta");
        }),
    ]);
    const filaUsuario = (u) => {
        const datos = crear("div", { class: "usuario-datos" }, [
            crear("span", { class: "vendedor-avatar", "aria-hidden": "true", text: iniciales(u.nombre || u.correo) }),
            crear("div", {}, [
                crear("strong", { text: u.nombre || u.correo }),
                crear("small", { text: u.correo }),
                crear("small", { class: "usuario-estado", text: u.activo ? `Ya entró${u.ultimoIngreso ? ` · último ingreso ${fecha(u.ultimoIngreso)}` : ""}` : "Todavía no ha creado su acceso" }),
            ]),
        ]);
        if (u.rol === "titular") {
            return crear("li", { class: "usuario" }, [datos, crear("div", { class: "usuario-rol" }, [
                crear("span", { class: "insignia insignia-rma-listo", text: "Titular" }),
                crear("small", { text: "Está en la ficha de tu empresa. Para cambiarlo, habla con tu vendedor." }),
            ])]);
        }
        const permiso = crear("select", { class: "selector", "aria-label": `Qué puede ver ${u.nombre}` }, permisosInvitado.map((p) => crear("option", { value: p.id, text: p.nombre, selected: p.id === u.rol })));
        permiso.addEventListener("change", async () => {
            permiso.disabled = true;
            const r = await llamar("usuarios", { metodo: "POST", cuerpo: { id: u.id, permiso: permiso.value } });
            permiso.disabled = false;
            if (r.status === 401) return;
            if (!r.ok) { permiso.value = u.rol; avisar(r.datos.error || "No pudimos cambiar el permiso."); return; }
            avisoListo(`${u.nombre} ahora tiene «${NOMBRE_ROL[permiso.value]}»`);
            pintarUsuarios(r.datos.usuarios);
        });
        const quitar = boton("enlace-chico enlace-peligro", ["Quitar"], async () => {
            if (!(await confirmar(`¿Quitar a ${u.nombre}? Ya no podrá entrar a la cuenta de tu empresa. Lo puedes volver a invitar cuando quieras.`, "Sí, quitarlo", "No, dejarlo"))) return;
            const r = await llamar("usuarios", { metodo: "POST", cuerpo: { id: u.id, quitar: true } });
            if (r.status === 401) return;
            if (!r.ok) { avisar(r.datos.error || "No pudimos quitarlo."); return; }
            avisoListo(`Quitamos a ${u.nombre}`);
            pintarUsuarios(r.datos.usuarios);
        });
        return crear("li", { class: "usuario" }, [
            datos,
            crear("div", { class: "usuario-rol" }, [permiso, quitar]),
            ...(u.activo ? [] : [accionesInvitacion(u)]),
        ]);
    };
    const pintarUsuarios = (usuarios) => {
        const titulares = usuarios.filter((u) => u.rol === "titular");
        const invitados = usuarios.filter((u) => u.rol !== "titular");
        $(".perfil-usuarios-lista").replaceChildren(
            crear("h3", { class: "perfil-subtitulo", text: `Titulares (${titulares.length})` }),
            crear("ul", { class: "usuarios" }, titulares.map(filaUsuario)),
            crear("h3", { class: "perfil-subtitulo", text: `Invitados (${invitados.length})` }),
            invitados.length ? crear("ul", { class: "usuarios" }, invitados.map(filaUsuario)) : crear("p", { class: "tarjeta-nota", text: "Todavía no has invitado a nadie." }),
        );
    };
    const formInvitar = () => {
        const nombre = crear("input", { id: "us-nombre", maxlength: 80, autocomplete: "off", placeholder: "Nombre y apellido" });
        const correo = crear("input", { id: "us-correo", type: "email", maxlength: 160, autocomplete: "off", placeholder: "nombre@tuempresa.com" });
        const opciones = crear("div", { class: "usuario-permisos", role: "radiogroup", "aria-label": "Qué puede ver" }, permisosInvitado.map((p, i) => crear("label", { class: "usuario-permiso" }, [
            crear("input", { type: "radio", name: "us-permiso", value: p.id, defaultChecked: i === 0, checked: i === 0 }),
            crear("span", {}, [crear("strong", { text: p.nombre }), crear("small", { text: p.detalle })]),
        ])));
        const fallo = crear("p", { class: "cuenta-fallo", role: "alert", hidden: true });
        const enviar = crear("button", { type: "submit", class: "boton boton-tinta cuenta-boton", text: "Invitar" });
        const form = crear("form", { class: "usuarios-form", novalidate: true }, [
            crear("h3", { class: "perfil-subtitulo", text: "Invitar a alguien de tu empresa" }),
            crear("div", { class: "usuarios-form-campos" }, [campo("us-nombre", "Nombre", nombre), campo("us-correo", "Correo", correo)]),
            crear("p", { class: "campo-ayuda", text: "¿Qué puede ver?" }),
            opciones,
            fallo,
            crear("div", { class: "form-pie" }, [enviar]),
        ]);
        for (const x of [nombre, correo]) x.addEventListener("input", () => limpiarError(x));
        form.addEventListener("submit", async (ev) => {
            ev.preventDefault();
            fallo.hidden = true;
            if (nombre.value.trim().length < 2) { marcarError(nombre, "Escribe el nombre de la persona."); return nombre.focus(); }
            if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(correo.value.trim())) { marcarError(correo, "Escribe un correo válido."); return correo.focus(); }
            const permiso = ($("input[name=us-permiso]:checked", form) || {}).value;
            enviar.disabled = true;
            const r = await llamar("usuarios", { metodo: "POST", cuerpo: { nombre: nombre.value.trim(), correo: correo.value.trim(), permiso } });
            enviar.disabled = false;
            if (r.status === 401) return;
            if (!r.ok) {
                const c = { nombre, correo }[r.datos.campo];
                if (c) { marcarError(c, r.datos.error); c.focus(); } else { fallo.textContent = r.datos.error || "No pudimos invitarlo. Intenta de nuevo."; fallo.hidden = false; }
                return;
            }
            pintarUsuarios(r.datos.usuarios);
            form.reset();
            const nuevo = { nombre: r.datos.nombre, correo: r.datos.correo };
            $(".perfil-usuarios-recien").replaceChildren(crear("div", { class: "usuario-recien", role: "status" }, [
                crear("strong", { text: `Listo: ${nuevo.nombre} ya puede crear su acceso` }),
                crear("p", { text: r.datos.correoEnviado
                    ? `Le mandamos un correo a ${nuevo.correo} con el enlace. Si quieres, avísale también por WhatsApp:`
                    : "Avísale con este mensaje (lleva el enlace y lo que tiene que hacer):" }),
                accionesInvitacion(nuevo),
            ]));
        });
        return form;
    };
    let usuariosCargados = false;
    const cargarUsuarios = async () => {
        if (usuariosCargados) return;
        usuariosCargados = true;
        $(".perfil-usuarios").replaceChildren(crear("div", { class: "tarjeta-perfil esqueleto", "aria-hidden": "true" }));
        const r = await llamar("usuarios");
        if (!r.ok) {
            usuariosCargados = false;
            if (r.status !== 401) $(".perfil-usuarios").replaceChildren(crear("p", { class: "lista-vacia", text: r.datos.error || "No pudimos leer los usuarios." }));
            return;
        }
        permisosInvitado = r.datos.permisos || [];
        $(".perfil-usuarios").replaceChildren(crear("div", { class: "perfil-rejilla usuarios-rejilla" }, [
            crear("section", { class: "tarjeta-perfil" }, [
                crear("h2", { class: "perfil-titulo", text: "Usuarios de tu empresa" }),
                crear("p", { class: "tarjeta-nota", text: "Invita a las personas de tu empresa que compran o pagan con nosotros. Cada una entra con su propio correo y contraseña, y tú decides qué puede ver." }),
                crear("div", { class: "perfil-usuarios-lista" }),
            ]),
            crear("section", { class: "tarjeta-perfil" }, [formInvitar(), crear("div", { class: "perfil-usuarios-recien" })]),
        ]));
        pintarUsuarios(r.datos.usuarios || []);
    };

    // Lo que ve un invitado según su permiso (lo mismo lo frena el servidor: esto es para no mostrarle botones que no sirven).
    let permisosCuenta = { estadoCuenta: true, editarPerfil: true, usuarios: false };
    const aplicarPermisos = (p) => {
        permisosCuenta = { ...permisosCuenta, ...(p || {}) };
        $("#p-facturas").hidden = !permisosCuenta.estadoCuenta;
        $("#pt-usuarios").hidden = !permisosCuenta.usuarios;
        document.body.classList.toggle("perfil-solo-lectura", !permisosCuenta.editarPerfil);
        $(".perfil-solo-lectura-nota").hidden = permisosCuenta.editarPerfil;
        if (!permisosCuenta.estadoCuenta && !$("#vista-facturas").hidden) irVista("resumen");
    };

    /* ---- Mi empresa: vista y edición en el mismo lugar */
    const pintarEmpresa = () => {
        const e = editable;
        const filaRed = (id, nombre) => crear("li", { class: "red-fila" }, [
            crear("span", { class: "red-icono" }, [iconoFijo(id)]),
            crear("span", { class: "red-nombre", text: nombre }),
            e.redes[id] ? crear("a", { class: "red-valor", href: e.redes[id], target: "_blank", rel: "noopener nofollow", text: textoRed(id, e.redes[id]) })
                : boton("red-agregar", ["Agregar"], () => editarEmpresa(id === "web" ? "web" : `red-${id}`)),
        ]);
        $(".perfil-empresa").replaceChildren(crear("div", { class: "tarjeta-perfil empresa-tarjeta" }, [
            crear("div", { class: "empresa-cabeza" }, [
                crear("h2", { class: "perfil-titulo", text: "Mi empresa" }),
                boton("boton boton-claro boton-chico", [iconoFijo("editar"), crear("span", { text: "Editar" })], () => editarEmpresa()),
            ]),
            crear("div", { class: "empresa-rejilla" }, [
                crear("div", { class: "empresa-dato" }, [crear("span", { class: "empresa-etiqueta", text: "Nombre del cliente" }), crear("strong", { text: e.nombre })]),
                crear("div", { class: "empresa-dato" }, [crear("span", { class: "empresa-etiqueta", text: "Logo" }),
                    e.logo ? crear("img", { class: "empresa-logo", src: e.logo, alt: "Tu logo" }) : boton("red-agregar", ["Subir logo"], () => editarEmpresa("logo"))]),
            ]),
            crear("div", {}, [
                crear("span", { class: "empresa-etiqueta", text: "Redes sociales y página web" }),
                crear("ul", { class: "redes-lista" }, [...REDES, ["web", "Página web"]].map(([id, nombre]) => filaRed(id, nombre))),
            ]),
        ]));
    };

    let igFicha = null; // lo último que respondió Instagram (para «Usar su foto como logo»)
    function editarEmpresa(enfocar) {
        const e = editable;
        const borrador = { nombre: e.nombre, redes: { ...e.redes } };
        let logoNuevo; // undefined = no lo tocó; null = lo quitó; data URL = nuevo
        const form = crear("form", { class: "tarjeta-perfil empresa-form", novalidate: true });
        const vistaLogo = crear("div", { class: "editor-logo-vista" });
        const quitar = boton("enlace-chico enlace-peligro", ["Quitar"], () => { logoNuevo = null; pintarLogo(); });
        const usarIg = boton("boton boton-claro boton-chico", [iconoFijo("instagram"), crear("span", { text: "Usar mi foto de Instagram" })], async () => {
            if (!igFicha?.foto) return;
            const d = await achicarImagen(igFicha.foto).catch(() => null);
            if (d) { logoNuevo = d; pintarLogo(); }
        }, { hidden: true });
        const pintarLogo = () => {
            const actual = logoNuevo === undefined ? e.logo : logoNuevo;
            vistaLogo.replaceChildren(actual ? crear("img", { src: actual, alt: "Logo" }) : crear("span", { class: "perfil-logo-vacio", text: iniciales(borrador.nombre || e.nombre) }));
            quitar.hidden = !actual;
            subirTexto.textContent = actual ? "Cambiar logo" : "Subir logo";
        };
        const archivo = crear("input", { type: "file", accept: "image/png,image/jpeg,image/webp", class: "solo-lectores", tabindex: "-1" });
        const subirTexto = crear("span", { text: "Subir logo" });
        const subir = boton("boton boton-claro boton-chico", [iconoFijo("subir"), subirTexto], () => archivo.click(), { "data-foco": "logo" });
        archivo.addEventListener("change", async () => {
            const f = archivo.files[0];
            archivo.value = "";
            if (!f) return;
            if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { fallo(form, "El logo tiene que ser una imagen PNG, JPG o WebP."); return; }
            const url = URL.createObjectURL(f);
            const d = await achicarImagen(url).catch(() => null);
            URL.revokeObjectURL(url);
            if (!d) { fallo(form, "No pudimos usar esa imagen. Prueba con otra."); return; }
            fallo(form, "");
            logoNuevo = d;
            pintarLogo();
        });
        // Arrastrar una imagen sobre el logo también sirve.
        vistaLogo.addEventListener("dragover", (ev) => { ev.preventDefault(); vistaLogo.classList.add("soltando"); });
        vistaLogo.addEventListener("dragleave", () => vistaLogo.classList.remove("soltando"));
        vistaLogo.addEventListener("drop", (ev) => {
            ev.preventDefault();
            vistaLogo.classList.remove("soltando");
            if (ev.dataTransfer.files[0]) { const dt = new DataTransfer(); dt.items.add(ev.dataTransfer.files[0]); archivo.files = dt.files; archivo.dispatchEvent(new Event("change")); }
        });

        const nombre = crear("input", { id: "pe-nombre", maxlength: 120, autocomplete: "organization", value: borrador.nombre });
        nombre.addEventListener("input", () => { borrador.nombre = nombre.value; nombre.removeAttribute("aria-invalid"); if (logoNuevo === undefined && !e.logo) pintarLogo(); });

        // Página web: con un toque busca las redes que tiene enlazadas y llena las vacías.
        const web = crear("input", { id: "pe-web", type: "url", inputmode: "url", maxlength: 200, placeholder: "tuempresa.com", value: e.redes.web ? textoRed("web", e.redes.web) : "", "data-foco": "web" });
        const notaWeb = crear("p", { class: "campo-ayuda", role: "status", text: "Si tienes página, buscamos ahí tus redes y las llenamos por ti." });
        const buscarRedes = boton("boton boton-claro boton-chico", [iconoFijo("chispa"), crear("span", { text: "Buscar mis redes" })], async () => {
            const url = web.value.trim();
            if (!url) { web.focus(); return; }
            buscarRedes.disabled = true;
            notaWeb.textContent = "Buscando en tu página…";
            const r = await llamar("perfil/redes-web", { metodo: "POST", cuerpo: { url } });
            buscarRedes.disabled = false;
            if (!r.ok || !r.datos.ok) { notaWeb.textContent = (r.datos && (r.datos.motivo || r.datos.error)) || "No pudimos abrir tu página. Escribe tus redes abajo."; return; }
            const nuevas = Object.entries(r.datos.redes || {}).filter(([id]) => entradas[id] && !entradas[id].value.trim());
            for (const [id, url2] of nuevas) { entradas[id].value = url2; entradas[id].dispatchEvent(new Event("input")); entradas[id].classList.add("recien-llenado"); }
            const nombres = nuevas.map(([id]) => REDES.find((x) => x[0] === id)?.[1]).filter(Boolean);
            notaWeb.textContent = nombres.length ? `Listo: encontramos tu ${nombres.join(", ").replace(/, ([^,]*)$/, " y $1")}. Revísalas y guarda.` : "No encontramos redes enlazadas en tu página. Escríbelas abajo.";
            if (entradas.instagram.value.trim()) verificarIg();
        });

        // Las redes: se puede pegar el enlace de cualquiera en cualquier campo y se va al suyo.
        const entradas = {};
        const tarjetaIg = crear("div", { class: "ig-ficha", hidden: true, role: "status" });
        let igPedido = 0;
        const verificarIg = async () => {
            const v = entradas.instagram.value.trim();
            if (!v) { tarjetaIg.hidden = true; usarIg.hidden = true; return; }
            const mio = ++igPedido;
            tarjetaIg.hidden = false;
            tarjetaIg.replaceChildren(crear("span", { class: "ig-cargando", text: "Buscando tu cuenta de Instagram…" }));
            const r = await llamar("perfil/instagram", { metodo: "POST", cuerpo: { usuario: v } });
            if (mio !== igPedido) return;
            const d = r.datos || {};
            if (!r.ok || !d.ok) {
                igFicha = null;
                usarIg.hidden = true;
                tarjetaIg.replaceChildren(crear("span", { class: "ig-nota", text: d.motivo || "No pudimos revisar tu Instagram ahora. Igual lo guardamos." }));
                return;
            }
            igFicha = d;
            if (d.enlace && entradas.instagram.value !== d.enlace) entradas.instagram.value = d.enlace;
            borrador.redes.instagram = d.enlace;
            tarjetaIg.replaceChildren(
                d.foto ? crear("img", { src: d.foto, alt: "" }) : crear("span", { class: "perfil-logo-vacio", text: iniciales(d.nombre || d.usuario) }),
                crear("div", {}, [
                    crear("strong", { text: d.nombre || `@${d.usuario}` }),
                    crear("small", { text: `@${d.usuario}${d.seguidores ? ` · ${d.seguidores.toLocaleString(LOCALE)} seguidores` : ""}` }),
                ]),
                crear("span", { class: "ig-ok" }, [iconoFijo("listo"), crear("span", { text: "Cuenta encontrada" })]),
            );
            usarIg.hidden = !d.foto;
            if (!web.value.trim() && d.web) { web.value = textoRed("web", d.web); borrador.redes.web = d.web; notaWeb.textContent = "Tomamos tu página web de tu Instagram."; }
        };
        const camposRed = REDES.map(([id, nombreRed, lugar]) => {
            const entrada = crear("input", { id: `pe-${id}`, maxlength: 200, placeholder: lugar, value: e.redes[id] || "", autocomplete: "off", spellcheck: false, "data-foco": `red-${id}` });
            entradas[id] = entrada;
            const nota = crear("p", { class: "campo-ayuda campo-movido", role: "status" });
            entrada.addEventListener("input", () => {
                entrada.removeAttribute("aria-invalid");
                const v = entrada.value.trim();
                const red = redDeEnlace(v);
                if (red && red !== id && entradas[red] && !entradas[red].value.trim()) {
                    entradas[red].value = v;
                    borrador.redes[red] = v;
                    entrada.value = "";
                    borrador.redes[id] = "";
                    nota.textContent = `Ese enlace es de ${REDES.find((x) => x[0] === red)[1]}: lo pusimos en su lugar.`;
                    entradas[red].classList.add("recien-llenado");
                    if (red === "instagram") verificarIg();
                    return;
                }
                nota.textContent = "";
                borrador.redes[id] = v;
            });
            if (id === "instagram") {
                let t = 0;
                entrada.addEventListener("input", () => { clearTimeout(t); t = setTimeout(verificarIg, 900); });
            }
            return crear("div", { class: "campo campo-red" }, [
                crear("label", { for: `pe-${id}` }, [iconoFijo(id), crear("span", { text: nombreRed })]), entrada, nota,
                ...(id === "instagram" ? [tarjetaIg] : []),
            ]);
        });
        web.addEventListener("input", () => { borrador.redes.web = web.value.trim(); web.removeAttribute("aria-invalid"); });

        form.replaceChildren(
            crear("div", { class: "empresa-cabeza" }, [crear("h2", { class: "perfil-titulo", text: "Editar mi empresa" })]),
            crear("div", { class: "empresa-form-identidad" }, [
                crear("div", { class: "editor-logo" }, [vistaLogo, crear("div", { class: "editor-logo-acciones" }, [subir, usarIg, quitar, archivo,
                    crear("p", { class: "campo-ayuda", text: "PNG, JPG o WebP. También puedes arrastrarla aquí." })])]),
                crear("div", { class: "campo" }, [crear("label", { for: "pe-nombre", text: "Nombre del cliente" }), nombre,
                    crear("p", { class: "campo-ayuda", text: "Como te conocen tus clientes. Las razones sociales van en su pestaña." })]),
            ]),
            crear("div", { class: "campo campo-web" }, [
                crear("label", { for: "pe-web" }, [iconoFijo("web"), crear("span", { text: "Página web" })]),
                crear("div", { class: "campo-con-boton" }, [web, buscarRedes]), notaWeb,
            ]),
            crear("div", { class: "editor-redes" }, camposRed),
            crear("p", { class: "cuenta-fallo", role: "alert", hidden: true }),
            crear("div", { class: "form-pie" }, [
                boton("boton boton-claro", ["Cancelar"], () => pintarEmpresa()),
                crear("button", { type: "submit", class: "boton boton-tinta cuenta-boton" }, [crear("span", { class: "cuenta-boton-texto", text: "Guardar" }), crear("span", { class: "cuenta-girando", "aria-hidden": "true" })]),
            ]),
        );
        pintarLogo();
        form.addEventListener("submit", async (ev) => {
            ev.preventDefault();
            fallo(form, "");
            if (borrador.nombre.trim().length < 2) { nombre.setAttribute("aria-invalid", "true"); fallo(form, "Escribe el nombre del cliente o de la empresa."); nombre.focus(); return; }
            const datos = datosDe(editable);
            datos.nombre = borrador.nombre;
            datos.redes = Object.fromEntries(Object.entries(borrador.redes).filter(([, v]) => String(v || "").trim()));
            ocupado(form, true, "Guardando…");
            const r = await guardar(datos, logoNuevo);
            ocupado(form, false, "Guardar");
            if (!r.ok) {
                fallo(form, r.error);
                const m = r.campo.match(/^redes\.(\w+)$/);
                const campo = r.campo === "nombre" ? nombre : r.campo === "logo" ? subir : m ? (m[1] === "web" ? web : entradas[m[1]]) : null;
                if (campo) { campo.setAttribute("aria-invalid", "true"); campo.focus(); }
                else if (/^razones/.test(r.campo)) abrirDesdeError(r);
                return;
            }
            pintarEmpresa();
            avisoListo("Guardamos tu empresa");
        });
        $(".perfil-empresa").replaceChildren(form);
        const foco = enfocar && $(`[data-foco="${enfocar}"]`, form);
        (foco || nombre).focus({ preventScroll: true });
        form.scrollIntoView({ behavior: P.QUIETO ? "auto" : "smooth", block: "start" });
        if (entradas.instagram.value.trim()) verificarIg();
    }

    /* ---- Razones sociales y sucursales */
    const pintarRazones = () => {
        const reg = new Set(editable.registrados);
        const total = editable.razones.reduce((a, r) => a + r.sucursales.length, 0);
        $(".pt-n").textContent = String(total);
        const unica = editable.razones.length <= 1;
        $(".perfil-razones").replaceChildren(
            crear("p", { class: "perfil-nota-odoo" }, [iconoFijo("listo"), crear("span", { text: "Lo que guardas aquí pasa solo a tu ficha en SUPRICOM: tu vendedor ya lo tiene para tus pedidos y despachos." })]),
            ...editable.razones.map((r, i) => {
                const registrada = reg.has(claveRif(r.rif));
                return crear("article", { class: "tarjeta-perfil perfil-razon" }, [
                    crear("header", { class: "perfil-razon-cabeza" }, [
                        crear("span", { class: "razon-icono", "aria-hidden": "true" }, [iconoFijo("edificio")]),
                        crear("div", { class: "razon-texto" }, [
                            crear("h3", { class: "perfil-razon-nombre", text: r.razon }),
                            crear("p", { class: "perfil-rif" }, [crear("span", { text: r.rif }),
                                crear("span", { class: `garantia ${registrada ? "garantia-ok" : "garantia-neutra"}`, text: registrada ? "Registrada en SUPRICOM" : "Por confirmar con tu vendedor" })]),
                        ]),
                        crear("div", { class: "razon-acciones" }, [
                            boton("boton-quitar", [iconoFijo("editar")], () => abrirRazon(i), { "aria-label": `Editar ${r.razon}`, title: "Editar" }),
                            boton("boton-quitar", [iconoFijo("quitar")], () => quitarRazon(i), { "aria-label": `Quitar ${r.razon}`, title: unica ? "Tiene que quedar al menos una razón social" : "Quitar", disabled: unica }),
                        ]),
                    ]),
                    crear("div", { class: "perfil-sucursales" }, [
                        ...r.sucursales.map((s, j) => crear("div", { class: "perfil-sucursal" }, [
                            typeof s.lat === "number" ? miniMapa(s.lat, s.lng)
                                : boton("mini-mapa mini-mapa-vacio", [iconoFijo("lugar"), crear("span", { text: "Ubicar en el mapa" })], () => abrirSucursal(i, j)),
                            crear("div", { class: "sucursal-texto" }, [
                                crear("div", { class: "sucursal-cabeza" }, [
                                    crear("strong", { text: s.nombre }),
                                    crear("span", { class: "sucursal-acciones" }, [
                                        boton("boton-quitar", [iconoFijo("editar")], () => abrirSucursal(i, j), { "aria-label": `Editar la sucursal ${s.nombre}`, title: "Editar" }),
                                        boton("boton-quitar", [iconoFijo("quitar")], () => quitarSucursal(i, j), { "aria-label": `Quitar la sucursal ${s.nombre}`, disabled: r.sucursales.length <= 1, title: r.sucursales.length <= 1 ? "Cada razón social necesita al menos una sucursal" : "Quitar" }),
                                    ]),
                                ]),
                                crear("p", { class: "perfil-linea" }, [iconoFijo("lugar"), crear("span", { text: s.direccion || "Falta la dirección" })]),
                                crear("p", { class: "perfil-linea" }, [iconoFijo("persona"), crear("span", { text: s.contacto || "Falta el contacto" })]),
                                s.telefono ? crear("p", { class: "perfil-linea" }, [iconoFijo("telefono"), crear("a", { href: `tel:${s.telefono.replace(/[^\d+]/g, "")}`, text: s.telefono })]) : crear("span"),
                            ]),
                        ])),
                        boton("perfil-sucursal sucursal-nueva", [iconoFijo("mas"), crear("span", { text: "Agregar sucursal" })], () => abrirSucursal(i, null)),
                    ]),
                ]);
            }),
            boton("boton-agregar boton-agregar-razon", [iconoFijo("mas"), crear("span", { text: "Agregar otra razón social" })], () => abrirRazon(null)),
        );
    };

    /* ---- Diálogo: editar una razón social o una sucursal (con mapa), o confirmar */
    /* ---- Reportar un pago: el cliente avisa que pagó unas facturas abiertas de una sede, con el comprobante; Cuentas por
       Cobrar lo revisa en el panel y lo aplica o lo rechaza (app/api/tienda-web/clientes/pagos). El comprobante lo lee
       la IA del panel para llenar el formulario; lo que se manda es lo que el cliente confirma. */
    let pagosCache = null;
    const misPagos = () => {
        if (!pagosCache) {
            pagosCache = llamar("pagos").then((r) => {
                if (!r.ok) { pagosCache = null; return []; }
                return r.datos.pagos || [];
            });
        }
        return pagosCache;
    };
    const TONO_PAGO = { por_revisar: "proceso", aplicado: "listo", rechazado: "alerta" };
    const notaPago = (x) => (x.estado === "rechazado" ? `No procede${x.motivo ? `: ${x.motivo}` : "."}`
        : x.estado === "aplicado" ? `Aplicado a tu cuenta${x.revisado ? ` el ${fecha(x.revisado)}` : ""}.`
        : "Cuentas por Cobrar lo está revisando con el banco.");
    // Datos separados por « · », cada uno en su nodo: así idioma.js traduce cada pedazo («pagado el …»).
    const trozos = (partes) => crear("small", {}, partes.filter(Boolean).flatMap((p, i) => (i ? [" · ", crear("span", { text: p })] : [crear("span", { text: p })])));
    const pintarPagos = async () => {
        const bloque = $(".pagos-bloque");
        if (!bloque || !permisosCuenta.estadoCuenta) return;
        const ps = await misPagos();
        bloque.hidden = !ps.length;
        $(".pagos-lista").replaceChildren(...ps.map((x) => crear("div", { class: "fila fila-reclamo fila-pago", role: "row" }, [
            celda("c-numero", [crear("span", { class: "c-numero-texto" }, [
                crear("strong", { text: `${dinero(x.monto, x.moneda)} · ${x.metodo}` }),
                trozos([x.numero, `pagado el ${fecha(x.fecha)}`, x.referencia ? `Ref. ${x.referencia}` : ""]),
            ])]),
            celda("c-equipos", [crear("span", { class: "c-numero-texto" }, [
                crear("strong", { text: x.facturas.length === 1 ? x.facturas[0] : `${x.facturas.length} facturas` }),
                trozos([x.sede.nombre, x.facturas.length > 1 ? x.facturas.slice(0, 3).join(", ") + (x.facturas.length > 3 ? "…" : "") : ""]),
            ])]),
            celda("c-estado", [crear("span", { class: `insignia insignia-rma-${TONO_PAGO[x.estado] || "espera"}`, text: x.estadoNombre })]),
            celda("c-nota", [notaPago(x)]),
        ])));
    };

    // Una foto grande se achica en el teléfono antes de subirla (lado mayor 1800 px, JPEG): pesa menos y se lee igual.
    const leerArchivo = (archivo) => new Promise((ok, mal) => {
        const lector = new FileReader();
        lector.onload = () => ok(String(lector.result).replace(/^data:[^,]*,/, ""));
        lector.onerror = () => mal(new Error("No pudimos leer el archivo"));
        lector.readAsDataURL(archivo);
    });
    const prepararComprobante = async (archivo) => {
        if (archivo.type === "application/pdf") return { nombre: archivo.name, mime: archivo.type, datos: await leerArchivo(archivo), vista: "" };
        if (!/^image\//.test(archivo.type)) throw new Error("El comprobante tiene que ser una foto (JPG, PNG) o un PDF.");
        const url = URL.createObjectURL(archivo);
        try {
            const img = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => mal(new Error("No pudimos abrir la foto")); i.src = url; });
            const escala = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
            const lienzo = crear("canvas", { width: Math.round(img.naturalWidth * escala), height: Math.round(img.naturalHeight * escala) });
            const ctx = lienzo.getContext("2d");
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, lienzo.width, lienzo.height);
            ctx.drawImage(img, 0, 0, lienzo.width, lienzo.height);
            const dataUrl = lienzo.toDataURL("image/jpeg", 0.86);
            return { nombre: archivo.name.replace(/\.[^.]+$/, "") + ".jpg", mime: "image/jpeg", datos: dataUrl.replace(/^data:[^,]*,/, ""), vista: dataUrl };
        } finally {
            URL.revokeObjectURL(url);
        }
    };
    const hoyLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

    async function abrirReportePago() {
        abrirDialogo("Reportar un pago", crear("div", { class: "pd-cuerpo" }, [crear("p", { class: "campo-ayuda", role: "status", text: "Buscando tus facturas por pagar…" })]), { ancho: true });
        const r = await llamar("pagos?abiertas=1");
        if (r.status === 401) return;
        if (!r.ok) {
            abrirDialogo("Reportar un pago", crear("div", { class: "pd-cuerpo" }, [crear("p", { class: "cuenta-fallo", role: "alert", text: r.datos.error || "No pudimos leer tus facturas. Intenta de nuevo." })]));
            return;
        }
        const abiertas = r.datos.abiertas || [];
        if (!abiertas.length) {
            abrirDialogo("Reportar un pago", crear("div", { class: "pd-cuerpo" }, [
                crear("p", { text: "No tienes facturas por pagar. Si pagaste algo que no ves aquí, escríbele a tu vendedor." }),
                crear("div", { class: "form-pie" }, [boton("boton boton-claro", ["Cerrar"], () => dialogo.close())]),
            ]));
            return;
        }
        const sedes = [...new Map(abiertas.map((f) => [f.sede.id, f.sede])).values()];
        let sede = sedes[0].id;
        let leido = null;
        let comprobante = null;
        let montoTocado = false;
        const elegidas = new Set();

        const error = crear("p", { class: "cuenta-fallo", role: "alert", hidden: true });
        const zonaFacturas = crear("div", { class: "pago-facturas", role: "group", "aria-label": "Facturas que pagaste" });
        const sumario = crear("p", { class: "pago-sumario", role: "status" });
        const metodo = crear("select", { id: "pg-metodo", class: "selector" }, [crear("option", { value: "", text: "Elige cómo pagaste" }), ...(r.datos.metodos || []).map((m) => crear("option", { value: m.id, text: m.nombre }))]);
        const monto = crear("input", { id: "pg-monto", type: "text", inputmode: "decimal", maxlength: 16, autocomplete: "off", placeholder: I18N.idioma === "en" ? "0.00" : "0,00" });
        const moneda = crear("select", { id: "pg-moneda", class: "selector", "aria-label": "Moneda" }, ["USD", "VES", "USDT"].map((m) => crear("option", { value: m, text: m === "VES" ? "Bs" : m })));
        const fechaPago = crear("input", { id: "pg-fecha", type: "date", max: hoyLocal(), value: hoyLocal() });
        const referencia = crear("input", { id: "pg-referencia", maxlength: 60, autocomplete: "off", placeholder: "Número de referencia u operación" });
        const banco = crear("input", { id: "pg-banco", maxlength: 80, autocomplete: "off", placeholder: "Banesco, Mercantil, Zelle…" });
        const nota = crear("textarea", { id: "pg-nota", rows: 2, maxlength: 500, placeholder: "Opcional: algo que deba saber Cuentas por Cobrar." });
        // El selector de archivo del navegador sale en el idioma del sistema: se esconde y va un botón propio.
        const archivo = crear("input", { id: "pg-archivo", type: "file", accept: "image/*,application/pdf", class: "pago-archivo-input" });
        const nombreArchivo = crear("span", { class: "pago-archivo-nombre", text: "Ningún archivo elegido" });
        const elegirArchivo = crear("div", { class: "pago-elegir" }, [
            archivo,
            crear("label", { for: "pg-archivo", class: "pago-elegir-boton", text: "Elegir archivo" }),
            nombreArchivo,
        ]);
        const estadoArchivo = crear("p", { class: "pago-leyendo", role: "status", hidden: true });
        const vista = crear("img", { class: "pago-vista", alt: "Tu comprobante", hidden: true });
        for (const x of [metodo, monto, moneda, fechaPago, referencia, archivo]) { x.addEventListener("input", () => { limpiarError(x); error.hidden = true; }); x.addEventListener("change", () => limpiarError(x)); }
        monto.addEventListener("input", () => { montoTocado = true; });
        const enviar = crear("button", { type: "submit", class: "boton boton-tinta cuenta-boton", text: "Enviar el pago" });

        // El monto como lo escribe cada idioma: «1.234,56» en español, «1,234.56» en inglés.
        const numero = (t) => {
            const s = String(t).trim().replace(/\s/g, "");
            return Number(I18N.idioma === "en" ? s.replace(/,/g, "") : s.replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
        };
        const deLaSede = () => abiertas.filter((f) => f.sede.id === sede);
        const pintarSumario = () => {
            const total = deLaSede().filter((f) => elegidas.has(f.id)).reduce((a, f) => a + f.saldo, 0);
            sumario.textContent = elegidas.size ? `${elegidas.size} ${elegidas.size === 1 ? "factura" : "facturas"} · saldo ${dinero(total)}` : "Marca las facturas que pagaste.";
            if (!montoTocado && !(leido && leido.monto) && elegidas.size) monto.value = (Math.round(total * 100) / 100).toFixed(2).replace(".", I18N.idioma === "en" ? "." : ",");
        };
        const pintarFacturas = () => {
            elegidas.clear();
            zonaFacturas.replaceChildren(...deLaSede().map((f, i) => {
                const c = crear("input", { type: "checkbox", id: `pg-f-${i}` });
                c.addEventListener("change", () => { if (c.checked) elegidas.add(f.id); else elegidas.delete(f.id); error.hidden = true; pintarSumario(); });
                return crear("label", { class: "pago-factura", for: `pg-f-${i}` }, [
                    c,
                    crear("span", {}, [crear("strong", { text: f.numero }), crear("small", { text: f.estado === "vencida" ? `Vencida · ${f.atraso} ${f.atraso === 1 ? "día" : "días"}` : f.vence ? `Vence el ${fecha(f.vence)}` : "" })]),
                    crear("strong", { class: "saldo", text: dinero(f.saldo) }),
                ]);
            }));
            pintarSumario();
        };
        let cabezaSede;
        if (sedes.length > 1) {
            const s = crear("select", { id: "pg-sede", class: "selector" }, sedes.map((x) => crear("option", { value: x.id, text: x.nombre })));
            s.addEventListener("change", () => { sede = s.value; pintarFacturas(); });
            cabezaSede = campo("pg-sede", "Sede de las facturas", s);
        } else {
            cabezaSede = crear("p", { class: "pd-sobre", text: `Facturas de ${sedes[0].nombre}` });
        }

        // Al elegir el comprobante: se prepara y la IA lo lee para llenar lo que esté vacío.
        archivo.addEventListener("change", async () => {
            const a = archivo.files && archivo.files[0];
            nombreArchivo.textContent = a ? a.name : "Ningún archivo elegido";
            nombreArchivo.toggleAttribute("data-no-traducir", Boolean(a));
            comprobante = null;
            leido = null;
            vista.hidden = true;
            if (!a) { estadoArchivo.hidden = true; return; }
            if (a.size > 15 * 1024 * 1024) { marcarError(archivo, "El archivo es muy pesado. Usa una captura o un PDF de menos de 6 MB."); return; }
            estadoArchivo.hidden = false;
            estadoArchivo.className = "pago-leyendo";
            estadoArchivo.textContent = "Leyendo el comprobante…";
            try {
                comprobante = await prepararComprobante(a);
            } catch (e) {
                estadoArchivo.hidden = true;
                marcarError(archivo, e.message || "No pudimos abrir el archivo.");
                return;
            }
            if (comprobante.datos.length * 0.75 > 6 * 1024 * 1024) { comprobante = null; estadoArchivo.hidden = true; marcarError(archivo, "El comprobante pesa más de 6 MB."); return; }
            if (comprobante.vista) { vista.src = comprobante.vista; vista.hidden = false; }
            const l = await llamar("pagos/leer", { metodo: "POST", cuerpo: { mime: comprobante.mime, datos: comprobante.datos } });
            if (l.status === 401) return;
            leido = l.ok ? l.datos.leido : null;
            if (!leido) { estadoArchivo.textContent = "Listo. Completa los datos del pago."; return; }
            if (leido.esComprobante === false) {
                estadoArchivo.className = "pago-leyendo aviso";
                estadoArchivo.textContent = "Esto no parece un comprobante de pago. Revisa que sea el archivo correcto.";
                return;
            }
            const llenar = (entrada, valor) => { if (valor && !entrada.value.trim()) entrada.value = valor; };
            if (leido.monto) { monto.value = Number(leido.monto).toFixed(2).replace(".", I18N.idioma === "en" ? "." : ","); montoTocado = true; }
            if (leido.moneda) moneda.value = leido.moneda;
            if (leido.fecha && leido.fecha <= hoyLocal()) fechaPago.value = leido.fecha;
            llenar(referencia, leido.referencia);
            llenar(banco, leido.banco);
            if (leido.metodo && !metodo.value) metodo.value = leido.metodo;
            estadoArchivo.className = "pago-leyendo listo";
            estadoArchivo.textContent = "Llenamos los datos con lo que leímos del comprobante. Revísalos antes de enviar.";
        });

        const form = crear("form", { class: "pd-cuerpo reclamo-form pago-form", novalidate: true }, [
            crear("p", { class: "campo-ayuda", text: "Avísanos qué facturas pagaste y adjunta el comprobante. Cuentas por Cobrar lo revisa con el banco y te avisamos por correo cuando quede aplicado." }),
            cabezaSede,
            crear("h3", { class: "pd-sub", text: "¿Qué facturas pagaste?" }),
            zonaFacturas,
            sumario,
            crear("h3", { class: "pd-sub", text: "Comprobante" }),
            crear("div", { class: "pago-archivo" }, [campo("pg-archivo", "Foto o PDF del comprobante", elegirArchivo, "Una captura de la transferencia, el Pago Móvil, Zelle o Binance."), estadoArchivo, vista]),
            crear("h3", { class: "pd-sub", text: "Datos del pago" }),
            crear("div", { class: "pago-fila" }, [
                campo("pg-metodo", "Cómo pagaste", metodo),
                crear("div", { class: "campo" }, [
                    crear("label", { for: "pg-monto", text: "Monto pagado" }),
                    crear("div", { class: "pago-monto" }, [monto, moneda]),
                    crear("p", { class: "campo-error", role: "alert", hidden: true }),
                ]),
            ]),
            crear("div", { class: "pago-fila" }, [campo("pg-fecha", "Fecha del pago", fechaPago), campo("pg-referencia", "Referencia", referencia)]),
            campo("pg-banco", "Banco o plataforma (opcional)", banco),
            campo("pg-nota", "Nota (opcional)", nota),
            error,
            crear("div", { class: "form-pie" }, [boton("boton boton-claro", ["Cancelar"], () => dialogo.close()), enviar]),
        ]);
        form.addEventListener("submit", async (ev) => {
            ev.preventDefault();
            error.hidden = true;
            const fallo = (texto) => { error.textContent = texto; error.hidden = false; };
            if (!elegidas.size) return fallo("Marca al menos una factura.");
            if (!metodo.value) { marcarError(metodo, "Elige cómo pagaste."); return metodo.focus(); }
            const m = numero(monto.value);
            if (!(m > 0)) { marcarError(monto, "Escribe el monto que pagaste."); return monto.focus(); }
            if (!fechaPago.value) { marcarError(fechaPago, "Escribe la fecha del pago."); return fechaPago.focus(); }
            if (metodo.value !== "efectivo" && referencia.value.replace(/[^a-z0-9]/gi, "").length < 3) { marcarError(referencia, "Escribe la referencia del pago."); return referencia.focus(); }
            if (metodo.value !== "efectivo" && !comprobante) { marcarError(archivo, "Adjunta el comprobante del pago."); return archivo.focus(); }
            enviar.disabled = true;
            enviar.textContent = "Enviando…";
            const res = await llamar("pagos", { metodo: "POST", cuerpo: {
                sede, facturas: [...elegidas], monto: m, moneda: moneda.value, fecha: fechaPago.value, referencia: referencia.value.trim(),
                metodo: metodo.value, banco: banco.value.trim(), nota: nota.value.trim(),
                archivo: comprobante ? { nombre: comprobante.nombre, mime: comprobante.mime, datos: comprobante.datos } : null,
            } });
            if (res.status === 401) return;
            if (!res.ok) {
                enviar.disabled = false;
                enviar.textContent = "Enviar el pago";
                const porCampo = { metodo, monto, moneda, fecha: fechaPago, referencia, archivo };
                const x = porCampo[res.datos.campo];
                if (x) { marcarError(x, res.datos.error); x.focus(); return; }
                return fallo(res.datos.error || "No pudimos enviar el pago. Intenta de nuevo.");
            }
            dialogo.close();
            pagosCache = null;
            pintarPagos();
            avisoListo(`Pago ${res.datos.numero} enviado. ${res.datos.correo ? "Te avisamos por correo cuando lo revisemos." : "Síguelo en tu estado de cuenta."}`);
        });
        abrirDialogo("Reportar un pago", form, { ancho: true });
        pintarFacturas();
    }
    $(".reportar-pago").addEventListener("click", () => abrirReportePago());
    const dialogo = $(".perfil-dialogo");
    document.body.append(dialogo); // fuera de la vista Perfil: también lo abre el reclamo desde el detalle de un pedido
    let alCerrarDialogo = null;
    dialogo.addEventListener("close", () => { const f = alCerrarDialogo; alCerrarDialogo = null; if (f) f(); });
    dialogo.addEventListener("click", (ev) => { if (ev.target === dialogo) dialogo.close(); }); // tocar afuera
    const abrirDialogo = (titulo, cuerpo, { ancho = false } = {}) => {
        dialogo.classList.toggle("dialogo-ancho", ancho);
        dialogo.replaceChildren(crear("div", { class: "pd-caja" }, [
            crear("div", { class: "pd-cabeza" }, [
                crear("h2", { id: "pd-titulo", class: "pd-titulo", text: titulo }),
                boton("boton-quitar", [iconoFijo("cerrar")], () => dialogo.close(), { "aria-label": "Cerrar" }),
            ]),
            cuerpo,
        ]));
        if (!dialogo.open) dialogo.showModal();
    };
    const confirmar = (texto, si, no = "No, dejarla") => new Promise((ok) => {
        let respuesta = false;
        abrirDialogo("¿Seguro?", crear("div", { class: "pd-cuerpo" }, [
            crear("p", { text: texto }),
            crear("div", { class: "form-pie" }, [
                boton("boton boton-claro", [no], () => dialogo.close()),
                boton("boton boton-peligro", [si], () => { respuesta = true; dialogo.close(); }),
            ]),
        ]));
        alCerrarDialogo = () => ok(respuesta);
    });

    const campo = (id, etiqueta, entrada, ayuda) => crear("div", { class: "campo" }, [
        crear("label", { for: id, text: etiqueta }), entrada, crear("p", { class: "campo-error", role: "alert", hidden: true }), ...(ayuda ? [crear("p", { class: "campo-ayuda", text: ayuda })] : []),
    ]);
    const marcarError = (entrada, texto) => {
        const c = entrada.closest(".campo");
        const e = c && $(".campo-error", c);
        entrada.setAttribute("aria-invalid", "true");
        if (e) { e.textContent = texto; e.hidden = false; }
    };
    const limpiarError = (entrada) => {
        entrada.removeAttribute("aria-invalid");
        const e = entrada.closest(".campo") && $(".campo-error", entrada.closest(".campo"));
        if (e) e.hidden = true;
    };

    // El formulario de una sucursal: buscador de direcciones, «Usar mi ubicación», mapa con pin y los datos.
    const formSucursal = (s, prefijoId) => {
        const punto = { lat: typeof s.lat === "number" ? s.lat : null, lng: typeof s.lng === "number" ? s.lng : null };
        let direccionAuto = !s.direccion;
        const nombre = crear("input", { id: `${prefijoId}-nombre`, maxlength: 80, value: s.nombre, placeholder: "Principal, Centro, Almacén…" });
        const direccion = crear("textarea", { id: `${prefijoId}-direccion`, rows: 2, maxlength: 300, placeholder: "Calle, edificio o local, ciudad y estado", autocomplete: "street-address" });
        direccion.value = s.direccion || "";
        const contacto = crear("input", { id: `${prefijoId}-contacto`, maxlength: 80, value: s.contacto, autocomplete: "name", placeholder: "Quién recibe o atiende" });
        const telefono = crear("input", { id: `${prefijoId}-telefono`, type: "tel", inputmode: "tel", maxlength: 30, value: s.telefono, autocomplete: "tel", placeholder: "0414-1234567" });
        for (const x of [nombre, direccion, contacto, telefono]) x.addEventListener("input", () => limpiarError(x));
        direccion.addEventListener("input", () => { direccionAuto = false; sugerencia.hidden = true; });

        const sugerencia = crear("div", { class: "dir-sugerencia", hidden: true });
        const ofrecerDireccion = (texto) => {
            if (!texto) return;
            if (direccionAuto || !direccion.value.trim()) { direccion.value = texto; direccionAuto = true; limpiarError(direccion); sugerencia.hidden = true; return; }
            if (texto === direccion.value.trim()) return;
            sugerencia.replaceChildren(crear("span", { text: `¿Usar «${texto}»?` }), boton("enlace-chico", ["Usar esta dirección"], () => { direccion.value = texto; direccionAuto = true; sugerencia.hidden = true; }));
            sugerencia.hidden = false;
        };

        // Mapa
        const caja = crear("div", { class: "pd-mapa", "aria-label": "Mapa: toca para marcar dónde está la sucursal" });
        const estado = crear("p", { class: "campo-ayuda pd-mapa-estado", role: "status", text: punto.lat !== null ? "Puedes mover el pin si no quedó exacto." : "Busca la dirección, usa tu ubicación o toca el mapa." });
        let mapa = null;
        let pin = null;
        const marcar = (lat, lng, { centrar = true, buscarDireccion = true } = {}) => {
            punto.lat = redondeo(lat);
            punto.lng = redondeo(lng);
            quitarPunto.hidden = false;
            estado.textContent = "Listo. Puedes mover el pin si no quedó exacto.";
            if (mapa && window.L) {
                if (!pin) {
                    pin = window.L.marker([lat, lng], { draggable: true, icon: window.L.divIcon({ className: "pin-leaflet", html: '<span class="pin-mapa"></span>', iconSize: [30, 40], iconAnchor: [15, 38] }) }).addTo(mapa);
                    pin.on("dragend", () => { const p = pin.getLatLng(); marcar(p.lat, p.lng, { centrar: false }); });
                } else pin.setLatLng([lat, lng]);
                if (centrar) mapa.setView([lat, lng], Math.max(mapa.getZoom(), 16));
            }
            if (buscarDireccion) lugarDe(lat, lng).then(ofrecerDireccion);
        };
        const quitarPunto = boton("enlace-chico", ["Quitar la ubicación"], () => {
            punto.lat = punto.lng = null;
            if (pin) { pin.remove(); pin = null; }
            quitarPunto.hidden = true;
            estado.textContent = "Sin ubicación. Busca la dirección, usa tu ubicación o toca el mapa.";
        }, { hidden: punto.lat === null });
        const iniciarMapa = async () => {
            const L = await cargarLeaflet();
            if (!L) { caja.replaceChildren(crear("p", { class: "pd-mapa-sin", text: "No pudimos cargar el mapa. Escribe la dirección abajo." })); return; }
            const sedeId = (P.sede && P.sede.id) || "valencia";
            const centro = punto.lat !== null ? [punto.lat, punto.lng] : CENTRO_SEDE[sedeId] || CENTRO_SEDE.valencia;
            mapa = L.map(caja, { zoomControl: true, attributionControl: true }).setView(centro, punto.lat !== null ? 17 : 12);
            L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(mapa);
            mapa.on("click", (ev) => marcar(ev.latlng.lat, ev.latlng.lng, { centrar: false }));
            if (punto.lat !== null) marcar(punto.lat, punto.lng, { buscarDireccion: false });
            setTimeout(() => mapa.invalidateSize(), 60);
        };

        // Buscador de direcciones
        const buscar = crear("input", { type: "search", id: `${prefijoId}-buscar`, placeholder: "Busca la dirección: «Av. Bolívar Norte, Valencia»", autocomplete: "off", role: "combobox", "aria-expanded": "false", "aria-controls": `${prefijoId}-lugares` });
        const lista = crear("ul", { class: "dir-resultados", id: `${prefijoId}-lugares`, role: "listbox", hidden: true });
        let tBuscar = 0;
        let pedidoBuscar = 0;
        buscar.addEventListener("input", () => {
            clearTimeout(tBuscar);
            const q = buscar.value.trim();
            if (q.length < 4) { lista.hidden = true; buscar.setAttribute("aria-expanded", "false"); return; }
            tBuscar = setTimeout(async () => {
                const mio = ++pedidoBuscar;
                const lugares = await buscarLugares(q);
                if (mio !== pedidoBuscar) return;
                lista.replaceChildren(...(lugares.length ? lugares.map((l) => {
                    const li = crear("li", { role: "option", tabindex: "-1" }, [iconoFijo("lugar"), crear("span", {}, [crear("strong", { text: l.nombre }), crear("small", { text: l.completo })])]);
                    const elegir = () => {
                        lista.hidden = true;
                        buscar.setAttribute("aria-expanded", "false");
                        buscar.value = "";
                        marcar(l.lat, l.lng, { buscarDireccion: false });
                        ofrecerDireccion(l.nombre);
                    };
                    li.addEventListener("click", elegir);
                    li.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); elegir(); } });
                    return li;
                }) : [crear("li", { class: "dir-nada", text: "No la encontramos. Prueba con menos palabras o marca el punto en el mapa." })]));
                lista.hidden = false;
                buscar.setAttribute("aria-expanded", "true");
            }, 650);
        });
        buscar.addEventListener("keydown", (ev) => {
            if (ev.key === "ArrowDown" && !lista.hidden) { ev.preventDefault(); $("li[role=option]", lista)?.focus(); }
            if (ev.key === "Enter") ev.preventDefault();
        });
        const miUbicacion = boton("boton boton-claro boton-chico", [iconoFijo("mira"), crear("span", { text: "Usar mi ubicación" })], () => {
            if (!navigator.geolocation) { estado.textContent = "Tu navegador no da la ubicación. Busca la dirección o toca el mapa."; return; }
            estado.textContent = "Buscando dónde estás…";
            miUbicacion.disabled = true;
            navigator.geolocation.getCurrentPosition(
                (pos) => { miUbicacion.disabled = false; marcar(pos.coords.latitude, pos.coords.longitude); },
                () => { miUbicacion.disabled = false; estado.textContent = "No pudimos ver tu ubicación (revisa el permiso). Busca la dirección o toca el mapa."; },
                { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
            );
        });

        const nodo = crear("div", { class: "pd-sucursal" }, [
            crear("div", { class: "pd-buscador" }, [
                crear("div", { class: "tienda-buscar pd-buscar" }, [iconoFijo("buscar"), crear("label", { class: "solo-lectores", for: `${prefijoId}-buscar`, text: "Buscar la dirección" }), buscar]),
                miUbicacion,
                lista,
            ]),
            caja,
            crear("div", { class: "pd-mapa-pie" }, [estado, quitarPunto]),
            crear("div", { class: "editor-rejilla" }, [
                campo(`${prefijoId}-nombre`, "Nombre de la sucursal", nombre),
                campo(`${prefijoId}-telefono`, "Número de contacto", telefono),
                campo(`${prefijoId}-contacto`, "Nombre de contacto", contacto),
                crear("div", { class: "campo campo-ancho" }, [
                    crear("label", { for: `${prefijoId}-direccion`, text: "Dirección" }), direccion, sugerencia,
                    crear("p", { class: "campo-error", role: "alert", hidden: true }),
                ]),
            ]),
        ]);
        const leer = () => ({
            nombre: nombre.value.trim(), direccion: direccion.value.trim(), contacto: contacto.value.trim(), telefono: telefono.value.trim(),
            ...(punto.lat !== null ? { lat: punto.lat, lng: punto.lng } : {}),
        });
        // Lo mínimo se revisa aquí, con el mensaje en su campo; el servidor revisa todo.
        const revisar = () => {
            const v = leer();
            const errores = [];
            if (v.nombre.length < 2) errores.push([nombre, "Ponle un nombre (por ejemplo «Principal»)"]);
            if (v.telefono.replace(/\D/g, "").length < 7) errores.push([telefono, "Necesita al menos 7 números"]);
            if (v.contacto.length < 2) errores.push([contacto, "¿A quién buscamos en esta sucursal?"]);
            if (v.direccion.length < 8) errores.push([direccion, "Escribe la dirección o márcala en el mapa"]);
            for (const [x, t] of errores) marcarError(x, t);
            if (errores.length) errores[0][0].focus();
            return !errores.length;
        };
        const campoPorNombre = { nombre, direccion, contacto, telefono };
        return { nodo, leer, revisar, iniciarMapa, campoPorNombre };
    };

    // De quién copiar el contacto en una sucursal nueva: la primera de esa razón social, o la primera que haya.
    const contactoBase = (i) => {
        const s = editable.razones[i]?.sucursales[0] || editable.razones.flatMap((r) => r.sucursales)[0];
        return { contacto: s?.contacto || (datosYo?.cliente?.nombre || "").replace(/\b\w/g, (m) => m.toUpperCase()).replace(/\B\w+/g, (m) => m.toLowerCase()), telefono: s?.telefono || "" };
    };

    // `aviso`: el error del servidor que llevó a abrirla ({error, campo}); se muestra en su campo.
    function abrirSucursal(i, j, aviso) {
        const r = editable.razones[i];
        const nueva = j === null;
        const s = nueva ? { nombre: r.sucursales.length ? `Sucursal ${r.sucursales.length + 1}` : "Principal", direccion: "", ...contactoBase(i) } : r.sucursales[j];
        const f = formSucursal(s, "pd");
        const form = crear("form", { class: "pd-cuerpo", novalidate: true }, [
            crear("p", { class: "pd-sobre", text: r.razon }),
            f.nodo,
            crear("p", { class: "cuenta-fallo", role: "alert", hidden: true }),
            crear("div", { class: "form-pie" }, [
                boton("boton boton-claro", ["Cancelar"], () => dialogo.close()),
                crear("button", { type: "submit", class: "boton boton-tinta cuenta-boton" }, [crear("span", { class: "cuenta-boton-texto", text: nueva ? "Agregar sucursal" : "Guardar" }), crear("span", { class: "cuenta-girando", "aria-hidden": "true" })]),
            ]),
        ]);
        form.addEventListener("submit", async (ev) => {
            ev.preventDefault();
            fallo(form, "");
            if (!f.revisar()) return;
            const datos = datosDe(editable);
            const jj = nueva ? datos.razones[i].sucursales.length : j;
            // Se conserva su id: con él el servidor actualiza la misma dirección en Odoo en vez de crear otra.
            datos.razones[i].sucursales[jj] = { ...(!nueva && s.id ? { id: s.id } : {}), ...f.leer() };
            ocupado(form, true, "Guardando…");
            const res = await guardar(datos);
            ocupado(form, false, nueva ? "Agregar sucursal" : "Guardar");
            if (!res.ok) {
                const m = res.campo.match(/^razones\.(\d+)\.sucursales\.(\d+)\.(\w+)$/);
                if (m && Number(m[1]) === i && Number(m[2]) === jj && f.campoPorNombre[m[3]]) { marcarError(f.campoPorNombre[m[3]], res.error); f.campoPorNombre[m[3]].focus(); return; }
                fallo(form, res.error);
                if (m || /^razones\.\d+\.(razon|rif)$/.test(res.campo)) ofrecerCorregir(form, res);
                return;
            }
            dialogo.close();
            avisoListo($(".empresa-form") ? "Listo. Ahora guarda los cambios de tu empresa" : nueva ? "Agregamos la sucursal" : "Guardamos la sucursal");
            if ($(".empresa-form")) irPestanaPerfil("empresa");
        });
        abrirDialogo(nueva ? "Nueva sucursal" : `Sucursal ${s.nombre}`, form, { ancho: true });
        f.iniciarMapa();
        (nueva ? $("#pd-buscar", form) : null)?.focus();
        if (aviso) {
            const c = (aviso.campo.match(/\.(\w+)$/) || [])[1];
            if (c && f.campoPorNombre[c]) { marcarError(f.campoPorNombre[c], aviso.error); f.campoPorNombre[c].focus({ preventScroll: true }); }
            else fallo(form, aviso.error);
        }
    }

    function abrirRazon(i, aviso) {
        const nueva = i === null;
        const r = nueva ? { razon: "", rif: "" } : editable.razones[i];
        const razon = crear("input", { id: "pr-razon", maxlength: 160, value: r.razon, autocomplete: "organization", placeholder: "Como aparece en el RIF" });
        const rif = crear("input", { id: "pr-rif", maxlength: 25, value: r.rif, placeholder: "J-12345678-9", spellcheck: false, autocomplete: "off", class: "entrada-rif" });
        const notaRif = crear("p", { class: "campo-ayuda", role: "status" });
        // Si el RIF es de una de sus empresas en Odoo, el nombre se llena solo.
        rif.addEventListener("input", () => {
            limpiarError(rif);
            const conocida = (editable.conocidas || []).find((c) => claveRif(c.rif) === claveRif(rif.value));
            if (conocida && !razon.value.trim()) { razon.value = conocida.razon; limpiarError(razon); notaRif.textContent = "La reconocimos: ya está registrada con nosotros."; }
            else notaRif.textContent = "";
        });
        rif.addEventListener("blur", () => { rif.value = formatearRif(rif.value); });
        razon.addEventListener("input", () => limpiarError(razon));
        const f = nueva ? formSucursal({ nombre: "Principal", direccion: "", ...contactoBase(0) }, "pn") : null;
        const form = crear("form", { class: "pd-cuerpo", novalidate: true }, [
            crear("div", { class: "editor-rejilla" }, [campo("pr-rif", "RIF / RUC", rif), campo("pr-razon", "Razón social", razon)]),
            notaRif,
            ...(f ? [crear("h3", { class: "pd-sub", text: "Su sucursal principal" }), f.nodo] : []),
            crear("p", { class: "cuenta-fallo", role: "alert", hidden: true }),
            crear("div", { class: "form-pie" }, [
                boton("boton boton-claro", ["Cancelar"], () => dialogo.close()),
                crear("button", { type: "submit", class: "boton boton-tinta cuenta-boton" }, [crear("span", { class: "cuenta-boton-texto", text: nueva ? "Agregar razón social" : "Guardar" }), crear("span", { class: "cuenta-girando", "aria-hidden": "true" })]),
            ]),
        ]);
        form.addEventListener("submit", async (ev) => {
            ev.preventDefault();
            fallo(form, "");
            rif.value = formatearRif(rif.value);
            let bien = true;
            if (claveRif(rif.value).length < 6) { marcarError(rif, "Escribe el RIF, por ejemplo J-12345678-9"); bien = false; }
            if (razon.value.trim().length < 2) { marcarError(razon, "Escribe la razón social"); bien = false; }
            if (f && !f.revisar()) bien = false;
            if (!bien) { $("[aria-invalid=true]", form)?.focus(); return; }
            const datos = datosDe(editable);
            const ii = nueva ? datos.razones.length : i;
            if (nueva) datos.razones.push({ razon: razon.value.trim(), rif: rif.value.trim(), sucursales: [f.leer()] });
            else { datos.razones[ii].razon = razon.value.trim(); datos.razones[ii].rif = rif.value.trim(); }
            ocupado(form, true, "Guardando…");
            const res = await guardar(datos);
            ocupado(form, false, nueva ? "Agregar razón social" : "Guardar");
            if (!res.ok) {
                const m = res.campo.match(/^razones\.(\d+)\.(razon|rif)$/);
                if (m && Number(m[1]) === ii) { const x = m[2] === "rif" ? rif : razon; marcarError(x, res.error); x.focus(); return; }
                const ms = res.campo.match(/^razones\.(\d+)\.sucursales\.0\.(\w+)$/);
                if (f && ms && Number(ms[1]) === ii && f.campoPorNombre[ms[2]]) { marcarError(f.campoPorNombre[ms[2]], res.error); f.campoPorNombre[ms[2]].focus(); return; }
                fallo(form, res.error);
                ofrecerCorregir(form, res);
                return;
            }
            dialogo.close();
            avisoListo(nueva ? "Agregamos la razón social" : "Guardamos la razón social");
        });
        abrirDialogo(nueva ? "Nueva razón social" : "Editar razón social", form, { ancho: nueva });
        if (f) f.iniciarMapa();
        rif.focus();
        if (aviso) {
            const x = /\.rif$/.test(aviso.campo) ? rif : /\.razon$/.test(aviso.campo) ? razon : null;
            if (x) { marcarError(x, aviso.error); x.focus(); } else fallo(form, aviso.error);
        }
    }

    // Si lo que no deja guardar es otra sucursal (por ejemplo una que vino de Odoo sin dirección), se ofrece ir a ella.
    const ofrecerCorregir = (form, res) => {
        const m = res.campo.match(/^razones\.(\d+)(?:\.sucursales\.(\d+))?/);
        if (!m) return;
        const i = Number(m[1]);
        const j = m[2] !== undefined ? Number(m[2]) : null;
        if (!editable.razones[i]) return;
        const pie = $(".cuenta-fallo", form);
        pie.append(" ", boton("enlace-chico", ["Corregirla ahora"], () => (j !== null ? abrirSucursal(i, j, res) : abrirRazon(i, res))));
    };
    const abrirDesdeError = (res) => {
        const m = res.campo.match(/^razones\.(\d+)(?:\.sucursales\.(\d+))?/);
        if (!m || !editable.razones[Number(m[1])]) return;
        irPestanaPerfil("sucursales");
        if (m[2] !== undefined) abrirSucursal(Number(m[1]), Number(m[2]), res); else abrirRazon(Number(m[1]), res);
    };

    const quitarSucursal = async (i, j) => {
        const s = editable.razones[i].sucursales[j];
        if (!(await confirmar(`Vamos a quitar la sucursal «${s.nombre}» de ${editable.razones[i].razon}.`, "Sí, quitarla"))) return;
        const datos = datosDe(editable);
        datos.razones[i].sucursales.splice(j, 1);
        const r = await guardar(datos);
        if (r.ok) avisoListo("Quitamos la sucursal"); else { avisar(r.error); abrirDesdeError(r); }
    };
    const quitarRazon = async (i) => {
        const r0 = editable.razones[i];
        if (!(await confirmar(`Vamos a quitar la razón social «${r0.razon}» (${r0.rif}) con sus ${r0.sucursales.length} ${r0.sucursales.length === 1 ? "sucursal" : "sucursales"}.`, "Sí, quitarla"))) return;
        const datos = datosDe(editable);
        datos.razones.splice(i, 1);
        const r = await guardar(datos);
        if (r.ok) avisoListo("Quitamos la razón social"); else { avisar(r.error); abrirDesdeError(r); }
    };

    // La primera vez el perfil es una propuesta con lo de Odoo: «Confirmar» la guarda tal cual (o lleva a lo que falte).
    const confirmarPropuesta = async () => {
        const r = await guardar(datosDe(editable));
        if (r.ok) { avisoListo("Listo, guardamos tus datos"); return; }
        avisar(r.error);
        abrirDesdeError(r);
    };

    const pintarSedes = (d) => {
        $(".perfil-sedes").replaceChildren(...(d.sedes.length ? d.sedes.map((s) => {
            const v = s.vendedor;
            const wa = v ? enlaceWhatsapp(v.telefono) : "";
            return crear("article", { class: "tarjeta-perfil perfil-sede" }, [
                crear("p", { class: "tarjeta-titulo", text: `Sede ${s.sede.nombre}` }),
                v ? crear("div", { class: "vendedor" }, [
                    crear("span", { class: "vendedor-avatar", "aria-hidden": "true", text: iniciales(v.nombre) }),
                    crear("div", {}, [crear("strong", { text: v.nombre }), crear("small", { text: "Tu vendedor" })]),
                ]) : crear("p", { class: "tarjeta-nota", text: "Todavía no tienes un vendedor asignado en esta sede." }),
                v ? crear("div", { class: "vendedor-contacto" }, [
                    ...(v.correo ? [crear("a", { class: "boton boton-claro", href: `mailto:${v.correo}`, text: "Correo" })] : []),
                    ...(wa ? [crear("a", { class: "boton boton-tinta", href: wa, target: "_blank", rel: "noopener", text: "WhatsApp" })] : []),
                ]) : crear("span"),
                crear("dl", { class: "perfil-datos perfil-datos-compactos" }, filasDatos([
                    ["Plazo de pago", s.plazo || "De contado"], ["Cupo de crédito", s.cupo > 0 ? dinero(s.cupo) : "Sin cupo asignado"],
                ])),
            ]);
        }) : [crear("p", { class: "lista-vacia", text: "Todavía no hay compras a tu nombre en ninguna sede." })]));
    };

    // Si «Editar mi empresa» está abierto (por ejemplo, se fue a corregir una sucursal), no se pierde lo escrito.
    const pintarTodo = () => {
        pintarHero();
        if (!$(".empresa-form")) pintarEmpresa();
        pintarRazones();
    };

    const cargarPerfil = async () => {
        $(".perfil-hero").replaceChildren(crear("div", { class: "perfil-hero-esqueleto esqueleto", "aria-hidden": "true" }));
        $(".perfil-razones").replaceChildren(crear("div", { class: "tarjeta-perfil esqueleto", "aria-hidden": "true" }));
        $(".perfil-sedes").replaceChildren(crear("div", { class: "tarjeta-perfil esqueleto", "aria-hidden": "true" }));
        const r = await llamar("perfil");
        if (!r.ok) { if (r.status !== 401) avisar(r.datos.error || "No pudimos leer tu perfil."); return; }
        const d = (perfilDatos = r.datos);
        editable = d.editable;
        pintarTodo();
        pintarSedes(d);
        pintarAvatar(editable.guardado ? editable.logo : null, editable.nombre);
        $(".perfil-acceso-datos").replaceChildren(...filasDatos([
            ["Correo de acceso", d.acceso.correo], ["Cuenta creada", fecha(d.acceso.creado)],
            ["Último ingreso", d.acceso.ultimoIngreso ? `${fecha(d.acceso.ultimoIngreso)} · ${d.acceso.ultimoIngreso.slice(11, 16)}` : ""],
            ["Contraseña cambiada", fecha(d.acceso.claveCambiada)],
        ]));
        const tel = editable.razones[0]?.sucursales[0]?.telefono || d.empresa.telefono;
        if (!$("#rma-telefono").value && tel) $("#rma-telefono").value = tel;
    };
    const formClaveNueva = $(".perfil-clave");
    formClaveNueva.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const actual = formClaveNueva.actual.value;
        const nueva = formClaveNueva.nueva.value;
        const r0 = reglas(nueva);
        const f = $(".cuenta-fallo", formClaveNueva);
        f.classList.remove("cuenta-ok");
        if (!actual) { fallo(formClaveNueva, "Escribe tu contraseña actual."); return; }
        if (!r0.largo || !r0.mezcla) { fallo(formClaveNueva, "La contraseña nueva necesita al menos 8 caracteres, con letras y números."); return; }
        ocupado(formClaveNueva, true, "Guardando…");
        let recordar = true;
        try { recordar = Boolean(localStorage.getItem(CLAVE)); } catch (e) { /* */ }
        const r = await llamar("cambiar-clave", { metodo: "POST", cuerpo: { actual, nueva, recordar } });
        ocupado(formClaveNueva, false, "Guardar contraseña");
        if (r.ok && r.datos.token) {
            guardarToken(r.datos.token, recordar);
            formClaveNueva.reset();
            fallo(formClaveNueva, "Listo: tu contraseña cambió y cerramos tu sesión en los otros equipos.");
            f.classList.add("cuenta-ok");
            return;
        }
        fallo(formClaveNueva, r.datos.error || "No pudimos cambiar tu contraseña.");
    });

    $(".perfil-salir-todos").addEventListener("click", async () => {
        await llamar("salir", { metodo: "POST" });
        borrarToken();
        cargadas.clear();
        mostrarAcceso("Cerraste tu sesión en todos los equipos.");
        $(".cuenta-fallo", formEntrar).classList.add("cuenta-ok");
    });

    /* ---------------------------------------------------------------- Servicio técnico */
    const asistente = $(".rma-asistente");
    // tipo: "garantia" (lo de siempre) o "con_costo" (servicio con costo: cualquier equipo de la factura, aunque esté
    // fuera de garantía; el cliente acepta que se cobra). Un caso es de un solo tipo, como en el portal.
    const rma = { factura: null, productos: [], elegidos: new Set(), pagina: 1, subidas: new Map(), tipo: "garantia" };
    const conCosto = () => rma.tipo === "con_costo";
    const vencidoRma = (p) => !conCosto() && p.garantia.estado === "vencida";
    // Sin serial, con todas sus unidades facturadas ya en casos: no se reporta otra.
    const bloqueadoRma = (p) => !!p.agotado || vencidoRma(p);
    const GARANTIA = {
        en_garantia: (g) => ["ok", g.vence ? `En garantía hasta ${fecha(g.vence)}` : "En garantía"],
        vencida: (g) => ["vencida", g.vence ? `Garantía vencida el ${fecha(g.vence)}` : "Garantía vencida"],
        vida_util: () => ["ok", "Garantía de por vida"],
        indeterminada: () => ["neutra", "Garantía por confirmar"],
    };
    // La foto del producto en Odoo; si no la hay (o no es pública), un recuadro vacío.
    const fotoProducto = (id) => {
        if (!id) return crear("span", { class: "foto-vacia" });
        const img = crear("img", { src: `${P.D.odoo}/web/image/product.product/${id}/image_128`, alt: "", loading: "lazy" });
        img.addEventListener("error", () => img.replaceWith(crear("span", { class: "foto-vacia" })), { once: true });
        return img;
    };
    const pasoRma = (n) => {
        for (const p of $$(".rma-paso", asistente)) p.hidden = p.dataset.rma !== String(n);
        $(".rma-listo", asistente).hidden = true;
        $(".rma-barra .rma-pasos", asistente).hidden = false;
        for (const li of $$("[data-paso-rma]", asistente)) {
            const k = Number(li.dataset.pasoRma);
            li.className = k < n ? "hecho" : k === n ? "actual" : "";
            if (k === n) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
        }
    };
    // Cambia el tipo de servicio: en garantía se sueltan los equipos vencidos; los productos se vuelven a pintar.
    const ponerTipoRma = (tipo) => {
        rma.tipo = tipo === "con_costo" ? "con_costo" : "garantia";
        for (const b of $$(".rma-tipo [data-tipo]", asistente)) b.setAttribute("aria-checked", String(b.dataset.tipo === rma.tipo));
        $(".rma-costo-aviso", asistente).hidden = !conCosto();
        $(".rma-acepta", asistente).hidden = !conCosto();
        $("#rma-titulo").textContent = conCosto() ? "Servicio con costo" : "Reportar una falla";
        for (const p of rma.productos) if (bloqueadoRma(p)) rma.elegidos.delete(p.id);
        if (rma.productos.length) pintarProductosRma();
    };
    const abrirAsistente = (tipo) => {
        asistente.hidden = false;
        rma.factura = null; rma.productos = []; rma.elegidos.clear(); rma.subidas.clear();
        $('input[name="acepta_costo"]', asistente).checked = false;
        ponerTipoRma(tipo);
        pasoRma(1);
        cargarFacturasRma();
        asistente.scrollIntoView({ behavior: P.QUIETO ? "auto" : "smooth", block: "start" });
        $("#rma-q").focus({ preventScroll: true });
    };
    $(".rma-nuevo").addEventListener("click", () => abrirAsistente("garantia"));
    $(".rma-nuevo-costo").addEventListener("click", () => abrirAsistente("con_costo"));
    for (const b of $$(".rma-tipo [data-tipo]", asistente)) b.addEventListener("click", () => ponerTipoRma(b.dataset.tipo));
    $(".rma-cancelar").addEventListener("click", () => { asistente.hidden = true; $(".rma-nuevo").focus(); });
    $(".rma-otro").addEventListener("click", () => abrirAsistente(rma.tipo));
    for (const b of $$(".rma-atras", asistente)) b.addEventListener("click", () => pasoRma(Number(b.dataset.a)));

    let esperaRma = 0;
    $("#rma-q").addEventListener("input", () => { clearTimeout(esperaRma); esperaRma = setTimeout(() => { rma.pagina = 1; cargarFacturasRma(); }, 350); });
    const cargarFacturasRma = async () => {
        const cont = $(".rma-facturas");
        cont.replaceChildren(...esqueletoFilas(4));
        const q = new URLSearchParams({ pagina: String(rma.pagina) });
        if ($("#rma-q").value.trim()) q.set("q", $("#rma-q").value.trim());
        const r = await llamar(`rma/facturas?${q}`);
        if (!r.ok) { if (r.status !== 401) cont.replaceChildren(crear("p", { class: "lista-vacia", text: r.datos.error || "No pudimos leer tus facturas." })); return; }
        cont.replaceChildren(...(r.datos.facturas.length ? r.datos.facturas.map((f) => {
            const b = crear("button", { type: "button", class: "fila fila-rma-factura", role: "listitem" }, [
                celda("c-numero", [crear("span", { class: "c-numero-texto" }, [crear("strong", { text: f.numero }), crear("small", { text: [f.sede.nombre, f.pedido ? `Pedido ${f.pedido}` : ""].filter(Boolean).join(" · ") })])]),
                celda("c-fecha", [fecha(f.fecha)]),
                crear("span", { class: "celda c-ir", "aria-hidden": "true" }, [P.icono("ir", "icono-ir")]),
            ]);
            b.setAttribute("aria-label", `Factura ${f.numero} del ${fecha(f.fecha)}, ${f.sede.nombre}. Ver sus equipos`);
            b.addEventListener("click", () => elegirFacturaRma(f));
            return b;
        }) : [crear("p", { class: "lista-vacia", text: "No encontramos facturas con esa búsqueda en los últimos 3 años." })]));
        paginas("rma", r.datos.total, r.datos.pagina, r.datos.porPagina, (p) => { rma.pagina = p; cargarFacturasRma(); });
    };

    const elegirFacturaRma = async (f) => {
        rma.factura = f; rma.elegidos.clear();
        pasoRma(2);
        $(".rma-factura-elegida").textContent = `Factura ${f.numero} del ${fecha(f.fecha)} · ${f.sede.nombre}. Elige el equipo (o los equipos) que fallan.`;
        const cont = $(".rma-productos");
        cont.replaceChildren(...esqueletoFilas(3));
        pintarCuentaRma();
        const r = await llamar(`rma/productos?factura=${f.id}`);
        if (!r.ok) { if (r.status !== 401) cont.replaceChildren(crear("p", { class: "lista-vacia", text: r.datos.error || "No pudimos leer los equipos de esa factura." })); return; }
        rma.productos = r.datos.productos;
        pintarProductosRma();
    };
    const pintarProductosRma = () => {
        const cont = $(".rma-productos");
        cont.replaceChildren(...(rma.productos.length ? rma.productos.map((p) => {
            const [tono, texto] = (GARANTIA[p.garantia.estado] || GARANTIA.indeterminada)(p.garantia);
            const bloqueado = bloqueadoRma(p);
            const casilla = crear("input", { type: "checkbox", value: p.id });
            casilla.checked = rma.elegidos.has(p.id);
            casilla.disabled = bloqueado;
            // Fuera de garantía no se reporta por garantía: se ofrece pasarlo a servicio con costo, ya elegido.
            const pasarACosto = crear("button", { type: "button", class: "enlace-chico enlace-acento rma-pasar-costo", text: "Pedirlo con costo" });
            pasarACosto.addEventListener("click", (ev) => { ev.preventDefault(); rma.elegidos.add(p.id); ponerTipoRma("con_costo"); pintarCuentaRma(); });
            casilla.addEventListener("change", () => {
                if (casilla.checked) { if (rma.elegidos.size >= 10) { casilla.checked = false; return; } rma.elegidos.add(p.id); } else rma.elegidos.delete(p.id);
                tarjeta.classList.toggle("elegido", casilla.checked);
                pintarCuentaRma();
            });
            const tarjeta = crear("label", { class: `rma-producto${casilla.checked ? " elegido" : ""}${bloqueado ? " bloqueado" : ""}` }, [
                casilla,
                fotoProducto(p.productoId),
                crear("span", { class: "rma-producto-texto" }, [
                    crear("strong", { text: p.nombre }),
                    crear("small", { text: [p.marca, p.codigo].filter(Boolean).join(" · ") }),
                    crear("small", { class: "rma-serial", text: p.serial ? `Serial ${p.serial}` : p.llevaSerial ? "Serial: lo escribes en el siguiente paso" : "Sin serial" }),
                ]),
                crear("span", { class: "rma-producto-estado" }, [
                    crear("span", { class: `garantia garantia-${tono}`, text: texto }),
                    ...(p.yaReportado ? [crear("span", { class: "ya-reportado", text: `Ya tiene el caso ${p.caso || ""}`.trim() })] : []),
                    ...(p.agotado ? [crear("span", { class: "rma-fuera", text: p.unidades === 1 ? "La factura tiene 1 unidad y ya está en un caso" : `La factura tiene ${p.unidades} unidades y ya están todas en casos` })] : []),
                    ...(!p.agotado && vencidoRma(p) ? [crear("span", { class: "rma-fuera" }, ["Fuera de garantía: ", pasarACosto])] : []),
                ]),
            ]);
            return tarjeta;
        }) : [crear("p", { class: "lista-vacia", text: "Esta factura no tiene equipos para reportar." })]));
        pintarCuentaRma();
    };
    const pintarCuentaRma = () => {
        const n = rma.elegidos.size;
        $(".rma-cuenta").textContent = n ? `${n} ${n === 1 ? "equipo elegido" : "equipos elegidos"}` : "Elige al menos un equipo";
        $(".rma-siguiente").disabled = !n;
    };
    $(".rma-siguiente").addEventListener("click", () => {
        const elegidos = rma.productos.filter((p) => rma.elegidos.has(p.id));
        const cont = $(".rma-detalles");
        cont.replaceChildren(...elegidos.map((p, i) => {
            if (!rma.subidas.has(p.id)) rma.subidas.set(p.id, { token: (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`).replace(/-/g, ""), archivos: [] });
            const sub = rma.subidas.get(p.id);
            const lista = crear("ul", { class: "rma-archivos" }, sub.archivos.map((a) => crear("li", { class: "subido", text: a })));
            const entrada = crear("input", { type: "file", accept: "image/*,video/*", multiple: true, class: "solo-lectores", id: `rma-archivo-${i}` });
            entrada.addEventListener("change", () => subirArchivos(p, entrada, lista));
            return crear("fieldset", { class: "rma-detalle", "data-item": p.id }, [
                crear("legend", {}, [crear("strong", { text: p.nombre }), crear("small", { text: p.serial ? `Serial ${p.serial}` : (p.codigo || "") })]),
                ...(p.llevaSerial && !p.serial ? [crear("div", { class: "campo" }, [
                    crear("label", { for: `rma-serial-${i}`, text: "Serial (está en la etiqueta del equipo)" }),
                    crear("input", { id: `rma-serial-${i}`, name: "serial", maxlength: 100, spellcheck: false, autocomplete: "off" }),
                ])] : []),
                crear("div", { class: "campo" }, [
                    crear("label", { for: `rma-falla-${i}`, text: "¿Qué le pasa?" }),
                    crear("textarea", { id: `rma-falla-${i}`, name: "falla", rows: 3, maxlength: 5000, placeholder: "Por ejemplo: no enciende, imprime con rayas, se reinicia solo…" }),
                ]),
                crear("div", { class: "campo" }, [
                    crear("span", { class: "rma-archivo-titulo", text: "Fotos o video de la falla (hasta 5)" }),
                    crear("label", { class: "boton boton-claro rma-archivo-boton", for: `rma-archivo-${i}` }, ["Adjuntar archivos"]),
                    entrada,
                    lista,
                ]),
                ...(p.yaReportado ? [crear("label", { class: "recordar rma-confirmar" }, [crear("input", { type: "checkbox", name: "confirmar" }), ` Sé que este equipo ya tiene el caso ${p.caso || ""} y quiero reportarlo de nuevo`])] : []),
            ]);
        }));
        pasoRma(3);
        $("textarea", cont)?.focus();
    });
    const subirArchivos = async (p, entrada, lista) => {
        const sub = rma.subidas.get(p.id);
        const archivos = [...entrada.files].slice(0, Math.max(0, 5 - sub.archivos.length));
        entrada.value = "";
        if (!archivos.length) return;
        const fila = crear("li", { class: "subiendo", text: `Subiendo ${archivos.length} ${archivos.length === 1 ? "archivo" : "archivos"}…` });
        lista.append(fila);
        const datos = new FormData();
        datos.append("tracking_token", sub.token);
        for (const a of archivos) datos.append("files", a);
        try {
            const r = await fetch(`${api}/clientes/rma/adjuntos`, { method: "POST", headers: { Authorization: `Bearer ${tokenEnMemoria}` }, body: datos, credentials: "omit" });
            const j = await r.json().catch(() => ({}));
            fila.remove();
            for (const s of j.saved || []) { sub.archivos.push(s.filename); lista.append(crear("li", { class: "subido", text: s.filename })); }
            for (const e of j.errors || []) lista.append(crear("li", { class: "fallido", text: `${e.filename}: ${e.reason}` }));
            if (!r.ok && !(j.errors || []).length) lista.append(crear("li", { class: "fallido", text: j.error || "No pudimos subir los archivos." }));
        } catch (e) {
            fila.className = "fallido";
            fila.textContent = "No pudimos subir los archivos. Revisa tu conexión.";
        }
    };
    const formRma = $('.rma-paso[data-rma="3"]');
    formRma.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        fallo(formRma, "");
        const productos = [];
        for (const caja of $$(".rma-detalle", formRma)) {
            const p = rma.productos.find((x) => x.id === caja.dataset.item);
            const falla = $("textarea", caja).value.trim();
            const serial = $('input[name="serial"]', caja)?.value.trim() || "";
            const sub = rma.subidas.get(p.id);
            if (falla.length < 10) { fallo(formRma, `Cuéntanos con más detalle qué le pasa a ${p.nombre}.`); $("textarea", caja).focus(); return; }
            if (p.llevaSerial && !p.serial && !serial) { fallo(formRma, `Escribe el serial de ${p.nombre}.`); $('input[name="serial"]', caja).focus(); return; }
            if (!sub.archivos.length) { fallo(formRma, `Adjunta al menos una foto o un video de ${p.nombre}.`); $(".rma-archivo-boton", caja).focus(); return; }
            const confirmar = $('input[name="confirmar"]', caja);
            if (confirmar && !confirmar.checked) { fallo(formRma, `${p.nombre} ya tiene un caso: confirma que quieres reportarlo de nuevo.`); confirmar.focus(); return; }
            productos.push({ item_id: p.id, serial_manual: serial, falla, upload_token: sub.token });
        }
        const telefono = $("#rma-telefono").value.trim();
        if (telefono.replace(/\D/g, "").length < 7) { fallo(formRma, "Escribe un teléfono para coordinar la entrega del equipo."); $("#rma-telefono").focus(); return; }
        const acepta = $('input[name="acepta_costo"]', formRma);
        if (conCosto() && !acepta.checked) { fallo(formRma, "Confirma que entiendes que el servicio tiene un costo."); acepta.focus(); return; }
        const cuerpo = { factura: rma.factura.id, telefono, productos };
        if (conCosto()) Object.assign(cuerpo, { tipo_servicio: "con_costo", acepta_costo: true });
        ocupado(formRma, true, "Enviando…");
        const r = await llamar("rma", { metodo: "POST", cuerpo });
        ocupado(formRma, false, "Enviar reporte");
        if (!r.ok) { if (r.status !== 401) fallo(formRma, r.datos.error || "No pudimos enviar tu reporte."); return; }
        for (const p of $$(".rma-paso", asistente)) p.hidden = true;
        $(".rma-barra .rma-pasos", asistente).hidden = true;
        const listo = $(".rma-listo", asistente);
        $(".rma-listo-titulo", listo).textContent = `Listo: abrimos el caso N.º ${r.datos.numero}`;
        $(".rma-listo-costo", listo).hidden = !conCosto();
        const seguir = $(".rma-seguir", listo);
        seguir.hidden = !r.datos.seguimiento;
        if (r.datos.seguimiento) seguir.href = r.datos.seguimiento;
        listo.hidden = false;
        listo.focus();
        rma.subidas.clear();
        cargarCasos();
    });

    const cargarCasos = async () => {
        const cont = $(".rma-casos");
        cont.replaceChildren(...esqueletoFilas(3));
        const r = await llamar("rma/casos");
        if (!r.ok) { if (r.status !== 401) cont.replaceChildren(crear("p", { class: "lista-vacia", text: r.datos.error || "No pudimos leer tus casos." })); return; }
        const casos = r.datos.casos || [];
        cont.replaceChildren(...(casos.length ? casos.map((x) => crear("div", { class: "fila fila-caso", role: "row" }, [
            celda("c-numero", [crear("span", { class: "c-numero-texto" }, [crear("strong", { text: `Caso ${x.numero}` }), crear("small", { text: [fecha(x.fecha), x.factura ? `Factura ${x.factura}` : ""].filter(Boolean).join(" · ") })])]),
            celda("c-equipos", [crear("span", { class: "c-numero-texto" }, [
                crear("strong", { text: (x.productos[0] && x.productos[0].nombre) || "Equipo" }),
                crear("small", { text: [x.productos[0] && x.productos[0].serial ? `Serial ${x.productos[0].serial}` : "", x.productos.length > 1 ? `y ${x.productos.length - 1} más` : ""].filter(Boolean).join(" · ") }),
            ])]),
            celda("c-sede", [x.sede.nombre]),
            celda("c-estado", [crear("span", { class: "rma-estado-caso" }, [
                crear("span", { class: `insignia insignia-rma-${x.tono}`, text: x.estadoTexto }),
                ...(x.conCosto ? [crear("span", { class: "insignia insignia-costo", text: "Servicio con costo" })] : []),
            ])]),
            celda("c-ir", x.seguimiento ? [crear("a", { class: "enlace-chico enlace-acento", href: x.seguimiento, target: "_blank", rel: "noopener", text: "Seguir", "aria-label": `Seguir el caso ${x.numero}` })] : []),
        ])) : [crear("p", { class: "lista-vacia", text: "Todavía no tienes casos de servicio técnico." })]));
    };

    // Menú lateral en el celular: entra desde la izquierda y se cierra al elegir, con Esc o tocando afuera.
    const lado = $(".panel-lado");
    const botonMenu = $(".panel-menu");
    const celular = window.matchMedia("(max-width: 640px)");
    const menuAbierto = () => document.body.classList.contains("menu-cuenta-abierto");
    const ajustarMenu = () => { lado.inert = celular.matches && !menuAbierto(); };
    const abrirMenu = () => {
        document.body.classList.add("menu-cuenta-abierto");
        botonMenu.setAttribute("aria-expanded", "true");
        ajustarMenu();
        ($(".panel-nav [aria-selected=true]") || $(".panel-cerrar")).focus({ preventScroll: true });
    };
    const cerrarMenu = (devolverFoco = true) => {
        if (!menuAbierto()) return;
        document.body.classList.remove("menu-cuenta-abierto");
        botonMenu.setAttribute("aria-expanded", "false");
        ajustarMenu();
        if (devolverFoco) botonMenu.focus({ preventScroll: true });
    };
    botonMenu.addEventListener("click", abrirMenu);
    $(".panel-cerrar").addEventListener("click", () => cerrarMenu());
    $(".panel-lado-fondo").addEventListener("click", () => cerrarMenu());
    lado.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && menuAbierto()) { ev.preventDefault(); cerrarMenu(); } });
    celular.addEventListener("change", () => { if (!celular.matches) cerrarMenu(false); ajustarMenu(); });
    ajustarMenu();

    // Pestañas (y el enlace: #pedidos, #facturas, #rma, #perfil)
    const pestanas = $$(".panel-nav [role=tab]");
    const cargadas = new Set();
    function irVista(nombre, { foco = false, historial = true } = {}) {
        if (!["resumen", "pedidos", "facturas", "rma", "perfil"].includes(nombre)) nombre = "resumen";
        if (nombre === "facturas" && !permisosCuenta.estadoCuenta) nombre = "resumen";
        for (const t of pestanas) {
            const activa = t.dataset.vista === nombre;
            t.setAttribute("aria-selected", String(activa));
            t.tabIndex = activa ? 0 : -1;
            $(`#vista-${t.dataset.vista}`).hidden = !activa;
            if (activa && foco) t.focus();
            if (activa) $(".panel-barra-seccion").textContent = t.textContent.trim();
        }
        cerrarMenu(false);
        if (historial && location.hash !== `#${nombre}`) history.replaceState(null, "", nombre === "resumen" ? location.pathname + location.search : `#${nombre}`);
        if (nombre === "resumen" && !cargadas.has("resumen")) { cargadas.add("resumen"); cargarResumen(); }
        if (nombre === "pedidos" || nombre === "facturas") { cargadas.add(nombre); cargarLista(nombre); }
        if (nombre === "pedidos") pintarReclamos();
        if (nombre === "facturas") pintarPagos();
        if (nombre === "rma" && !cargadas.has("rma")) { cargadas.add("rma"); cargarCasos(); if (!cargadas.has("perfil")) { cargadas.add("perfil"); cargarPerfil(); } }
        if (nombre === "perfil" && !cargadas.has("perfil")) { cargadas.add("perfil"); cargarPerfil(); }
        window.scrollTo({ top: 0, behavior: "auto" });
    }
    for (const t of pestanas) {
        t.addEventListener("click", () => irVista(t.dataset.vista));
        t.addEventListener("keydown", (ev) => {
            if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(ev.key)) return;
            ev.preventDefault();
            const visibles = pestanas.filter((x) => !x.hidden);
            const i = visibles.indexOf(t);
            const adelante = ev.key === "ArrowRight" || ev.key === "ArrowDown";
            const j = ev.key === "Home" ? 0 : ev.key === "End" ? visibles.length - 1 : (i + (adelante ? 1 : -1) + visibles.length) % visibles.length;
            irVista(visibles[j].dataset.vista, { foco: true });
        });
    }
    for (const b of $$("[data-ir-vista]")) b.addEventListener("click", () => irVista(b.dataset.irVista, { foco: true }));

    /* ---------------------------------------------------------------- Detalle del pedido (panel lateral) */
    const detalle = $(".detalle-pedido");
    const fondoDetalle = $(".detalle-fondo");
    let focoDetalle = null;
    let pedidoAbierto = null;
    const ETAPAS = [["cotizacion", "Cotización"], ["confirmado", "Confirmado"], ["facturado", "Facturado"], ["despachado", "Despachado"]];
    function cerrarDetalle(devolver = true) {
        if (!document.body.classList.contains("detalle-abierto")) return;
        document.body.classList.remove("detalle-abierto");
        document.documentElement.classList.remove("carrito-abierto");
        detalle.inert = true;
        if (devolver && focoDetalle?.isConnected) focoDetalle.focus({ preventScroll: true });
    }
    $(".detalle-cerrar").addEventListener("click", () => cerrarDetalle());
    fondoDetalle.addEventListener("click", () => cerrarDetalle());
    document.addEventListener("keydown", (ev) => {
        if (!document.body.classList.contains("detalle-abierto") || document.body.classList.contains("carrito-abierto") || dialogo.open) return;
        if (ev.key === "Escape") { ev.preventDefault(); cerrarDetalle(); return; }
        if (ev.key !== "Tab") return;
        const enfocables = $$("button, a[href]", detalle).filter((e) => !e.disabled && e.offsetParent !== null);
        if (!enfocables.length) return;
        if (ev.shiftKey && document.activeElement === enfocables[0]) { ev.preventDefault(); enfocables[enfocables.length - 1].focus(); }
        else if (!ev.shiftKey && document.activeElement === enfocables[enfocables.length - 1]) { ev.preventDefault(); enfocables[0].focus(); }
    });

    async function abrirDetalle(id, origen) {
        focoDetalle = origen || document.activeElement;
        pedidoAbierto = null;
        $(".detalle-sobre").textContent = "Pedido";
        $("#detalle-titulo").textContent = "Cargando…";
        $(".detalle-cuerpo").replaceChildren(...esqueletoFilas(5));
        $(".detalle-repetir").disabled = true;
        detalle.inert = false;
        document.body.classList.add("detalle-abierto");
        document.documentElement.classList.add("carrito-abierto");
        $(".detalle-cerrar").focus({ preventScroll: true });
        const r = await llamar(`pedidos/${id}`);
        if (!r.ok) { if (r.status !== 401) $(".detalle-cuerpo").replaceChildren(crear("p", { class: "lista-vacia", text: r.datos.error || "No pudimos abrir el pedido." })); return; }
        pintarDetalle(r.datos);
    }
    function pintarDetalle(p) {
        pedidoAbierto = p;
        $(".detalle-sobre").textContent = `${p.sede.nombre} · ${fecha(p.fecha)}`;
        $("#detalle-titulo").textContent = p.numero;
        const idx = ETAPAS.findIndex(([e]) => e === p.etapa);
        const pasos = p.etapa === "anulado"
            ? crear("p", { class: "detalle-anulado" }, [insignia("anulado", "Pedido anulado")])
            : crear("ol", { class: "etapas", "aria-label": `Estado: ${p.etapaNombre}` }, ETAPAS.map(([e, nombre], i) => {
                const li = crear("li", { class: i < idx ? "hecha" : i === idx ? "actual" : "" }, [crear("span", { class: "etapa-punto", "aria-hidden": "true" }), crear("span", { text: nombre })]);
                if (i === idx) li.setAttribute("aria-current", "step");
                return li;
            }));
        const datos = crear("dl", { class: "detalle-datos" }, [
            ["Sede", p.sede.nombre], ["Fecha", fecha(p.fecha)], ...(p.referencia ? [["Tu referencia", p.referencia]] : []), ...(p.vendedor ? [["Vendedor", p.vendedor]] : []),
        ].map(([k, v]) => crear("div", {}, [crear("dt", { text: k }), crear("dd", { text: v })])));
        const lineas = crear("div", { class: "detalle-lineas", role: "list", "aria-label": "Productos del pedido" }, p.lineas.map((l) => crear("div", { class: "detalle-linea", role: "listitem" }, [
            crear("span", { class: "detalle-linea-texto" }, [
                crear("strong", { text: l.descripcion }),
                crear("small", { text: [l.codigo, `${cantidad(l.cantidad)} × ${dinero(l.precio, p.moneda)}`, l.descuento ? `−${cantidad(l.descuento)} %` : "", p.etapa !== "cotizacion" && l.despachado < l.cantidad ? `despachado ${cantidad(l.despachado)}` : ""].filter(Boolean).join(" · ") }),
            ]),
            crear("span", { class: "detalle-linea-monto", text: dinero(l.subtotal, p.moneda) }),
        ])));
        const totales = crear("dl", { class: "detalle-totales" }, [
            ["Subtotal", dinero(p.subtotal, p.moneda)], ["Impuestos", dinero(p.total - p.subtotal, p.moneda)], ["Total", dinero(p.total, p.moneda)],
        ].map(([k, v], i, a) => crear("div", i === a.length - 1 ? { class: "total" } : {}, [crear("dt", { text: k }), crear("dd", { text: v })])));
        const contacto = botonVendedor(p.sede.id, `Hola, te escribo por ${p.etapa === "cotizacion" ? "la cotización" : "el pedido"} ${p.numero}.`);
        const bloques = [pasos, ...cajaCotizacion(p), datos, ...(contacto ? [crear("div", { class: "detalle-contacto" }, [contacto])] : []), crear("h3", { class: "detalle-sub", text: `Productos (${p.lineas.length})` }), lineas, totales];
        if (p.despachos.length) {
            // Con lo que anotan Almacén y Seguridad en el panel: pasos del despacho, cómo sale y por cuál ruta o transporte.
            const hora = (t) => (t ? `${fecha(t.slice(0, 10))}${t.length > 10 ? `, ${t.slice(11, 16)}` : ""}` : "");
            const despacho = (d) => {
                const s = d.seguimiento;
                if (!s) return crear("li", {}, [crear("span", { text: d.numero }), crear("span", { text: `${d.estado}${d.fecha ? ` · ${fecha(d.fecha)}` : ""}` })]);
                return crear("li", { class: "despacho-seguimiento" }, [
                    crear("div", { class: "despacho-cabeza" }, [
                        crear("strong", { text: d.numero }),
                        s.modo ? crear("span", { class: "despacho-modo", text: s.modo }) : null,
                    ].filter(Boolean)),
                    crear("ol", { class: "despacho-pasos" }, s.pasos.map((x) => crear("li", { class: `paso-${x.estado}`, ...(x.estado === "actual" ? { "aria-current": "step" } : {}) }, [
                        crear("span", { class: "despacho-punto", "aria-hidden": "true" }),
                        crear("span", { class: "despacho-paso-texto" }, [crear("span", { text: x.nombre }), x.fecha && x.estado === "hecho" ? crear("small", { text: hora(x.fecha) }) : null].filter(Boolean)),
                    ]))),
                    s.transporte ? crear("p", { class: "tarjeta-nota", text: s.transporte }) : null,
                ].filter(Boolean));
            };
            bloques.push(crear("h3", { class: "detalle-sub", text: p.despachos.length === 1 ? "Despacho" : "Despachos" }), crear("ul", { class: "detalle-docs" }, p.despachos.map(despacho)));
        }
        if (p.facturas.length) {
            bloques.push(crear("h3", { class: "detalle-sub", text: "Facturas" }), crear("ul", { class: "detalle-docs" }, p.facturas.map((f) => crear("li", {}, [crear("span", { text: `${f.nota ? "Nota de crédito " : ""}${f.numero}` }), crear("span", { text: `${fecha(f.fecha)} · ${dinero(f.total)}` })]))));
        }
        bloques.push(...cajaReclamo(p));
        $(".detalle-cuerpo").replaceChildren(...bloques);
        const repetibles = p.lineas.filter((l) => l.codigo);
        $(".detalle-repetir").disabled = !repetibles.length;
    }
    /* ---- Reclamo de pedido: algo salió mal con un pedido facturado (faltó mercancía, llegó otra cosa, error en el
       precio, devolución). Para el cliente es un reclamo; por dentro entra al flujo de aprobación del panel
       (app/api/tienda-web/clientes/reclamos). Nada de montos aquí. */
    let reclamosCache = null;
    const misReclamos = () => {
        if (!reclamosCache) {
            reclamosCache = llamar("reclamos").then((r) => {
                if (!r.ok) { reclamosCache = null; return []; }
                return r.datos.reclamos || [];
            });
        }
        return reclamosCache;
    };
    const TONO_RECLAMO = { en_revision: "proceso", aprobada: "proceso", emitida: "listo", rechazada: "alerta" };
    const resumenProductos = (x) => [x.productos[0] ? `${x.productos[0].producto} × ${cantidad(x.productos[0].cantidad)}` : "", x.productos.length > 1 ? `y ${x.productos.length - 1} más` : ""].filter(Boolean).join(" ");
    const notaReclamo = (x) => (x.etapa === "rechazada" ? `No procede${x.motivoRechazo ? `: ${x.motivoRechazo}` : "."}`
        : x.etapa === "emitida" ? `Resuelto${x.documento ? ` con el documento ${x.documento}` : ""}. Ya está aplicado a tu cuenta.`
        : x.etapa === "aprobada" ? "Lo aprobamos: estamos aplicándolo a tu cuenta."
        : "Nuestro equipo lo está revisando. Aquí ves en qué va.");
    const insigniaReclamo = (x) => crear("span", { class: `insignia insignia-rma-${TONO_RECLAMO[x.etapa] || "espera"}`, text: x.etapaNombre });
    const itemReclamo = (x) => crear("li", { class: "reclamo-item" }, [
        crear("div", { class: "reclamo-cabeza" }, [crear("strong", { text: `Reclamo ${x.numero}` }), insigniaReclamo(x)]),
        crear("small", { text: [fecha(x.fecha), x.motivo, resumenProductos(x)].filter(Boolean).join(" · ") }),
        crear("p", { class: "reclamo-nota", text: notaReclamo(x) }),
    ]);
    // La lista de la vista Pedidos (solo aparece si tiene alguno).
    const pintarReclamos = async () => {
        const bloque = $(".reclamos-bloque");
        if (!bloque) return;
        const rs = await misReclamos();
        bloque.hidden = !rs.length;
        $(".reclamos-lista").replaceChildren(...rs.map((x) => crear("div", { class: "fila fila-reclamo", role: "row" }, [
            celda("c-numero", [crear("span", { class: "c-numero-texto" }, [crear("strong", { text: `Reclamo ${x.numero}` }), crear("small", { text: [fecha(x.fecha), x.factura ? `Factura ${x.factura}` : ""].filter(Boolean).join(" · ") })])]),
            celda("c-equipos", [crear("span", { class: "c-numero-texto" }, [crear("strong", { text: x.motivo || "Reclamo" }), crear("small", { text: resumenProductos(x) })])]),
            celda("c-estado", [insigniaReclamo(x)]),
            celda("c-nota", [notaReclamo(x)]),
        ])));
    };
    // En el detalle de un pedido facturado: el botón y los reclamos que ya hizo de sus facturas.
    function cajaReclamo(p) {
        const facturas = p.facturas.filter((f) => !f.nota);
        if (!facturas.length || !["facturado", "despachado"].includes(p.etapa)) return [];
        const ids = new Set(facturas.map((f) => f.id));
        const lista = crear("ul", { class: "reclamos-del-pedido", "aria-label": "Tus reclamos de este pedido", hidden: true });
        misReclamos().then((rs) => {
            const del = rs.filter((x) => ids.has(x.facturaId));
            if (!del.length || pedidoAbierto !== p) return;
            lista.replaceChildren(...del.map(itemReclamo));
            lista.hidden = false;
        });
        return [crear("div", { class: "detalle-reclamo" }, [
            crear("div", {}, [
                crear("strong", { text: "¿Algo salió mal con este pedido?" }),
                crear("p", { text: "Si te faltó mercancía, llegó un producto distinto, hay un error en el precio o necesitas devolver algo, haz un reclamo y nuestro equipo lo revisa." }),
            ]),
            boton("boton boton-claro detalle-reclamar", ["Hacer un reclamo"], () => abrirReclamo(p, facturas)),
            lista,
        ])];
    }
    const TEL_RECLAMO = "supricom-reclamo-telefono";
    const leerGuardado = (k) => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
    const guardarLocal = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento: no pasa nada */ } };
    function abrirReclamo(p, facturas) {
        let facturaId = facturas[0].id;
        const zonaProductos = crear("div", { class: "reclamo-productos" });
        const error = crear("p", { class: "cuenta-fallo", role: "alert", hidden: true });
        const motivo = crear("select", { id: "rc-motivo", class: "selector" }, [crear("option", { value: "", text: "Elige el motivo" })]);
        const detalleTxt = crear("textarea", { id: "rc-detalle", rows: 4, maxlength: 2000, placeholder: "Qué pasó, cuándo lo notaste y qué esperas que hagamos." });
        const telefono = crear("input", { id: "rc-telefono", type: "tel", inputmode: "tel", maxlength: 30, autocomplete: "tel", placeholder: "0414-1234567", value: leerGuardado(TEL_RECLAMO) });
        for (const x of [motivo, detalleTxt, telefono]) { x.addEventListener("input", () => limpiarError(x)); x.addEventListener("change", () => limpiarError(x)); }
        const enviar = crear("button", { type: "submit", class: "boton boton-tinta cuenta-boton", text: "Enviar reclamo", disabled: true });
        let productos = [];

        const pintarProductos = (lista) => {
            productos = lista.map((x) => ({ ...x, elegido: false, pedir: 1, serialesElegidos: new Set(), serialesTexto: "" }));
            if (!productos.length) { zonaProductos.replaceChildren(crear("p", { class: "campo-ayuda", text: "Esta factura no tiene productos para reclamar." })); return; }
            zonaProductos.replaceChildren(...productos.map((x, i) => {
                const sin = x.disponible <= 0;
                const extra = crear("div", { class: "reclamo-extra", hidden: true });
                const marcar = crear("input", { type: "checkbox", id: `rc-p-${i}`, disabled: sin });
                if (x.con_serial && x.seriales.length) {
                    extra.append(crear("p", { class: "campo-ayuda", text: "Marca los seriales del reclamo:" }), crear("div", { class: "reclamo-seriales" }, x.seriales.map((s, j) => {
                        const c = crear("input", { type: "checkbox", id: `rc-s-${i}-${j}`, disabled: s.ocupado });
                        c.addEventListener("change", () => { if (c.checked) x.serialesElegidos.add(s.serial); else x.serialesElegidos.delete(s.serial); });
                        return crear("label", { class: "reclamo-serial", for: `rc-s-${i}-${j}` }, [c, crear("span", { text: s.serial }), ...(s.ocupado ? [crear("small", { text: "ya en otro reclamo" })] : [])]);
                    })));
                } else if (x.con_serial) {
                    const t = crear("input", { id: `rc-st-${i}`, maxlength: 400, placeholder: "Serial o seriales, separados por coma" });
                    t.addEventListener("input", () => { x.serialesTexto = t.value; });
                    extra.append(campo(`rc-st-${i}`, "Seriales", t));
                } else {
                    const n = crear("input", { id: `rc-c-${i}`, type: "number", min: 1, max: x.disponible, step: 1, value: 1, inputmode: "numeric" });
                    n.addEventListener("input", () => { x.pedir = Number(n.value); });
                    extra.append(campo(`rc-c-${i}`, `Cantidad (hasta ${cantidad(x.disponible)})`, n));
                }
                marcar.addEventListener("change", () => {
                    x.elegido = marcar.checked;
                    extra.hidden = !marcar.checked;
                    error.hidden = true;
                });
                return crear("div", { class: `reclamo-producto${sin ? " sin-disponible" : ""}` }, [
                    crear("label", { class: "reclamo-marca", for: `rc-p-${i}` }, [marcar, crear("span", { class: "reclamo-nombre" }, [
                        crear("strong", { text: x.producto }),
                        crear("small", { text: [x.codigo, `facturado ${cantidad(x.cantidad)}`, sin ? "ya está en otro reclamo" : ""].filter(Boolean).join(" · ") }),
                    ])]),
                    extra,
                ]);
            }));
        };
        const cargarProductos = async () => {
            enviar.disabled = true;
            zonaProductos.replaceChildren(crear("p", { class: "campo-ayuda", role: "status", text: "Buscando los productos de la factura…" }));
            const r = await llamar(`reclamos/productos?factura=${facturaId}`);
            if (r.status === 401) return;
            if (!r.ok) {
                zonaProductos.replaceChildren(
                    crear("p", { class: "cuenta-fallo", role: "alert", text: r.datos.error || "No pudimos leer la factura. Intenta de nuevo." }),
                    ...(vendedorDe(p.sede.id) ? [botonVendedor(p.sede.id, `Hola, te escribo por un reclamo del pedido ${p.numero}.`, "boton boton-claro")] : []),
                );
                return;
            }
            if (motivo.options.length === 1) motivo.append(...(r.datos.motivos || []).map((m) => crear("option", { value: m.id, text: m.nombre })));
            pintarProductos(r.datos.productos || []);
            enviar.disabled = !productos.some((x) => x.disponible > 0);
        };

        let cabezaFactura;
        if (facturas.length > 1) {
            const s = crear("select", { id: "rc-factura", class: "selector" }, facturas.map((f) => crear("option", { value: f.id, text: `${f.numero} · ${fecha(f.fecha)}` })));
            s.addEventListener("change", () => { facturaId = Number(s.value); cargarProductos(); });
            cabezaFactura = campo("rc-factura", "Factura", s);
        } else {
            cabezaFactura = crear("p", { class: "pd-sobre", text: `Factura ${facturas[0].numero} · ${fecha(facturas[0].fecha)}` });
        }

        const form = crear("form", { class: "pd-cuerpo reclamo-form", novalidate: true }, [
            cabezaFactura,
            crear("h3", { class: "pd-sub", text: "¿Qué productos?" }),
            zonaProductos,
            crear("h3", { class: "pd-sub", text: "Cuéntanos qué pasó" }),
            campo("rc-motivo", "Motivo", motivo),
            campo("rc-detalle", "Detalle", detalleTxt, "Al menos 15 caracteres."),
            campo("rc-telefono", "Teléfono de contacto", telefono, "Por si necesitamos llamarte para resolverlo."),
            error,
            crear("div", { class: "form-pie" }, [boton("boton boton-claro", ["Cancelar"], () => dialogo.close()), enviar]),
        ]);
        form.addEventListener("submit", async (ev) => {
            ev.preventDefault();
            error.hidden = true;
            const fallo = (texto) => { error.textContent = texto; error.hidden = false; };
            const elegidos = productos.filter((x) => x.elegido);
            if (!elegidos.length) return fallo("Marca al menos un producto.");
            const lineas = [];
            for (const x of elegidos) {
                const seriales = !x.con_serial ? [] : x.seriales.length ? [...x.serialesElegidos] : x.serialesTexto.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
                if (x.con_serial && !seriales.length) return fallo(`Indica el serial de ${x.producto}.`);
                const cant = x.con_serial ? seriales.length : Math.floor(x.pedir);
                if (!(cant >= 1) || cant > x.disponible) return fallo(`La cantidad de ${x.producto} va de 1 a ${cantidad(x.disponible)}.`);
                lineas.push({ linea_id: x.linea_id, cantidad: cant, seriales });
            }
            if (!motivo.value) { marcarError(motivo, "Elige el motivo."); return motivo.focus(); }
            if (detalleTxt.value.trim().length < 15) { marcarError(detalleTxt, "Cuéntanos con un poco más de detalle (al menos 15 caracteres)."); return detalleTxt.focus(); }
            if (telefono.value.replace(/\D/g, "").length < 7) { marcarError(telefono, "Escribe un teléfono de contacto."); return telefono.focus(); }
            enviar.disabled = true;
            enviar.textContent = "Enviando…";
            const r = await llamar("reclamos", { metodo: "POST", cuerpo: { factura_id: facturaId, lineas, motivo: motivo.value, detalle: detalleTxt.value.trim(), telefono: telefono.value.trim() } });
            if (r.status === 401) return;
            if (!r.ok) {
                enviar.disabled = false;
                enviar.textContent = "Enviar reclamo";
                return fallo(r.datos.error || "No pudimos enviar el reclamo. Intenta de nuevo.");
            }
            guardarLocal(TEL_RECLAMO, telefono.value.trim());
            dialogo.close();
            reclamosCache = null;
            pintarReclamos();
            avisoListo(`Reclamo ${r.datos.numero} enviado. ${r.datos.correo ? "Te avisamos por correo cuando avance." : "Síguelo en Pedidos."}`);
            if (pedidoAbierto && pedidoAbierto.id === p.id) abrirDetalle(p.id, focoDetalle);
        });
        abrirDialogo(`Reclamo del pedido ${p.numero}`, form, { ancho: true });
        cargarProductos();
    }

    // Cotización: si su vendedor ya se la envió con los precios finales, la acepta aquí (se confirma como pedido en
    // Odoo, app/api/tienda-web/clientes/pedidos/<id>/aceptar); si está en borrador, su vendedor todavía la revisa.
    function cajaCotizacion(p) {
        if (p.etapa !== "cotizacion") return [];
        if (p.enRevision) {
            return [crear("div", { class: "detalle-cotizacion revisando" }, [
                crear("strong", { text: "Tu vendedor la está revisando" }),
                crear("p", { text: "Te avisamos por correo cuando te la envíe con los precios finales y la existencia. Ahí la aceptas aquí con un clic." }),
            ])];
        }
        if (!p.aceptable) return [];
        const caja = crear("div", { class: "detalle-cotizacion lista" });
        const estado = crear("p", { class: "detalle-cotizacion-estado", role: "status" });
        const pintarCaja = (confirmando) => {
            const texto = crear("div", {}, [
                crear("strong", { text: confirmando ? `¿Confirmas el pedido por ${dinero(p.total, p.moneda)}?` : "Tu vendedor te envió esta cotización" }),
                crear("p", { text: confirmando
                    ? "Se confirma como pedido y tu vendedor lo prepara. Se paga como siempre, según tu forma de pago."
                    : `Con los precios finales${p.validaHasta ? `, válida hasta el ${fecha(p.validaHasta)}` : ""}. Si estás de acuerdo, acéptala y se confirma como pedido.` }),
            ]);
            const acciones = confirmando
                ? [boton("boton boton-claro", ["Cancelar"], () => pintarCaja(false)), boton("boton boton-tinta detalle-aceptar-si", ["Sí, confirmar pedido"], confirmar)]
                : [boton("boton boton-tinta detalle-aceptar", ["Aceptar cotización"], () => pintarCaja(true))];
            caja.replaceChildren(texto, crear("div", { class: "detalle-cotizacion-acciones" }, acciones), estado);
            const foco = $(confirmando ? ".detalle-aceptar-si" : ".detalle-aceptar", caja);
            if (foco && confirmando) foco.focus();
        };
        async function confirmar() {
            for (const b of $$("button", caja)) b.disabled = true;
            estado.textContent = "Confirmando tu pedido…";
            const r = await llamar(`pedidos/${p.id}/aceptar`, { metodo: "POST" });
            if (r.status === 401) return;
            if (!r.ok) {
                estado.textContent = r.datos.error || "No pudimos confirmarla. Intenta de nuevo.";
                estado.classList.add("error");
                for (const b of $$("button", caja)) b.disabled = false;
                return;
            }
            cargadas.delete("pedidos");
            cargadas.delete("resumen");
            avisoListo(`Pedido ${r.datos.numero} confirmado`);
            abrirDetalle(p.id, focoDetalle);
        }
        pintarCaja(false);
        return [caja];
    }
    $(".detalle-repetir").addEventListener("click", () => {
        if (!pedidoAbierto) return;
        const lista = pedidoAbierto.lineas.filter((l) => l.codigo && l.cantidad > 0).map((l) => [l.codigo, l.cantidad]);
        const n = P.sumarCodigos(lista);
        if (!n) return;
        cerrarDetalle(false);
        P.abrirCotizacion();
    });

    /* ---------------------------------------------------------------- Cerrar sesión */
    $(".panel-salir").addEventListener("click", async () => {
        // Cierra la sesión en todos los equipos (el servidor anula los tokens) y aquí.
        await llamar("salir", { metodo: "POST" });
        borrarToken();
        cargadas.clear();
        mostrarAcceso("Cerraste tu sesión.");
        $(".cuenta-fallo", formEntrar).classList.add("cuenta-ok");
    });
    formEntrar.addEventListener("input", () => $(".cuenta-fallo", formEntrar).classList.remove("cuenta-ok"));

    function mostrarPanel() {
        acceso.hidden = true;
        panel.hidden = false;
        cargadas.clear();
        // El resumen trae también quién es (la cabecera): se pide siempre, aunque se abra en otra pestaña.
        cargadas.add("resumen");
        cargarResumen();
        irVista((location.hash || "").replace("#", "") || "resumen", { historial: false });
        window.scrollTo({ top: 0 });
    }

    // Arranque: con token, el panel; sin él, entrar. Sin API, se avisa.
    if (!api) { mostrarAcceso("La cuenta no está disponible en este momento."); return; }
    if (tokenEnMemoria) mostrarPanel(); else mostrarAcceso();
})();
