/**
 * Tareas del día - API HTTP sobre Google Sheets.
 * Capas: router (doGet/doPost) -> servicio (validación + reglas) -> repositorio (hoja).
 */

var SHEET_NAME = 'Tareas';
var HEADERS = ['id', 'titulo', 'detalle', 'vencimiento', 'prioridad', 'estado', 'categoria', 'creada', 'actualizada', 'completada'];
var PRIORIDADES = ['baja', 'media', 'alta'];
var ESTADOS = ['pendiente', 'en_curso', 'completada'];

// ---------------------------------------------------------------- setup

/** Ejecutar a mano una vez desde el editor. Idempotente. */
function setup() {
  var sheet = Repo.getSheet_(true);
  sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  sheet.getRange('D:D').setNumberFormat('@');

  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('API_KEY');
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('API_KEY', key);
  }
  Logger.log('Hoja "%s" lista.', SHEET_NAME);
  Logger.log('API_KEY: %s', key);
  Logger.log('Copiá esta clave y pegala en la app (Ajustes > Clave de acceso). Después implementá como Aplicación web (Ejecutar como: Yo, Acceso: Cualquier usuario) y copiá la URL que termina en /exec.');
}

// ---------------------------------------------------------------- router

function doGet() {
  return json_({ ok: true, data: { service: 'tareas', version: 1 } });
}

