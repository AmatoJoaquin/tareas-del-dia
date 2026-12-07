// Cliente HTTP para el Web App de Apps Script y acceso seguro a localStorage.
(function () {
  var K_URL = 'tareas.apiUrl';
  var K_KEY = 'tareas.apiKey';
  var TIMEOUT_MS = 20000;

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* ignorar */ } }

  function getUrl() {
    return (lsGet(K_URL) || (window.APP_CONFIG && window.APP_CONFIG.API_URL) || '').trim();
  }
  function getKey() { return (lsGet(K_KEY) || '').trim(); }
  function saveCredentials(url, key) { lsSet(K_URL, url.trim()); lsSet(K_KEY, key.trim()); }
  function clearKey() { lsDel(K_KEY); }

  function ApiError(code, message) {
    var e = new Error(message);
    e.code = code;
    return e;
  }

  // override permite probar credenciales antes de guardarlas.
  async function callApi(action, payload, override) {
    var url = override ? override.url : getUrl();
    var key = override ? override.key : getKey();
    if (!url || !key) throw ApiError('CONFIG', 'Falta configurar la URL y la clave de acceso.');

    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, TIMEOUT_MS);
    var res, text;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ key: key, action: action, payload: payload || {} }),
        redirect: 'follow',
        signal: ctrl.signal
      });
      text = await res.text();
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw ApiError('TIMEOUT', 'La solicitud tardó demasiado. Revisá la conexión e intentá de nuevo.');
      }
      throw ApiError('NETWORK', 'No se pudo conectar. Revisá la conexión a internet y que la URL sea correcta.');
    } finally {
      clearTimeout(timer);
    }

    var body;
    try { body = JSON.parse(text); } catch (err) { body = null; }
    if (!body || typeof body !== 'object') {
      throw ApiError('BAD_RESPONSE', 'La respuesta no es válida. Revisá que el Web App esté publicado con acceso "Cualquier usuario" y que la URL termine en /exec.');
    }
    if (!body.ok) {
      var er = body.error || {};
      throw ApiError(er.code || 'SERVER', er.message || 'Ocurrió un error inesperado.');
    }
    return body.data;
  }

  window.Api = { callApi: callApi, getUrl: getUrl, getKey: getKey, saveCredentials: saveCredentials, clearKey: clearKey, lsGet: lsGet, lsSet: lsSet, lsDel: lsDel };
})();
