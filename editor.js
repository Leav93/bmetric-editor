/*
 * editor.js — Pantalla del editor web de cuestionarios (para estudiantes).
 *
 * Todo ocurre en el navegador: nada se sube a ningún servidor. Lo escrito se
 * guarda en este navegador (localStorage) hasta descargarlo.
 *
 * Recorrido (boceto aprobado 2026-12-09, docs/diseno/bocetos/editor-cuestionarios/):
 *   - El estudiante llena el cuestionario y descarga su ENTREGA (el paquete
 *     con un bloque «entrega»: autores con nombre y correo, escuela, materia,
 *     profesor).
 *   - El profesor abre la entrega aquí mismo (modo profesor), la revisa y
 *     descarga la VERSIÓN FINAL: sin datos de estudiantes, autor «BMetric».
 *   - La app (services/instrument_packages.validate) descarta la entrega si
 *     la recibe por error.
 *
 * Seguridad: los textos del usuario y de los archivos abiertos SIEMPRE se
 * ponen con textContent / value (nunca innerHTML).
 *
 * Parte 1: datos, autores, preguntas (todos los tipos, secciones, grupos de
 * opciones, arrastrar), vista del paciente, abrir y descargar.
 * Parte 2: condiciones («Mostrar solo si…») y alertas con menús en cada
 * pregunta; escalas, rangos y alertas por puntaje (paso 3) con prueba de la
 * calificación; abrir y descargar Excel (hoja.js, mismas hojas que la app).
 */