function doPost(e) {
  try {
    var req;
    try {
      req = JSON.parse((e && e.postData && e.postData.contents) || '');
    } catch (err) {
      throw new ApiError('BAD_REQUEST', 'La solicitud no es un JSON válido.');
    }
    if (!req || typeof req !== 'object' || Array.isArray(req)) {
      throw new ApiError('BAD_REQUEST', 'La solicitud no tiene el formato esperado.');
    }
    checkKey_(req.key);
    var payload = req.payload && typeof req.payload === 'object' ? req.payload : {};
    var handlers = {
      list: Service.list,
      create: Service.create,
      update: Service.update,
      setStatus: Service.setStatus,
      'delete': Service.remove
    };
    var fn = typeof req.action === 'string' && Object.prototype.hasOwnProperty.call(handlers, req.action) ? handlers[req.action] : null;
    if (!fn) throw new ApiError('BAD_REQUEST', 'Acción desconocida.');
    return json_({ ok: true, data: fn(payload) });
  } catch (err) {
    if (err instanceof ApiError) {
      return json_({ ok: false, error: { code: err.code, message: err.message } });
    }
    console.error(err && err.stack ? err.stack : String(err));
    return json_({ ok: false, error: { code: 'SERVER', message: 'Ocurrió un error en el servidor. Probá de nuevo en unos instantes.' } });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function ApiError(code, message) {
  this.code = code;
  this.message = message;
}
ApiError.prototype = Object.create(Error.prototype);
ApiError.prototype.name = 'ApiError';

function checkKey_(key) {
  var expected = PropertiesService.getScriptProperties().getProperty('API_KEY');
  if (!expected) throw new ApiError('AUTH', 'El servidor no tiene clave configurada. Ejecutá setup() en el editor de Apps Script.');
  if (typeof key !== 'string' || !constantTimeEquals_(key, expected)) {
    throw new ApiError('AUTH', 'Clave de acceso incorrecta.');
  }
}

function constantTimeEquals_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------- servicio

var Service = {
  list: function () {
    return Repo.all();
  },

  create: function (p) {
    var t = validate_({
      titulo: p.titulo,
      detalle: p.detalle,
      vencimiento: p.vencimiento,
      prioridad: p.prioridad === undefined || p.prioridad === '' ? 'media' : p.prioridad,
      estado: p.estado === undefined || p.estado === '' ? 'pendiente' : p.estado,
      categoria: p.categoria
    });
    var now = new Date().toISOString();
    t.id = Utilities.getUuid();
    t.creada = now;
    t.actualizada = now;
    t.completada = t.estado === 'completada' ? now : '';
    return withLock_(function () { return Repo.insert(t); });
  },

  update: function (p) {
    var id = requireId_(p);
    return withLock_(function () {
      var found = Repo.find(id);
      var merged = {};
      ['titulo', 'detalle', 'vencimiento', 'prioridad', 'estado', 'categoria'].forEach(function (k) {
        merged[k] = p[k] !== undefined ? p[k] : found.task[k];
      });
      var t = validate_(merged);
      return Repo.save(found.row, applyStatus_(found.task, t));
    });
  },

  setStatus: function (p) {
    var id = requireId_(p);
    if (ESTADOS.indexOf(p.estado) === -1) throw new ApiError('VALIDATION', 'El estado debe ser pendiente, en curso o completada.');
    return withLock_(function () {
      var found = Repo.find(id);
      var t = {};
      Object.keys(found.task).forEach(function (k) { t[k] = found.task[k]; });
      t.estado = p.estado;
      return Repo.save(found.row, applyStatus_(found.task, t));
    });
  },

  remove: function (p) {
    var id = requireId_(p);
    return withLock_(function () {
      var found = Repo.find(id);
      Repo.remove(found.row);
      return { id: id };
    });
  }
};

function requireId_(p) {
  if (typeof p.id !== 'string' || !p.id) throw new ApiError('BAD_REQUEST', 'Falta el identificador de la tarea.');
  return p.id;
}

/** Completa metadatos: conserva id/creada, actualiza fechas según cambio de estado. */
function applyStatus_(old, t) {
  var now = new Date().toISOString();
  t.id = old.id;
  t.creada = old.creada;
  t.actualizada = now;
  if (t.estado === 'completada') t.completada = old.estado === 'completada' && old.completada ? old.completada : now;
  else t.completada = '';
  return t;
}

function validate_(t) {
  var titulo = str_(t.titulo);
  if (!titulo) throw new ApiError('VALIDATION', 'El título es obligatorio.');
  if (titulo.length > 200) throw new ApiError('VALIDATION', 'El título no puede superar los 200 caracteres.');
  var detalle = str_(t.detalle);
  if (detalle.length > 2000) throw new ApiError('VALIDATION', 'El detalle no puede superar los 2000 caracteres.');
  var venc = str_(t.vencimiento);
  if (!venc) throw new ApiError('VALIDATION', 'La fecha de vencimiento es obligatoria.');
  if (!validDate_(venc)) throw new ApiError('VALIDATION', 'La fecha de vencimiento no es válida (formato aaaa-mm-dd).');
  if (PRIORIDADES.indexOf(t.prioridad) === -1) throw new ApiError('VALIDATION', 'La prioridad debe ser baja, media o alta.');
  if (ESTADOS.indexOf(t.estado) === -1) throw new ApiError('VALIDATION', 'El estado debe ser pendiente, en curso o completada.');
  var categoria = str_(t.categoria);
  if (categoria.length > 50) throw new ApiError('VALIDATION', 'La categoría no puede superar los 50 caracteres.');
  return { titulo: titulo, detalle: detalle, vencimiento: venc, prioridad: t.prioridad, estado: t.estado, categoria: categoria };
}

function str_(v) {
  return v === undefined || v === null ? '' : String(v).trim();
}

function validDate_(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
  var dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (err) {
    throw new ApiError('SERVER', 'El servidor está ocupado. Probá de nuevo en unos segundos.');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------- repositorio

var Repo = {
  getSheet_: function (create) {
    var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
    var ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) throw new ApiError('SERVER', 'No hay hoja de cálculo configurada. Definí SPREADSHEET_ID en las propiedades del script o usá un script vinculado a la hoja.');
    var sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet && create) sheet = ss.insertSheet(SHEET_NAME);
    if (!sheet) throw new ApiError('SERVER', 'No existe la hoja "' + SHEET_NAME + '". Ejecutá setup() en el editor de Apps Script.');
    return sheet;
  },

  all: function () {
    var values = Repo.getSheet_(false).getDataRange().getValues();
    var out = [];
    for (var i = 1; i < values.length; i++) {
      if (values[i][0] === '' || values[i][0] === null) continue;
      out.push(rowToTask_(values[i]));
    }
    return out;
  },

  /** Busca la fila (1-based) leyendo solo la columna A. */
  find: function (id) {
    var sheet = Repo.getSheet_(false);
    var last = sheet.getLastRow();
    if (last < 2) throw new ApiError('NOT_FOUND', 'La tarea no existe (puede haberse eliminado).');
    var ids = sheet.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === id) {
        var row = i + 2;
        var vals = sheet.getRange(row, 1, 1, HEADERS.length).getValues()[0];
        return { row: row, task: rowToTask_(vals) };
      }
    }
    throw new ApiError('NOT_FOUND', 'La tarea no existe (puede haberse eliminado).');
  },

  insert: function (t) {
    var sheet = Repo.getSheet_(false);
    var row = sheet.getLastRow() + 1;
    sheet.getRange(row, 1, 1, HEADERS.length).setValues([taskToRow_(t)]);
    return t;
  },

  save: function (row, t) {
    Repo.getSheet_(false).getRange(row, 1, 1, HEADERS.length).setValues([taskToRow_(t)]);
    return t;
  },

  remove: function (row) {
    Repo.getSheet_(false).deleteRow(row);
  }
};

function rowToTask_(r) {
  var t = {};
  HEADERS.forEach(function (h, i) {
    var v = r[i];
    if (v instanceof Date) {
      v = h === 'vencimiento' ? Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd') : v.toISOString();
    }
    t[h] = v === null || v === undefined ? '' : String(v);
  });
  return t;
}

function taskToRow_(t) {
  return HEADERS.map(function (h) { return safe_(t[h] === undefined ? '' : t[h]); });
}

/** Evita que Sheets interprete el texto como fórmula. */
function safe_(v) {
  v = String(v);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}
