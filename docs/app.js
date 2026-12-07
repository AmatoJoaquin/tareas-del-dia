// Lógica de interfaz. Todo texto de usuario se inserta con textContent.
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var K_PREFS = 'tareas.prefs';
  var K_CACHE = 'tareas.cache';
  var PRIO_ORDER = { alta: 0, media: 1, baja: 2 };
  var PRIO_LABEL = { alta: 'Alta', media: 'Media', baja: 'Baja' };
  var ESTADO_LABEL = { pendiente: 'Pendiente', en_curso: 'En curso', completada: 'Completada' };
  var STALE_MS = 60000;

  var state = {
    tasks: [],
    loaded: false,
    loading: false,
    loadError: '',
    readonly: false,
    lastLoad: 0,
    view: 'hoy',
    fEstado: '',
    fPrioridad: '',
    fCategoria: '',
    orden: 'vencimiento',
    editId: null,
    deleteId: null,
    expanded: {},
    busyIds: {}
  };

  // ------------------------------------------------------------ utilidades

  function el(tag, opts, children) {
    var n = document.createElement(tag);
    opts = opts || {};
    Object.keys(opts).forEach(function (k) {
      if (k === 'class') n.className = opts[k];
      else if (k === 'text') n.textContent = opts[k];
      else if (k === 'on') Object.keys(opts.on).forEach(function (ev) { n.addEventListener(ev, opts.on[ev]); });
      else if (opts[k] === true) n.setAttribute(k, '');
      else if (opts[k] !== false && opts[k] != null) n.setAttribute(k, opts[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dateStr(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return dateStr(new Date()); }
  function dayNum(s) { return Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000); }
  function dueLabel(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || 'Sin fecha';
    var diff = dayNum(s) - dayNum(today());
    if (diff === 0) return 'Hoy';
    if (diff === 1) return 'Mañana';
    if (diff === -1) return 'Ayer';
    return s.slice(8, 10) + '/' + s.slice(5, 7);
  }
  function isDone(t) { return t.estado === 'completada'; }
  function isOverdue(t) { return !isDone(t) && t.vencimiento < today(); }
  function doneToday(t) {
    if (!isDone(t) || !t.completada) return false;
    var d = new Date(t.completada);
    return !isNaN(d) && dateStr(d) === today();
  }

  function loadPrefs() {
    try {
      var p = JSON.parse(Api.lsGet(K_PREFS) || '{}');
      if (['hoy', 'pendientes', 'completadas', 'todas'].indexOf(p.view) !== -1) state.view = p.view;
      if (typeof p.fEstado === 'string') state.fEstado = p.fEstado;
      if (typeof p.fPrioridad === 'string') state.fPrioridad = p.fPrioridad;
      if (typeof p.fCategoria === 'string') state.fCategoria = p.fCategoria;
      if (p.orden === 'prioridad' || p.orden === 'vencimiento') state.orden = p.orden;
    } catch (e) { /* preferencias inválidas */ }
  }
  function savePrefs() {
    Api.lsSet(K_PREFS, JSON.stringify({ view: state.view, fEstado: state.fEstado, fPrioridad: state.fPrioridad, fCategoria: state.fCategoria, orden: state.orden }));
  }
  function readCache() {
    try {
      var c = JSON.parse(Api.lsGet(K_CACHE) || 'null');
      return c && Array.isArray(c.tasks) ? c.tasks : null;
    } catch (e) { return null; }
  }
  function writeCache() { Api.lsSet(K_CACHE, JSON.stringify({ tasks: state.tasks, at: Date.now() })); }

  function toast(msg, isError) {
    var t = el('div', { class: 'toast' + (isError ? ' toast--error' : ''), text: msg });
    $('toasts').appendChild(t);
    setTimeout(function () { t.remove(); }, isError ? 7000 : 2800);
  }

  function setErr(id, msg, inputId) {
    $(id).textContent = msg || '';
    var inp = $(inputId);
    if (msg) inp.setAttribute('aria-invalid', 'true'); else inp.removeAttribute('aria-invalid');
  }

  function busy(btn, on, label) {
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = 'Guardando…'; btn.disabled = true; }
    else { btn.textContent = label || btn.dataset.label || btn.textContent; btn.disabled = false; }
  }

  function configured() { return !!(Api.getUrl() && Api.getKey()); }

  // ------------------------------------------------------------ validación

  function validate(f, p, errs) {
    var ok = true;
    var titulo = f.titulo.value.trim();
    if (!titulo) { setErr(errs.titulo, 'El título es obligatorio.', f.titulo.id); ok = false; }
    else if (titulo.length > 200) { setErr(errs.titulo, 'Máximo 200 caracteres.', f.titulo.id); ok = false; }
    else setErr(errs.titulo, '', f.titulo.id);

    if (!f.fecha.value) { if (errs.fecha) setErr(errs.fecha, 'La fecha es obligatoria.', f.fecha.id); ok = false; }
    else if (errs.fecha) setErr(errs.fecha, '', f.fecha.id);

    if (f.detalle.value.trim().length > 2000) { setErr(errs.detalle, 'Máximo 2000 caracteres.', f.detalle.id); ok = false; }
    else setErr(errs.detalle, '', f.detalle.id);

    if (f.categoria.value.trim().length > 50) { setErr(errs.categoria, 'Máximo 50 caracteres.', f.categoria.id); ok = false; }
    else setErr(errs.categoria, '', f.categoria.id);
    return ok;
  }

  function formFields(prefix) {
    return {
      titulo: $(prefix + '-titulo'), fecha: $(prefix + '-fecha'), detalle: $(prefix + '-detalle'),
      prioridad: $(prefix + '-prioridad'), estado: $(prefix + '-estado'), categoria: $(prefix + '-categoria')
    };
  }
  function formErrs(prefix) {
    return { titulo: prefix + '-titulo-err', fecha: prefix + '-fecha-err', detalle: prefix + '-detalle-err', categoria: prefix + '-categoria-err' };
  }
  function readForm(f) {
    return {
      titulo: f.titulo.value.trim(), detalle: f.detalle.value.trim(), vencimiento: f.fecha.value,
      prioridad: f.prioridad.value, estado: f.estado.value, categoria: f.categoria.value.trim()
    };
  }

  // ------------------------------------------------------------ datos

  function upsert(task) {
    var i = state.tasks.findIndex(function (t) { return t.id === task.id; });
    if (i === -1) state.tasks.push(task); else state.tasks[i] = task;
    writeCache();
  }

  function setReadonly(v) {
    state.readonly = v;
    $('offline-banner').hidden = !v;
    $('add-fieldset').disabled = v;
    $('btn-refresh').disabled = false;
  }

  async function load(opts) {
    opts = opts || {};
    if (!configured()) { openConnect(false); return; }
    if (state.loading) return;
    var cached = readCache();
    state.loading = true;
    state.loadError = '';
    if (!state.loaded && !state.tasks.length) render();
    try {
      if (navigator.onLine === false) throw Object.assign(new Error('offline'), { code: 'NETWORK' });
      state.tasks = await Api.callApi('list');
      state.lastLoad = Date.now();
      state.loaded = true;
      writeCache();
      setReadonly(false);
      if (opts.manual) toast('Lista actualizada');
    } catch (err) {
      if (err.code === 'NETWORK' || err.code === 'TIMEOUT') {
        if (cached) {
          state.tasks = cached;
          state.loaded = true;
          setReadonly(true);
        } else {
          state.loadError = 'No se pudo cargar la lista y no hay una copia guardada. Revisá la conexión e intentá de nuevo.';
        }
        if (opts.manual) toast(err.message, true);
      } else if (err.code === 'AUTH') {
        toast(err.message, true);
        openConnect(false);
      } else {
        state.loadError = err.message;
        toast(err.message, true);
      }
    } finally {
      state.loading = false;
      render();
    }
  }

  async function mutate(action, payload) {
    if (state.readonly) { toast('Sin conexión: no se pueden hacer cambios.', true); throw new Error('readonly'); }
    try {
      var data = await Api.callApi(action, payload);
      state.lastLoad = Date.now();
      return data;
    } catch (err) {
      if (err.code === 'AUTH') openConnect(false);
      if (err.code === 'NOT_FOUND') load();
      toast(err.message, true);
      throw err;
    }
  }

  async function changeStatus(task, estado) {
    if (state.busyIds[task.id]) return;
    state.busyIds[task.id] = true;
    render();
    try {
      var t = await mutate('setStatus', { id: task.id, estado: estado });
      upsert(t);
      toast(estado === 'completada' ? 'Tarea completada' : 'Tarea actualizada');
    } catch (e) { /* ya notificado */ }
    delete state.busyIds[task.id];
    render();
  }

  // ------------------------------------------------------------ filtrado y orden

  function cmpDue(a, b) { return a.vencimiento < b.vencimiento ? -1 : a.vencimiento > b.vencimiento ? 1 : 0; }
  function cmpPrio(a, b) { return PRIO_ORDER[a.prioridad] - PRIO_ORDER[b.prioridad]; }
  function sorter() {
    return state.orden === 'prioridad'
      ? function (a, b) { return cmpPrio(a, b) || cmpDue(a, b); }
      : function (a, b) { return cmpDue(a, b) || cmpPrio(a, b); };
  }

  function visibleTasks() {
    var list = state.tasks.filter(function (t) {
      if (state.view === 'hoy') { if (!(isDone(t) ? doneToday(t) : t.vencimiento <= today())) return false; }
      else if (state.view === 'pendientes') { if (isDone(t)) return false; }
      else if (state.view === 'completadas') { if (!isDone(t)) return false; }
      if (state.fEstado === 'vencida') { if (!isOverdue(t)) return false; }
      else if (state.fEstado && t.estado !== state.fEstado) return false;
      if (state.fPrioridad && t.prioridad !== state.fPrioridad) return false;
      if (state.fCategoria && t.categoria !== state.fCategoria) return false;
      return true;
    });
    list.sort(sorter());
    if (state.view === 'hoy') {
      // completadas hoy al final
      list = list.filter(function (t) { return !isDone(t); }).concat(list.filter(isDone));
    }
    return list;
  }

  // ------------------------------------------------------------ render

  function render() {
    renderSummary();
    renderCategories();
    renderTabs();
    renderList();
  }

  function renderSummary() {
    var c = { pendiente: 0, en_curso: 0, completada: 0, vencida: 0 };
    state.tasks.forEach(function (t) {
      c[t.estado] = (c[t.estado] || 0) + 1;
      if (isOverdue(t)) c.vencida++;
    });
    var items = [
      ['pendiente', 'Pendientes', ''], ['en_curso', 'En curso', ''],
      ['completada', 'Completadas', ''], ['vencida', 'Vencidas', ' count--late']
    ];
    var box = $('summary');
    box.replaceChildren.apply(box, items.map(function (it) {
      return el('button', {
        type: 'button', class: 'count' + it[2],
        'aria-label': it[1] + ': ' + c[it[0]] + '. Filtrar',
        on: { click: function () { state.view = 'todas'; state.fEstado = it[0]; savePrefs(); syncControls(); render(); } }
      }, [el('span', { class: 'count__n', text: String(c[it[0]]) }), el('span', { class: 'count__l', text: it[1] })]);
    }));
  }

  function renderCategories() {
    var cats = [];
    state.tasks.forEach(function (t) { if (t.categoria && cats.indexOf(t.categoria) === -1) cats.push(t.categoria); });
    cats.sort(function (a, b) { return a.localeCompare(b, 'es'); });
    var dl = $('categorias');
    dl.replaceChildren.apply(dl, cats.map(function (c) { return el('option', { value: c }); }));
    var sel = $('f-categoria');
    if (state.fCategoria && cats.indexOf(state.fCategoria) === -1 && state.loaded) state.fCategoria = '';
    var opts = [el('option', { value: '', text: 'Todas' })].concat(cats.map(function (c) { return el('option', { value: c, text: c }); }));
    sel.replaceChildren.apply(sel, opts);
    sel.value = state.fCategoria;
  }

  function renderTabs() {
    Array.prototype.forEach.call($('tabs').children, function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.view === state.view));
    });
  }

  var EMPTY = {
    hoy: 'No hay tareas para hoy. Agregá una arriba o mirá la vista Pendientes.',
    pendientes: 'No hay tareas pendientes. Agregá una desde el formulario de arriba.',
    completadas: 'Todavía no hay tareas completadas.',
    todas: 'Todavía no hay tareas. Agregá la primera desde el formulario de arriba.'
  };

  function renderList() {
    var status = $('list-status');
    var ul = $('list');
    if (state.loading && !state.loaded && !state.tasks.length) {
      status.textContent = 'Cargando tareas…'; status.hidden = false; ul.replaceChildren(); return;
    }
    if (state.loadError && !state.tasks.length) {
      status.textContent = state.loadError; status.hidden = false; ul.replaceChildren(); return;
    }
    var list = visibleTasks();
    if (!list.length) {
      var filtered = state.fEstado || state.fPrioridad || state.fCategoria;
      status.textContent = state.tasks.length && filtered ? 'Ninguna tarea coincide con los filtros.' : EMPTY[state.view];
      status.hidden = false;
      ul.replaceChildren();
      return;
    }
    status.hidden = true;
    ul.replaceChildren.apply(ul, list.map(taskItem));
  }

  function taskItem(t) {
    var done = isDone(t);
    var late = isOverdue(t);
    var locked = state.readonly || !!state.busyIds[t.id];

    var check = el('input', {
      type: 'checkbox', 'aria-label': (done ? 'Reabrir «' : 'Completar «') + t.titulo + '»',
      checked: done, disabled: locked,
      on: { change: function () { changeStatus(t, done ? 'pendiente' : 'completada'); } }
    });
    check.checked = done;

    var meta = el('div', { class: 'task__meta' }, [
      el('span', { class: late ? 'due--late' : '', text: dueLabel(t.vencimiento) }),
      late ? el('span', { class: 'badge badge--late', text: 'Vencida' }) : null,
      el('span', { class: 'prio prio--' + t.prioridad, text: PRIO_LABEL[t.prioridad] || t.prioridad }),
      el('span', { class: 'badge pill pill--' + t.estado, text: ESTADO_LABEL[t.estado] || t.estado }),
      t.categoria ? el('span', { class: 'badge', text: t.categoria }) : null
    ]);

    var main = el('div', { class: 'task__main' }, [el('h3', { class: 'task__title', text: t.titulo }), meta]);
    if (t.detalle) {
      var open = !!state.expanded[t.id];
      var long = t.detalle.length > 110 || t.detalle.indexOf('\n') !== -1;
      main.appendChild(el('p', { class: 'task__detail' + (open ? ' is-open' : ''), text: t.detalle }));
      if (long) {
        main.appendChild(el('button', {
          type: 'button', class: 'task__more', text: open ? 'Ver menos' : 'Ver más',
          'aria-expanded': String(open),
          on: { click: function () { state.expanded[t.id] = !open; renderList(); } }
        }));
      }
    }

    var sel = el('select', {
      'aria-label': 'Cambiar estado de «' + t.titulo + '»', disabled: locked,
      on: { change: function (e) { if (e.target.value !== t.estado) changeStatus(t, e.target.value); } }
    }, Object.keys(ESTADO_LABEL).map(function (k) { return el('option', { value: k, text: ESTADO_LABEL[k] }); }));
    sel.value = t.estado;

    var actions = el('div', { class: 'task__actions' }, [
      sel,
      el('button', { type: 'button', class: 'btn btn--sm', text: 'Editar', disabled: locked, 'aria-label': 'Editar «' + t.titulo + '»', on: { click: function () { openEdit(t); } } }),
      el('button', { type: 'button', class: 'btn btn--sm btn--danger-ghost', text: 'Eliminar', disabled: locked, 'aria-label': 'Eliminar «' + t.titulo + '»', on: { click: function () { openDelete(t); } } })
    ]);

    return el('li', { class: 'task task--' + t.prioridad + (done ? ' task--done' : '') }, [
      el('div', { class: 'task__check' }, [check]), main, actions
    ]);
  }

  // ------------------------------------------------------------ alta

  var add = formFields('add');
  async function onAdd(ev) {
    ev.preventDefault();
    var btn = $('add-submit');
    if (btn.disabled || state.readonly) return;
    if (!validate(add, null, formErrs('add'))) return;
    busy(btn, true);
    try {
      var t = await mutate('create', readForm(add));
      upsert(t);
      add.titulo.value = '';
      add.detalle.value = '';
      toast('Tarea guardada');
      render();
      add.titulo.focus();
    } catch (e) { /* ya notificado */ }
    busy(btn, false, 'Agregar');
  }

  // ------------------------------------------------------------ edición

  var edit = formFields('e');
  function openEdit(t) {
    state.editId = t.id;
    edit.titulo.value = t.titulo;
    edit.detalle.value = t.detalle;
    edit.fecha.value = t.vencimiento;
    edit.prioridad.value = t.prioridad;
    edit.estado.value = t.estado;
    edit.categoria.value = t.categoria;
    Object.keys(formErrs('e')).forEach(function (k) { setErr(formErrs('e')[k], '', edit[k].id); });
    $('dlg-edit').showModal();
    edit.titulo.focus();
  }
  async function onEdit(ev) {
    ev.preventDefault();
    var btn = $('e-submit');
    if (btn.disabled) return;
    if (!validate(edit, null, formErrs('e'))) return;
    busy(btn, true);
    try {
      var p = readForm(edit);
      p.id = state.editId;
      var t = await mutate('update', p);
      upsert(t);
      $('dlg-edit').close();
      toast('Tarea guardada');
      render();
    } catch (e) { /* ya notificado */ }
    busy(btn, false, 'Guardar');
  }

  // ------------------------------------------------------------ eliminación

  function openDelete(t) {
    state.deleteId = t.id;
    $('dlg-delete-msg').textContent = '¿Eliminar «' + t.titulo + '»? Esta acción no se puede deshacer.';
    $('dlg-delete').showModal();
    $('d-cancel').focus();
  }
  async function onDelete(ev) {
    ev.preventDefault();
    var btn = $('d-submit');
    if (btn.disabled) return;
    busy(btn, true);
    try {
      var r = await mutate('delete', { id: state.deleteId });
      state.tasks = state.tasks.filter(function (t) { return t.id !== r.id; });
      writeCache();
      $('dlg-delete').close();
      toast('Tarea eliminada');
      render();
    } catch (e) { /* ya notificado */ }
    busy(btn, false, 'Eliminar');
  }

  // ------------------------------------------------------------ conexión

  function openConnect(cancelable) {
    var d = $('dlg-connect');
    $('c-url').value = Api.getUrl();
    $('c-key').value = '';
    $('c-err').textContent = '';
    setErr('c-url-err', '', 'c-url');
    setErr('c-key-err', '', 'c-key');
    $('c-cancel').hidden = !cancelable;
    $('c-disconnect').hidden = !(cancelable && configured());
    d.dataset.cancelable = cancelable ? '1' : '';
    if (!d.open) d.showModal();
    $('c-url').focus();
  }
  async function onConnect(ev) {
    ev.preventDefault();
    var btn = $('c-submit');
    if (btn.disabled) return;
    var url = $('c-url').value.trim();
    var key = $('c-key').value.trim();
    var ok = true;
    if (!/^https:\/\/\S+$/.test(url)) { setErr('c-url-err', 'Ingresá una URL https válida del Web App.', 'c-url'); ok = false; } else setErr('c-url-err', '', 'c-url');
    if (!key) {
      // permitir conservar la clave guardada al editar solo la URL
      if (Api.getKey()) key = Api.getKey();
      else { setErr('c-key-err', 'La clave de acceso es obligatoria.', 'c-key'); ok = false; }
    } else setErr('c-key-err', '', 'c-key');
    if (!ok) return;
    busy(btn, true);
    $('c-err').textContent = '';
    try {
      var data = await Api.callApi('list', {}, { url: url, key: key });
      Api.saveCredentials(url, key);
      state.tasks = data;
      state.loaded = true;
      state.loadError = '';
      state.lastLoad = Date.now();
      writeCache();
      setReadonly(false);
      $('dlg-connect').close();
      toast('Conexión guardada');
      render();
    } catch (err) {
      $('c-err').textContent = err.message;
    }
    busy(btn, false, 'Probar y guardar');
  }
  function onDisconnect() {
    Api.clearKey();
    Api.lsDel(K_CACHE);
    state.tasks = [];
    state.loaded = false;
    setReadonly(false);
    render();
    openConnect(false);
  }

  // ------------------------------------------------------------ controles

  function syncControls() {
    $('f-estado').value = state.fEstado;
    $('f-prioridad').value = state.fPrioridad;
    $('f-orden').value = state.orden;
  }

  function bind() {
    $('add-form').addEventListener('submit', onAdd);
    $('edit-form').addEventListener('submit', onEdit);
    $('delete-form').addEventListener('submit', onDelete);
    $('connect-form').addEventListener('submit', onConnect);
    $('e-cancel').addEventListener('click', function () { $('dlg-edit').close(); });
    $('d-cancel').addEventListener('click', function () { $('dlg-delete').close(); });
    $('c-cancel').addEventListener('click', function () { $('dlg-connect').close(); });
    $('c-disconnect').addEventListener('click', onDisconnect);
    $('btn-settings').addEventListener('click', function () { openConnect(true); });
    $('btn-refresh').addEventListener('click', function () { load({ manual: true }); });
    $('dlg-connect').addEventListener('cancel', function (e) { if (!$('dlg-connect').dataset.cancelable) e.preventDefault(); });

    Array.prototype.forEach.call($('tabs').children, function (b) {
      b.addEventListener('click', function () { state.view = b.dataset.view; savePrefs(); render(); });
    });
    [['f-estado', 'fEstado'], ['f-prioridad', 'fPrioridad'], ['f-categoria', 'fCategoria'], ['f-orden', 'orden']].forEach(function (p) {
      $(p[0]).addEventListener('change', function (e) { state[p[1]] = e.target.value; savePrefs(); renderList(); });
    });

    window.addEventListener('online', function () { load({ manual: false }); });
    window.addEventListener('offline', function () {
      if (state.loaded) { setReadonly(true); render(); }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - state.lastLoad > STALE_MS) load(); else render();
    });
  }

  function init() {
    loadPrefs();
    bind();
    syncControls();
    add.fecha.value = today();
    if (window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches) add.titulo.focus();
    render();
    load();
  }

  init();
})();