(function () {
  "use strict";

  var F = window.BMForms;
  var CLAVE = "bmetric-editor-v1";

  var TIPOS = [
    ["single", "Opción única", "Nunca · Varios días · Casi todos los días…"],
    ["yesno", "Sí / No", "Dos botones (también Verdadero / Falso)"],
    ["multi", "Varias opciones", "Marcar todas las que apliquen"],
    ["slider", "Barra deslizante", "Por ejemplo de 0 a 10, con etiquetas"],
    ["number", "Número", "Horas, veces, minutos"],
    ["text", "Texto corto", "Respuesta escrita, no suma puntos"],
    ["longtext", "Texto largo", "Varios renglones, no suma puntos"],
    ["date", "Fecha", "Con «Hoy, Ayer, Antier»"],
    ["time", "Hora", "Horas y minutos"],
    ["info", "Texto informativo", "Una indicación, sin respuesta"]
  ];
  var NOMBRE_TIPO = {};
  TIPOS.forEach(function (t) { NOMBRE_TIPO[t[0]] = t[1]; });

  var LICENCIAS = [
    "Dominio público",
    "Uso libre citando la fuente",
    "Creative Commons BY 4.0",
    "Creative Commons BY-NC 4.0",
    "Creación propia del curso (uso libre)"
  ];

  var PASOS = [
    [1, "Datos y autores"],
    [2, "Preguntas"],
    [3, "Escalas y rangos"],
    [4, "Revisar y descargar"]
  ];

  // ── Estado ──────────────────────────────────────────────────────────────

  function nuevoSpec() {
    return {
      format: F.FORMAT, format_version: F.FORMAT_VERSION, id: "cuestionario", kind: "cuestionario",
      short: "", name: "", version: "1", language: "es-MX", minutes: 5,
      measures: "", instructions: "", source: "", license: "",
      option_sets: {
        "Frecuencia": [
          { value: 0, label: "Nunca" }, { value: 1, label: "Varios días" },
          { value: 2, label: "Más de la mitad de los días" }, { value: 3, label: "Casi todos los días" }
        ]
      },
      sections: [{ id: "s1", title: "", items: [{ id: "p1", type: "single", text: "", options: "Frecuencia" }] }],
      scoring: { scales: [] }
    };
  }

  function nuevaEntrega() {
    return { autores: [{ nombre: "", correo: "" }], escuela: "", materia: "", profesor: "" };
  }

  var S = {
    spec: nuevoSpec(), entrega: nuevaEntrega(), profesor: false,
    revision: { license: false, text: false, clinical: false },
    paso: 1, abierta: "p1", grupos: false, menuTipo: false,
    vista: { answers: {}, id: null }, arrastre: null, irA: null
  };

  function cargar() {
    try {
      var d = JSON.parse(localStorage.getItem(CLAVE) || "null");
      if (d && d.spec && d.spec.format === F.FORMAT) {
        S.spec = d.spec;
        S.entrega = d.entrega || nuevaEntrega();
        S.profesor = !!d.profesor;
        S.revision = d.revision || S.revision;
        S.abierta = null;
      }
    } catch (e) { /* sin datos guardados */ }
  }

  var guardarPendiente = null;
  function guardar() {
    clearTimeout(guardarPendiente);
    guardarPendiente = setTimeout(function () {
      try {
        localStorage.setItem(CLAVE, JSON.stringify({ spec: S.spec, entrega: S.entrega, profesor: S.profesor, revision: S.revision }));
        estado("Guardado en este navegador");
      } catch (e) {
        estado("No se pudo guardar en este navegador: descarga tu trabajo.");
      }
    }, 300);
  }

  function estado(texto) { document.getElementById("estado").textContent = texto; }

  // Un cambio en los datos: guarda y actualiza lo que depende de ellos
  // (vista previa, avisos), sin rehacer los campos donde se está escribiendo.
  function cambio() {
    guardar();
    pintarLateral();
    pintarBotonDescargar();
  }

  // ── Ayudas de construcción (siempre textContent) ───────────────────────

  function h(tag, props) {
    var el = document.createElement(tag);
    props = props || {};
    Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === "value") el.value = v;
      else if (k === "checked") el.checked = !!v;
      else if (k === "style") el.style.cssText = v;
      else el.setAttribute(k, v === true ? "" : v);
    });
    for (var i = 2; i < arguments.length; i++) agregar(el, arguments[i]);
    return el;
  }
  function agregar(el, hijo) {
    if (hijo === null || hijo === undefined || hijo === false) return;
    if (Array.isArray(hijo)) { hijo.forEach(function (x) { agregar(el, x); }); return; }
    el.appendChild(typeof hijo === "string" || typeof hijo === "number" ? document.createTextNode(String(hijo)) : hijo);
  }
  var NS = "http://www.w3.org/2000/svg";
  function icono(trazos, tam) {
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("width", tam || 16); svg.setAttribute("height", tam || 16);
    svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true");
    trazos.forEach(function (t) {
      var el = document.createElementNS(NS, t[0]);
      Object.keys(t[1]).forEach(function (k) { el.setAttribute(k, t[1][k]); });
      svg.appendChild(el);
    });
    return svg;
  }
  function agarre() {
    var puntos = [];
    [4, 8, 12].forEach(function (y) { [5, 11].forEach(function (x) { puntos.push(["circle", { cx: x, cy: y, r: 1.4, fill: "#9AA5B1" }]); }); });
    return icono(puntos);
  }
  function palomita() {
    return icono([["path", { d: "M3 8.5l3 3 7-7", stroke: "#1F6B45", "stroke-width": 2, fill: "none", "stroke-linecap": "round" }]]);
  }

  function campoTexto(etiqueta, valor, alCambiar, opciones) {
    opciones = opciones || {};
    var control = opciones.largo
      ? h("textarea", { rows: opciones.renglones || 3, value: valor || "", placeholder: opciones.ejemplo })
      : h("input", { type: opciones.tipo || "text", value: valor === undefined || valor === null ? "" : valor,
                     placeholder: opciones.ejemplo, inputmode: opciones.inputmode, maxlength: opciones.max });
    control.addEventListener("input", function () { alCambiar(control.value); cambio(); });
    if (opciones.alSalir) control.addEventListener("change", opciones.alSalir);
    return h("label", { class: "campo", style: opciones.estilo }, etiqueta, control,
             opciones.ayuda ? h("span", { class: "ayuda", text: opciones.ayuda }) : null);
  }

  function interruptor(texto, activo, alCambiar, ayuda) {
    var caja = h("input", { type: "checkbox", checked: activo });
    caja.addEventListener("change", function () { alCambiar(caja.checked); cambio(); pintar(); });
    return h("label", { class: "interruptor" }, caja,
             h("span", null, h("span", { text: texto }), ayuda ? h("div", { class: "ayuda", text: ayuda }) : null));
  }

  function fichas(opciones, actual, alElegir, etiqueta) {
    return h("div", { class: "fichas", role: "group", "aria-label": etiqueta },
      opciones.map(function (o) {
        return h("button", { type: "button", class: "ficha", "aria-pressed": String(o[0] === actual),
                             onclick: function () { alElegir(o[0]); cambio(); pintar(); } }, o[1]);
      }));
  }

  function numero(texto) {
    if (texto === "" || texto === null || texto === undefined) return null;
    var n = Number(String(texto).replace(",", "."));
    return isFinite(n) ? n : null;
  }

  // ── Recorrer preguntas ──────────────────────────────────────────────────

  function todas() {
    var lista = [];
    S.spec.sections.forEach(function (sec, si) {
      (sec.items || []).forEach(function (it, ii) { lista.push({ item: it, sec: sec, si: si, ii: ii }); });
    });
    return lista;
  }
  function buscar(id) { return todas().filter(function (x) { return x.item.id === id; })[0] || null; }
  function siguienteId(prefijo, usados) {
    var n = 1;
    while (usados.indexOf(prefijo + n) >= 0) n += 1;
    return prefijo + n;
  }
  function idsPreguntas() { return todas().map(function (x) { return x.item.id; }); }
  function grupos() { return S.spec.option_sets || (S.spec.option_sets = {}); }
  function usosDelGrupo(nombre) { return todas().filter(function (x) { return x.item.options === nombre; }).length; }

  // ── Pantalla ────────────────────────────────────────────────────────────

  function pintar() {
    pintarPasos();
    var main = document.getElementById("principal");
    main.textContent = "";
    if (S.profesor) main.appendChild(bannerProfesor());
    var vistas = { 1: pasoDatos, 2: pasoPreguntas, 3: pasoEscalas, 4: pasoRevisar };
    vistas[S.paso](main);
    pintarLateral();
    pintarBotonDescargar();
    if (S.irA) {
      var destino = document.getElementById(S.irA);
      S.irA = null;
      if (destino) {
        destino.scrollIntoView({ block: "center" });
        var foco = destino.querySelector("textarea, input");
        if (foco) foco.focus();
      }
    }
  }

  function pintarPasos() {
    var nav = document.getElementById("pasos");
    nav.textContent = "";
    PASOS.forEach(function (p) {
      nav.appendChild(h("button", { type: "button", class: "paso", "aria-current": S.paso === p[0] ? "step" : null,
                                    onclick: function () { S.paso = p[0]; pintar(); window.scrollTo(0, 0); } },
                        h("span", { class: "num", text: String(p[0]) }), p[1]));
    });
    nav.appendChild(h("div", { class: "nota-nav",
      text: "Todo se queda en tu navegador: nada se sube a ningún servidor. Descarga tu archivo al terminar." }));
  }

  function bannerProfesor() {
    var autores = (S.entrega.autores || []).map(function (a) {
      return (a.nombre || "Sin nombre") + (a.correo ? " (" + a.correo + ")" : "");
    }).join(", ");
    var curso = [S.entrega.escuela, S.entrega.materia, S.entrega.profesor].filter(Boolean).join(" · ");
    return h("div", { class: "aviso azul", style: "flex-basis:100%" },
      h("strong", { text: "Modo profesor · Entrega de: " }), autores || "sin autores",
      curso ? h("div", { text: curso }) : null,
      h("div", { class: "ayuda", text: "Estos datos solo se ven aquí. La versión final que descargues no los lleva: el autor que aparece es «BMetric»." }));
  }

  // Paso 1 ─────────────────────────────────────────────────────────────────

  function pasoDatos(main) {
    var sp = S.spec;
    var licOtra = sp.license && LICENCIAS.indexOf(sp.license) < 0;
    var selLic = h("select", { "aria-label": "Licencia de uso" },
      h("option", { value: "", text: "Elige una licencia…" }),
      LICENCIAS.map(function (l) { return h("option", { value: l, text: l }); }),
      h("option", { value: "__otra", text: "Otra…" }));
    selLic.value = licOtra ? "__otra" : (sp.license || "");
    selLic.addEventListener("change", function () {
      sp.license = selLic.value === "__otra" ? "" : selLic.value;
      S.licOtra = selLic.value === "__otra";
      cambio(); pintar();
    });

    var datos = h("section", { class: "tarjeta col-principal", "aria-labelledby": "t-datos" },
      h("h1", { id: "t-datos", text: "Datos del cuestionario" }),
      h("div", { class: "fila" },
        campoTexto("Nombre *", sp.name, function (v) { sp.name = v; }, { ejemplo: "Escala de preocupación", estilo: "flex:2 1 260px" }),
        campoTexto("Abreviatura *", sp.short, function (v) { sp.short = v; sp.id = F.specId(v); },
                   { ejemplo: "EP-8", max: 20 })),
      h("div", { class: "campo" }, "Tipo",
        fichas([["cuestionario", "Cuestionario (con puntaje)"], ["registro", "Registro (diario, autorregistro)"]],
               sp.kind || "cuestionario", function (v) { sp.kind = v; if (v !== "registro") delete sp.indicator; }, "Tipo"),
        h("span", { class: "ayuda", text: sp.kind === "registro"
          ? "Un registro se llena varias veces (por ejemplo, un diario de sueño). No necesita rangos."
          : "Un cuestionario se contesta una vez y da un puntaje." })),
      campoTexto("¿Qué mide?", sp.measures, function (v) { sp.measures = v; }, { ejemplo: "Preocupación excesiva" }),
      campoTexto("Instrucciones para el paciente", sp.instructions, function (v) { sp.instructions = v; },
                 { largo: true, ejemplo: "Durante las últimas 2 semanas, ¿con qué frecuencia…?" }),
      h("div", { class: "fila" },
        campoTexto("Fuente (cita)", sp.source, function (v) { sp.source = v; },
                   { ejemplo: "Autor, A. (2024). Título. Revista, 12(3).", estilo: "flex:2 1 260px" }),
        h("label", { class: "campo" }, "Licencia de uso *", selLic)),
      (licOtra || S.licOtra) ? campoTexto("Escribe la licencia", sp.license, function (v) { sp.license = v; },
                                          { ejemplo: "Permiso escrito del autor, 2025" }) : null,
      h("div", { class: "fila" },
        campoTexto("Minutos aproximados", sp.minutes, function (v) {
          var n = numero(v); sp.minutes = n === null ? 1 : Math.round(n);
        }, { tipo: "number", inputmode: "numeric" }),
        campoTexto("Versión", sp.version, function (v) { sp.version = v; },
                   { ayuda: "Súbela si cambias un cuestionario ya entregado." })),
      h("div", { class: "aviso ambar", text: "Solo cuestionarios de uso libre, propios o con permiso: la mayoría de los tests conocidos tienen derechos de autor." }));
    main.appendChild(datos);
    main.appendChild(S.profesor ? tarjetaAutoresProfesor() : tarjetaAutores());
  }

  function tarjetaAutores() {
    var en = S.entrega;
    var tarjeta = h("section", { class: "tarjeta col-lateral", "aria-labelledby": "t-autores" });
    tarjeta.appendChild(h("div", { class: "fila", style: "align-items:center" },
      h("h2", { id: "t-autores", text: "Autores" }), h("div", { class: "espacio" }),
      h("button", { type: "button", class: "btn chico", onclick: function () {
        en.autores.push({ nombre: "", correo: "" }); cambio(); pintar();
      } }, "+ Agregar autor")));
    en.autores.forEach(function (a, i) {
      var correoMal = a.correo && F.entregaProblems({ autores: [{ nombre: "x", correo: a.correo }] }).length > 0;
      var nombre = h("input", { class: "suelto", value: a.nombre, placeholder: "Nombre completo", "aria-label": "Nombre del autor " + (i + 1) });
      var correo = h("input", { class: "suelto", type: "email", value: a.correo, placeholder: "correo@escuela.edu.mx",
                                "aria-label": "Correo del autor " + (i + 1), autocomplete: "email" });
      nombre.addEventListener("input", function () { a.nombre = nombre.value; cambio(); });
      correo.addEventListener("input", function () { a.correo = correo.value.trim(); cambio(); });
      correo.addEventListener("change", pintar);
      tarjeta.appendChild(h("div", { class: "autor" + (correoMal ? " mal" : "") }, nombre, correo,
        en.autores.length > 1 ? h("button", { type: "button", class: "quitar", "aria-label": "Quitar autor " + (i + 1),
                                              onclick: function () { en.autores.splice(i, 1); cambio(); pintar(); } }, "✕") : null,
        correoMal ? h("div", { class: "error-campo", text: "El correo no está completo." }) : null));
    });
    tarjeta.appendChild(h("div", { class: "campo", text: "Para el profesor (opcional)" }));
    [["escuela", "Escuela"], ["materia", "Materia y grupo"], ["profesor", "Profesor(a)"]].forEach(function (c) {
      var inp = h("input", { class: "suelto", value: en[c[0]] || "", placeholder: c[1], "aria-label": c[1] });
      inp.addEventListener("input", function () { en[c[0]] = inp.value; cambio(); });
      tarjeta.appendChild(inp);
    });
    tarjeta.appendChild(h("div", { class: "aviso azul",
      text: "Tu nombre y correo solo los ve tu profesor, aquí en el editor, para evaluar tu trabajo. La versión final que se publica no lleva datos de estudiantes: el autor que aparece es BMetric." }));
    return tarjeta;
  }

  function tarjetaAutoresProfesor() {
    return h("section", { class: "tarjeta col-lateral" },
      h("h2", { text: "Autores de la entrega" }),
      (S.entrega.autores || []).map(function (a) {
        return h("div", { class: "autor" }, h("strong", { text: a.nombre || "Sin nombre" }), h("span", { class: "ayuda", text: a.correo || "" }));
      }),
      h("div", { class: "aviso azul", text: "Solo para tu evaluación. Al descargar la versión final se quitan." }));
  }

  // Paso 2 ─────────────────────────────────────────────────────────────────

  function pasoPreguntas(main) {
    var n = todas().length;
    var col = h("section", { class: "tarjeta col-principal", "aria-labelledby": "t-preg" },
      h("div", { class: "fila", style: "align-items:center" },
        h("h1", { id: "t-preg", text: "Preguntas" }),
        h("span", { class: "ayuda", text: n + (n === 1 ? " pregunta" : " preguntas") + " · arrastra ⠿ para cambiar el orden" }),
        h("div", { class: "espacio" }),
        h("button", { type: "button", class: "btn chico", "aria-expanded": String(S.grupos),
                      onclick: function () { S.grupos = !S.grupos; pintar(); } }, "Grupos de opciones")));
    if (S.grupos) col.appendChild(editorGrupos());
    var numero = 0;
    S.spec.sections.forEach(function (sec, si) {
      col.appendChild(cabeceraSeccion(sec, si));
      var lista = h("div", { class: "lista", "data-sec": String(si) });
      prepararCaida(lista, si);
      (sec.items || []).forEach(function (it, ii) {
        numero += 1;
        lista.appendChild(tarjetaPregunta(it, si, ii, numero));
      });
      col.appendChild(lista);
      col.appendChild(h("div", { class: "fila" },
        h("button", { type: "button", class: "btn chico punteado", onclick: function () { agregarPregunta(si); } }, "+ Agregar pregunta")));
    });
    col.appendChild(h("div", { class: "fila", style: "margin-top:6px" },
      h("button", { type: "button", class: "btn chico", onclick: agregarSeccion }, "+ Sección")));
    main.appendChild(col);
    main.appendChild(h("section", { class: "col-lateral", id: "lateral", "aria-label": "Vista del paciente" }));
  }

  function cabeceraSeccion(sec, si) {
    var titulo = h("input", { class: "suelto", value: sec.title || "", placeholder: "Título de la sección (opcional)",
                              "aria-label": "Título de la sección " + (si + 1), style: "flex:1 1 220px" });
    titulo.addEventListener("input", function () { sec.title = titulo.value; cambio(); });
    var instr = h("input", { class: "suelto", value: sec.instructions || "", placeholder: "Indicación de la sección (opcional)",
                             "aria-label": "Indicación de la sección " + (si + 1), style: "flex:2 1 260px" });
    instr.addEventListener("input", function () {
      if (instr.value) sec.instructions = instr.value; else delete sec.instructions;
      cambio();
    });
    var varias = S.spec.sections.length > 1;
    return h("div", { class: "seccion-cab" },
      h("span", { class: "seccion-etq", text: "SECCIÓN " + (si + 1) }), titulo, instr,
      varias && si > 0 ? h("button", { type: "button", class: "btn chico", "aria-label": "Subir sección " + (si + 1),
                                       onclick: function () { moverSeccion(si, -1); } }, "↑") : null,
      varias && si < S.spec.sections.length - 1 ? h("button", { type: "button", class: "btn chico", "aria-label": "Bajar sección " + (si + 1),
                                                                onclick: function () { moverSeccion(si, 1); } }, "↓") : null,
      varias ? h("button", { type: "button", class: "btn chico peligro", onclick: function () { quitarSeccion(si); } }, "Quitar sección") : null);
  }

  function marcas(it) {
    var m = [];
    if (it.reverse) m.push(h("span", { class: "chip naranja", text: "invertida" }));
    if (it.alert) m.push(h("span", { class: "chip rojo", text: "alerta" }));
    if (it.show_if) m.push(h("span", { class: "chip azul", text: "condicional" }));
    if (it.required === false && it.type !== "info") m.push(h("span", { class: "chip", text: "opcional" }));
    if (S.spec.indicator === it.id) m.push(h("span", { class: "chip azul", text: "indicador" }));
    m.push(h("span", { class: "chip", text: NOMBRE_TIPO[it.type] || it.type }));
    return m;
  }

  function tarjetaPregunta(it, si, ii, n) {
    var abierta = S.abierta === it.id;
    var tarjeta = h("div", { class: "preg" + (abierta ? " abierta" : ""), id: "preg-" + it.id, "data-id": it.id });
    var asa = h("button", { type: "button", class: "agarre", "aria-label": "Arrastrar la pregunta " + n + " (o usa Subir y Bajar)" }, agarre());
    asa.addEventListener("pointerdown", function () { tarjeta.draggable = true; });
    tarjeta.addEventListener("dragstart", function (e) {
      S.arrastre = { si: si, ii: ii };
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", it.id);
      setTimeout(function () { tarjeta.classList.add("arrastrando"); }, 0);
    });
    tarjeta.addEventListener("dragend", function () {
      tarjeta.draggable = false;
      tarjeta.classList.remove("arrastrando");
      S.arrastre = null;
      quitarLineas();
    });
    var textoCorto = (it.text || "").split("\n")[0];
    var fila = h("div", { class: "preg-fila" }, asa,
      h("span", { class: "preg-num", text: String(n) }),
      h("button", { type: "button", class: "preg-texto" + (textoCorto ? "" : " vacio"),
                    style: "border:0;background:none;text-align:left;cursor:pointer;padding:4px 0",
                    "aria-expanded": String(abierta),
                    onclick: function () { S.abierta = abierta ? null : it.id; S.vista.id = it.id; S.menuTipo = false; pintar(); } },
        textoCorto || "Escribe la pregunta…"),
      marcas(it));
    tarjeta.appendChild(fila);
    if (abierta) tarjeta.appendChild(editorPregunta(it, si, ii));
    return tarjeta;
  }

  // Arrastrar y soltar entre preguntas y entre secciones
  function quitarLineas() {
    Array.prototype.forEach.call(document.querySelectorAll(".linea-caida"), function (l) { l.remove(); });
  }
  function posicionDeCaida(lista, y) {
    var tarjetas = Array.prototype.filter.call(lista.children, function (c) { return c.classList.contains("preg"); });
    for (var i = 0; i < tarjetas.length; i++) {
      var r = tarjetas[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return { indice: i, antesDe: tarjetas[i] };
    }
    return { indice: tarjetas.length, antesDe: null };
  }
  function prepararCaida(lista, si) {
    lista.addEventListener("dragover", function (e) {
      if (!S.arrastre) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      var pos = posicionDeCaida(lista, e.clientY);
      quitarLineas();
      var linea = h("div", { class: "linea-caida", "aria-hidden": "true" });
      if (pos.antesDe) lista.insertBefore(linea, pos.antesDe); else lista.appendChild(linea);
    });
    lista.addEventListener("drop", function (e) {
      if (!S.arrastre) return;
      e.preventDefault();
      var pos = posicionDeCaida(lista, e.clientY);
      moverPregunta(S.arrastre.si, S.arrastre.ii, si, pos.indice);
      S.arrastre = null;
    });
  }

  function moverPregunta(siOrigen, iiOrigen, siDestino, iiDestino) {
    var origen = S.spec.sections[siOrigen].items;
    var it = origen.splice(iiOrigen, 1)[0];
    if (siOrigen === siDestino && iiDestino > iiOrigen) iiDestino -= 1;
    S.spec.sections[siDestino].items.splice(iiDestino, 0, it);
    limpiarSeccionesVacias();
    cambio(); pintar();
    estado("Pregunta movida al lugar " + (idsPreguntas().indexOf(it.id) + 1) + ".");
  }

  function limpiarSeccionesVacias() {
    if (S.spec.sections.length > 1) {
      S.spec.sections = S.spec.sections.filter(function (s) { return (s.items || []).length > 0; });
    }
  }

  function moverSeccion(si, delta) {
    var secs = S.spec.sections, otra = si + delta;
    var tmp = secs[si]; secs[si] = secs[otra]; secs[otra] = tmp;
    cambio(); pintar();
  }

  function quitarSeccion(si) {
    var sec = S.spec.sections[si];
    if ((sec.items || []).length && !window.confirm("¿Quitar la sección " + (si + 1) + " y sus " + sec.items.length + " preguntas?")) return;
    S.spec.sections.splice(si, 1);
    cambio(); pintar();
  }

  function agregarSeccion() {
    var usados = S.spec.sections.map(function (s) { return s.id; });
    var nueva = { id: siguienteId("s", usados), title: "", items: [] };
    S.spec.sections.push(nueva);
    agregarPregunta(S.spec.sections.length - 1);
  }

  function agregarPregunta(si, tipo) {
    var it = { id: siguienteId("p", idsPreguntas()), type: "single", text: "" };
    var lista = S.spec.sections[si].items;
    var anterior = lista[lista.length - 1];
    // Hereda el tipo y las opciones de la pregunta anterior (lo usual en un test)
    if (tipo) aplicarTipo(it, tipo);
    else if (anterior && anterior.type !== "info") {
      aplicarTipo(it, anterior.type);
      ["options", "multi_score", "min", "max", "step", "labels"].forEach(function (k) {
        if (anterior[k] !== undefined) it[k] = JSON.parse(JSON.stringify(anterior[k]));
      });
    } else aplicarTipo(it, "single");
    lista.push(it);
    S.abierta = it.id; S.vista.id = it.id; S.irA = "preg-" + it.id;
    cambio(); pintar();
  }

  function aplicarTipo(it, tipo) {
    ["options", "multi_score", "min", "max", "step", "labels", "integer", "max_length", "future"].forEach(function (k) { delete it[k]; });
    if (F.REVERSIBLE.indexOf(tipo) < 0) delete it.reverse;
    if (F.SCORABLE.indexOf(tipo) < 0) { delete it.score; delete it.alert; if (S.spec.indicator === it.id) delete S.spec.indicator; }
    if (tipo === "info") delete it.required;
    it.type = tipo;
    if (tipo === "single" || tipo === "multi") {
      var nombres = Object.keys(grupos());
      it.options = nombres.length ? nombres[0] : [{ value: 0, label: "" }, { value: 1, label: "" }];
    }
    if (tipo === "slider") { it.min = 0; it.max = 10; it.step = 1; it.labels = { min: "Nada", max: "Muchísimo" }; }
  }

  function editorPregunta(it, si, ii) {
    var caja = h("div", { class: "preg-editor" });
    var selTipo = h("select", { "aria-label": "Tipo de pregunta" },
      TIPOS.map(function (t) { return h("option", { value: t[0], text: t[1] + " — " + t[2] }); }));
    selTipo.value = it.type;
    selTipo.addEventListener("change", function () { aplicarTipo(it, selTipo.value); cambio(); pintar(); });
    caja.appendChild(h("label", { class: "campo" }, "Tipo de pregunta", selTipo));
    caja.appendChild(campoTexto(it.type === "info" ? "Texto para leer *" : "Texto de la pregunta *", it.text,
      function (v) { it.text = v; var t = document.querySelector('[data-id="' + it.id + '"] .preg-texto'); if (t) { t.textContent = v.split("\n")[0] || "Escribe la pregunta…"; t.classList.toggle("vacio", !v); } },
      { largo: true, renglones: it.type === "info" ? 4 : 2 }));

    var t = it.type;
    if (t === "single" || t === "multi") caja.appendChild(editorOpciones(it));
    if (t === "multi") {
      caja.appendChild(h("div", { class: "campo" }, "Cómo suma",
        fichas([["sum", "Suma los valores marcados"], ["count", "Cuenta cuántas marcó"]], it.multi_score || "sum",
               function (v) { if (v === "sum") delete it.multi_score; else it.multi_score = v; }, "Cómo suma"),
        h("span", { class: "ayuda", text: "Marcar ninguna también es una respuesta («ninguna aplica»)." })));
    }
    if (t === "yesno") caja.appendChild(editorSiNo(it));
    if (t === "slider") caja.appendChild(editorBarra(it));
    if (t === "number") caja.appendChild(editorNumero(it));
    if (t === "text" || t === "longtext") {
      caja.appendChild(campoTexto("Máximo de letras", it.max_length || (t === "text" ? 500 : 5000), function (v) {
        var n = numero(v); if (n === null) delete it.max_length; else it.max_length = Math.round(n);
      }, { tipo: "number", inputmode: "numeric" }));
    }
    if (t === "date") {
      caja.appendChild(interruptor("Permitir fechas futuras", !!it.future, function (v) { if (v) it.future = true; else delete it.future; },
        "Por omisión la fecha llega hasta hoy (por ejemplo, «¿cuándo empezó?»)."));
    }

    var opciones = h("div", { class: "fila", style: "gap:18px" });
    if (t !== "info") {
      opciones.appendChild(interruptor("Obligatoria", it.required !== false, function (v) { if (v) delete it.required; else it.required = false; }));
    }
    if (F.SCORABLE.indexOf(t) >= 0) {
      opciones.appendChild(interruptor("Cuenta en el puntaje", it.score !== false, function (v) { if (v) delete it.score; else it.score = false; },
        "Apágalo en preguntas de contexto."));
    }
    if (F.REVERSIBLE.indexOf(t) >= 0) {
      opciones.appendChild(interruptor("Invertida", !!it.reverse, function (v) { if (v) it.reverse = true; else delete it.reverse; },
        "Se califica al revés (mínimo + máximo − respuesta)."));
    }
    if (S.spec.kind === "registro" && (t === "slider" || t === "number")) {
      opciones.appendChild(interruptor("Indicador del registro", S.spec.indicator === it.id,
        function (v) { if (v) S.spec.indicator = it.id; else delete S.spec.indicator; },
        "Se grafica a lo largo del tiempo en el expediente."));
    }
    if (opciones.children.length) caja.appendChild(opciones);
    caja.appendChild(editorMostrarSi(it));
    if (F.SCORABLE.indexOf(t) >= 0) caja.appendChild(editorAlertas(it));

    var lista = S.spec.sections[si].items;
    caja.appendChild(h("div", { class: "fila" },
      h("button", { type: "button", class: "btn chico", disabled: si === 0 && ii === 0,
                    onclick: function () { subirBajar(si, ii, -1); } }, "↑ Subir"),
      h("button", { type: "button", class: "btn chico", disabled: si === S.spec.sections.length - 1 && ii === lista.length - 1,
                    onclick: function () { subirBajar(si, ii, 1); } }, "↓ Bajar"),
      h("button", { type: "button", class: "btn chico", onclick: function () { duplicar(si, ii); } }, "Duplicar"),
      h("div", { class: "espacio" }),
      h("button", { type: "button", class: "btn chico peligro", onclick: function () { quitarPregunta(si, ii); } }, "Eliminar")));
    return caja;
  }

  // ── Condiciones («Mostrar solo si…») y alertas, con menús ───────────────

  // Una condición o una lista de condiciones (forms.py acepta las dos formas)
  function comoLista(valor) { return valor === undefined || valor === null ? [] : (Array.isArray(valor) ? valor : [valor]); }
  function guardarLista(it, clave, lista) {
    if (!lista.length) delete it[clave];
    else it[clave] = lista.length === 1 ? lista[0] : lista;
  }
  function itemsResueltos() {
    var por = {};
    try { F.items(S.spec).forEach(function (x) { por[x.id] = x; }); } catch (e) { /* definición a medias */ }
    return por;
  }
  function etiquetaOpcion(item, valor) {
    var o = (item.options || []).filter(function (x) { return x.value === valor; })[0];
    return o ? valor + " = " + (o.label || "(sin texto)") : String(valor);
  }

  var OPS_NUM = [["eq", "es igual a"], ["ne", "es distinta de"], ["gt", "es mayor que"], ["gte", "es mayor o igual a"],
                 ["lt", "es menor que"], ["lte", "es menor o igual a"]];
  // Qué se puede preguntar de cada tipo (en «Mostrar solo si…»)
  function opsPara(tipo) {
    if (tipo === "single" || tipo === "yesno") return [["eq", "es"], ["ne", "no es"], ["in", "es alguna de"], ["answered", "fue contestada"]];
    if (tipo === "multi") return [["includes", "incluye"], ["answered", "fue contestada"]];
    if (tipo === "slider" || tipo === "number") return OPS_NUM.concat([["answered", "fue contestada"]]);
    return [["answered", "fue contestada"], ["eq", "es exactamente"]];
  }
  // Para las alertas la respuesta ya es un número (en «varias», la suma o el conteo)
  function opsAlerta(tipo) {
    if (tipo === "single" || tipo === "yesno") return [["eq", "es"], ["in", "es alguna de"], ["gte", "vale"], ["ne", "no es"]];
    return OPS_NUM;
  }

  // El control del valor según la pregunta y la operación
  function controlValor(item, cond, alCambiar) {
    var op = cond.op;
    if (op === "answered") return null;
    var conOpciones = item && (item.type === "single" || item.type === "yesno" || item.type === "multi") &&
                      !(op === "gt" || op === "gte" || op === "lt" || op === "lte") && !(item.type === "multi" && op !== "includes");
    if (conOpciones && op === "in") {
      var elegidos = Array.isArray(cond.value) ? cond.value : [];
      return h("div", { class: "fichas", role: "group", "aria-label": "Valores" }, (item.options || []).map(function (o) {
        var si = elegidos.indexOf(o.value) >= 0;
        return h("button", { type: "button", class: "ficha", "aria-pressed": String(si), onclick: function () {
          var nueva = elegidos.filter(function (v) { return v !== o.value; });
          if (!si) nueva.push(o.value);
          nueva.sort(function (x, y) { return x - y; });
          alCambiar(nueva); cambio(); pintar();
        } }, etiquetaOpcion(item, o.value));
      }));
    }
    if (conOpciones) {
      var sel = h("select", { class: "suelto", "aria-label": "Valor" }, (item.options || []).map(function (o) {
        return h("option", { value: String(o.value), text: etiquetaOpcion(item, o.value) });
      }));
      sel.value = String(cond.value);
      sel.addEventListener("change", function () { alCambiar(numero(sel.value)); cambio(); });
      return sel;
    }
    var numerico = !item || F.SCORABLE.indexOf(item.type) >= 0;
    var caja = h("input", { class: "suelto", value: cond.value === undefined || cond.value === null ? "" : cond.value,
                            inputmode: numerico ? "decimal" : null, placeholder: numerico ? "número" : "texto",
                            "aria-label": "Valor", style: "width:110px" });
    caja.addEventListener("input", function () {
      var n = numero(caja.value);
      alCambiar(numerico ? n : caja.value);
      cambio();
    });
    return caja;
  }

  function valorInicial(item, op) {
    if (op === "answered") return undefined;
    var opciones = item && item.options;
    if (op === "in") return opciones && opciones.length ? [opciones[opciones.length - 1].value] : [];
    if (opciones && opciones.length && op !== "gt" && op !== "gte" && op !== "lt" && op !== "lte") {
      return opciones[opciones.length - 1].value;
    }
    if (item && (item.type === "slider" || item.type === "number")) return item.max !== undefined ? item.max : 1;
    return item && F.SCORABLE.indexOf(item.type) < 0 ? "" : 1;
  }

  function editorMostrarSi(it) {
    var por = itemsResueltos();
    var anteriores = [];
    var lista = todas();
    for (var i = 0; i < lista.length && lista[i].item.id !== it.id; i++) {
      if (lista[i].item.type !== "info") anteriores.push({ item: lista[i].item, n: i + 1 });
    }
    var conds = comoLista(it.show_if);
    var caja = h("div", { class: "grupo", id: "cond-" + it.id },
      h("strong", { text: "Mostrar solo si…" }));
    if (!anteriores.length) {
      caja.appendChild(h("div", { class: "ayuda", text: "La primera pregunta siempre se muestra: solo se puede depender de preguntas anteriores." }));
      return caja;
    }
    if (!conds.length) caja.appendChild(h("div", { class: "ayuda", text: "Siempre se muestra." }));
    conds.forEach(function (c, k) {
      var ref = por[c.item] || null;
      var selPreg = h("select", { class: "suelto", "aria-label": "Pregunta de la condición " + (k + 1), style: "flex:1 1 200px" },
        anteriores.map(function (a) {
          return h("option", { value: a.item.id, text: a.n + ". " + ((a.item.text || "(sin texto)").split("\n")[0]).slice(0, 60) });
        }));
      if (!ref) selPreg.appendChild(h("option", { value: c.item || "", text: "«" + (c.item || "?") + "» (ya no es anterior)" }));
      selPreg.value = c.item || "";
      selPreg.addEventListener("change", function () {
        var nuevo = por[selPreg.value];
        var op = opsPara(nuevo.type)[0][0];
        conds[k] = { item: nuevo.id, op: op };
        var v = valorInicial(nuevo, op);
        if (v !== undefined) conds[k].value = v;
        guardarLista(it, "show_if", conds); cambio(); pintar();
      });
      var ops = opsPara(ref ? ref.type : "single");
      var selOp = h("select", { class: "suelto", "aria-label": "Condición " + (k + 1) },
        ops.map(function (o) { return h("option", { value: o[0], text: o[1] }); }));
      if (!ops.some(function (o) { return o[0] === c.op; })) selOp.appendChild(h("option", { value: c.op, text: c.op }));
      selOp.value = c.op;
      selOp.addEventListener("change", function () {
        var nueva = { item: c.item, op: selOp.value };
        var v = valorInicial(ref, selOp.value);
        if (v !== undefined) nueva.value = v;
        conds[k] = nueva;
        guardarLista(it, "show_if", conds); cambio(); pintar();
      });
      caja.appendChild(h("div", { class: "fila", style: "align-items:center" },
        k > 0 ? h("span", { class: "ayuda", text: "y" }) : null,
        selPreg, selOp,
        controlValor(ref, c, function (v) { c.value = v; guardarLista(it, "show_if", conds); }),
        h("button", { type: "button", class: "quitar", "aria-label": "Quitar la condición " + (k + 1),
                      onclick: function () { conds.splice(k, 1); guardarLista(it, "show_if", conds); cambio(); pintar(); } }, "✕")));
    });
    caja.appendChild(h("div", { class: "fila", style: "align-items:center" },
      h("button", { type: "button", class: "btn chico", onclick: function () {
        var ultima = anteriores[anteriores.length - 1].item;
        var ref = por[ultima.id] || ultima;
        var op = opsPara(ref.type)[0][0];
        var nueva = { item: ultima.id, op: op };
        var v = valorInicial(ref, op);
        if (v !== undefined) nueva.value = v;
        conds.push(nueva);
        guardarLista(it, "show_if", conds); cambio(); pintar();
      } }, conds.length ? "+ Otra condición" : "+ Agregar condición"),
      h("span", { class: "ayuda", text: conds.length > 1 ? "Deben cumplirse todas. Si queda oculta, no cuenta en el puntaje."
                                                         : "Solo de preguntas anteriores. Si queda oculta, no cuenta en el puntaje." })));
    return caja;
  }

  function editorAlertas(it) {
    var por = itemsResueltos();
    var ref = por[it.id] || it;
    var alertas = comoLista(it.alert);
    var caja = h("div", { class: "grupo", id: "alerta-" + it.id }, h("strong", { text: "Alerta para el terapeuta" }));
    if (!alertas.length) caja.appendChild(h("div", { class: "ayuda", text: "Sin alerta. Úsala en preguntas de riesgo (por ejemplo, ideas de hacerse daño)." }));
    alertas.forEach(function (a, k) {
      var ops = opsAlerta(it.type);
      var selOp = h("select", { class: "suelto", "aria-label": "Alerta " + (k + 1) },
        ops.map(function (o) { return h("option", { value: o[0], text: o[1] }); }));
      if (!ops.some(function (o) { return o[0] === a.op; })) selOp.appendChild(h("option", { value: a.op, text: a.op }));
      selOp.value = a.op;
      selOp.addEventListener("change", function () {
        var v = valorInicial(it.type === "multi" ? null : ref, selOp.value);
        alertas[k] = { op: selOp.value, value: v === undefined ? 1 : v, text: a.text };
        guardarLista(it, "alert", alertas); cambio(); pintar();
      });
      var texto = h("input", { class: "suelto", value: a.text || "", placeholder: "Lo que verá el terapeuta", maxlength: 300,
                               "aria-label": "Texto de la alerta " + (k + 1), style: "flex:1 1 220px" });
      texto.addEventListener("input", function () { a.text = texto.value; cambio(); });
      var etiquetaOp = a.op === "gte" && (it.type === "single" || it.type === "yesno") ? "o más" : null;
      caja.appendChild(h("div", { class: "fila", style: "align-items:center" },
        h("span", { class: "ayuda", text: k ? "o si la respuesta" : "Avisar si la respuesta" }), selOp,
        controlValor(it.type === "multi" ? null : ref, a, function (v) { a.value = v; guardarLista(it, "alert", alertas); }),
        etiquetaOp ? h("span", { class: "ayuda", text: etiquetaOp }) : null,
        texto,
        h("button", { type: "button", class: "quitar", "aria-label": "Quitar la alerta " + (k + 1),
                      onclick: function () { alertas.splice(k, 1); guardarLista(it, "alert", alertas); cambio(); pintar(); } }, "✕")));
    });
    caja.appendChild(h("div", { class: "fila", style: "align-items:center" },
      h("button", { type: "button", class: "btn chico", onclick: function () {
        var op = opsAlerta(it.type)[0][0];
        var v = valorInicial(it.type === "multi" ? null : ref, op);
        alertas.push({ op: op, value: v === undefined ? 1 : v, text: "" });
        guardarLista(it, "alert", alertas); cambio(); pintar();
      } }, alertas.length ? "+ Otra alerta" : "+ Agregar alerta"),
      h("span", { class: "ayuda", text: "El paciente nunca ve la alerta; aparece en el resultado que ve el terapeuta." })));
    return caja;
  }

  function subirBajar(si, ii, delta) {
    var lista = S.spec.sections[si].items;
    var destino = ii + delta;
    if (destino < 0 && si > 0) { moverPregunta(si, ii, si - 1, S.spec.sections[si - 1].items.length); return; }
    if (destino >= lista.length && si < S.spec.sections.length - 1) { moverPregunta(si, ii, si + 1, 0); return; }
    moverPregunta(si, ii, si, delta > 0 ? ii + 2 : ii - 1);
  }

  function duplicar(si, ii) {
    var copia = JSON.parse(JSON.stringify(S.spec.sections[si].items[ii]));
    copia.id = siguienteId("p", idsPreguntas());
    delete copia.show_if; delete copia.alert;
    S.spec.sections[si].items.splice(ii + 1, 0, copia);
    S.abierta = copia.id; S.irA = "preg-" + copia.id;
    cambio(); pintar();
  }

  function quitarPregunta(si, ii) {
    var it = S.spec.sections[si].items[ii];
    var usan = todas().filter(function (x) {
      return [].concat(x.item.show_if || []).some(function (c) { return c && c.item === it.id; });
    }).length;
    var aviso = "¿Eliminar esta pregunta?" + (usan ? " Otras " + usan + " dependen de ella (condiciones)." : "");
    if ((it.text || usan) && !window.confirm(aviso)) return;
    S.spec.sections[si].items.splice(ii, 1);
    if (S.spec.indicator === it.id) delete S.spec.indicator;
    delete S.vista.answers[it.id];
    limpiarSeccionesVacias();
    if (!todas().length) S.spec.sections[0].items.push({ id: siguienteId("p", []), type: "single", text: "", options: Object.keys(grupos())[0] || [{ value: 0, label: "" }, { value: 1, label: "" }] });
    cambio(); pintar();
  }

  // Opciones: un grupo compartido o propias de la pregunta
  function editorOpciones(it) {
    var caja = h("div", { class: "campo" }, "Opciones");
    var nombres = Object.keys(grupos());
    var sel = h("select", { class: "suelto", "aria-label": "Opciones de la pregunta" },
      nombres.map(function (n) { return h("option", { value: "g:" + n, text: "Grupo «" + n + "» (" + (grupos()[n] || []).length + " opciones)" }); }),
      h("option", { value: "propias", text: "Opciones propias de esta pregunta" }));
    sel.value = typeof it.options === "string" ? "g:" + it.options : "propias";
    sel.addEventListener("change", function () {
      if (sel.value === "propias") {
        var base = typeof it.options === "string" ? grupos()[it.options] : null;
        it.options = base ? JSON.parse(JSON.stringify(base)) : [{ value: 0, label: "" }, { value: 1, label: "" }];
      } else it.options = sel.value.slice(2);
      cambio(); pintar();
    });
    caja.appendChild(sel);
    if (typeof it.options === "string") {
      var g = grupos()[it.options] || [];
      caja.appendChild(h("span", { class: "ayuda", text: g.map(function (o) { return o.value + " = " + o.label; }).join(" · ") +
        "  (se cambian en «Grupos de opciones»)" }));
    } else {
      caja.appendChild(listaOpciones(it.options, function (nueva) { it.options = nueva; }));
    }
    return caja;
  }

  function listaOpciones(opciones, alReemplazar) {
    var caja = h("div", { class: "opciones" });
    opciones.forEach(function (o, i) {
      var valor = h("input", { class: "suelto valor", value: o.value, inputmode: "decimal", "aria-label": "Valor de la opción " + (i + 1) });
      var etq = h("input", { class: "suelto etq", value: o.label, placeholder: "Texto de la opción", "aria-label": "Texto de la opción " + (i + 1) });
      valor.addEventListener("input", function () { var n = numero(valor.value); o.value = n === null ? valor.value : n; cambio(); });
      etq.addEventListener("input", function () { o.label = etq.value; cambio(); });
      caja.appendChild(h("div", { class: "opcion" }, valor, etq,
        h("button", { type: "button", class: "quitar", "aria-label": "Quitar la opción " + (i + 1), disabled: opciones.length <= 2,
                      onclick: function () { opciones.splice(i, 1); alReemplazar(opciones); cambio(); pintar(); } }, "✕")));
    });
    caja.appendChild(h("div", null, h("button", { type: "button", class: "btn chico", onclick: function () {
      var maximo = opciones.reduce(function (m, o) { return typeof o.value === "number" && o.value > m ? o.value : m; }, -1);
      opciones.push({ value: maximo + 1, label: "" }); alReemplazar(opciones); cambio(); pintar();
    } }, "+ Opción")));
    return caja;
  }

  function editorGrupos() {
    var caja = h("div", { class: "tarjeta", style: "background:#F8FAFC;padding:14px" },
      h("h2", { text: "Grupos de opciones" }),
      h("div", { class: "ayuda", text: "Un grupo sirve para varias preguntas con las mismas respuestas (por ejemplo, Nunca · A veces · Siempre). Si lo cambias, cambia en todas." }));
    Object.keys(grupos()).forEach(function (nombre) {
      var opciones = grupos()[nombre];
      var nom = h("input", { class: "suelto", value: nombre, "aria-label": "Nombre del grupo", style: "flex:1" });
      nom.addEventListener("change", function () { renombrarGrupo(nombre, nom.value.trim()); });
      var usos = usosDelGrupo(nombre);
      caja.appendChild(h("div", { class: "grupo" },
        h("div", { class: "fila", style: "align-items:center" }, nom,
          h("span", { class: "ayuda", text: usos + (usos === 1 ? " pregunta" : " preguntas") }),
          h("button", { type: "button", class: "btn chico peligro", onclick: function () { quitarGrupo(nombre); } }, "Quitar")),
        listaOpciones(opciones, function (nueva) { grupos()[nombre] = nueva; })));
    });
    caja.appendChild(h("div", null, h("button", { type: "button", class: "btn chico", onclick: function () {
      var nombre = "Opciones " + (Object.keys(grupos()).length + 1);
      grupos()[nombre] = [{ value: 0, label: "" }, { value: 1, label: "" }];
      cambio(); pintar();
    } }, "+ Grupo")));
    return caja;
  }

  function renombrarGrupo(viejo, nuevo) {
    if (!nuevo || nuevo === viejo) { pintar(); return; }
    if (grupos()[nuevo]) { window.alert("Ya hay un grupo con ese nombre."); pintar(); return; }
    var nuevos = {};
    Object.keys(grupos()).forEach(function (k) { nuevos[k === viejo ? nuevo : k] = grupos()[k]; });
    S.spec.option_sets = nuevos;
    todas().forEach(function (x) { if (x.item.options === viejo) x.item.options = nuevo; });
    cambio(); pintar();
  }

  function quitarGrupo(nombre) {
    var usos = usosDelGrupo(nombre);
    if (usos && !window.confirm("Lo usan " + usos + " preguntas: se quedarán con una copia de sus opciones. ¿Quitar el grupo?")) return;
    var opciones = grupos()[nombre];
    todas().forEach(function (x) { if (x.item.options === nombre) x.item.options = JSON.parse(JSON.stringify(opciones)); });
    delete grupos()[nombre];
    cambio(); pintar();
  }

  function editorSiNo(it) {
    var actual = F.items({ option_sets: {}, sections: [{ id: "s", items: [it] }] })[0].options;
    var esVF = actual[0].label === "Verdadero";
    return h("div", { class: "campo" }, "Botones",
      fichas([["sino", "Sí / No"], ["vf", "Verdadero / Falso"]], esVF ? "vf" : "sino", function (v) {
        if (v === "vf") it.options = [{ value: 1, label: "Verdadero" }, { value: 0, label: "Falso" }];
        else delete it.options;
      }, "Botones"),
      h("span", { class: "ayuda", text: "La primera opción vale 1 y la segunda 0." }));
  }

  function editorBarra(it) {
    it.labels = it.labels || {};
    var fila1 = h("div", { class: "fila" },
      campoTexto("Mínimo", it.min === undefined ? 0 : it.min, function (v) { var n = numero(v); if (n !== null) it.min = n; }, { tipo: "number" }),
      campoTexto("Máximo", it.max === undefined ? 100 : it.max, function (v) { var n = numero(v); if (n !== null) it.max = n; }, { tipo: "number" }),
      campoTexto("Paso", it.step === undefined ? 1 : it.step, function (v) { var n = numero(v); if (n !== null) it.step = n; }, { tipo: "number" }));
    var fila2 = h("div", { class: "fila" });
    [["min", "Etiqueta del mínimo", "Nada"], ["mid", "Etiqueta del centro (opcional)", ""], ["max", "Etiqueta del máximo", "Muchísimo"]].forEach(function (c) {
      fila2.appendChild(campoTexto(c[1], it.labels[c[0]] || "", function (v) {
        if (v) it.labels[c[0]] = v; else delete it.labels[c[0]];
      }, { ejemplo: c[2] }));
    });
    return h("div", { style: "display:flex;flex-direction:column;gap:10px" }, fila1, fila2);
  }

  function editorNumero(it) {
    return h("div", { style: "display:flex;flex-direction:column;gap:10px" },
      h("div", { class: "fila" },
        campoTexto("Mínimo (opcional)", it.min, function (v) { var n = numero(v); if (n === null) delete it.min; else it.min = n; }, { tipo: "number" }),
        campoTexto("Máximo (opcional)", it.max, function (v) { var n = numero(v); if (n === null) delete it.max; else it.max = n; }, { tipo: "number" })),
      interruptor("Solo números enteros", !!it.integer, function (v) { if (v) it.integer = true; else delete it.integer; }));
  }

  // Vista del paciente (columna derecha del paso 2) ───────────────────────

  function pintarLateral() {
    var lateral = document.getElementById("lateral");
    if (!lateral) return;
    lateral.textContent = "";
    var items;
    try { items = F.items(S.spec); } catch (e) { items = []; }
    var visibles = F.visibleIds(S.spec, S.vista.answers, items);
    var mostrables = items.filter(function (i) { return visibles.has(i.id); });
    var pos = Math.max(0, mostrables.map(function (i) { return i.id; }).indexOf(S.vista.id));
    var it = mostrables[pos];
    var cuenta = mostrables.filter(function (i) { return i.type !== "info"; }).length;
    var numero = mostrables.slice(0, pos + 1).filter(function (i) { return i.type !== "info"; }).length;

    lateral.appendChild(h("div", { class: "fila", style: "align-items:center" },
      h("span", { class: "ayuda", text: "Así lo verá el paciente" }), h("div", { class: "espacio" }),
      it && it.type !== "info" ? h("span", { class: "chip", text: "Pregunta " + numero + " de " + cuenta }) : null));
    var tarjeta = h("div", { class: "tarjeta vista" });
    if (!it) {
      tarjeta.appendChild(h("div", { class: "ayuda", text: "Aquí aparecerá la pregunta elegida." }));
      lateral.appendChild(tarjeta);
      return;
    }
    tarjeta.appendChild(h("div", { class: "barra-prog" }, h("div", { style: "width:" + Math.round(100 * (pos + 1) / mostrables.length) + "%" })));
    var sec = S.spec.sections.filter(function (s) { return s.id === it.section; })[0];
    var indicacion = (sec && sec.instructions) || S.spec.instructions;
    if (sec && sec.title) tarjeta.appendChild(h("div", { class: "seccion-etq", text: sec.title.toUpperCase() }));
    if (indicacion) tarjeta.appendChild(h("div", { class: "ayuda", text: indicacion }));
    tarjeta.appendChild(h("div", { class: "preg-pac", text: it.text || "(sin texto)" }));
    tarjeta.appendChild(controlPaciente(it));
    tarjeta.appendChild(h("div", { class: "espacio" }));
    tarjeta.appendChild(h("div", { class: "fila" },
      h("button", { type: "button", class: "btn chico", disabled: pos === 0,
                    onclick: function () { S.vista.id = mostrables[pos - 1].id; pintarLateral(); } }, "Anterior"),
      h("div", { class: "espacio" }),
      h("button", { type: "button", class: "btn chico primario", disabled: pos >= mostrables.length - 1,
                    onclick: function () { S.vista.id = mostrables[pos + 1].id; pintarLateral(); } }, "Siguiente")));
    lateral.appendChild(tarjeta);
    lateral.appendChild(resultadoDePrueba());
  }

  function responder(id, valor) {
    if (valor === null || valor === undefined || valor === "") delete S.vista.answers[id];
    else S.vista.answers[id] = valor;
    pintarLateral();
  }

  function controlPaciente(it) {
    var actual = S.vista.answers[it.id];
    var caja = h("div", { style: "display:flex;flex-direction:column;gap:8px" });
    if (it.type === "single" || it.type === "yesno") {
      (it.options || []).forEach(function (o) {
        caja.appendChild(h("button", { type: "button", class: "opcion-pac", "aria-pressed": String(actual === o.value),
                                       onclick: function () { responder(it.id, actual === o.value ? null : o.value); } }, o.label || "(sin texto)"));
      });
    } else if (it.type === "multi") {
      var marcadas = Array.isArray(actual) ? actual : [];
      (it.options || []).forEach(function (o) {
        var si = marcadas.indexOf(o.value) >= 0;
        caja.appendChild(h("button", { type: "button", class: "opcion-pac", "aria-pressed": String(si), onclick: function () {
          var nueva = marcadas.filter(function (v) { return v !== o.value; });
          if (!si) nueva.push(o.value);
          responder(it.id, nueva);
        } }, (si ? "☑ " : "☐ ") + (o.label || "(sin texto)")));
      });
      caja.appendChild(h("button", { type: "button", class: "opcion-pac", "aria-pressed": String(Array.isArray(actual) && !actual.length),
                                     onclick: function () { responder(it.id, []); } }, "Ninguna aplica"));
    } else if (it.type === "slider") {
      var valor = typeof actual === "number" ? actual : null;
      var barra = h("input", { type: "range", min: it.min, max: it.max, step: it.step, value: valor === null ? it.min : valor,
                               "aria-label": it.text || "Barra", style: "width:100%" });
      barra.addEventListener("input", function () { responder(it.id, Number(barra.value)); });
      var etiquetas = it.labels || {};
      caja.appendChild(h("div", { style: "font-size:28px;font-weight:700;text-align:center", text: valor === null ? "—" : String(valor) }));
      caja.appendChild(barra);
      caja.appendChild(h("div", { class: "fila ayuda", style: "justify-content:space-between" },
        h("span", { text: etiquetas.min || String(it.min) }), h("span", { text: etiquetas.mid || "" }), h("span", { text: etiquetas.max || String(it.max) })));
    } else if (it.type === "number") {
      var num = h("input", { class: "suelto", type: "number", value: actual === undefined ? "" : actual, min: it.min, max: it.max,
                             step: it.integer ? 1 : "any", "aria-label": "Respuesta" });
      num.addEventListener("change", function () { responder(it.id, numero(num.value)); });
      caja.appendChild(num);
    } else if (it.type === "text" || it.type === "longtext") {
      var txt = it.type === "text"
        ? h("input", { class: "suelto", value: actual || "", maxlength: it.max_length, "aria-label": "Respuesta" })
        : h("textarea", { class: "suelto", rows: 4, maxlength: it.max_length, "aria-label": "Respuesta", style: "height:auto;padding:8px 10px" });
      if (it.type === "longtext") txt.value = actual || "";
      txt.addEventListener("change", function () { responder(it.id, txt.value); });
      caja.appendChild(txt);
    } else if (it.type === "date") {
      var hoy = fechaISO(0);
      var fecha = h("input", { class: "suelto", type: "date", value: actual || "", max: it.future ? null : hoy, "aria-label": "Fecha" });
      fecha.addEventListener("change", function () { responder(it.id, fecha.value); });
      caja.appendChild(fecha);
      caja.appendChild(h("div", { class: "fichas" }, [[0, "Hoy"], [1, "Ayer"], [2, "Antier"]].map(function (d) {
        var f = fechaISO(d[0]);
        return h("button", { type: "button", class: "ficha", "aria-pressed": String(actual === f), onclick: function () { responder(it.id, f); } }, d[1]);
      })));
    } else if (it.type === "time") {
      var hora = h("input", { class: "suelto", type: "time", value: actual || "", "aria-label": "Hora" });
      hora.addEventListener("change", function () { responder(it.id, hora.value); });
      caja.appendChild(hora);
    }
    return caja;
  }

  function fechaISO(diasAtras) {
    var d = new Date();
    d.setDate(d.getDate() - diasAtras);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function resultadoDePrueba() {
    var caja = h("div", { class: "tarjeta", style: "padding:14px 16px;gap:8px" });
    var r;
    try { r = F.score(S.spec, S.vista.answers); } catch (e) { r = null; }
    var escalas = (S.spec.scoring && S.spec.scoring.scales) || [];
    var fila = h("div", { class: "resultado" }, h("span", { class: "ayuda", text: "Respuestas de prueba:" }));
    if (!escalas.length) {
      fila.appendChild(h("span", { text: S.spec.kind === "registro" ? "los registros no llevan puntaje" : "sin escalas todavía (paso 3)" }));
    } else if (r) {
      escalas.forEach(function (e) {
        var s = r.scales[e.id];
        if (!s) return;
        var rango;
        try { rango = F.scaleRange(S.spec, e, F.items(S.spec)); } catch (er) { rango = null; }
        fila.appendChild(h("span", null, (e.label || e.id) + ": ", h("b", { text: s.score === null ? "incompleta" : fmt(s.score) }),
                           s.score !== null && rango ? " de " + fmt(rango[1]) : ""));
        if (s.band) fila.appendChild(h("span", { class: "banda", text: s.band }));
      });
    }
    fila.appendChild(h("div", { class: "espacio" }));
    fila.appendChild(h("button", { type: "button", class: "btn chico", onclick: function () { S.vista.answers = {}; pintarLateral(); } }, "Reiniciar"));
    caja.appendChild(fila);
    if (r && r.alerts.length) {
      caja.appendChild(h("div", { class: "aviso rojo", text: "Alerta para el terapeuta: " + r.alerts.map(function (a) { return a.text; }).join(" · ") }));
    }
    return caja;
  }

  // Paso 3 ─────────────────────────────────────────────────────────────────

  function escalas() {
    S.spec.scoring = S.spec.scoring || {};
    return S.spec.scoring.scales || (S.spec.scoring.scales = []);
  }
  function quitarEscalasVacias() {
    if (S.spec.scoring && S.spec.scoring.scales && !S.spec.scoring.scales.length) delete S.spec.scoring.scales;
  }
  function idEscala(nombre, propia) {
    var base = F.specId(nombre || "escala");
    if (base === "cuestionario") base = "escala";
    base = base.slice(0, 36);
    var usados = escalas().filter(function (e) { return e !== propia; }).map(function (e) { return e.id; });
    var id = base, n = 2;
    while (usados.indexOf(id) >= 0) { id = base + "-" + n; n += 1; }
    return id;
  }
  function preguntasQueCalifican() {
    var por = itemsResueltos();
    return todas().map(function (x, i) { return { item: por[x.item.id] || x.item, n: i + 1 }; })
      .filter(function (x) { return F.SCORABLE.indexOf(x.item.type) >= 0; });
  }
  function mensajesDe(escala) {
    var r;
    try { r = F.validate(S.spec); } catch (e) { return { errores: [], avisos: [] }; }
    var prefijo = "Escala «" + (escala.label || escala.id) + "»";
    function de(lista) { return lista.filter(function (m) { return m.indexOf(prefijo) === 0; }).map(function (m) { return m.slice(prefijo.length + 2); }); }
    return { errores: de(r.errors), avisos: de(r.warnings) };
  }
  function fmt(n) { return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000); }

  function pasoEscalas(main) {
    var lista = escalas();
    var col = h("section", { class: "tarjeta col-principal", "aria-labelledby": "t-esc" });
    col.appendChild(h("div", { class: "fila", style: "align-items:center" },
      h("h1", { id: "t-esc", text: "Escalas" }),
      h("span", { class: "ayuda", text: "Cómo se calcula el puntaje" }), h("div", { class: "espacio" }),
      lista.length ? h("button", { type: "button", class: "btn chico", onclick: function () { agregarEscala(false); } }, "+ Subescala") : null));
    if (!lista.length) {
      col.appendChild(h("div", { class: "ayuda", text: S.spec.kind === "registro"
        ? "Los registros no necesitan escalas: BMetric guarda cada vez que se llenan y grafica el indicador. Puedes agregar una si quieres un puntaje."
        : "Sin escalas, BMetric guarda las respuestas pero no calcula un puntaje. Empieza con el total; luego puedes agregar subescalas." }));
      col.appendChild(h("div", null, h("button", { type: "button", class: "btn chico punteado", onclick: function () { agregarEscala(true); } },
        "+ Escala total")));
      main.appendChild(col);
      main.appendChild(tarjetaPrueba());
      return;
    }
    if (S.escala === undefined || S.escala >= lista.length) S.escala = 0;
    col.appendChild(h("div", { class: "fichas", role: "tablist", "aria-label": "Escalas" }, lista.map(function (e, k) {
      return h("button", { type: "button", class: "ficha", role: "tab", "aria-pressed": String(k === S.escala), "aria-selected": String(k === S.escala),
                           onclick: function () { S.escala = k; pintar(); } },
               (e.label || e.id) + (e.primary ? " · principal" : ""));
    })));
    col.appendChild(editorEscala(lista[S.escala]));
    main.appendChild(col);
    main.appendChild(tarjetaPrueba());
  }

  function agregarEscala(total) {
    var lista = escalas();
    var e = total
      ? { id: idEscala("total"), label: "Total", items: "all", method: "sum", primary: true }
      : { id: "", label: "Subescala " + lista.length, items: [], method: "sum" };
    if (!total) {
      e.id = idEscala(e.label);
      if (!lista.some(function (x) { return x.primary; }) && lista[0]) lista[0].primary = true;
    }
    lista.push(e);
    S.escala = lista.length - 1;
    cambio(); pintar();
  }

  function editorEscala(e) {
    var caja = h("div", { class: "grupo", style: "gap:14px" });
    var nombre = h("input", { value: e.label || "", placeholder: "Total, Preocupación, Tensión…", maxlength: 80 });
    nombre.addEventListener("input", function () { e.label = nombre.value; cambio(); });
    nombre.addEventListener("change", function () {
      var nuevo = idEscala(e.label, e);
      if (nuevo !== e.id) e.id = nuevo;
      cambio(); pintar();
    });
    caja.appendChild(h("div", { class: "fila" },
      h("label", { class: "campo", style: "flex:2 1 220px" }, "Nombre *", nombre),
      h("div", { class: "campo" }, "Cálculo",
        fichas([["sum", "Suma"], ["mean", "Promedio"]], e.method || "sum", function (v) { e.method = v; }, "Cálculo"))));
    caja.appendChild(interruptor("Escala principal", !!e.primary, function (v) {
      escalas().forEach(function (x) { delete x.primary; });
      if (v) e.primary = true;
    }, "El total que BMetric grafica en Progreso. Solo una."));

    // Preguntas que suma
    var califican = preguntasQueCalifican();
    var todasCuentan = e.items === "all" || e.items === undefined;
    var elegidas = Array.isArray(e.items) ? e.items : [];
    var fichasPreg = h("div", { class: "fichas", role: "group", "aria-label": "Preguntas que suma" });
    fichasPreg.appendChild(h("button", { type: "button", class: "ficha", "aria-pressed": String(todasCuentan), onclick: function () {
      e.items = todasCuentan ? califican.filter(function (x) { return x.item.score !== false; }).map(function (x) { return x.item.id; }) : "all";
      cambio(); pintar();
    } }, "Todas las que cuentan"));
    califican.forEach(function (x) {
      var dentro = todasCuentan ? x.item.score !== false : elegidas.indexOf(x.item.id) >= 0;
      fichasPreg.appendChild(h("button", { type: "button", class: "ficha", "aria-pressed": String(dentro),
        title: (x.item.text || "").split("\n")[0], onclick: function () {
          var actual = todasCuentan ? califican.filter(function (y) { return y.item.score !== false; }).map(function (y) { return y.item.id; }) : elegidas.slice();
          var k = actual.indexOf(x.item.id);
          if (k >= 0) actual.splice(k, 1); else actual.push(x.item.id);
          var orden = califican.map(function (y) { return y.item.id; });
          actual.sort(function (a, b) { return orden.indexOf(a) - orden.indexOf(b); });
          e.items = actual;
          cambio(); pintar();
        } }, String(x.n) + (x.item.reverse ? " (invertida)" : "") + (x.item.score === false && todasCuentan ? " · no cuenta" : "")));
    });
    caja.appendChild(h("div", { class: "campo" }, "Preguntas que suma", fichasPreg,
      h("span", { class: "ayuda", text: todasCuentan
        ? "«Todas las que cuentan» incluye las preguntas nuevas que agregues (menos las marcadas «no cuenta en el puntaje»)."
        : "Toca un número para quitarlo o ponerlo." })));

    // Faltantes
    var faltan = h("input", { class: "suelto", type: "number", min: 0, value: e.max_missing || 0, "aria-label": "Respuestas que pueden faltar", style: "width:70px" });
    faltan.addEventListener("input", function () {
      var n = numero(faltan.value);
      if (n === null || n <= 0) delete e.max_missing; else e.max_missing = Math.round(n);
      cambio();
    });
    faltan.addEventListener("change", pintar);
    caja.appendChild(h("div", { class: "fila", style: "align-items:center" },
      h("span", { class: "ayuda", text: "Si faltan respuestas: hasta" }), faltan, h("span", { class: "ayuda", text: "y" }),
      fichas([["prorate", "prorratear"], ["ignore", "ignorar"]], e.missing_rule || "prorate", function (v) {
        if (v === "prorate") delete e.missing_rule; else e.missing_rule = v;
      }, "Si faltan respuestas"),
      h("span", { class: "ayuda", text: "Con más faltantes, la escala queda incompleta." })));

    // Multiplicador y decimales (poco usados)
    caja.appendChild(h("details", null, h("summary", { class: "ayuda", style: "cursor:pointer", text: "Multiplicador y decimales" }),
      h("div", { class: "fila", style: "margin-top:8px" },
        campoTexto("Multiplicador", e.multiplier === undefined ? 1 : e.multiplier, function (v) {
          var n = numero(v); if (n === null || n === 1) delete e.multiplier; else e.multiplier = n;
        }, { inputmode: "decimal", ayuda: "Por ejemplo, ×2 en el DASS-21." }),
        campoTexto("Decimales", e.decimals || 0, function (v) {
          var n = numero(v); if (n === null || n === 0) delete e.decimals; else e.decimals = Math.round(n);
        }, { tipo: "number", inputmode: "numeric", ayuda: "0 a 3 (se redondea la mitad hacia arriba)." }))));

    caja.appendChild(editorRangos(e));

    var cambioRel = h("input", { class: "suelto", value: e.relevant_change === undefined ? "" : e.relevant_change, inputmode: "decimal",
                                 placeholder: "—", "aria-label": "Cambio clínicamente relevante", style: "width:80px" });
    cambioRel.addEventListener("input", function () {
      var n = numero(cambioRel.value); if (n === null) delete e.relevant_change; else e.relevant_change = n;
      cambio();
    });
    caja.appendChild(h("div", { class: "fila", style: "align-items:center" },
      h("span", { class: "ayuda", text: "Cambio clínicamente relevante:" }), cambioRel,
      h("span", { class: "ayuda", text: "puntos (de la fuente; opcional)" })));

    caja.appendChild(editorAlertasEscala(e));

    var m = mensajesDe(e);
    m.errores.forEach(function (t) { caja.appendChild(h("div", { class: "aviso rojo", text: t })); });
    m.avisos.forEach(function (t) { caja.appendChild(h("div", { class: "aviso ambar", text: t })); });

    caja.appendChild(h("div", { class: "fila" }, h("div", { class: "espacio" }),
      h("button", { type: "button", class: "btn chico peligro", onclick: function () {
        if (!window.confirm("¿Quitar la escala «" + (e.label || e.id) + "» con sus rangos?")) return;
        var lista = escalas();
        lista.splice(lista.indexOf(e), 1);
        if (lista.length && !lista.some(function (x) { return x.primary; })) lista[0].primary = true;
        quitarEscalasVacias();
        S.escala = 0;
        cambio(); pintar();
      } }, "Quitar escala")));
    return caja;
  }

  function editorRangos(e) {
    var rango;
    try { rango = F.scaleRange(S.spec, e, F.items(S.spec)); } catch (er) { rango = null; }
    var dec = e.decimals || 0;
    var paso = Math.pow(10, -dec);
    var bandas = e.bands || [];
    var caja = h("div", { class: "campo" },
      h("div", { class: "fila", style: "align-items:center" }, h("strong", { text: "Rangos", style: "color:var(--texto)" }),
        h("span", { class: "ayuda", text: rango ? "Puntaje posible: " + fmt(rango[0]) + " a " + fmt(rango[1]) : "Puntaje posible: depende de las respuestas" })));
    bandas.forEach(function (b, k) {
      function num(clave, etiqueta) {
        var inp = h("input", { class: "suelto", value: b[clave], inputmode: "decimal", "aria-label": etiqueta + " del rango " + (k + 1), style: "width:80px" });
        inp.addEventListener("input", function () { var n = numero(inp.value); b[clave] = n === null ? inp.value : n; cambio(); });
        inp.addEventListener("change", pintar);
        return inp;
      }
      var etq = h("input", { class: "suelto", value: b.label || "", placeholder: "Mínimo, Leve, Moderado…", maxlength: 80,
                             "aria-label": "Nivel del rango " + (k + 1), style: "flex:1 1 160px" });
      etq.addEventListener("input", function () { b.label = etq.value; cambio(); });
      etq.addEventListener("change", pintar);
      caja.appendChild(h("div", { class: "fila", style: "align-items:center" }, num("low", "Desde"), h("span", { class: "ayuda", text: "a" }),
        num("high", "Hasta"), etq,
        h("button", { type: "button", class: "quitar", "aria-label": "Quitar el rango " + (k + 1), onclick: function () {
          bandas.splice(k, 1); if (!bandas.length) delete e.bands; cambio(); pintar();
        } }, "✕")));
    });
    caja.appendChild(h("div", { class: "fila", style: "align-items:center" },
      h("button", { type: "button", class: "btn chico", onclick: function () {
        e.bands = e.bands || [];
        var ultimo = e.bands[e.bands.length - 1];
        var desde = ultimo && typeof ultimo.high === "number" ? F.round(ultimo.high + paso, dec) : (rango ? rango[0] : 0);
        var hasta = rango && rango[1] >= desde ? rango[1] : desde;
        e.bands.push({ low: desde, high: hasta, label: "" });
        cambio(); pintar();
      } }, "+ Rango"),
      S.spec.kind === "registro" ? h("span", { class: "ayuda", text: "Opcional en registros." })
        : h("span", { class: "ayuda", text: "Sin huecos ni encimados: si uno termina en 4, el siguiente empieza en " + fmt(F.round(4 + paso, dec)) + "." })));
    return caja;
  }

  var OPS_ESCALA = [["gte", "es mayor o igual a"], ["gt", "es mayor que"], ["lte", "es menor o igual a"], ["lt", "es menor que"], ["eq", "es igual a"]];

  function editorAlertasEscala(e) {
    var alertas = comoLista(e.alerts);
    var caja = h("div", { class: "campo" }, h("strong", { text: "Alerta por puntaje", style: "color:var(--texto)" }));
    alertas.forEach(function (a, k) {
      var sel = h("select", { class: "suelto", "aria-label": "Alerta de la escala " + (k + 1) },
        OPS_ESCALA.map(function (o) { return h("option", { value: o[0], text: o[1] }); }));
      sel.value = a.op;
      sel.addEventListener("change", function () { a.op = sel.value; e.alerts = alertas; cambio(); });
      var val = h("input", { class: "suelto", value: a.value === undefined ? "" : a.value, inputmode: "decimal", "aria-label": "Puntaje", style: "width:80px" });
      val.addEventListener("input", function () { var n = numero(val.value); a.value = n === null ? val.value : n; e.alerts = alertas; cambio(); });
      var texto = h("input", { class: "suelto", value: a.text || "", placeholder: "Lo que verá el terapeuta", maxlength: 300,
                               "aria-label": "Texto de la alerta de la escala " + (k + 1), style: "flex:1 1 200px" });
      texto.addEventListener("input", function () { a.text = texto.value; e.alerts = alertas; cambio(); });
      caja.appendChild(h("div", { class: "fila", style: "align-items:center" }, h("span", { class: "ayuda", text: "Si el puntaje" }), sel, val, texto,
        h("button", { type: "button", class: "quitar", "aria-label": "Quitar la alerta " + (k + 1), onclick: function () {
          alertas.splice(k, 1); if (alertas.length) e.alerts = alertas; else delete e.alerts; cambio(); pintar();
        } }, "✕")));
    });
    caja.appendChild(h("div", { class: "fila", style: "align-items:center" },
      h("button", { type: "button", class: "btn chico", onclick: function () {
        var rango; try { rango = F.scaleRange(S.spec, e, F.items(S.spec)); } catch (er) { rango = null; }
        alertas.push({ op: "gte", value: rango ? rango[1] : 1, text: "" });
        e.alerts = alertas; cambio(); pintar();
      } }, "+ Alerta por puntaje"),
      h("span", { class: "ayuda", text: "Opcional: por ejemplo, un puntaje muy alto." })));
    return caja;
  }

  // «Probar la calificación» (columna derecha del paso 3)
  function limitesDe(it) {
    if (it.type === "single" || it.type === "yesno") {
      var valores = (it.options || []).map(function (o) { return o.value; }).filter(function (v) { return typeof v === "number"; });
      return valores.length ? { valores: valores } : null;
    }
    if (it.type === "slider") return { min: it.min, max: it.max, paso: it.step || 1 };
    if (it.type === "number") return { min: it.min === undefined ? 0 : it.min, max: it.max === undefined ? 10 : it.max, paso: it.integer ? 1 : 1 };
    if (it.type === "multi") return { opciones: (it.options || []).map(function (o) { return o.value; }) };
    return null;
  }
  function respuestaDe(it, modo) {
    var l = limitesDe(it);
    if (!l) return undefined;
    if (l.valores) {
      var orden = l.valores.slice().sort(function (a, b) { return a - b; });
      return modo === "min" ? orden[0] : modo === "max" ? orden[orden.length - 1] : l.valores[Math.floor(Math.random() * l.valores.length)];
    }
    if (l.opciones) {
      if (modo === "min") return [];
      if (modo === "max") return l.opciones.slice();
      return l.opciones.filter(function () { return Math.random() < 0.5; });
    }
    if (modo === "min") return l.min;
    if (modo === "max") return l.max;
    var pasos = Math.floor((l.max - l.min) / l.paso);
    return F.round(l.min + l.paso * Math.floor(Math.random() * (pasos + 1)), 3);
  }
  function llenarPrueba(modo) {
    var respuestas = {};
    var items;
    try { items = F.items(S.spec); } catch (e) { items = []; }
    items.forEach(function (it) {
      if (it.type === "info") return;
      var v = respuestaDe(it, modo);
      if (v !== undefined) respuestas[it.id] = v;
    });
    S.vista.answers = respuestas;
    pintar();
  }

  function tarjetaPrueba() {
    var lateral = h("section", { class: "col-lateral", "aria-label": "Probar la calificación" });
    var tarjeta = h("div", { class: "tarjeta" }, h("h2", { text: "Probar la calificación" }),
      h("div", { class: "fichas" },
        h("button", { type: "button", class: "btn chico", onclick: function () { llenarPrueba("azar"); } }, "Al azar"),
        h("button", { type: "button", class: "btn chico", onclick: function () { llenarPrueba("min"); } }, "Todo en mínimo"),
        h("button", { type: "button", class: "btn chico", onclick: function () { llenarPrueba("max"); } }, "Todo en máximo")));
    var items;
    try { items = F.items(S.spec); } catch (e) { items = []; }
    var visibles = F.visibleIds(S.spec, S.vista.answers, items);
    var tabla = h("div", { style: "display:grid;grid-template-columns:auto 1fr;gap:6px 10px;align-items:center;font-size:13px" });
    var n = 0;
    items.forEach(function (it) {
      n += 1;
      if (F.SCORABLE.indexOf(it.type) < 0) return;
      var oculta = !visibles.has(it.id);
      tabla.appendChild(h("span", { class: "ayuda", text: String(n) + (it.reverse ? " ↺" : "") }));
      tabla.appendChild(oculta ? h("span", { class: "ayuda", text: "oculta (no cuenta)" }) : controlPrueba(it));
    });
    if (tabla.children.length) tarjeta.appendChild(tabla);
    else tarjeta.appendChild(h("div", { class: "ayuda", text: "Aún no hay preguntas con respuesta numérica." }));
    if (items.some(function (it) { return it.reverse; })) {
      tarjeta.appendChild(h("div", { class: "ayuda", text: "↺ = invertida: se califica al revés (mínimo + máximo − respuesta)." }));
    }
    lateral.appendChild(tarjeta);
    lateral.appendChild(resultadoDePrueba());
    return lateral;
  }

  function controlPrueba(it) {
    var actual = S.vista.answers[it.id];
    if (it.type === "multi") {
      var marcadas = Array.isArray(actual) ? actual : [];
      return h("div", { class: "fichas" }, (it.options || []).map(function (o) {
        var si = marcadas.indexOf(o.value) >= 0;
        return h("button", { type: "button", class: "ficha", "aria-pressed": String(si), style: "padding:3px 9px",
                             title: o.label, onclick: function () {
          var nueva = marcadas.filter(function (v) { return v !== o.value; });
          if (!si) nueva.push(o.value);
          S.vista.answers[it.id] = nueva; pintar();
        } }, String(o.value));
      }));
    }
    if (it.type === "single" || it.type === "yesno") {
      var sel = h("select", { class: "suelto", "aria-label": "Respuesta de prueba" },
        h("option", { value: "", text: "sin contestar" }),
        (it.options || []).map(function (o) { return h("option", { value: String(o.value), text: etiquetaOpcion(it, o.value) }); }));
      sel.value = actual === undefined ? "" : String(actual);
      sel.addEventListener("change", function () { if (sel.value === "") delete S.vista.answers[it.id]; else S.vista.answers[it.id] = numero(sel.value); pintar(); });
      return sel;
    }
    var inp = h("input", { class: "suelto", value: actual === undefined ? "" : actual, inputmode: "decimal", "aria-label": "Respuesta de prueba", style: "width:90px" });
    inp.addEventListener("change", function () { var v = numero(inp.value); if (v === null) delete S.vista.answers[it.id]; else S.vista.answers[it.id] = v; pintar(); });
    return inp;
  }

  // Paso 4 ─────────────────────────────────────────────────────────────────

  function revision() {
    var paquete = F.buildPackage(S.spec, null);
    var r = F.validatePackage(paquete);
    var errores = r.errors.slice(), avisos = r.warnings.slice();
    if (!S.profesor) errores = F.entregaProblems(S.entrega).concat(errores);
    return { errores: errores, avisos: avisos };
  }

  // A qué paso y pregunta lleva «Ir ahí»
  function destinoDe(mensaje) {
    var m = /^Pregunta (\d+)/.exec(mensaje);
    if (m) {
      var x = todas()[Number(m[1]) - 1];
      return { paso: 2, id: x ? x.item.id : null };
    }
    if (/^(Sección|Grupo de opciones|No tiene secciones|No tiene ninguna pregunta|Tiene más de \d+ (preguntas|secciones)|«indicator»)/.test(mensaje)) {
      return { paso: 2, grupos: /^Grupo/.test(mensaje) };
    }
    var esc = /^Escala «(.*?)»/.exec(mensaje);
    if (esc) {
      var k = ((S.spec.scoring || {}).scales || []).map(function (e) { return e.label || e.id; }).indexOf(esc[1]);
      return { paso: 3, escala: k >= 0 ? k : 0 };
    }
    if (/^(Escala|No tiene escalas|Solo una escala|Más de una escala|«scoring»)/.test(mensaje)) return { paso: 3 };
    return { paso: 1 };
  }

  function ir(destino) {
    S.paso = destino.paso;
    if (destino.grupos) S.grupos = true;
    if (destino.escala !== undefined) S.escala = destino.escala;
    if (destino.id) { S.abierta = destino.id; S.vista.id = destino.id; S.irA = "preg-" + destino.id; }
    pintar();
    if (!destino.id) window.scrollTo(0, 0);
  }

  function filaProblema(clase, tipo, mensaje) {
    var destino = destinoDe(mensaje);
    return h("div", { class: "problema " + clase },
      h("span", { class: "tipo", text: tipo }),
      h("div", { class: "msj", text: mensaje }),
      h("button", { type: "button", class: "btn chico", onclick: function () { ir(destino); } }, "Ir ahí →"));
  }

  function pasoRevisar(main) {
    var r = revision();
    var izq = h("section", { class: "tarjeta col-principal" },
      h("div", { class: "fila", style: "align-items:center" },
        h("h1", { text: "Revisar y descargar" }), h("div", { class: "espacio" }),
        r.errores.length ? h("span", { class: "chip rojo", text: r.errores.length + " por corregir" })
                         : h("span", { class: "chip", style: "background:#E8F5EE;color:#1F6B45", text: "Listo" })),
      h("div", { class: "ayuda", text: "Se revisa con las mismas reglas que usa BMetric al importar." }));
    r.errores.forEach(function (m) { izq.appendChild(filaProblema("err", "Falta", m)); });
    r.avisos.forEach(function (m) { izq.appendChild(filaProblema("warn", "Revisa", m)); });
    if (!r.errores.length) izq.appendChild(h("div", { class: "ok" }, palomita(), "Todo está en orden."));
    var boton = h("button", { type: "button", class: "btn primario", disabled: r.errores.length > 0, onclick: descargar },
                  S.profesor ? "Descargar versión final" : "Descargar entrega");
    izq.appendChild(h("div", { class: "fila", style: "align-items:center;margin-top:8px" }, boton,
      h("span", { class: "ayuda", text: r.errores.length ? "Corrige lo marcado para descargar." : "Archivo: " + F.fileName(S.spec, !S.profesor) })));
    izq.appendChild(h("div", { class: "fila", style: "align-items:center" },
      h("button", { type: "button", class: "btn chico", onclick: descargarExcel }, "Descargar en Excel"),
      h("span", { class: "ayuda", text: "Para seguir editando en Excel o compartir el borrador. No lleva autores: la entrega es el .bmpack." })));
    main.appendChild(izq);

    var der = h("section", { class: "col-lateral" });
    var preguntas = todas().length, secciones = S.spec.sections.length;
    var escalas = ((S.spec.scoring || {}).scales || []).length;
    der.appendChild(h("div", { class: "tarjeta" }, h("h2", { text: "Qué lleva el archivo" }),
      h("div", { style: "line-height:1.6;font-size:13px" },
        h("div", { text: (S.spec.short || "Sin abreviatura") + " · " + (S.spec.name || "Sin nombre") }),
        h("div", { text: (S.spec.kind === "registro" ? "Registro" : "Cuestionario") + " · " + preguntas + (preguntas === 1 ? " pregunta" : " preguntas") +
                         " · " + secciones + (secciones === 1 ? " sección" : " secciones") }),
        h("div", { text: escalas + (escalas === 1 ? " escala" : " escalas") }),
        h("div", { text: "Licencia: " + (S.spec.license || "falta") }),
        h("div", { text: "Autor que aparece en BMetric: «BMetric»" })),
      S.profesor ? null : h("div", { class: "ayuda", text: "Tu entrega incluye además tu nombre y correo, que solo ve tu profesor en este editor." })));
    if (S.profesor) der.appendChild(tarjetaRevisionProfesor());
    else {
      der.appendChild(h("div", { class: "tarjeta" }, h("h2", { text: "Para el profesor" }),
        h("div", { style: "font-size:13px;line-height:1.5", text: "Abre la entrega aquí mismo («Abrir .bmpack…») para ver quién la hizo, revisar cada pregunta y probar la calificación. Si la aprueba, marca la revisión y descarga la versión final: sin nombres ni correos de estudiantes, con autor «BMetric»." })));
    }
    der.appendChild(h("div", { class: "tarjeta" }, h("h2", { text: "Para el terapeuta" }),
      h("div", { style: "font-size:13px;line-height:1.5", text: "Recibe solo la versión final. En BMetric: Técnicas → Cuestionarios digitales → Importar paquete. La app la vuelve a revisar al importarla." })));
    main.appendChild(der);
  }

  function tarjetaRevisionProfesor() {
    var rev = S.revision;
    return h("div", { class: "tarjeta" }, h("h2", { text: "Revisión del profesor" }),
      interruptor("Licencia verificada", rev.license, function (v) { rev.license = v; }),
      interruptor("Texto cotejado con la fuente", rev.text, function (v) { rev.text = v; }),
      interruptor("Revisión clínica aprobada", rev.clinical, function (v) { rev.clinical = v; }),
      h("div", { class: "ayuda", text: "Se anota en la versión final con la fecha de hoy (sin nombres)." }));
  }

  // ── Abrir, descargar, nuevo ─────────────────────────────────────────────

  function pintarBotonDescargar() {
    var b = document.getElementById("btn-descargar");
    b.textContent = S.profesor ? "Descargar versión final" : "Descargar entrega";
  }

  function descargar() {
    var r = revision();
    if (r.errores.length) {
      S.paso = 4; pintar(); window.scrollTo(0, 0);
      estado("Antes de descargar, corrige " + r.errores.length + (r.errores.length === 1 ? " cosa." : " cosas."));
      return;
    }
    var spec = JSON.parse(JSON.stringify(S.spec));
    var paquete;
    if (S.profesor) {
      var rev = {};
      if (S.revision.license) rev.license = "Verificada por el profesor";
      if (S.revision.text) rev.text = "Cotejado con la fuente";
      if (S.revision.clinical) rev.clinical = "Aprobada por el profesor del curso";
      if (Object.keys(rev).length) { rev.date = fechaISO(0); spec.review = rev; }
      paquete = F.buildPackage(spec, null);
    } else {
      paquete = F.buildPackage(spec, limpiarEntrega(S.entrega));
    }
    var blob = new Blob([JSON.stringify(paquete, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = h("a", { href: url, download: F.fileName(spec, !S.profesor) });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    estado(S.profesor ? "Versión final descargada (sin datos de estudiantes)." : "Entrega descargada: envíasela a tu profesor.");
  }

  function limpiarEntrega(en) {
    var limpio = { autores: en.autores.map(function (a) { return { nombre: a.nombre.trim(), correo: a.correo.trim() }; }) };
    ["escuela", "materia", "profesor"].forEach(function (k) { if (en[k] && en[k].trim()) limpio[k] = en[k].trim(); });
    limpio.fecha = fechaISO(0);
    return limpio;
  }

  function tieneContenido() {
    return !!(S.spec.name || S.spec.short || todas().some(function (x) { return x.item.text; }));
  }

  function nuevo() {
    if (tieneContenido() && !window.confirm("¿Empezar uno nuevo? Lo que tienes ahora se borra de este navegador (descárgalo antes si lo quieres conservar).")) return;
    S.spec = nuevoSpec(); S.entrega = nuevaEntrega(); S.profesor = false;
    S.revision = { license: false, text: false, clinical: false };
    S.paso = 1; S.abierta = "p1"; S.vista = { answers: {}, id: null };
    cambio(); pintar();
  }

  function abrir(archivo) {
    if (!archivo) return;
    if (archivo.size > 5 * 1024 * 1024) { window.alert("El archivo es demasiado grande para ser un cuestionario."); return; }
    if (/\.xlsx$/i.test(archivo.name)) { abrirExcel(archivo); return; }
    var lector = new FileReader();
    lector.onload = function () {
      var leido;
      try {
        leido = F.readPackage(JSON.parse(String(lector.result).replace(/^﻿/, "")));
      } catch (e) {
        window.alert("No se pudo abrir: " + (e && e.message ? e.message : "el archivo no es un paquete de BMetric."));
        return;
      }
      if (tieneContenido() && !window.confirm("¿Abrir este archivo? Lo que tienes ahora se reemplaza.")) return;
      S.spec = leido.spec;
      if (!S.spec.sections || !S.spec.sections.length) S.spec.sections = [{ id: "s1", items: [] }];
      S.profesor = !!leido.entrega;
      S.entrega = leido.entrega || nuevaEntrega();
      if (!Array.isArray(S.entrega.autores)) S.entrega.autores = [];
      var rev = S.spec.review || {};
      S.revision = { license: !!rev.license, text: !!rev.text, clinical: !!rev.clinical };
      S.paso = S.profesor ? 2 : 1; S.abierta = null; S.vista = { answers: {}, id: null };
      cambio(); pintar();
      estado(S.profesor ? "Entrega abierta en modo profesor." : "Archivo abierto.");
      if (leido.extra) window.alert("El paquete traía " + (leido.extra + 1) + " cuestionarios; se abrió el primero.");
    };
    lector.readAsText(archivo);
  }

  // Excel: la misma plantilla que acepta la app (hoja.js = services/form_sheet.py)
  function abrirExcel(archivo) {
    var H = window.BMHoja;
    if (!H.puedeLeer) {
      window.alert("Este navegador no puede abrir archivos de Excel. Usa una versión reciente de Chrome, Edge, Firefox o Safari.");
      return;
    }
    archivo.arrayBuffer().then(function (buf) { return H.readFile(new Uint8Array(buf)); }).then(function (r) {
      if (!r.spec) {
        var lista = r.errors.slice(0, 8).join("\n• ");
        window.alert("No se pudo abrir la hoja de cálculo. Corrige en Excel:\n• " + lista +
                     (r.errors.length > 8 ? "\n… y " + (r.errors.length - 8) + " más." : ""));
        return;
      }
      if (tieneContenido() && !window.confirm("¿Abrir esta hoja de cálculo? Lo que tienes ahora se reemplaza (tus autores se conservan).")) return;
      S.spec = r.spec;
      if (!S.spec.sections || !S.spec.sections.length) S.spec.sections = [{ id: "s1", items: [] }];
      S.profesor = false;
      S.paso = r.errors.length ? 4 : 2; S.abierta = null; S.vista = { answers: {}, id: null };
      cambio(); pintar();
      estado(r.errors.length ? "Hoja abierta: revisa lo marcado." : "Hoja de cálculo abierta.");
    }).catch(function () {
      window.alert("No se pudo abrir la hoja de cálculo.");
    });
  }

  function descargarExcel() {
    var H = window.BMHoja;
    var bytes = H.writeXlsx(H.specToWorkbook(JSON.parse(JSON.stringify(S.spec))));
    var blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    var url = URL.createObjectURL(blob);
    var a = h("a", { href: url, download: H.fileName(S.spec) });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    estado("Hoja de cálculo descargada. Para entregar, vuelve a abrirla aquí y descarga el .bmpack.");
  }

  // ── Arranque ────────────────────────────────────────────────────────────

  document.getElementById("btn-nuevo").addEventListener("click", nuevo);
  var entrada = document.getElementById("archivo");
  document.getElementById("btn-abrir").addEventListener("click", function () { entrada.value = ""; entrada.click(); });
  entrada.addEventListener("change", function () { abrir(entrada.files[0]); });
  document.getElementById("btn-descargar").addEventListener("click", descargar);
  cargar();
  estado("Se guarda en este navegador");
  pintar();
})();
