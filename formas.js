/*
 * formas.js — Motor del formato 2 en JavaScript (sin pantallas).
 *
 * Es una copia FIEL de src/bm_clinic/services/forms.py (validate, items,
 * visible_ids, check_answer, score) para que el editor web de estudiantes
 * revise y califique igual que la app. Los mensajes son los mismos, letra
 * por letra: tests/test_editor_web.py corre este archivo con node sobre los
 * mismos ejemplos que Python y compara. Si cambias una regla en forms.py,
 * cámbiala aquí también (la prueba lo detecta).
 *
 * Además arma los paquetes: la ENTREGA del estudiante (con sus datos, solo
 * para el profesor) y la VERSIÓN FINAL (sin datos de estudiantes, autor
 * «BMetric»). Decisión del proyecto, 2026-12-09.
 */
(function (root) {
  "use strict";

  var FORMAT = "bmetric-cuestionario";
  var FORMAT_VERSION = 2;
  var PACKAGE_FORMAT = "bmetric-paquete";
  var KINDS = ["cuestionario", "registro"];
  var ITEM_TYPES = ["single", "yesno", "multi", "slider", "number",
                    "text", "longtext", "date", "time", "info"];
  var SCORABLE = ["single", "yesno", "multi", "slider", "number"];
  var REVERSIBLE = ["single", "yesno", "slider"];
  var OPS = ["eq", "ne", "gt", "gte", "lt", "lte", "in", "includes", "answered"];
  var METHODS = ["sum", "mean"];
  var MISSING_RULES = ["prorate", "ignore"];
  var MAX_ITEMS = 300, MAX_SECTIONS = 50, MAX_OPTIONS = 30, MAX_SCALES = 30;
  var MAX_TEXT = 1000, MAX_LONG_TEXT = 5000;
  var DEFAULT_TEXT_LENGTH = { text: 500, longtext: 5000 };
  var YESNO_OPTIONS = [{ value: 1, label: "Sí" }, { value: 0, label: "No" }];
  // Integrados en la app: un paquete no puede usar esas abreviaturas ni ids
  var BUILTIN = ["phq-9", "gad-7", "phq9", "gad7"];
  var AUTHOR = "BMetric";

  var ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
  var TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  // ── Ayudas para imitar a Python ─────────────────────────────────────────

  function has(o, k) { return isDict(o) && Object.prototype.hasOwnProperty.call(o, k); }
  function get(o, k, d) { return has(o, k) ? o[k] : d; }
  function isDict(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function isNone(v) { return v === null || v === undefined; }
  function isNumber(v) { return typeof v === "number" && isFinite(v); }
  function isInt(v) { return typeof v === "number" && Number.isInteger(v); }
  function len(s) { return Array.from(s).length; }
  function text(v, limit) {
    return typeof v === "string" && len(v) <= (limit === undefined ? MAX_TEXT : limit);
  }
  function inList(v, lista) { return lista.indexOf(v) >= 0; }
  // Verdad «a la Python»: vacíos ([], {}, "", 0, None) son falsos
  function truthy(v) {
    if (isNone(v) || v === false || v === 0 || v === "") return false;
    if (Array.isArray(v)) return v.length > 0;
    if (isDict(v)) return Object.keys(v).length > 0;
    return true;
  }
  // Cómo imprime Python un valor dentro de un f-string
  function py(v) {
    if (isNone(v)) return "None";
    if (v === true) return "True";
    if (v === false) return "False";
    if (Array.isArray(v)) return "[" + v.map(pyRepr).join(", ") + "]";
    return String(v);
  }
  function pyRepr(v) { return typeof v === "string" ? "'" + v + "'" : py(v); }
  function deepEq(a, b) {
    if (a === b) return true;
    if (Array.isArray(a) && Array.isArray(b)) {
      return a.length === b.length && a.every(function (x, i) { return deepEq(x, b[i]); });
    }
    return false;
  }
  function copy(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function sum(lista) { return lista.reduce(function (a, b) { return a + b; }, 0); }

  // Redondeo «mitad hacia arriba» como Decimal(str(x)).quantize(ROUND_HALF_UP)
  function round(valor, decimales) {
    var s = Math.abs(valor).toString(), r;
    if (s.indexOf("e") >= 0) {
      r = Math.round(Math.abs(valor) * Math.pow(10, decimales)) / Math.pow(10, decimales);
    } else {
      r = Math.round(Number(s + "e" + decimales));
      r = Number(r + "e-" + decimales);
    }
    return valor < 0 && r !== 0 ? -r : r;
  }

  function conditions(v) {
    if (isNone(v)) return [];
    return Array.isArray(v) ? v : [v];
  }

  // ── Validación ──────────────────────────────────────────────────────────

  function where(n, item) { return "Pregunta " + n + " («" + py(get(item, "id", "?")) + "»)"; }

  function resolveOptions(item, optionSets) {
    var opciones = get(item, "options");
    if (typeof opciones === "string") return get(optionSets, opciones);
    if (isNone(opciones) && get(item, "type") === "yesno") return YESNO_OPTIONS;
    return opciones;
  }

  function checkOptions(opciones, donde, res, exactly) {
    if (!Array.isArray(opciones) || opciones.length < 2) {
      res.errors.push(donde + ": necesita al menos dos opciones.");
      return;
    }
    if (opciones.length > MAX_OPTIONS) res.errors.push(donde + ": tiene más de " + MAX_OPTIONS + " opciones.");
    if (exactly !== undefined && exactly !== null && opciones.length !== exactly) {
      res.errors.push(donde + ": Sí/No lleva exactamente " + exactly + " opciones.");
    }
    var valores = [];
    for (var i = 0; i < opciones.length; i++) {
      var o = opciones[i];
      if (!isDict(o) || !isNumber(get(o, "value"))) {
        res.errors.push(donde + ": cada opción necesita un «value» numérico.");
        return;
      }
      if (typeof get(o, "label") !== "string" || !o.label.trim() || !text(o.label, 200)) {
        res.errors.push(donde + ": hay una opción sin texto (o con más de 200 letras).");
        return;
      }
      valores.push(o.value);
    }
    if (new Set(valores).size !== valores.length) res.errors.push(donde + ": hay opciones con el mismo valor.");
  }

  function checkCondition(cond, donde, anteriores, res, needsItem) {
    if (needsItem === undefined) needsItem = true;
    if (!isDict(cond)) {
      res.errors.push(donde + ": una condición debe tener «op» y «value».");
      return;
    }
    var op = get(cond, "op");
    if (!inList(op, OPS)) {
      res.errors.push(donde + ": la condición «" + py(op) + "» no existe (usa " + OPS.slice().sort().join(", ") + ").");
      return;
    }
    if (needsItem) {
      var ref = get(cond, "item");
      if (typeof ref !== "string" || !has(anteriores, ref)) {
        res.errors.push(donde + ": la condición usa «" + py(ref) + "», que no es una pregunta anterior.");
        return;
      }
      var tipo = get(anteriores[ref], "type");
      if (op === "includes" && tipo !== "multi") {
        res.errors.push(donde + ": «includes» solo sirve con preguntas de selección múltiple.");
      }
      if (tipo === "info") res.errors.push(donde + ": «" + ref + "» es solo texto y no tiene respuesta.");
    }
    if (op === "answered") return;
    var valor = get(cond, "value");
    if (op === "in") {
      if (!Array.isArray(valor) || !valor.length) res.errors.push(donde + ": «in» necesita una lista de valores.");
    } else if (inList(op, ["gt", "gte", "lt", "lte"])) {
      if (!isNumber(valor)) res.errors.push(donde + ": «" + op + "» necesita un número.");
    } else if (isNone(valor)) {
      res.errors.push(donde + ": a la condición le falta «value».");
    }
  }

  function checkItem(item, n, optionSets, anteriores, res) {
    if (!isDict(item)) {
      res.errors.push("Pregunta " + n + ": no tiene la forma de una pregunta.");
      return;
    }
    var donde = where(n, item);
    var tipo = get(item, "type");
    if (!inList(tipo, ITEM_TYPES)) {
      res.errors.push(donde + ": el tipo «" + py(tipo) + "» no existe (usa " + ITEM_TYPES.join(", ") + ").");
      return;
    }
    var texto = get(item, "text");
    if (typeof texto !== "string" || !texto.trim()) {
      res.errors.push(donde + ": falta el texto.");
    } else if (!text(texto, tipo === "info" ? MAX_LONG_TEXT : MAX_TEXT)) {
      res.errors.push(donde + ": el texto es demasiado largo.");
    }
    if (inList(tipo, ["single", "multi", "yesno"])) {
      if (typeof get(item, "options") === "string" && !has(optionSets, item.options)) {
        res.errors.push(donde + ": no existe el grupo de opciones «" + item.options + "».");
      } else {
        checkOptions(resolveOptions(item, optionSets), donde, res, tipo === "yesno" ? 2 : null);
      }
    }
    if (tipo === "multi" && !inList(get(item, "multi_score", "sum"), ["sum", "count"])) {
      res.errors.push(donde + ": «multi_score» debe ser «sum» o «count».");
    }
    var lo, hi;
    if (tipo === "slider") {
      lo = get(item, "min", 0); hi = get(item, "max", 100);
      var paso = get(item, "step", 1);
      if (!(isNumber(lo) && isNumber(hi) && isNumber(paso)) || lo >= hi || paso <= 0) {
        res.errors.push(donde + ": la barra necesita mínimo < máximo y un paso mayor que 0.");
      }
      var etiquetas = get(item, "labels", {});
      if (!isDict(etiquetas) || !Object.keys(etiquetas).every(function (k) { return text(etiquetas[k], 200); })) {
        res.errors.push(donde + ": «labels» debe tener textos cortos para min, mid y max.");
      }
    }
    if (tipo === "number") {
      lo = get(item, "min"); hi = get(item, "max");
      if ((!isNone(lo) && !isNumber(lo)) || (!isNone(hi) && !isNumber(hi)) ||
          (!isNone(lo) && !isNone(hi) && lo > hi)) {
        res.errors.push(donde + ": el mínimo y el máximo deben ser números, mínimo ≤ máximo.");
      }
    }
    if (tipo === "text" || tipo === "longtext") {
      var largo = get(item, "max_length", DEFAULT_TEXT_LENGTH[tipo]);
      if (!isInt(largo) || largo < 1 || largo > MAX_LONG_TEXT) {
        res.errors.push(donde + ": «max_length» debe ser un entero entre 1 y " + MAX_LONG_TEXT + ".");
      }
    }
    if (truthy(get(item, "reverse")) && !inList(tipo, REVERSIBLE)) {
      res.errors.push(donde + ": solo se invierten preguntas de opción, Sí/No o barra.");
    }
    conditions(get(item, "show_if")).forEach(function (c) {
      checkCondition(c, donde + ", «show_if»", anteriores, res);
    });
    var alertas = conditions(get(item, "alert"));
    if (alertas.length && !inList(tipo, SCORABLE)) {
      res.errors.push(donde + ": solo las preguntas con respuesta numérica llevan alerta.");
    }
    alertas.forEach(function (a) {
      checkCondition(a, donde + ", alerta", anteriores, res, false);
      if (isDict(a) && !text(get(a, "text", ""), 300)) {
        res.errors.push(donde + ": el texto de la alerta es demasiado largo.");
      }
    });
  }

  function items(spec) {
    var grupos = truthy(get(spec, "option_sets")) ? spec.option_sets : {};
    var resultado = [];
    var secciones = truthy(get(spec, "sections")) ? spec.sections : [];
    secciones.forEach(function (seccion) {
      var lista = truthy(get(seccion, "items")) ? seccion.items : [];
      lista.forEach(function (item) {
        var it = copy(item);
        var tipo = get(it, "type");
        if (inList(tipo, ["single", "multi", "yesno"])) it.options = copy(resolveOptions(it, grupos));
        if (tipo === "slider") {
          if (!has(it, "min")) it.min = 0;
          if (!has(it, "max")) it.max = 100;
          if (!has(it, "step")) it.step = 1;
        }
        if (has(DEFAULT_TEXT_LENGTH, tipo) && !has(it, "max_length")) it.max_length = DEFAULT_TEXT_LENGTH[tipo];
        it.required = tipo === "info" ? false : get(it, "required", true);
        it.section = get(seccion, "id");
        resultado.push(it);
      });
    });
    return resultado;
  }

  function bounds(item) {
    var tipo = item.type, valores;
    if (tipo === "single" || tipo === "yesno") {
      valores = item.options.map(function (o) { return o.value; });
      return [Math.min.apply(null, valores), Math.max.apply(null, valores)];
    }
    if (tipo === "multi") {
      valores = item.options.map(function (o) { return o.value; });
      if (get(item, "multi_score", "sum") === "count") return [0, valores.length];
      return [sum(valores.filter(function (v) { return v < 0; })),
              sum(valores.filter(function (v) { return v > 0; }))];
    }
    if (tipo === "slider") return [item.min, item.max];
    if (tipo === "number" && !isNone(get(item, "min")) && !isNone(get(item, "max"))) return [item.min, item.max];
    return null;
  }

  function scaleItems(spec, scale, todas) {
    todas = todas || items(spec);
    if (deepEq(get(scale, "items", "all"), "all")) {
      return todas.filter(function (i) { return inList(get(i, "type"), SCORABLE) && truthy(get(i, "score", true)); });
    }
    var porId = {};
    todas.forEach(function (i) { porId[get(i, "id")] = i; });
    var lista = truthy(get(scale, "items")) ? scale.items : [];
    return lista.filter(function (x) { return has(porId, x); }).map(function (x) { return porId[x]; });
  }

  function scaleRange(spec, scale, todas) {
    var lista = scaleItems(spec, scale, todas), limites = [];
    for (var i = 0; i < lista.length; i++) {
      var b = bounds(lista[i]);
      if (b === null) return null;
      limites.push(b);
    }
    if (!limites.length) return null;
    var lo = sum(limites.map(function (b) { return b[0]; }));
    var hi = sum(limites.map(function (b) { return b[1]; }));
    if (get(scale, "method", "sum") === "mean") { lo /= limites.length; hi /= limites.length; }
    var m = get(scale, "multiplier", 1);
    lo *= m; hi *= m;
    var d = get(scale, "decimals", 0);
    return [round(Math.min(lo, hi), d), round(Math.max(lo, hi), d)];
  }

  function checkScale(scale, n, spec, todas, res) {
    if (!isDict(scale)) {
      res.errors.push("Escala " + n + ": no tiene la forma de una escala.");
      return;
    }
    var nombre = "Escala «" + py(truthy(get(scale, "label")) ? scale.label : get(scale, "id", n)) + "»";
    if (typeof get(scale, "id") !== "string" || !ID_RE.test(scale.id)) {
      res.errors.push(nombre + ": el código debe ser de minúsculas, números, - o _.");
    }
    if (typeof get(scale, "label") !== "string" || !scale.label.trim()) res.errors.push(nombre + ": falta el nombre («label»).");
    if (!inList(get(scale, "method", "sum"), METHODS)) {
      res.errors.push(nombre + ": el método debe ser «sum» (suma) o «mean» (promedio).");
    }
    if (!inList(get(scale, "missing_rule", "prorate"), MISSING_RULES)) {
      res.errors.push(nombre + ": «missing_rule» debe ser «prorate» o «ignore».");
    }
    var faltantes = get(scale, "max_missing", 0);
    if (!isInt(faltantes) || faltantes < 0) res.errors.push(nombre + ": «max_missing» debe ser un entero de 0 o más.");
    var multiplicador = get(scale, "multiplier", 1);
    if (!isNumber(multiplicador) || multiplicador === 0) {
      res.errors.push(nombre + ": «multiplier» debe ser un número distinto de 0.");
      return;
    }
    var decimales = get(scale, "decimals", 0);
    if (!isInt(decimales) || decimales < 0 || decimales > 3) {
      res.errors.push(nombre + ": «decimals» debe ser 0, 1, 2 o 3.");
      return;
    }
    var lista = get(scale, "items", "all");
    var porId = {};
    todas.forEach(function (i) { porId[get(i, "id")] = i; });
    if (lista !== "all") {
      if (!Array.isArray(lista) || !lista.length) {
        res.errors.push(nombre + ": «items» debe ser «all» o una lista de preguntas.");
        return;
      }
      lista.forEach(function (x) {
        var it = typeof x === "string" && has(porId, x) ? porId[x] : null;
        if (it === null) res.errors.push(nombre + ": la pregunta «" + py(x) + "» no existe.");
        else if (!inList(get(it, "type"), SCORABLE)) res.errors.push(nombre + ": la pregunta «" + x + "» no tiene respuesta numérica.");
      });
      if (new Set(lista).size !== lista.length) res.errors.push(nombre + ": una pregunta aparece dos veces.");
    }
    var calificables = scaleItems(spec, scale, todas);
    if (!calificables.length) {
      res.errors.push(nombre + ": no tiene preguntas que califiquen.");
      return;
    }
    if (faltantes >= calificables.length) {
      res.errors.push(nombre + ": «max_missing» debe ser menor que el número de preguntas.");
    }
    var rangos = truthy(get(scale, "bands")) ? scale.bands : [];
    if (!Array.isArray(rangos)) {
      res.errors.push(nombre + ": «bands» debe ser una lista.");
      return;
    }
    var paso = Math.pow(10, -decimales), anterior = null;
    for (var i = 0; i < rangos.length; i++) {
      var b = rangos[i];
      if (!isDict(b) || !isNumber(get(b, "low")) || !isNumber(get(b, "high")) ||
          typeof get(b, "label") !== "string" || !b.label.trim()) {
        res.errors.push(nombre + ": cada rango necesita «low», «high» y «label».");
        return;
      }
      if (b.low > b.high) {
        res.errors.push(nombre + ": el rango «" + b.label + "» empieza después de donde termina.");
        return;
      }
      if (anterior !== null && Math.abs(b.low - (anterior.high + paso)) > 1e-9) {
        res.errors.push(nombre + ": los rangos deben seguirse sin huecos ni encimarse; " +
                        "revisa «" + anterior.label + "» y «" + b.label + "».");
        return;
      }
      anterior = b;
    }
    var rango = scaleRange(spec, scale, todas);
    if (rangos.length && rango !== null) {
      if (rangos[0].low > rango[0] || rangos[rangos.length - 1].high < rango[1]) {
        res.errors.push(nombre + ": los rangos deben cubrir de " + rango[0] + " a " + rango[1] +
                        " (van de " + rangos[0].low + " a " + rangos[rangos.length - 1].high + ").");
      }
    }
    if (!rangos.length && get(spec, "kind", "cuestionario") === "cuestionario") {
      res.warnings.push(nombre + ": no tiene rangos de interpretación.");
    }
    conditions(get(scale, "alerts")).forEach(function (a) {
      checkCondition(a, nombre + ", alerta", {}, res, false);
    });
    var cambio = get(scale, "relevant_change");
    if (!isNone(cambio) && (!isNumber(cambio) || cambio <= 0)) {
      res.errors.push(nombre + ": «relevant_change» debe ser un número mayor que 0.");
    }
  }

  function validate(spec) {
    var res = { errors: [], warnings: [] };
    if (!isDict(spec) || get(spec, "format") !== FORMAT) {
      res.errors.push("No es un cuestionario de BMetric Clinic.");
      return res;
    }
    var version = get(spec, "format_version");
    if (!isInt(version) || version < 2) {
      res.errors.push("Falta «format_version»: 2.");
      return res;
    }
    if (version > FORMAT_VERSION) {
      res.errors.push("El cuestionario se hizo con una versión más nueva de BMetric Clinic. Actualiza la app.");
      return res;
    }
    if (typeof get(spec, "id") !== "string" || !ID_RE.test(spec.id)) {
      res.errors.push("El código («id») debe ser de minúsculas, números, - o _ (hasta 40).");
    }
    if (!inList(get(spec, "kind", "cuestionario"), KINDS)) res.errors.push("«kind» debe ser «cuestionario» o «registro».");
    [["short", "la abreviatura"], ["name", "el nombre"], ["version", "la versión"], ["license", "la licencia"]]
      .forEach(function (par) {
        var v = get(spec, par[0]);
        if (typeof v !== "string" || !v.trim()) res.errors.push("Falta " + par[1] + " («" + par[0] + "»).");
        else if (!text(v, 500)) res.errors.push("«" + par[0] + "» es demasiado largo.");
      });
    ["instructions", "measures", "source", "language"].forEach(function (campo) {
      if (has(spec, campo) && !text(spec[campo], MAX_LONG_TEXT)) {
        res.errors.push("«" + campo + "» debe ser texto (hasta " + MAX_LONG_TEXT + " letras).");
      }
    });
    if (has(spec, "authors") && !text(spec.authors, 500)) res.errors.push("«authors» debe ser texto (hasta 500 letras).");
    var revision = get(spec, "review", {});
    if (!isDict(revision) || !Object.keys(revision).every(function (k) { return text(revision[k], 500); })) {
      res.errors.push("«review» debe tener textos cortos (licencia, texto, clinical, date).");
    }
    var notas = get(spec, "notes", []);
    if (!Array.isArray(notas) || !notas.every(function (x) { return text(x); })) {
      res.errors.push("«notes» debe ser una lista de textos.");
    }
    var minutos = get(spec, "minutes", 1);
    if (!isInt(minutos) || minutos < 1 || minutos > 240) res.errors.push("«minutes» debe ser un entero entre 1 y 240.");

    var grupos = get(spec, "option_sets", {});
    if (!isDict(grupos)) {
      res.errors.push("«option_sets» debe ser un diccionario de grupos de opciones.");
      grupos = {};
    }
    Object.keys(grupos).forEach(function (g) { checkOptions(grupos[g], "Grupo de opciones «" + g + "»", res); });

    var secciones = get(spec, "sections");
    if (!Array.isArray(secciones) || !secciones.length) {
      res.errors.push("No tiene secciones con preguntas.");
      return res;
    }
    if (secciones.length > MAX_SECTIONS) res.errors.push("Tiene más de " + MAX_SECTIONS + " secciones.");
    var idsSeccion = new Set(), idsPregunta = new Set(), anteriores = {}, n = 0;
    secciones.forEach(function (seccion, s0) {
      var s = s0 + 1;
      if (!isDict(seccion) || !Array.isArray(get(seccion, "items")) || !seccion.items.length) {
        res.errors.push("Sección " + s + ": no tiene preguntas.");
        return;
      }
      var sid = get(seccion, "id");
      if (typeof sid !== "string" || !ID_RE.test(sid)) {
        res.errors.push("Sección " + s + ": el código debe ser de minúsculas, números, - o _.");
      } else if (idsSeccion.has(sid)) {
        res.errors.push("Sección " + s + ": el código «" + sid + "» se repite.");
      }
      idsSeccion.add(sid);
      ["title", "instructions"].forEach(function (campo) {
        if (has(seccion, campo) && !text(seccion[campo], MAX_LONG_TEXT)) {
          res.errors.push("Sección " + s + ": «" + campo + "» debe ser texto.");
        }
      });
      seccion.items.forEach(function (item) {
        n += 1;
        if (isDict(item)) {
          var iid = get(item, "id");
          if (typeof iid !== "string" || !ID_RE.test(iid)) {
            res.errors.push("Pregunta " + n + ": el código debe ser de minúsculas, números, - o _.");
          } else if (idsPregunta.has(iid)) {
            res.errors.push("Pregunta " + n + ": el código «" + iid + "» se repite.");
          }
          idsPregunta.add(iid);
        }
        checkItem(item, n, grupos, anteriores, res);
        if (isDict(item) && typeof get(item, "id") === "string") anteriores[item.id] = item;
      });
    });
    if (n > MAX_ITEMS) res.errors.push("Tiene más de " + MAX_ITEMS + " preguntas.");
    var contestable = secciones.some(function (sec) {
      return isDict(sec) && (truthy(get(sec, "items")) ? sec.items : []).some(function (i) {
        return isDict(i) && get(i, "type") !== "info";
      });
    });
    if (n && !contestable) res.errors.push("No tiene ninguna pregunta que se pueda contestar.");
    if (res.errors.length) return res;

    var todas = items(spec);
    var indicador = get(spec, "indicator");
    if (!isNone(indicador)) {
      var it = todas.filter(function (i) { return get(i, "id") === indicador; })[0];
      if (!it || !inList(get(it, "type"), SCORABLE)) {
        res.errors.push("«indicator»: «" + py(indicador) + "» debe ser una pregunta con respuesta numérica.");
      }
    }
    var calificacion = get(spec, "scoring", {});
    if (!isDict(calificacion)) {
      res.errors.push("«scoring» debe tener una lista «scales».");
      return res;
    }
    var escalas = get(calificacion, "scales", []);
    if (!Array.isArray(escalas)) {
      res.errors.push("«scoring» debe tener una lista «scales».");
      return res;
    }
    if (escalas.length > MAX_SCALES) res.errors.push("Tiene más de " + MAX_SCALES + " escalas.");
    if (!escalas.length && get(spec, "kind", "cuestionario") === "cuestionario") {
      res.warnings.push("No tiene escalas: se guardan las respuestas pero no hay puntaje.");
    }
    var vistos = new Set();
    escalas.forEach(function (escala, k0) {
      var k = k0 + 1;
      checkScale(escala, k, spec, todas, res);
      if (isDict(escala)) {
        if (vistos.has(get(escala, "id"))) res.errors.push("Escala " + k + ": el código «" + py(get(escala, "id")) + "» se repite.");
        vistos.add(get(escala, "id"));
      }
    });
    if (escalas.filter(function (e) { return isDict(e) && truthy(get(e, "primary")); }).length > 1) {
      res.errors.push("Solo una escala puede ser la principal («primary»).");
    }
    return res;
  }

  // ── Respuestas y calificación ───────────────────────────────────────────

  function test(op, actual, esperado) {
    if (op === "answered") return !isNone(actual) && actual !== "";
    if (isNone(actual)) return false;
    if (op === "eq") return deepEq(actual, esperado);
    if (op === "ne") return !deepEq(actual, esperado);
    if (op === "in") return Array.isArray(esperado) && esperado.some(function (x) { return deepEq(actual, x); });
    if (op === "includes") return Array.isArray(actual) && actual.some(function (x) { return deepEq(x, esperado); });
    if (!isNumber(actual) || typeof esperado !== "number") return false;
    if (op === "gt") return actual > esperado;
    if (op === "gte") return actual >= esperado;
    if (op === "lt") return actual < esperado;
    if (op === "lte") return actual <= esperado;
    return false;
  }

  function visibleIds(spec, answers, todas) {
    todas = todas || items(spec);
    var visibles = new Set();
    todas.forEach(function (it) {
      var ok = conditions(get(it, "show_if")).every(function (c) {
        return visibles.has(get(c, "item")) && test(c.op, get(answers, c.item), get(c, "value"));
      });
      if (ok) visibles.add(it.id);
    });
    return visibles;
  }

  function validDate(v) {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    var d = new Date(v + "T00:00:00Z");
    return !isNaN(d) && d.toISOString().slice(0, 10) === v;
  }

  function checkAnswer(item, valor) {
    var tipo = item.type, validos;
    if (tipo === "info") return "esta pregunta no lleva respuesta";
    if (typeof valor === "boolean") return "valor inválido";
    if (tipo === "single" || tipo === "yesno") {
      return item.options.some(function (o) { return o.value === valor; }) ? null : "opción inexistente";
    }
    if (tipo === "multi") {
      validos = item.options.map(function (o) { return o.value; });
      if (!Array.isArray(valor) || valor.some(function (v) { return typeof v === "boolean" || validos.indexOf(v) < 0; }) ||
          new Set(valor).size !== valor.length) return "selección inválida";
      return null;
    }
    if (tipo === "slider") {
      if (!isNumber(valor) || valor < item.min || valor > item.max) return "fuera de la barra";
      var pasos = (valor - item.min) / item.step;
      return Math.abs(pasos - Math.round(pasos)) < 1e-6 ? null : "no cae en un paso de la barra";
    }
    if (tipo === "number") {
      if (!isNumber(valor)) return "no es un número";
      if (truthy(get(item, "integer")) && !Number.isInteger(valor)) return "debe ser entero";
      if (!isNone(get(item, "min")) && valor < item.min) return "menor que el mínimo";
      if (!isNone(get(item, "max")) && valor > item.max) return "mayor que el máximo";
      return null;
    }
    if (tipo === "text" || tipo === "longtext") {
      return typeof valor === "string" && len(valor) <= item.max_length ? null : "texto inválido o muy largo";
    }
    if (tipo === "date") return validDate(valor) ? null : "fecha inválida";
    if (tipo === "time") return typeof valor === "string" && TIME_RE.test(valor) ? null : "hora inválida";
    return "tipo desconocido";
  }

  function empty(valor, item) {
    if (isNone(valor) || valor === "") return true;
    return Array.isArray(valor) && valor.length === 0 && item.type !== "multi";
  }

  function itemValue(item, valor) {
    if (empty(valor, item)) return null;
    var tipo = item.type;
    if (!inList(tipo, SCORABLE)) return null;
    if (tipo === "multi") {
      if (!Array.isArray(valor)) return null;
      return get(item, "multi_score", "sum") === "count" ? valor.length : sum(valor);
    }
    if (!isNumber(valor)) return null;
    if (truthy(get(item, "reverse"))) {
      var b = bounds(item);
      return b[0] + b[1] - valor;
    }
    return valor;
  }

  function bandFor(scale, valor) {
    if (isNone(valor)) return "";
    var rangos = truthy(get(scale, "bands")) ? scale.bands : [];
    var b = rangos.filter(function (r) { return r.low <= valor && valor <= r.high; })[0];
    return b ? b.label : "";
  }

  function primaryScale(spec) {
    var escalas = (truthy(get(spec, "scoring")) && truthy(get(spec.scoring, "scales"))) ? spec.scoring.scales : [];
    return escalas.filter(function (e) { return truthy(get(e, "primary")); })[0] || escalas[0] || null;
  }

  function score(spec, answers) {
    var todas = items(spec);
    var visibles = visibleIds(spec, answers, todas);
    var principal = primaryScale(spec);
    var res = { scales: {}, alerts: [], primary: principal ? principal.id : null, total: null, band: "" };
    todas.forEach(function (it) {
      if (!visibles.has(it.id)) return;
      var valor = get(answers, it.id);
      if (checkAnswer(it, valor) !== null) return;
      conditions(get(it, "alert")).forEach(function (a) {
        if (test(a.op, valor, get(a, "value"))) res.alerts.push({ source: it.id, text: a.text || "Respuesta de alerta: revisar." });
      });
    });
    var escalas = (truthy(get(spec, "scoring")) && truthy(get(spec.scoring, "scales"))) ? spec.scoring.scales : [];
    escalas.forEach(function (escala) {
      var lista = scaleItems(spec, escala, todas).filter(function (i) { return visibles.has(i.id); });
      var valores = [];
      lista.forEach(function (it) {
        var valor = get(answers, it.id);
        if (checkAnswer(it, valor) === null) {
          var v = itemValue(it, valor);
          if (v !== null) valores.push(v);
        }
      });
      var faltan = lista.length - valores.length, puntaje = null;
      if (valores.length && faltan <= get(escala, "max_missing", 0)) {
        var bruto;
        if (get(escala, "method", "sum") === "mean") {
          bruto = sum(valores) / valores.length;
        } else {
          bruto = sum(valores);
          if (faltan && get(escala, "missing_rule", "prorate") === "prorate") bruto = bruto * lista.length / valores.length;
        }
        puntaje = round(bruto * get(escala, "multiplier", 1), get(escala, "decimals", 0));
      }
      res.scales[escala.id] = { id: escala.id, label: escala.label, score: puntaje,
                                band: bandFor(escala, puntaje), answered: valores.length,
                                missing: faltan, items: lista.length };
      if (puntaje !== null) {
        conditions(get(escala, "alerts")).forEach(function (a) {
          if (test(a.op, puntaje, get(a, "value"))) res.alerts.push({ source: escala.id, text: a.text || "Puntaje de alerta: revisar." });
        });
      }
    });
    if (res.primary && res.scales[res.primary]) {
      res.total = res.scales[res.primary].score;
      res.band = res.scales[res.primary].band;
    }
    return res;
  }

  // ── Paquetes: entrega del estudiante y versión final ────────────────────

  function slug(textoLibre) {
    return String(textoLibre || "").normalize("NFD").replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }

  // Código del cuestionario a partir de la abreviatura (EP-8 → ep-8)
  function specId(short) {
    var limpio = slug(short).toLowerCase().slice(0, 40).replace(/^[-_]+/, "");
    return ID_RE.test(limpio) ? limpio : "cuestionario";
  }

  // Nombre del archivo: el del instrumento, nunca el de los estudiantes
  function fileName(spec, entrega) {
    var nombre = slug(get(spec, "name", "")).slice(0, 60) || "Cuestionario";
    var corto = slug(get(spec, "short", ""));
    return nombre + (corto ? "_" + corto : "") + (entrega ? "_entrega" : "") + ".bmpack";
  }

  function entregaProblems(entrega) {
    var problemas = [];
    var autores = isDict(entrega) && Array.isArray(entrega.autores) ? entrega.autores : [];
    if (!autores.length) problemas.push("Autores: agrega al menos un autor con nombre y correo.");
    autores.forEach(function (a, i) {
      var quien = "Autor " + (i + 1);
      if (!a || typeof a.nombre !== "string" || !a.nombre.trim()) problemas.push(quien + ": falta el nombre.");
      if (!a || typeof a.correo !== "string" || !EMAIL_RE.test(a.correo.trim())) {
        problemas.push(quien + ": el correo no está completo.");
      }
    });
    return problemas;
  }

  function buildPackage(spec, entrega) {
    var s = copy(spec);
    s.authors = AUTHOR;
    var paquete = {
      format: PACKAGE_FORMAT, format_version: FORMAT_VERSION, id: s.id,
      name: s.name, version: s.version, author: AUTHOR, license: s.license,
      description: s.measures || "",
      contents: [{ type: get(s, "kind", "cuestionario"), spec: s }]
    };
    if (entrega) paquete.entrega = copy(entrega);
    return paquete;
  }

  // Lo que revisa la app al importar, más lo del paquete
  function validatePackage(paquete) {
    var res = { errors: [], warnings: [] };
    if (!isDict(paquete) || paquete.format !== PACKAGE_FORMAT) {
      res.errors.push("No es un paquete de BMetric Clinic.");
      return res;
    }
    var contenido = Array.isArray(paquete.contents) ? paquete.contents : [];
    var formas = contenido.filter(function (c) { return isDict(c) && isDict(c.spec); });
    if (!formas.length) {
      res.errors.push("El paquete no trae ningún cuestionario del formato 2.");
      return res;
    }
    var elemento = formas[0], spec = elemento.spec;
    var check = validate(spec);
    res.errors = res.errors.concat(check.errors);
    res.warnings = res.warnings.concat(check.warnings);
    if (check.errors.length) return res;
    if (get(spec, "kind", "cuestionario") !== elemento.type) {
      res.errors.push("El elemento dice «" + py(elemento.type) + "» pero la definición dice «" + get(spec, "kind", "cuestionario") + "».");
    }
    if (inList(spec.short.toLowerCase(), BUILTIN) || inList(spec.id, BUILTIN)) {
      res.errors.push("«" + spec.short + "» ya existe en la app: usa otra abreviatura.");
    }
    return res;
  }

  // Del archivo abierto: la definición y, si es una entrega, sus datos
  function readPackage(paquete) {
    if (isDict(paquete) && paquete.format === FORMAT) return { spec: paquete, entrega: null, extra: 0 };
    if (!isDict(paquete) || paquete.format !== PACKAGE_FORMAT) throw new Error("No es un paquete de BMetric Clinic.");
    var formas = (Array.isArray(paquete.contents) ? paquete.contents : [])
      .filter(function (c) { return isDict(c) && isDict(c.spec); });
    if (!formas.length) throw new Error("El paquete no trae cuestionarios del formato 2 (los del formato anterior no se editan aquí).");
    return { spec: copy(formas[0].spec), entrega: isDict(paquete.entrega) ? copy(paquete.entrega) : null,
             extra: formas.length - 1 };
  }

  var api = {
    FORMAT: FORMAT, FORMAT_VERSION: FORMAT_VERSION, ITEM_TYPES: ITEM_TYPES, SCORABLE: SCORABLE,
    REVERSIBLE: REVERSIBLE, ID_RE: ID_RE, AUTHOR: AUTHOR, YESNO_OPTIONS: YESNO_OPTIONS,
    validate: validate, items: items, scaleRange: scaleRange, visibleIds: visibleIds,
    checkAnswer: checkAnswer, score: score, round: round,
    specId: specId, fileName: fileName, entregaProblems: entregaProblems,
    buildPackage: buildPackage, validatePackage: validatePackage, readPackage: readPackage
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.BMForms = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
