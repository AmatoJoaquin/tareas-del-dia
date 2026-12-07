# Tareas del día

## Qué es

App web personal (un solo usuario) para llevar tareas laborales. Frontend PWA estática (HTML/CSS/JS sin dependencias), backend en Google Apps Script expuesto como API HTTP y datos en una hoja de Google Sheets.

```
apps-script/   Backend (Code.gs, appsscript.json)
docs/          PWA estática, publicable en GitHub Pages
```

## Arquitectura

- **Frontend** en `docs/`, servido por GitHub Pages en `https://<usuario>.github.io/<repo>/`. Todas las rutas son relativas (`./`).
- **Backend**: Web App de Apps Script. `doGet` responde un health check; `doPost` recibe JSON (`{key, action, payload}`) y responde `{ok, data, error}`. Capas: router (`doPost`), servicio (validación y reglas) y repositorio (acceso a la hoja).
- **Datos**: hoja `Tareas` con columnas `id | titulo | detalle | vencimiento | prioridad | estado | categoria | creada | actualizada | completada`.

**Por qué GitHub Pages + API HTTP y no `google.script.run`:** una página servida por `HtmlService` corre dentro de un iframe de `googleusercontent.com`, por lo que no puede registrar un `manifest` ni un service worker propios y no es instalable como PWA.

## Limitaciones

- El Web App se publica con acceso "Cualquier usuario": la URL es pública y solo la protege la clave (`API_KEY`).
- Apps Script no permite configurar cabeceras CORS. Por eso el cliente usa `Content-Type: text/plain` (solicitud simple, sin preflight).
- Latencia típica de 1 a 2 segundos por operación.
- Aplican las cuotas de Apps Script (tiempo de ejecución, llamadas por día).
- No hay edición offline. Sin conexión solo se muestra la última lista cargada, en modo solo lectura.
- La clave queda guardada en `localStorage` del dispositivo: hay que ingresarla en cada dispositivo. Para rotarla, cambiar `API_KEY` en las propiedades del script y volver a ingresarla en la app.

## Configuración paso a paso

### 1. Hoja de cálculo y proyecto de Apps Script

1. Crear una hoja de cálculo nueva en Google Sheets.
2. Copiar su ID desde la URL: `https://docs.google.com/spreadsheets/d/<ID>/edit`.
3. Crear el proyecto de Apps Script, a elección:
   - **Vinculado** (más simple): en la hoja, Extensiones → Apps Script. No hace falta `SPREADSHEET_ID`.
   - **Independiente**: en script.google.com crear un proyecto y, en Configuración del proyecto → Propiedades del script, agregar `SPREADSHEET_ID` con el ID copiado.
4. Pegar el contenido de `apps-script/Code.gs` en el editor (reemplazando el código existente).
5. Configuración del proyecto → activar "Mostrar el archivo de manifiesto appsscript.json en el editor", abrirlo y pegar el contenido de `apps-script/appsscript.json`.
6. Elegir la función `setup` y presionar Ejecutar. Autorizar los permisos (ver más abajo).
7. Abrir el registro de ejecución y copiar la `API_KEY` generada. También queda en Configuración del proyecto → Propiedades del script. `setup` es idempotente: no duplica la hoja ni cambia la clave existente.

### 2. Publicar el Web App

1. Implementar → Nueva implementación → tipo **Aplicación web**.
2. Ejecutar como: **Yo**. Quién tiene acceso: **Cualquier usuario**.
3. Implementar y copiar la URL que termina en `/exec`.
4. Verificar abriendo la URL en el navegador: debe mostrar `{"ok":true,"data":{"service":"tareas","version":1}}`.

**Actualizar el backend sin cambiar la URL:** Implementar → Administrar implementaciones → editar (lápiz) → Versión: Nueva versión → Implementar.

### Opción clasp

```
npm i -g @google/clasp
clasp login
clasp create --type webapp --title "Tareas" --rootDir apps-script
clasp push
```

Después ejecutar `setup` desde el editor y publicar como se indica arriba. Con `clasp create` el proyecto es independiente: definir `SPREADSHEET_ID`. `.clasp.json` está en `.gitignore`.

### 3. Frontend en GitHub Pages

1. Subir el repositorio a GitHub.
2. Settings → Pages → Build and deployment → Deploy from a branch → rama `main`, carpeta `/docs`.
3. Opcional: poner la URL del Web App en `docs/config.js` (`API_URL`). No es secreta. **La clave nunca va en el código.**
4. Abrir la página, completar el diálogo "Conectar" (URL y clave) y presionar "Probar y guardar".
5. Cada vez que se cambie un archivo estático de `docs/`, incrementar la versión del caché en `docs/sw.js` (`tareas-static-v1` → `v2`, etc.) para que los dispositivos tomen la versión nueva.

### Permisos que pide Apps Script

Al ejecutar `setup` por primera vez pide permiso para "Ver, editar, crear y eliminar todas tus hojas de cálculo de Google Drive" (scope `spreadsheets`). Como es un script propio, Google muestra el aviso "Google no verificó esta aplicación": Configuración avanzada → Ir a (nombre del proyecto) → Permitir.

## Instalar la PWA

- **Android (Chrome):** menú ⋮ → Instalar app.
- **iOS (Safari):** Compartir → Agregar a inicio.
- **Escritorio (Chrome/Edge):** ícono de instalar en la barra de direcciones.

## Prueba local

El service worker requiere https o `localhost`:

```
npx serve docs
# o
python -m http.server -d docs 8080
```

## Prueba manual (checklist)

- [ ] Primera vez: aparece "Conectar"; con datos incorrectos muestra un error claro; con datos correctos guarda y carga la lista.
- [ ] Agregar tarea con Enter y con el botón; título vacío o fecha vacía muestran mensaje junto al campo.
- [ ] "Más opciones": detalle, prioridad, categoría (con sugerencias) y estado se guardan.
- [ ] Completar y reabrir con el checkbox; cambiar a "En curso" desde el selector del ítem.
- [ ] Editar en el diálogo; eliminar con confirmación (Cancelar no borra).
- [ ] Vistas Hoy / Pendientes / Completadas / Todas; contadores clicables; filtros y orden persisten al recargar.
- [ ] Tarea con fecha pasada muestra "Vencida" y cuenta en Vencidas.
- [ ] Editar una celda a mano en la hoja y presionar "Actualizar": se refleja.
- [ ] Cortar la conexión: banner de solo lectura, formularios y acciones deshabilitados; al volver la conexión se recarga.
- [ ] Ajustes → Desconectar borra la clave local y vuelve a pedirla.
- [ ] Instalar como PWA y abrir sin conexión: se ve la app con la última lista (solo lectura).
