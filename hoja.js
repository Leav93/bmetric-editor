/*
 * hoja.js — Cuestionarios del formato 2 en Excel, dentro del navegador.
 *
 * Copia FIEL de src/bm_clinic/services/form_sheet.py (mismas hojas,
 * encabezados, condiciones en palabras y mensajes). tests/test_editor_web.py
 * compara los dos con node: si cambias una regla en form_sheet.py, cámbiala
 * aquí también.
 *
 * Sin librerías: un .xlsx es un .zip con archivos XML. Para LEER se descomprime
 * con DecompressionStream («deflate-raw», navegadores de 2023 en adelante; en
 * node, zlib). Para ESCRIBIR se guarda sin comprimir (método «store»), que
 * Excel, LibreOffice, Google Sheets y la app abren igual.
 *
 * Solo VALORES: las fórmulas no se calculan ni se ejecutan; se usa el último
 * valor que Excel guardó (como openpyxl con data_only).
 */
(function (root) {
  "use strict";

  var F = root.BMForms || (typeof require !== "undefined" ? require("./formas.js") : null);

  var GUIA = "Cómo llenarla";
  var DATOS = "Datos", SECCIONES = "Secciones", OPCIONES = "Opciones", PREGUNTAS = "Preguntas";
  var ESCALAS = "Escalas", RANGOS = "Rangos", ALERTAS = "Alertas de escala";

  var CAMPOS_DATOS = [
    ["Código", "id", "minúsculas, números, - o _ (p. ej. ansiedad-ej)"],
    ["Tipo", "kind", "cuestionario (se califica) o registro (se llena varias veces)"],
    ["Nombre", "name", "nombre completo"],
    ["Abreviatura", "short", "corta, p. ej. GAD-7"],
    ["Versión", "version", "cambia al corregir el texto, p. ej. es-1"],
    ["Idioma", "language", "p. ej. es-MX"],
    ["Qué mide", "measures", ""],
    ["Minutos", "minutes", "tiempo aproximado para contestar"],
    ["Instrucciones", "instructions", "las ve quien contesta"],
    ["Fuente", "source", "cita del artículo o manual original"],
    ["Licencia", "license", "OBLIGATORIA: uso libre, propia o con permiso (di cuál)"],
    ["Autores", "authors", "quién lo capturó o adaptó"],
    ["Indicador", "indicator", "registros: código de la pregunta numérica que se grafica"],
    ["Nota", "notes", "puedes repetir este renglón; se muestran en el resultado"],
    ["Licencia verificada por", "review.license", "revisión del catálogo"],
    ["Texto cotejado con", "review.text", "versión oficial con la que se comparó el texto"],
    ["Revisión clínica por", "review.clinical", ""],
    ["Fecha de revisión", "review.date", "AAAA-MM-DD"]
  ];

  var TIPOS = [
    ["opción única", "single"], ["sí/no", "yesno"], ["varias", "multi"], ["barra", "slider"],
    ["número", "number"], ["texto breve", "text"], ["texto largo", "longtext"], ["fecha", "date"],
    ["hora", "time"], ["solo texto", "info"]
  ];
  var TIPOS_INV = {};
  TIPOS.forEach(function (t) { TIPOS_INV[t[1]] = t[0]; });
  var NOMBRES_TIPOS = TIPOS.map(function (t) { return t[0]; });

  var COLUMNAS_PREGUNTAS = [
    ["Código", "único: p1, p2, sueño…"],
    ["Sección", "código de la hoja Secciones (vacío = la primera)"],
    ["Tipo", NOMBRES_TIPOS.join(" | ")],
    ["Texto", "la pregunta tal como se lee"],
    ["Opciones", "grupo de la hoja Opciones o «0=Nunca; 1=A veces»"],
    ["Obligatoria", "sí (por omisión) / no"],
    ["Invertida", "sí / no: se califica al revés"],
    ["Suma al puntaje", "sí (por omisión) / no"],
    ["Mínimo", "barra y número"],
    ["Máximo", "barra y número"],
    ["Paso", "barra (1 por omisión)"],
    ["Solo enteros", "número: sí / no"],
    ["Texto en el mínimo", "barra, p. ej. Nada"],
    ["Texto en medio", "barra (opcional)"],
    ["Texto en el máximo", "barra, p. ej. Muchísimo"],
    ["Varias se califica por", "varias: suma (por omisión) o cuántas"],
    ["Largo máximo", "texto: letras permitidas"],
    ["Mostrar si", "p. ej. temas incluye 3 (solo preguntas anteriores)"],
    ["Alerta si", "p. ej. >= 7"],
    ["Texto de la alerta", "lo que verá el terapeuta"]
  ];
  var COLUMNAS_ESCALAS = [
    ["Código", "único: total, dep…"],
    ["Nombre", "como se muestra"],
    ["Preguntas", "todas, o lista: p1, p2, p5"],
    ["Método", "suma (por omisión) / promedio"],
    ["Multiplicador", "1 por omisión"],
    ["Decimales", "0 a 3"],
    ["Faltantes permitidas", "cuántas sin contestar se toleran (0 por omisión)"],
    ["Si faltan", "prorratear (por omisión) / ignorar"],
    ["Principal", "sí en UNA: el total que va a Progreso"],
    ["Cambio relevante", "puntos que se consideran un cambio clínico"]
  ];

  var OPS = [[">=", "gte"], ["≥", "gte"], ["<=", "lte"], ["≤", "lte"], ["!=", "ne"], ["≠", "ne"],
             ["=", "eq"], [">", "gt"], ["<", "lt"]];
  var OPS_INV = { gte: ">=", lte: "<=", ne: "≠", eq: "=", gt: ">", lt: "<" };

  // ── Utilidades (mismo comportamiento que en Python) ───────────────────────

  function has(o, k) { return o !== null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k); }
  function vacio(v) { return v === null || v === undefined; }

  function llave(texto) {
    var t = String(vacio(texto) ? "" : texto).normalize("NFD").replace(/[^\x00-\x7F]/g, "");
    return t.toLowerCase().split(/[\s\x1c-\x1f]+/).filter(Boolean).join(" ");
  }

  // str() de Python para lo que sale de una celda (números y textos)
  function str(v) {
    if (typeof v === "number") return pyNum(v);
    return String(v);
  }
  function pyNum(n) {
    if (!isFinite(n)) return isNaN(n) ? "nan" : (n > 0 ? "inf" : "-inf");
    if (Number.isInteger(n)) return String(n);
    var s = String(n);
    var m = /^(-?)(\d)(?:\.(\d+))?e([+-])(\d+)$/.exec(s);
    if (m) return m[1] + m[2] + (m[3] ? "." + m[3] : "") + "e" + m[4] + (m[5].length < 2 ? "0" : "") + m[5];
    if (Math.abs(n) < 1e-4 && n !== 0) {
      return n.toExponential().replace(/e([+-])(\d)$/, "e$10$2");
    }
    return s;
  }

  // Valor de una celda: número como número, texto recortado, vacío → null
  function valor(celda) {
    if (vacio(celda)) return null;
    if (typeof celda === "boolean") return celda ? 1 : 0;
    if (typeof celda === "number") return celda;
    var texto = String(celda).trim();
    return texto || null;
  }

  var FLOAT_RE = /^[+-]?(?:(?:\d(?:_?\d)*)?\.\d(?:_?\d)*(?:[eE][+-]?\d(?:_?\d)*)?|\d(?:_?\d)*\.?(?:[eE][+-]?\d(?:_?\d)*)?|inf(?:inity)?|nan)$/i;
  function numero(texto) {
    if (typeof texto === "number") return texto;
    if (typeof texto === "boolean") return null;
    var t = vacio(texto) ? "" : String(texto).trim().replace(/,/g, ".");
    if (!FLOAT_RE.test(t)) return null;
    var limpio = t.replace(/_/g, "").toLowerCase();
    var n;
    if (/inf/.test(limpio)) n = limpio[0] === "-" ? -Infinity : Infinity;
    else if (/nan/.test(limpio)) n = NaN;
    else n = Number(limpio);
    return n;
  }

  function siNo(v, porOmision, donde, errores) {
    if (vacio(v)) return porOmision;
    var k = llave(v);
    if (["si", "s", "1", "verdadero", "x"].indexOf(k) >= 0) return true;
    if (["no", "n", "0", "falso"].indexOf(k) >= 0) return false;
    errores.push(donde + ": escribe «sí» o «no» (dice «" + str(v) + "»).");
    return porOmision;
  }

  function fmt(n) { return str(n); }

  // [(fila, {encabezado: valor})] de una hoja: encabezados en la fila 1
  function filas(hoja, columnas, errores) {
    if (!hoja) return [];
    var renglones = hoja.filas;
    if (!renglones.length) return [];
    var encabezados = (renglones[0] || []).map(llave);
    var posicion = {};
    columnas.forEach(function (nombre) {
      var k = llave(nombre);
      var i = encabezados.indexOf(k);
      if (i >= 0) posicion[nombre] = i;
    });
    if (!has(posicion, columnas[0])) {
      errores.push("Hoja «" + hoja.nombre + "»: falta la columna «" + columnas[0] + "» en la fila 1.");
      return [];
    }
    var salida = [];
    for (var n = 1; n < renglones.length; n++) {
      var fila = renglones[n] || [];
      var datos = {}, alguno = false;
      Object.keys(posicion).forEach(function (c) {
        var i = posicion[c];
        datos[c] = i < fila.length ? valor(fila[i]) : null;
        if (datos[c] !== null) alguno = true;
      });
      if (alguno) salida.push([n + 1, datos]);
    }
    return salida;
  }

  function hojaDe(libro, nombre) {
    for (var i = 0; i < libro.length; i++) if (llave(libro[i].nombre) === llave(nombre)) return libro[i];
    return null;
  }

  // ── Condiciones en palabras ──────────────────────────────────────────────

  function parseValor(texto) {
    var n = numero(texto);
    return n !== null ? n : texto.trim();
  }

  function ErrorDeHoja(mensaje) { this.message = mensaje; }

  function parseCondition(texto, conPregunta) {
    if (conPregunta === undefined) conPregunta = true;
    var t = String(texto).split(/\s+/).filter(Boolean).join(" ");
    var item = null;
    if (conPregunta) {
      var m = /^([A-Za-z0-9_-]+)\s*(>=|<=|!=|≥|≤|≠|=|>|<)\s*(.+)$/.exec(t);
      if (m) { item = m[1]; t = m[2] + " " + m[3]; }
      else {
        var k = t.indexOf(" ");
        if (k < 0) throw new ErrorDeHoja("no se entiende «" + texto + "» (ejemplo: p1 >= 2)");
        item = t.slice(0, k); t = t.slice(k + 1).trim();
      }
    }
    var kk = llave(t);
    var cond = null;
    if (["contestada", "contestado", "respondida", "respondido"].indexOf(kk) >= 0) cond = { op: "answered" };
    else if (kk.indexOf("incluye ") === 0) cond = { op: "includes", value: parseValor(t.slice(t.indexOf(" ") + 1)) };
    else if (kk.indexOf("en ") === 0) {
      var valores = t.slice(t.indexOf(" ") + 1).split(",").filter(function (x) { return x.trim(); }).map(parseValor);
      if (!valores.length) throw new ErrorDeHoja("«" + texto + "»: después de «en» van valores separados por comas");
      cond = { op: "in", value: valores };
    } else {
      for (var i = 0; i < OPS.length; i++) {
        if (t.indexOf(OPS[i][0]) === 0) {
          var resto = t.slice(OPS[i][0].length).trim();
          if (!resto) throw new ErrorDeHoja("«" + texto + "»: falta el valor después de «" + OPS[i][0] + "»");
          cond = { op: OPS[i][1], value: parseValor(resto) };
          break;
        }
      }
    }
    if (!cond) throw new ErrorDeHoja("no se entiende «" + texto + "» (usa =, ≠, >, >=, <, <=, en, incluye o contestada)");
    if (item !== null) {
      var conItem = { item: item };
      Object.keys(cond).forEach(function (k2) { conItem[k2] = cond[k2]; });
      cond = conItem;
    }
    return cond;
  }

  function conditionText(cond) {
    var op = cond.op, v = cond.value, cuerpo;
    if (op === "answered") cuerpo = "contestada";
    else if (op === "includes") cuerpo = "incluye " + fmt(v);
    else if (op === "in") cuerpo = "en " + v.map(fmt).join(", ");
    else cuerpo = OPS_INV[op] + " " + fmt(v);
    return has(cond, "item") ? cond.item + " " + cuerpo : cuerpo;
  }

  function opcionesEnLinea(texto) {
    var opciones = [];
    texto.split(/[;\n]/).forEach(function (parte) {
      if (!parte.trim()) return;
      var k = parte.indexOf("=");
      if (k < 0) throw new ErrorDeHoja("«" + parte.trim() + "» debe ser valor=texto (p. ej. 0=Nunca)");
      var v = parte.slice(0, k), etiqueta = parte.slice(k + 1);
      var n = numero(v);
      if (n === null) throw new ErrorDeHoja("«" + v.trim() + "» no es un número");
      opciones.push({ value: n, label: etiqueta.trim() });
    });
    return opciones;
  }

  function condiciones(v) { return vacio(v) ? [] : (Array.isArray(v) ? v : [v]); }

  // ── Leer: libro → definición ─────────────────────────────────────────────

  function readWorkbook(libro) {
    var res = { spec: null, errors: [], warnings: [] };
    var e = res.errors;
    var spec = { format: F.FORMAT, format_version: F.FORMAT_VERSION };

    var hoja = hojaDe(libro, DATOS);
    if (!hoja) { e.push("Falta la hoja «" + DATOS + "»."); return res; }
    var porCampo = {};
    CAMPOS_DATOS.forEach(function (c) { porCampo[llave(c[0])] = c; });
    var revision = {}, notas = [], hayRevision = false;
    filas(hoja, ["Campo", "Valor"], e).forEach(function (par) {
      var n = par[0], fila = par[1];
      var campo = fila.Campo, v = fila.Valor;
      if (campo === null) return;
      if (!has(porCampo, llave(campo))) {
        e.push("Hoja «" + DATOS + "», fila " + n + ": el campo «" + str(campo) + "» no existe.");
        return;
      }
      var clave = porCampo[llave(campo)][1];
      if (v === null) return;
      if (clave === "notes") notas.push(str(v));
      else if (clave.indexOf("review.") === 0) { revision[clave.split(".")[1]] = str(v); hayRevision = true; }
      else if (clave === "minutes") {
        var m = numero(v);
        if (m === null || !Number.isInteger(m)) e.push("Hoja «" + DATOS + "», fila " + n + ": «Minutos» debe ser un número entero.");
        else spec.minutes = m;
      } else if (clave === "kind") {
        var k = llave(v);
        if (["cuestionario", "registro"].indexOf(k) < 0) e.push("Hoja «" + DATOS + "», fila " + n + ": «Tipo» debe ser cuestionario o registro.");
        spec.kind = k;
      } else spec[clave] = str(v);
    });
    if (notas.length) spec.notes = notas;
    if (hayRevision) spec.review = revision;

    var grupos = {}, hayGrupos = false;
    filas(hojaDe(libro, OPCIONES), ["Grupo", "Valor", "Texto"], e).forEach(function (par) {
      var fila = par[1], donde = "Hoja «" + OPCIONES + "», fila " + par[0];
      if (fila.Grupo === null || fila.Texto === null || numero(fila.Valor) === null) {
        e.push(donde + ": necesita grupo, valor numérico y texto.");
        return;
      }
      var g = str(fila.Grupo);
      if (!has(grupos, g)) grupos[g] = [];
      grupos[g].push({ value: numero(fila.Valor), label: str(fila.Texto) });
      hayGrupos = true;
    });
    if (hayGrupos) spec.option_sets = grupos;

    var secciones = [], porSeccion = {};
    filas(hojaDe(libro, SECCIONES), ["Código", "Título", "Instrucciones"], e).forEach(function (par) {
      var fila = par[1];
      if (fila["Código"] === null) { e.push("Hoja «" + SECCIONES + "», fila " + par[0] + ": falta el código."); return; }
      var s = { id: str(fila["Código"]), items: [] };
      if (fila["Título"]) s.title = str(fila["Título"]);
      if (fila.Instrucciones) s.instructions = str(fila.Instrucciones);
      secciones.push(s);
    });
    secciones.forEach(function (s) { porSeccion[s.id] = s; });

    var columnas = COLUMNAS_PREGUNTAS.map(function (c) { return c[0]; });
    var filasPreg = filas(hojaDe(libro, PREGUNTAS), columnas, e);
    if (!hojaDe(libro, PREGUNTAS)) e.push("Falta la hoja «" + PREGUNTAS + "».");
    filasPreg.forEach(function (par) {
      var n = par[0], fila = par[1];
      var donde = "Hoja «" + PREGUNTAS + "», fila " + n;
      var item = leerPregunta(fila, donde, grupos, e);
      if (item === null) return;
      var sid = fila["Sección"];
      if (sid === null) {
        if (!secciones.length) {
          secciones.push({ id: "s1", items: [] });
          porSeccion.s1 = secciones[0];
        }
        secciones[0].items.push(item);
        return;
      }
      sid = str(sid);
      if (!has(porSeccion, sid)) {
        var hs = hojaDe(libro, SECCIONES);
        if (hs && filas(hs, ["Código"], []).length) {
          e.push(donde + ": la sección «" + sid + "» no está en la hoja «" + SECCIONES + "».");
          return;
        }
        porSeccion[sid] = { id: sid, items: [] };
        secciones.push(porSeccion[sid]);
      }
      porSeccion[sid].items.push(item);
    });
    secciones.forEach(function (s) {
      if (!s.items.length) res.warnings.push("La sección «" + s.id + "» no tiene preguntas: se omite.");
    });
    spec.sections = secciones.filter(function (s) { return s.items.length; });

    var escalas = [];
    filas(hojaDe(libro, ESCALAS), COLUMNAS_ESCALAS.map(function (c) { return c[0]; }), e).forEach(function (par) {
      var esc = leerEscala(par[1], "Hoja «" + ESCALAS + "», fila " + par[0], e);
      if (esc !== null) escalas.push(esc);
    });
    var porEscala = {};
    escalas.forEach(function (s) { porEscala[s.id] = s; });
    filas(hojaDe(libro, RANGOS), ["Escala", "Desde", "Hasta", "Nivel"], e).forEach(function (par) {
      var fila = par[1], donde = "Hoja «" + RANGOS + "», fila " + par[0];
      var clave = str(fila.Escala === null ? "None" : fila.Escala);
      var esc = has(porEscala, clave) ? porEscala[clave] : null;
      var lo = numero(fila.Desde), hi = numero(fila.Hasta);
      if (esc === null) e.push(donde + ": la escala «" + (fila.Escala === null ? "None" : str(fila.Escala)) + "» no está en la hoja «" + ESCALAS + "».");
      else if (lo === null || hi === null || !fila.Nivel) e.push(donde + ": necesita Desde y Hasta numéricos y el Nivel.");
      else (esc.bands = esc.bands || []).push({ low: lo, high: hi, label: str(fila.Nivel) });
    });
    filas(hojaDe(libro, ALERTAS), ["Escala", "Condición", "Texto"], e).forEach(function (par) {
      var fila = par[1], donde = "Hoja «" + ALERTAS + "», fila " + par[0];
      var clave = str(fila.Escala === null ? "None" : fila.Escala);
      var esc = has(porEscala, clave) ? porEscala[clave] : null;
      if (esc === null) {
        e.push(donde + ": la escala «" + (fila.Escala === null ? "None" : str(fila.Escala)) + "» no está en la hoja «" + ESCALAS + "».");
        return;
      }
      var cond;
      try { cond = parseCondition(fila["Condición"] === null ? "" : fila["Condición"], false); }
      catch (exc) { if (!(exc instanceof ErrorDeHoja)) throw exc; e.push(donde + ": " + exc.message + "."); return; }
      cond.text = str(fila.Texto || "Alerta: revisar.");
      (esc.alerts = esc.alerts || []).push(cond);
    });
    escalas.forEach(function (esc) {
      if (esc.bands) {
        // sort estable por «low», como sorted() de Python
        esc.bands = esc.bands.map(function (b, i) { return [b, i]; })
          .sort(function (a, b) { return a[0].low - b[0].low || a[1] - b[1]; }).map(function (x) { return x[0]; });
      }
    });
    if (escalas.length) spec.scoring = { scales: escalas };

    if (e.length) return res;
    var revisado = F.validate(spec);
    res.errors = res.errors.concat(revisado.errors);
    res.warnings = res.warnings.concat(revisado.warnings);
    res.spec = spec;
    return res;
  }

  function leerPregunta(fila, donde, grupos, e) {
    if (fila["Código"] === null) { e.push(donde + ": falta el código de la pregunta."); return null; }
    var tipoTxt = fila.Tipo;
    var tipo = null;
    TIPOS.forEach(function (t) { if (tipo === null && llave(t[0]) === llave(tipoTxt)) tipo = t[1]; });
    if (tipo === null && F.ITEM_TYPES.indexOf(tipoTxt) >= 0) tipo = tipoTxt;
    if (tipo === null) {
      e.push(donde + ": el tipo «" + (tipoTxt ? str(tipoTxt) : "") + "» no existe (usa: " + NOMBRES_TIPOS.join(", ") + ").");
      return null;
    }
    var item = { id: str(fila["Código"]), type: tipo, text: str(fila.Texto || "") };
    var antes = e.length;

    var opciones = fila.Opciones;
    if (opciones !== null) {
      if (["single", "multi", "yesno"].indexOf(tipo) < 0) e.push(donde + ": solo «opción única», «sí/no» y «varias» llevan opciones.");
      else if (has(grupos, str(opciones))) item.options = str(opciones);
      else if (str(opciones).indexOf("=") >= 0) {
        try { item.options = opcionesEnLinea(str(opciones)); }
        catch (exc) { if (!(exc instanceof ErrorDeHoja)) throw exc; e.push(donde + ": " + exc.message + "."); }
      } else e.push(donde + ": el grupo de opciones «" + str(opciones) + "» no está en la hoja «" + OPCIONES + "».");
    } else if (tipo === "single" || tipo === "multi") e.push(donde + ": faltan las opciones.");

    if (!siNo(fila.Obligatoria, true, donde, e) && tipo !== "info") item.required = false;
    if (siNo(fila.Invertida, false, donde, e)) item.reverse = true;
    if (!siNo(fila["Suma al puntaje"], true, donde, e) && F.SCORABLE.indexOf(tipo) >= 0) item.score = false;
    [["Mínimo", "min"], ["Máximo", "max"], ["Paso", "step"]].forEach(function (c) {
      if (fila[c[0]] !== null) {
        var n = numero(fila[c[0]]);
        if (n === null) e.push(donde + ": «" + c[0] + "» debe ser un número.");
        else item[c[1]] = n;
      }
    });
    if (fila["Solo enteros"] !== null && siNo(fila["Solo enteros"], false, donde, e)) item.integer = true;
    var etiquetas = {}, hayEtiquetas = false;
    [["Texto en el mínimo", "min"], ["Texto en medio", "mid"], ["Texto en el máximo", "max"]].forEach(function (c) {
      if (fila[c[0]] !== null) { etiquetas[c[1]] = str(fila[c[0]]); hayEtiquetas = true; }
    });
    if (hayEtiquetas) item.labels = etiquetas;
    if (fila["Varias se califica por"] !== null) {
      var k = llave(fila["Varias se califica por"]);
      if (["cuantas", "cuantas marco", "conteo"].indexOf(k) >= 0) item.multi_score = "count";
      else if (k !== "suma") e.push(donde + ": «Varias se califica por» debe ser suma o cuántas.");
    }
    if (fila["Largo máximo"] !== null) {
      var largo = numero(fila["Largo máximo"]);
      if (largo === null || !Number.isInteger(largo)) e.push(donde + ": «Largo máximo» debe ser un número entero.");
      else item.max_length = largo;
    }
    if (fila["Mostrar si"] !== null) {
      try {
        var conds = str(fila["Mostrar si"]).split(/\s+y\s+/).map(function (x) { return parseCondition(x); });
        item.show_if = conds.length === 1 ? conds[0] : conds;
      } catch (exc) { if (!(exc instanceof ErrorDeHoja)) throw exc; e.push(donde + ", «Mostrar si»: " + exc.message + "."); }
    }
    if (fila["Alerta si"] !== null) {
      var textos = str(fila["Texto de la alerta"] || "").split("|").map(function (t) { return t.trim(); });
      try {
        var alertas = str(fila["Alerta si"]).split(/\s+o\s+/).map(function (x, i) {
          var cond = parseCondition(x, false);
          cond.text = i < textos.length && textos[i] ? textos[i] : (textos[0] || "Respuesta de alerta: revisar.");
          return cond;
        });
        item.alert = alertas.length === 1 ? alertas[0] : alertas;
      } catch (exc) { if (!(exc instanceof ErrorDeHoja)) throw exc; e.push(donde + ", «Alerta si»: " + exc.message + "."); }
    }
    return e.length === antes ? item : null;
  }

  function leerEscala(fila, donde, e) {
    if (fila["Código"] === null) { e.push(donde + ": falta el código de la escala."); return null; }
    var esc = { id: str(fila["Código"]), label: str(fila.Nombre || fila["Código"]) };
    var preguntas = fila.Preguntas;
    if (preguntas === null || llave(preguntas) === "todas") esc.items = "all";
    else esc.items = str(preguntas).split(",").map(function (x) { return x.trim(); }).filter(Boolean);
    var metodo = llave(fila["Método"] || "suma");
    if (metodo !== "suma" && metodo !== "promedio") e.push(donde + ": «Método» debe ser suma o promedio.");
    esc.method = metodo === "promedio" ? "mean" : "sum";
    [["Multiplicador", "multiplier"], ["Decimales", "decimals"], ["Faltantes permitidas", "max_missing"],
     ["Cambio relevante", "relevant_change"]].forEach(function (c) {
      if (fila[c[0]] !== null) {
        var n = numero(fila[c[0]]);
        if (n === null) e.push(donde + ": «" + c[0] + "» debe ser un número.");
        else esc[c[1]] = n;
      }
    });
    if (fila["Si faltan"] !== null) {
      var k = llave(fila["Si faltan"]);
      if (k !== "prorratear" && k !== "ignorar") e.push(donde + ": «Si faltan» debe ser prorratear o ignorar.");
      esc.missing_rule = k === "ignorar" ? "ignore" : "prorate";
    }
    if (siNo(fila.Principal, false, donde, e)) esc.primary = true;
    return esc;
  }

  // ── Escribir: definición → libro ─────────────────────────────────────────

  var GUIA_TEXTO = [
    "Cómo llenar esta plantilla de BMetric Clinic",
    "",
    "1. No cambies los nombres de las hojas ni los encabezados (fila 1). Qué va en cada columna " +
    "está en la hoja «Ayuda de columnas». El cuestionario EJ-7 que ya trae es un ejemplo: reemplázalo.",
    "2. Datos: llena al menos Código, Tipo, Nombre, Abreviatura, Versión y Licencia.",
    "3. Opciones: grupos de respuestas que se repiten (Nunca, A veces…). Un renglón por opción.",
    "4. Preguntas: un renglón por pregunta, en el orden en que se contestan. Tipos: " + NOMBRES_TIPOS.join(", ") + ".",
    "5. Escalas: cómo se califica. «Preguntas» = todas, o la lista de códigos separados por comas.",
    "6. Rangos: los niveles de cada escala, sin huecos ni encimados (0–4, 5–9, 10–14…).",
    "7. Condiciones en palabras: «p1 >= 2», «temas incluye 3», «p2 en 2, 3», «salud contestada»; " +
    "varias con « y ». En «Alerta si» va solo la condición: «>= 7».",
    "8. Solo material de uso libre, propio o con permiso. Copia el texto oficial tal cual y anota " +
    "con qué versión lo cotejaste.",
    "9. Para probarlo: en BMetric Clinic, Recursos → Cuestionarios digitales → Importar paquete… " +
    "y elige este archivo. Verás los errores con la hoja y la fila.",
    "",
    "Las fórmulas de Excel no se usan: escribe los valores."
  ];

  function get(o, k, d) { return has(o, k) ? o[k] : (d === undefined ? null : d); }

  function textoOpciones(opciones) {
    return opciones.map(function (o) { return fmt(o.value) + "=" + o.label; }).join("; ");
  }

  // Libro = [{nombre, filas, anchos, encabezado, listas: [[columna, opciones]], guia}]
  function specToWorkbook(spec) {
    var libro = [{ nombre: GUIA, filas: GUIA_TEXTO.map(function (l) { return [l]; }), anchos: [120], guia: true }];
    function hoja(nombre, encabezados, anchos) {
      var h = { nombre: nombre, filas: [encabezados], anchos: anchos || [], encabezado: true, listas: [] };
      libro.push(h);
      return h;
    }
    var datos = hoja(DATOS, ["Campo", "Valor", "Ayuda"], [26, 60, 60]);
    var revision = get(spec, "review") || {};
    CAMPOS_DATOS.forEach(function (c) {
      var campo = c[0], clave = c[1], ayuda = c[2];
      if (clave === "notes") {
        var notas = get(spec, "notes");
        (notas && notas.length ? notas : [null]).forEach(function (nota) { datos.filas.push([campo, nota, ayuda]); });
        return;
      }
      var v = clave.indexOf("review.") === 0 ? get(revision, clave.split(".")[1]) : get(spec, clave);
      if (clave === "kind" && v === null) v = "cuestionario";
      datos.filas.push([campo, v, ayuda]);
    });

    var secc = hoja(SECCIONES, ["Código", "Título", "Instrucciones"], [14, 30, 70]);
    (get(spec, "sections") || []).forEach(function (s) { secc.filas.push([get(s, "id"), get(s, "title"), get(s, "instructions")]); });

    var opc = hoja(OPCIONES, ["Grupo", "Valor", "Texto"], [18, 10, 40]);
    var grupos = get(spec, "option_sets") || {};
    Object.keys(grupos).forEach(function (g) { grupos[g].forEach(function (o) { opc.filas.push([g, o.value, o.label]); }); });

    var preg = hoja(PREGUNTAS, COLUMNAS_PREGUNTAS.map(function (c) { return c[0]; }),
                    [12, 10, 14, 60, 28, 11, 10, 14, 9, 9, 7, 11, 16, 14, 16, 18, 12, 26, 14, 40]);
    (get(spec, "sections") || []).forEach(function (s) {
      (get(s, "items") || []).forEach(function (it) { preg.filas.push(filaPregunta(it, s.id)); });
    });
    preg.listas.push([3, NOMBRES_TIPOS]);
    [6, 7, 8, 12].forEach(function (col) { preg.listas.push([col, ["sí", "no"]]); });
    preg.listas.push([16, ["suma", "cuántas"]]);

    var esc = hoja(ESCALAS, COLUMNAS_ESCALAS.map(function (c) { return c[0]; }), [12, 22, 30, 12, 14, 10, 20, 14, 10, 16]);
    var ran = hoja(RANGOS, ["Escala", "Desde", "Hasta", "Nivel"], [12, 10, 10, 30]);
    var ale = hoja(ALERTAS, ["Escala", "Condición", "Texto"], [12, 18, 60]);
    ((get(spec, "scoring") || {}).scales || []).forEach(function (e) {
      var preguntas = get(e, "items", "all") === "all" ? "todas" : e.items.join(", ");
      esc.filas.push([e.id, get(e, "label"), preguntas, get(e, "method") === "mean" ? "promedio" : "suma",
                      get(e, "multiplier"), get(e, "decimals"), get(e, "max_missing"),
                      ({ ignore: "ignorar", prorate: "prorratear" })[get(e, "missing_rule")] || null,
                      get(e, "primary") ? "sí" : null, get(e, "relevant_change")]);
      (get(e, "bands") || []).forEach(function (b) { ran.filas.push([e.id, b.low, b.high, b.label]); });
      condiciones(get(e, "alerts")).forEach(function (a) { ale.filas.push([e.id, conditionText(a), get(a, "text")]); });
    });
    esc.listas.push([4, ["suma", "promedio"]], [8, ["prorratear", "ignorar"]], [9, ["sí", "no"]]);

    var ayuda = hoja("Ayuda de columnas", ["Hoja", "Columna", "Qué va"], [18, 24, 80]);
    COLUMNAS_PREGUNTAS.forEach(function (c) { ayuda.filas.push([PREGUNTAS, c[0], c[1]]); });
    COLUMNAS_ESCALAS.forEach(function (c) { ayuda.filas.push([ESCALAS, c[0], c[1]]); });
    return libro;
  }

  function filaPregunta(it, seccion) {
    var opciones = get(it, "options");
    if (Array.isArray(opciones)) opciones = textoOpciones(opciones);
    var etiquetas = get(it, "labels") || {};
    var alertas = condiciones(get(it, "alert"));
    var alerta = alertas.map(conditionText).join(" o ") || null;
    var textoAlerta = alertas.map(function (a) { return get(a, "text", ""); }).join(" | ") || null;
    var mostrar = condiciones(get(it, "show_if")).map(conditionText).join(" y ") || null;
    return [
      it.id, seccion, TIPOS_INV[it.type] || it.type, get(it, "text"), opciones,
      get(it, "required") === false && it.type !== "info" ? "no" : null,
      get(it, "reverse") ? "sí" : null,
      get(it, "score") === false ? "no" : null,
      get(it, "min"), get(it, "max"), get(it, "step"),
      get(it, "integer") ? "sí" : null,
      get(etiquetas, "min"), get(etiquetas, "mid"), get(etiquetas, "max"),
      get(it, "multi_score") === "count" ? "cuántas" : null,
      get(it, "max_length"), mostrar, alerta, textoAlerta
    ];
  }

  // ── Zip ──────────────────────────────────────────────────────────────────

  var utf8 = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  var deUtf8 = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;

  var TABLA_CRC = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = TABLA_CRC[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  // Lee el directorio central; devuelve {nombre: Uint8Array} ya descomprimido
  async function leerZip(bytes, inflar) {
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var fin = -1;
    for (var i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { fin = i; break; }
    }
    if (fin < 0) throw new Error("no es un archivo de Excel (.xlsx)");
    var total = dv.getUint16(fin + 10, true);
    var pos = dv.getUint32(fin + 16, true);
    var archivos = {};
    for (var k = 0; k < total; k++) {
      if (dv.getUint32(pos, true) !== 0x02014b50) throw new Error("el archivo está dañado");
      var metodo = dv.getUint16(pos + 10, true);
      var comprimido = dv.getUint32(pos + 20, true);
      var largoNombre = dv.getUint16(pos + 28, true), largoExtra = dv.getUint16(pos + 30, true), largoComent = dv.getUint16(pos + 32, true);
      var local = dv.getUint32(pos + 42, true);
      var nombre = deUtf8.decode(bytes.subarray(pos + 46, pos + 46 + largoNombre));
      pos += 46 + largoNombre + largoExtra + largoComent;
      if (dv.getUint32(local, true) !== 0x04034b50) throw new Error("el archivo está dañado");
      var inicio = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      var datos = bytes.subarray(inicio, inicio + comprimido);
      if (!/\.(xml|rels)$/i.test(nombre)) continue;         // imágenes y demás: no hacen falta
      if (metodo === 0) archivos[nombre] = datos;
      else if (metodo === 8) archivos[nombre] = await inflar(datos);
      else throw new Error("el archivo usa una compresión que no se puede leer");
    }
    return archivos;
  }

  function escribirZip(archivos) {
    var partes = [], central = [], desplazamiento = 0;
    Object.keys(archivos).forEach(function (nombre) {
      var datos = archivos[nombre];
      var nombreB = utf8.encode(nombre);
      var crc = crc32(datos);
      var local = new Uint8Array(30 + nombreB.length);
      var dl = new DataView(local.buffer);
      dl.setUint32(0, 0x04034b50, true); dl.setUint16(4, 20, true); dl.setUint16(6, 0x0800, true);
      dl.setUint16(8, 0, true); dl.setUint16(10, 0, true); dl.setUint16(12, 0x21, true);
      dl.setUint32(14, crc, true); dl.setUint32(18, datos.length, true); dl.setUint32(22, datos.length, true);
      dl.setUint16(26, nombreB.length, true); dl.setUint16(28, 0, true);
      local.set(nombreB, 30);
      var cab = new Uint8Array(46 + nombreB.length);
      var dc = new DataView(cab.buffer);
      dc.setUint32(0, 0x02014b50, true); dc.setUint16(4, 20, true); dc.setUint16(6, 20, true); dc.setUint16(8, 0x0800, true);
      dc.setUint16(10, 0, true); dc.setUint16(12, 0, true); dc.setUint16(14, 0x21, true);
      dc.setUint32(16, crc, true); dc.setUint32(20, datos.length, true); dc.setUint32(24, datos.length, true);
      dc.setUint16(28, nombreB.length, true); dc.setUint32(42, desplazamiento, true);
      cab.set(nombreB, 46);
      partes.push(local, datos);
      central.push(cab);
      desplazamiento += local.length + datos.length;
    });
    var tamCentral = central.reduce(function (s, c) { return s + c.length; }, 0);
    var fin = new Uint8Array(22);
    var df = new DataView(fin.buffer);
    df.setUint32(0, 0x06054b50, true);
    df.setUint16(8, central.length, true); df.setUint16(10, central.length, true);
    df.setUint32(12, tamCentral, true); df.setUint32(16, desplazamiento, true);
    var todo = partes.concat(central, [fin]);
    var salida = new Uint8Array(todo.reduce(function (s, p) { return s + p.length; }, 0));
    var o = 0;
    todo.forEach(function (p) { salida.set(p, o); o += p.length; });
    return salida;
  }

  // ── XML mínimo (el de Excel es regular; sin DTD ni entidades propias) ────

  function desescapar(t) {
    return t.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, function (_, e) {
      if (e[0] === "#") return String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" }[e];
    }).replace(/_x([0-9A-Fa-f]{4})_/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); });
  }
  function xml(texto) {
    var raiz = { nombre: "#raiz", attrs: {}, hijos: [], texto: "" };
    var pila = [raiz];
    var re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    var m;
    while ((m = re.exec(texto))) {
      var arriba = pila[pila.length - 1];
      if (m[1] !== undefined) { arriba.texto += m[1]; continue; }
      if (m[6] !== undefined) { arriba.texto += desescapar(m[6]); continue; }
      if (!m[3]) continue;
      var nombre = m[3].indexOf(":") >= 0 ? m[3].split(":").pop() : m[3];
      if (m[2]) { if (pila.length > 1) pila.pop(); continue; }
      var attrs = {};
      var ra = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, a;
      while ((a = ra.exec(m[4] || ""))) attrs[a[1]] = desescapar(a[2] !== undefined ? a[2] : a[3]);
      var nodo = { nombre: nombre, attrs: attrs, hijos: [], texto: "" };
      arriba.hijos.push(nodo);
      if (!m[5]) pila.push(nodo);
    }
    return raiz;
  }
  function hijos(nodo, nombre) { return nodo ? nodo.hijos.filter(function (h) { return h.nombre === nombre; }) : []; }
  function hijo(nodo, nombre) { return hijos(nodo, nombre)[0] || null; }
  function textoDe(nodo) {
    if (!nodo || nodo.nombre === "rPh") return "";            // lectura fonética: no es parte del texto
    if (!nodo.hijos.length) return nodo.texto;
    return nodo.hijos.map(textoDe).join("");
  }

  function ruta(base, destino) {
    if (destino[0] === "/") return destino.slice(1);
    var partes = base.split("/").slice(0, -1);
    destino.split("/").forEach(function (p) { if (p === "..") partes.pop(); else if (p !== ".") partes.push(p); });
    return partes.join("/");
  }

  // Como openpyxl: formatos 14–22 y 45–47, o uno propio con d, m, y, h o s
  // fuera de comillas y corchetes (fechas y horas)
  function esFormatoFecha(id, propios) {
    if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return true;
    var codigo = propios[id];
    if (!codigo) return false;
    var limpio = codigo.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
    return /[dmyhs]/i.test(limpio);
  }
  function fechaDeSerie(n) {
    if (n < 1) return "1900-01-01";              // solo hora: openpyxl la da como hora
    var base = Date.UTC(1899, 11, n < 61 ? 31 : 30);
    var d = new Date(base + Math.floor(n) * 86400000);
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
  }

  function columnaDe(ref) {
    var m = /^([A-Z]+)/.exec(ref || "");
    if (!m) return null;
    var n = 0;
    for (var i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64);
    return n - 1;
  }
  function filaDe(ref) { var m = /(\d+)$/.exec(ref || ""); return m ? Number(m[1]) - 1 : null; }

  // .xlsx (bytes) → [{nombre, filas: [[valor, …]]}]
  async function readXlsx(bytes, inflar) {
    var zip = await leerZip(bytes, inflar);
    function leer(nombre) {
      var datos = zip[nombre];
      if (!datos) throw new Error("no es un archivo de Excel (.xlsx)");
      // Como cualquier lector de XML (y openpyxl en la app): \r\n y \r sueltos
      // cuentan como \n. En Windows los textos con salto de línea traían \r\n.
      return xml(deUtf8.decode(datos).replace(/\r\n?/g, "\n"));
    }
    var libroXml = leer("xl/workbook.xml");
    var rels = {};
    if (zip["xl/_rels/workbook.xml.rels"]) {
      hijos(hijo(leer("xl/_rels/workbook.xml.rels"), "Relationships"), "Relationship").forEach(function (r) { rels[r.attrs.Id] = r.attrs.Target; });
    }
    var compartidos = [];
    if (zip["xl/sharedStrings.xml"]) {
      compartidos = hijos(hijo(leer("xl/sharedStrings.xml"), "sst"), "si").map(textoDe);
    }
    var estilosFecha = [];
    if (zip["xl/styles.xml"]) {
      var estilos = hijo(leer("xl/styles.xml"), "styleSheet");
      var propios = {};
      hijos(hijo(estilos, "numFmts"), "numFmt").forEach(function (f) { propios[Number(f.attrs.numFmtId)] = f.attrs.formatCode; });
      estilosFecha = hijos(hijo(estilos, "cellXfs"), "xf").map(function (xf) { return esFormatoFecha(Number(xf.attrs.numFmtId || 0), propios); });
    }
    var hojas = [];
    hijos(hijo(hijo(libroXml, "workbook"), "sheets"), "sheet").forEach(function (s) {
      var id = s.attrs["r:id"] || Object.keys(s.attrs).filter(function (k) { return /:id$/.test(k); }).map(function (k) { return s.attrs[k]; })[0];
      var destino = rels[id];
      if (!destino) return;
      var archivo = ruta("xl/workbook.xml", destino);
      if (!zip[archivo]) return;
      var datosHoja = hijo(hijo(leer(archivo), "worksheet"), "sheetData");
      var filasHoja = [];
      var siguienteFila = 0;
      hijos(datosHoja, "row").forEach(function (r) {
        var nf = r.attrs.r ? Number(r.attrs.r) - 1 : siguienteFila;
        siguienteFila = nf + 1;
        var fila = [];
        var siguienteCol = 0;
        hijos(r, "c").forEach(function (c) {
          var col = c.attrs.r ? columnaDe(c.attrs.r) : siguienteCol;
          if (c.attrs.r && filaDe(c.attrs.r) !== null) nf = filaDe(c.attrs.r);
          siguienteCol = col + 1;
          var t = c.attrs.t || "n";
          var v = hijo(c, "v");
          var val = null;
          if (t === "s") val = v ? compartidos[Number(textoDe(v))] : null;
          else if (t === "inlineStr") val = textoDe(hijo(c, "is"));
          else if (t === "str" || t === "e") val = v ? textoDe(v) : null;
          else if (t === "b") val = v ? textoDe(v) === "1" : null;
          else if (t === "d") val = v ? textoDe(v).slice(0, 10) : null;
          else if (v && textoDe(v) !== "") {
            val = Number(textoDe(v));
            if (estilosFecha[Number(c.attrs.s || 0)]) val = fechaDeSerie(val);
          }
          while (fila.length < col) fila.push(null);
          fila[col] = val;
        });
        while (filasHoja.length < nf) filasHoja.push([]);
        filasHoja[nf] = fila;
      });
      hojas.push({ nombre: s.attrs.name || "", filas: filasHoja });
    });
    return hojas;
  }

  function esc(t) {
    return String(t).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function letra(col) {
    var s = "";
    col += 1;
    while (col > 0) { var r = (col - 1) % 26; s = String.fromCharCode(65 + r) + s; col = Math.floor((col - 1) / 26); }
    return s;
  }

  // [{nombre, filas, anchos, encabezado, listas}] → .xlsx (bytes)
  function writeXlsx(libro) {
    var archivos = {};
    var cabXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    var NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    var NSR = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    archivos["[Content_Types].xml"] = cabXml +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      libro.map(function (_, i) {
        return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
      }).join("") + "</Types>";
    archivos["_rels/.rels"] = cabXml +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      "</Relationships>";
    archivos["xl/workbook.xml"] = cabXml + "<workbook " + NS + " " + NSR + "><sheets>" +
      libro.map(function (h, i) { return '<sheet name="' + esc(h.nombre) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join("") +
      "</sheets></workbook>";
    archivos["xl/_rels/workbook.xml.rels"] = cabXml +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      libro.map(function (_, i) {
        return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
      }).join("") +
      '<Relationship Id="rId' + (libro.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      "</Relationships>";
    // Estilos: 0 normal, 1 encabezado (negrita, fondo azul claro), 2 texto ajustado, 3 título de la guía
    archivos["xl/styles.xml"] = cabXml + "<styleSheet " + NS + ">" +
      '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="14"/><name val="Calibri"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFE8F2FC"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
      '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
    libro.forEach(function (h, i) {
      var ajustada = h.nombre === DATOS ? 1 : h.nombre === PREGUNTAS ? 3 : -1;
      var x = cabXml + "<worksheet " + NS + " " + NSR + ">";
      if (h.encabezado) x += '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>';
      if (h.anchos && h.anchos.length) {
        x += "<cols>" + h.anchos.map(function (a, k) { return '<col min="' + (k + 1) + '" max="' + (k + 1) + '" width="' + a + '" customWidth="1"/>'; }).join("") + "</cols>";
      }
      x += "<sheetData>";
      h.filas.forEach(function (fila, nf) {
        x += '<row r="' + (nf + 1) + '">';
        fila.forEach(function (v, col) {
          if (vacio(v)) return;
          var ref = letra(col) + (nf + 1);
          var estilo = h.guia && nf === 0 ? 3 : h.encabezado && nf === 0 ? 1 : (col === ajustada ? 2 : 0);
          var s = estilo ? ' s="' + estilo + '"' : "";
          if (typeof v === "number" && isFinite(v)) x += '<c r="' + ref + '"' + s + "><v>" + v + "</v></c>";
          else if (typeof v === "boolean") x += '<c r="' + ref + '"' + s + ' t="b"><v>' + (v ? 1 : 0) + "</v></c>";
          else {
            var t = String(v);
            var preservar = /^\s|\s$|\n/.test(t) ? ' xml:space="preserve"' : "";
            x += '<c r="' + ref + '"' + s + ' t="inlineStr"><is><t' + preservar + ">" + esc(t) + "</t></is></c>";
          }
        });
        x += "</row>";
      });
      x += "</sheetData>";
      if (h.listas && h.listas.length) {
        x += '<dataValidations count="' + h.listas.length + '">' + h.listas.map(function (l) {
          var c = letra(l[0] - 1);
          return '<dataValidation type="list" allowBlank="1" sqref="' + c + "2:" + c + '300"><formula1>"' + esc(l[1].join(",")) + '"</formula1></dataValidation>';
        }).join("") + "</dataValidations>";
      }
      x += "</worksheet>";
      archivos["xl/worksheets/sheet" + (i + 1) + ".xml"] = x;
    });
    var bytes = {};
    Object.keys(archivos).forEach(function (k) { bytes[k] = utf8.encode(archivos[k]); });
    return escribirZip(bytes);
  }

  // Descompresión en el navegador
  async function inflarNavegador(datos) {
    var flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(flujo).arrayBuffer());
  }

  async function readFile(bytes, inflar) {
    var libro;
    try { libro = await readXlsx(bytes, inflar || inflarNavegador); }
    catch (exc) { return { spec: null, errors: ["No se pudo abrir la hoja de cálculo: " + (exc && exc.message ? exc.message : exc)], warnings: [] }; }
    return readWorkbook(libro);
  }

  function fileName(spec) { return F.fileName(spec, false).replace(/\.bmpack$/, ".xlsx"); }

  var api = {
    readWorkbook: readWorkbook, specToWorkbook: specToWorkbook, readXlsx: readXlsx, writeXlsx: writeXlsx,
    readFile: readFile, parseCondition: parseCondition, conditionText: conditionText, fileName: fileName,
    puedeLeer: typeof DecompressionStream !== "undefined"
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.BMHoja = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
