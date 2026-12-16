"use strict";

const icons = {
  box: '<path d="m3 7 9-4 9 4v10l-9 4-9-4V7zm0 0 9 4 9-4m-9 4v10M7.5 5l9 4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  check: '<path d="m5 12 4 4L19 6"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>',
  clipboard: '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6m-6 4h6"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  flask: '<path d="M9 3h6M10 3v6l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3m-6 11h8"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 14h18M9 9v11"/>'
};

const $ = id => document.getElementById(id);
const escapeHTML = value => limpio(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const drawIcon = name => '<svg viewBox="0 0 24 24" aria-hidden="true">' + icons[name] + '</svg>';
document.querySelectorAll("[data-icon]").forEach(el => { el.innerHTML = drawIcon(el.dataset.icon); });

const tiposFuente = [
  { nombre: "Diamondsoft", nota: "Módulo B · Notas de entrega" },
  { nombre: "Mobilvendor", nota: "Facturas fiscales" },
  { nombre: "ReporteDeCombos", nota: "Ventas facturadas por combo", catalogo: true },
  { nombre: "Facturas a excluir", nota: "Opcional · Fecha y número de documento", exclusiones: true }
];
const fuentes = [...tiposFuente];
const requeridos = ["fecha", "documento", "codigo", "descripcion", "cantidad", "unidad", "linea"];
const responsables = new Map();
const numero = new Intl.NumberFormat("es-VE", { maximumSignificantDigits: 15 });
let corte = null;
let pickingPublicado = null;
let tab = "resumen";
let ejemplo = false;
let respaldoEjemplo = null;
let restaurandoReportes = false;
let consultandoCorte = false;
let baseReportes;
const fuentesOcupadas = new Set();
const nombresCorte = { mediodia: "Mediodía", cierre: "Cierre del día", ambos: "Mediodía y cierre" };
const tipoSeleccionado = () => document.querySelector('input[name="cut-type"]:checked')?.value;
const claveMediodia = fecha => "almacen.mediodia.v1:" + fecha;

function leerMediodiaAnterior(fecha) {
  try {
    const datos = JSON.parse(localStorage.getItem(claveMediodia(fecha)));
    const esConteo = conteo => Array.isArray(conteo) && conteo.every(item =>
      Array.isArray(item) && item.length === 2 && typeof item[0] === "string" &&
      Number.isSafeInteger(item[1]) && item[1] > 0);
    return datos && esConteo(datos.ventas) && esConteo(datos.combos) ? datos : null;
  } catch {
    return null;
  }
}

function historialCortes(fecha) {
  return operarReporte("cortes:" + fecha, "readonly", (_, registro) => registro ?? {});
}

async function mostrarReferencia(fecha = $("cut-date").value) {
  const nota = $("cut-reference");
  const tipo = tipoSeleccionado();
  nota.hidden = !fecha || !tipo || ejemplo;
  if (nota.hidden) return;
  let mediodia;
  try {
    mediodia = (await historialCortes(fecha)).mediodia?.referencia ?? leerMediodiaAnterior(fecha);
  } catch {
    mediodia = leerMediodiaAnterior(fecha);
  }
  if (fecha !== $("cut-date").value || tipo !== tipoSeleccionado() || ejemplo) return;
  nota.textContent = mediodia
    ? tipo === "cierre" ? "Mediodía registrado para esta fecha. El cierre excluirá las líneas ya procesadas."
      : "Ya hay un corte de mediodía para esta fecha. Al publicar, se actualizará la referencia del cierre."
    : tipo === "cierre" ? "Primero publica el corte de mediodía de esta fecha en este navegador."
      : "El corte de mediodía quedará guardado en este navegador para preparar el cierre.";
}

function cambiarCorte() {
  invalidar();
  mensaje();
  mostrarReferencia();
}

function mensaje(texto = "", error = false) {
  const el = $("load-message");
  el.hidden = !texto;
  el.textContent = texto;
  el.classList.toggle("error", error);
}

function renderFuentes() {
  $("sources").innerHTML = fuentes.map((fuente, index) => {
    const ocupada = consultandoCorte || restaurandoReportes || fuentesOcupadas.has(index);
    const deshabilitado = ocupada ? "disabled" : "";
    return `
      <article class="source-card ${fuente.libro ? "loaded" : ""}" aria-busy="${ocupada}">
        <div class="source-title"><span class="source-icon">${drawIcon("table")}</span><div><h3>${fuente.nombre}</h3><p>${fuente.nota}</p></div></div>
        <p class="file-name">${fuente.libro ? escapeHTML(fuente.archivo) : "Excel o CSV · .xlsx, .xls, .csv"}</p>
        <div class="actions"><input class="file-input" type="file" id="source-${index}" accept=".xlsx,.xls,.csv" aria-label="Cargar ${fuente.nombre}" ${deshabilitado}>
        <label class="file-button" for="source-${index}">${fuente.libro ? "Cambiar archivo" : "Elegir archivo"}</label>
        ${fuente.libro ? `<button class="text-button" data-map="${index}" ${deshabilitado}>Configurar</button>` : ""}
        ${fuente.libro && !ejemplo ? `<button class="text-button" data-remove="${index}" ${deshabilitado}>Quitar</button>` : ""}</div>
      </article>`;
  }).join("");
  fuentes.forEach((fuente, index) => {
    $("source-" + index).addEventListener("change", event => {
      const archivo = event.target.files[0];
      if (archivo) cargarArchivo(index, archivo);
    });
  });
  $("sources").querySelectorAll("[data-map]").forEach(el => el.addEventListener("click", () => abrirMapeo(Number(el.dataset.map))));
  $("sources").querySelectorAll("[data-remove]").forEach(el => el.addEventListener("click", () => quitarArchivo(Number(el.dataset.remove))));
  $("run").disabled = consultandoCorte || restaurandoReportes || fuentesOcupadas.size > 0;
  $("ver-ambos").disabled = $("run").disabled;
  for (const control of document.querySelectorAll('#cut-date, #decimal, input[name="cut-type"]')) {
    control.disabled = consultandoCorte;
  }
  $("demo").disabled = $("run").disabled;
  $("demo").innerHTML = drawIcon("flask") + (ejemplo ? " Volver a mis archivos" : " Probar con datos de ejemplo");
}

function abrirBaseReportes() {
  if (baseReportes) return baseReportes;
  const nombre = "almacen.reportes:" + new URL(".", location.href).pathname;
  baseReportes = new Promise((resolve, reject) => {
    const solicitud = indexedDB.open(nombre, 1);
    solicitud.onupgradeneeded = () => solicitud.result.createObjectStore("archivos");
    solicitud.onsuccess = () => {
      const db = solicitud.result;
      db.onversionchange = () => {
        db.close();
        baseReportes = null;
      };
      resolve(db);
    };
    solicitud.onerror = () => reject(solicitud.error);
  }).catch(error => {
    baseReportes = null;
    throw error;
  });
  return baseReportes;
}

async function operarReporte(index, modo, operacion) {
  const db = await abrirBaseReportes();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("archivos", modo);
    const almacen = tx.objectStore("archivos");
    const lectura = almacen.get(index);
    let resultado;
    let fallo;
    lectura.onsuccess = () => {
      try {
        resultado = operacion(almacen, lectura.result);
      } catch (error) {
        fallo = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(resultado);
    tx.onabort = () => reject(fallo ?? tx.error);
  });
}

function verificarArchivoGuardado(guardado, actual) {
  if (guardado?.id !== actual.id) {
    throw new Error("Este archivo cambió en otra pestaña. Actualiza la página para ver la versión guardada.");
  }
}

async function quitarArchivo(index) {
  if (consultandoCorte || restaurandoReportes || fuentesOcupadas.has(index) || ejemplo) return;
  fuentesOcupadas.add(index);
  const fuente = fuentes[index];
  renderFuentes();
  try {
    await operarReporte(index, "readwrite", (almacen, guardado) => {
      verificarArchivoGuardado(guardado, fuente);
      almacen.delete(index);
    });
    fuentes[index] = tiposFuente[index];
    invalidar();
    mensaje(fuente.archivo + " se quitó de la carga.");
  } catch (error) {
    mensaje("No se pudo quitar el archivo. " + error.message, true);
  } finally {
    fuentesOcupadas.delete(index);
    renderFuentes();
  }
}

function leerHoja(libro, hoja, filaCabecera, soloCabecera = false) {
  const sheet = libro.Sheets[hoja];
  const rango = sheet?.["!ref"] ? XLSX.utils.decode_range(sheet["!ref"]) : null;
  if (!rango) return { headers: [], filas: [] };
  const ancho = Math.min(rango.e.c + 1, 16384);
  const filaHeader = filaCabecera - 1;
  const celda = (r, c) => sheet[XLSX.utils.encode_cell({ r, c })];
  const headers = Array.from({ length: ancho }, (_, c) => limpio(celda(filaHeader, c)?.v));
  if (soloCabecera) return { headers };
  const filas = [];
  for (let r = filaCabecera; r <= rango.e.r; r++) {
    const celdas = Array.from({ length: ancho }, (_, c) => celda(r, c));
    if (celdas.some(item => limpio(item?.v))) filas.push({ numero: r + 1, celdas });
  }
  return { headers, filas, fecha1904: Boolean(libro.Workbook?.WBProps?.date1904) };
}

function sugerirDocumentoExcluido(headers) {
  return sugerir(headers, "documento") || ["Número de factura", "Nro. de factura", "Nro. factura", "NúmeroFactura"]
    .map(nombre => indiceColumna(headers, nombre)).find(Boolean) || "";
}

function proponer(fuente, hoja, filaCabecera) {
  const datos = leerHoja(fuente.libro, hoja, filaCabecera);
  const perfil = fuente.exclusiones ? "" : perfilReporte(datos.headers);
  const keys = fuente.exclusiones ? ["fecha", "documento"] : fuente.catalogo ? ["fecha", "documento", "codigo", "combo"] : Object.keys(campos);
  const camposOrigen = {
    dinamica: camposDinamica,
    mobilvendor: camposMobilvendor,
    combos: { fecha: "Fecha de creación", documento: "Factura", codigo: "Artículo", combo: "Combo" }
  }[perfil];
  const mapeo = Object.fromEntries(keys.map(key => [key, camposOrigen
    ? indiceColumna(datos.headers, camposOrigen[key])
    : fuente.exclusiones && key === "documento" ? sugerirDocumentoExcluido(datos.headers)
    : key === "combo" ? indiceColumna(datos.headers, "Código del combo") : sugerir(datos.headers, key)]));
  const equivalencias = perfil && perfil !== "combos" ? prepararEquivalencias(datos.headers, perfil) : null;
  return { ...datos, hoja, filaCabecera, mapeo, perfil, equivalencias, combo: "", codigoCombo: "", valoresCombo: [] };
}

function detectarCabecera(libro, hoja, fuente) {
  const ref = libro.Sheets[hoja]["!ref"];
  const rango = ref ? XLSX.utils.decode_range(ref) : null;
  const primera = rango ? rango.s.r + 1 : 1;
  const ultima = rango ? Math.min(rango.e.r + 1, primera + 29) : primera;
  for (let fila = primera; fila <= ultima; fila++) {
    const { headers } = leerHoja(libro, hoja, fila, true);
    if (fuente.exclusiones) {
      if (sugerir(headers, "fecha") && sugerirDocumentoExcluido(headers)) return { hoja, fila };
      continue;
    }
    const perfil = perfilReporte(headers);
    if (perfil && (perfil === "combos") === Boolean(fuente.catalogo)) return { hoja, fila };
  }
  return { hoja, fila: primera };
}

function prepararLibro(fuente, libro, archivo) {
  if (!libro.SheetNames.length) throw new Error("El archivo no tiene hojas.");
  const patron = /^(DINAMICA|ReporteGeneral|ReporteDeCombos)/i.exec(archivo)?.[1].toLowerCase();
  const esperado = fuente.catalogo ? "reportedecombos" : fuente.nombre === "Mobilvendor" ? "reportegeneral" : "dinamica";
  if (!fuente.exclusiones && patron && patron !== esperado) throw new Error("Este archivo corresponde a otro reporte del corte.");
  const { hoja, fila } = detectarCabecera(libro, libro.SheetNames[0], fuente);
  return { ...fuente, libro, archivo, ...proponer({ ...fuente, libro }, hoja, fila) };
}

function limpiarEjemplo() {
  if (!ejemplo) return;
  fuentes.splice(0, fuentes.length, ...respaldoEjemplo.fuentes);
  $("cut-date").value = respaldoEjemplo.fecha;
  $("decimal").value = respaldoEjemplo.decimal;
  for (const control of document.querySelectorAll('input[name="cut-type"]')) {
    control.checked = control.value === respaldoEjemplo.tipo;
  }
  respaldoEjemplo = null;
  responsables.clear();
  ejemplo = false;
  invalidar();
  mostrarReferencia();
}

async function abrirArchivo(index, archivo, id, configuracion) {
  const extension = archivo.name.split(".").pop().toLowerCase();
  if (!["csv", "xlsx", "xls"].includes(extension)) throw new Error("Selecciona un archivo .xlsx, .xls o .csv.");
  const data = await archivo.arrayBuffer();
  let libro;
  if (extension === "csv") {
    let texto;
    try { texto = new TextDecoder("utf-8", { fatal: true }).decode(data); }
    catch { texto = new TextDecoder("windows-1252").decode(data); }
    libro = XLSX.read(texto, { type: "string", raw: true });
  } else {
    libro = XLSX.read(data, { type: "array", cellText: true });
  }
  const preparado = prepararLibro(tiposFuente[index], libro, archivo.name);
  const datos = configuracion
    ? { ...proponer(preparado, configuracion.hoja, configuracion.filaCabecera), ...configuracion }
    : {};
  return { ...preparado, ...datos, id };
}

async function cargarArchivo(index, archivo) {
  if (consultandoCorte || restaurandoReportes || fuentesOcupadas.has(index)) return;
  limpiarEjemplo();
  fuentesOcupadas.add(index);
  renderFuentes();
  try {
    const id = crypto.randomUUID();
    const fuente = await abrirArchivo(index, archivo, id);
    try {
      await operarReporte(index, "readwrite", almacen => almacen.put({ archivo, id }, index));
    } catch {
      throw new Error("El navegador no permitió guardarlo. El archivo anterior sigue disponible si ya había uno cargado.");
    }
    fuentes[index] = fuente;
    invalidar();
    mensaje(archivo.name + " cargado y guardado en este navegador. Revisa el mapeo en Configurar.");
  } catch (error) {
    mensaje("No se pudo cargar " + archivo.name + ". " + error.message, true);
  } finally {
    fuentesOcupadas.delete(index);
    renderFuentes();
  }
}

async function restaurarReportes() {
  restaurandoReportes = true;
  renderFuentes();
  const resultados = await Promise.allSettled(tiposFuente.map(async (_, index) => {
    const guardado = await operarReporte(index, "readonly", (_, registro) => registro);
    if (!guardado) return;
    const { archivo, id, configuracion } = guardado;
    fuentes[index] = await abrirArchivo(index, archivo, id, configuracion);
  }));
  restaurandoReportes = false;
  renderFuentes();
  const fallidos = resultados.flatMap((resultado, index) =>
    resultado.status === "rejected" ? [tiposFuente[index].nombre] : []);
  if (fallidos.length) mensaje("El navegador no permitió recuperar los archivos guardados de " + fallidos.join(", ") + ".", true);
  else if (fuentes.some(fuente => fuente.libro)) mensaje("Se recuperaron los archivos guardados en este navegador.");
}

function opciones(headers, value, omit = "Sin asignar") {
  return '<option value="">' + omit + '</option>' + headers.map((header, index) => header
    ? `<option value="${index}" ${String(index) === value ? "selected" : ""}>${escapeHTML(header)} · ${XLSX.utils.encode_col(index)}</option>`
    : "").join("");
}

function abrirMapeo(index) {
  const fuente = fuentes[index];
  let datos = { ...fuente, mapeo: { ...fuente.mapeo } };
  $("map-title").textContent = "Columnas de " + fuente.nombre;
  function pintar() {
    const soloDocumentos = fuente.exclusiones || fuente.catalogo;
    const fields = fuente.exclusiones ? ["fecha", "documento"] : fuente.catalogo ? ["documento", "codigo", "fecha", "combo"] : Object.keys(campos);
    $("map-content").innerHTML = `
      <div class="source-selects">
        <label>Hoja<select id="map-sheet">${fuente.libro.SheetNames.map((name, i) => `<option value="${i}" ${name === datos.hoja ? "selected" : ""}>${escapeHTML(name)}</option>`).join("")}</select></label>
        <label>Fila de encabezados<input id="map-row" type="number" min="1" max="1048576" step="1" value="${datos.filaCabecera}"></label>
      </div>
      <p class="map-note">${fuente.exclusiones ? "Asigna la fecha y el número de documento de la lista de exclusiones." : fuente.catalogo ? "Asigna la fecha de creación y los campos del reporte de combos. El Excel conserva las columnas de esta hoja." : "Los campos con asterisco son obligatorios. Conserva los códigos tal como aparecen en el reporte."}</p>
      <div class="map-grid">
        ${fields.map(key => `<label>${key === "combo" ? "Código del combo" : campos[key][0]}${(fuente.exclusiones || (!soloDocumentos && requeridos.includes(key))) ? " *" : ""}<select data-field="${key}">${opciones(datos.headers, datos.mapeo[key])}</select></label>`).join("")}
        ${soloDocumentos ? "" : `
          <label>Columna que marca combos<select id="map-combo">${opciones(datos.headers, datos.combo)}</select></label>
          <label>Columna del código de combo<select id="map-combo-id">${opciones(datos.headers, datos.codigoCombo)}</select></label>
          <label class="wide">Valores que identifican combos<input id="map-values" value="${escapeHTML(datos.valoresCombo.join(", "))}" placeholder="Ej. Sí, COMBO, 1"></label>`}
      </div>
      <p class="map-note">${numero.format(datos.filas.length)} filas de datos en esta hoja.</p>
      <p id="map-error" class="message error" role="status" hidden></p>
      <div class="dialog-footer"><button id="map-save" class="button primary">Guardar columnas</button></div>`;
    $("map-sheet").addEventListener("change", event => {
      const hoja = fuente.libro.SheetNames[Number(event.target.value)];
      const { fila } = detectarCabecera(fuente.libro, hoja, fuente);
      datos = proponer(fuente, hoja, fila);
      pintar();
    });
    $("map-row").addEventListener("change", event => {
      if (!event.target.checkValidity() || !event.target.value) return;
      datos = proponer(fuente, datos.hoja, Number(event.target.value));
      pintar();
    });
    $("map-save").addEventListener("click", async () => {
      if (fuentesOcupadas.has(index)) return;
      if (!$("map-row").checkValidity() || !$("map-row").value) return $("map-row").reportValidity();
      $("map-content").querySelectorAll("[data-field]").forEach(el => { datos.mapeo[el.dataset.field] = el.value; });
      if (!soloDocumentos) {
        datos.combo = $("map-combo").value;
        datos.codigoCombo = $("map-combo-id").value;
        datos.valoresCombo = $("map-values").value.split(",").map(limpio).filter(Boolean);
      }
      const fuenteActualizada = { ...fuente, ...datos };
      const problema = validarMapeo(fuenteActualizada);
      if (problema) {
        $("map-error").hidden = false;
        $("map-error").textContent = problema;
        return;
      }
      const guardar = $("map-save");
      if (!ejemplo) {
        const camposGuardados = ["hoja", "filaCabecera", "mapeo", "combo", "codigoCombo", "valoresCombo"];
        const configuracion = Object.fromEntries(camposGuardados.map(campo => [campo, fuenteActualizada[campo]]));
        guardar.disabled = true;
        fuentesOcupadas.add(index);
        renderFuentes();
        try {
          await operarReporte(index, "readwrite", (almacen, guardado) => {
            verificarArchivoGuardado(guardado, fuente);
            almacen.put({ ...guardado, configuracion }, index);
          });
        } catch (error) {
          if (guardar.isConnected) {
            $("map-error").hidden = false;
            $("map-error").textContent = "No se pudo guardar el mapeo. " + error.message;
          }
          return;
        } finally {
          guardar.disabled = false;
          fuentesOcupadas.delete(index);
          renderFuentes();
        }
      }
      fuentes[index] = fuenteActualizada;
      invalidar();
      if (guardar.isConnected) $("mapping").close();
      mensaje("Configuración guardada para " + fuente.nombre + ".");
    });
  }
  pintar();
  $("mapping").showModal();
}

function validarMapeo(fuente) {
  if (fuente.exclusiones) {
    const { fecha, documento } = fuente.mapeo;
    if (!fecha || !documento || fecha === documento) return "Asigna columnas distintas para la fecha y el número de documento.";
    return "";
  }
  if (!fuente.filas.length) return "La hoja seleccionada no tiene filas de datos.";
  if (fuente.catalogo && !fuente.mapeo.fecha) {
    return "Selecciona la columna de fecha de creación.";
  }
  if (fuente.equivalencias) {
    const camposFaltantes = Object.keys(fuente.equivalencias).filter(key => fuente.equivalencias[key] === "");
    if (camposFaltantes.length) return "Faltan columnas del reporte: " + camposFaltantes.join(", ") + ".";
  }
  if (!fuente.catalogo) {
    const faltan = requeridos.filter(key => fuente.mapeo[key] === "").map(key => campos[key][0]);
    if (faltan.length) return "Asigna estos campos: " + faltan.join(", ") + ".";
    if ((fuente.combo !== "") !== Boolean(fuente.valoresCombo.length)) return "Completa la columna y los valores de la marca de combo.";
  }
  const indices = Object.values(fuente.mapeo).filter(value => value !== "");
  if (new Set(indices).size !== indices.length) return "Cambia el mapeo: hay columnas asignadas a más de un campo.";
  return "";
}

function invalidar() {
  if (!corte) return;
  corte = null;
  $("validation-body").className = "empty";
  $("validation-body").innerHTML = drawIcon("table") + "<strong>El corte requiere actualizarse</strong><p>Procesa los reportes con la configuración actual.</p>";
  renderPicking();
  $("print-area").replaceChildren();
}

function presentarCorte(resultado) {
  corte = resultado;
  tab = "resumen";
  renderCorte();
  renderPicking();
}

async function consultarCorte(accion) {
  if ($("run").disabled) return;
  consultandoCorte = true;
  renderFuentes();
  try {
    return await accion();
  } catch (error) {
    return mensaje(error.message || "El navegador no pudo guardar o recuperar el corte.", true);
  } finally {
    consultandoCorte = false;
    renderFuentes();
  }
}

function ejecutar() {
  const fecha = $("cut-date").value;
  const tipo = tipoSeleccionado();
  if (!tipo) {
    $("cut-midday").focus();
    return mensaje("Selecciona Mediodía o Cierre del día antes de publicar.", true);
  }
  if (!fechaISO(fecha)) return mensaje("Selecciona la fecha del corte.", true);
  const sinCargar = fuentes.find(fuente => !fuente.exclusiones && !fuente.libro);
  if (sinCargar) return mensaje("Carga el archivo de " + sinCargar.nombre + ".", true);
  for (const fuente of fuentes.filter(item => item.libro)) {
    const problema = validarMapeo(fuente);
    if (problema) return mensaje(fuente.nombre + ". " + problema, true);
  }
  return consultarCorte(async () => {
    const guardados = ejemplo ? {} : await historialCortes(fecha);
    const mediodia = tipo === "cierre" && !ejemplo
      ? guardados.mediodia?.referencia ?? leerMediodiaAnterior(fecha) : null;
    if (tipo === "cierre" && !mediodia) {
      return mensaje("Para publicar el cierre, primero publica el corte de mediodía de esta fecha con tus reportes en este navegador.", true);
    }
    const resultado = procesarCorte({ fuentes: fuentes.slice(0, 2), catalogo: fuentes[2], fecha,
      decimal: $("decimal").value, mediodia, exclusiones: fuentes[3].libro ? fuentes[3] : null });
    const guardable = !ejemplo && !resultado.incidencias.some(item => item.tipo === "Error");
    const datos = { ...resultado, tipo, columnasCombo: fuentes[2].headers.flatMap((titulo, i) => titulo ? [["col" + i, titulo]] : []),
      usaEquivalencias: fuentes.slice(0, 2).some(fuente => fuente.equivalencias) };
    if (guardable) {
      const registro = { id: crypto.randomUUID(), datos };
      if (tipo === "mediodia") {
        registro.referencia = {
          ventas: contarRepeticiones([...resultado.validas, ...resultado.marcadas].map(claveVenta)),
          combos: contarRepeticiones(resultado.combos.map(item => item.claveCorte))
        };
      } else {
        registro.mediodiaId = guardados.mediodia?.id;
      }
      const clave = "cortes:" + fecha;
      await operarReporte(clave, "readwrite", (almacen, actual) => {
        if (tipo === "cierre" && actual?.mediodia?.id !== registro.mediodiaId) {
          throw new Error("El mediodía cambió en otra pestaña. Vuelve a publicar el cierre.");
        }
        almacen.put({ ...actual, [tipo]: registro }, clave);
      });
    }
    presentarCorte(datos);
    mostrarReferencia(fecha);
    mensaje(ejemplo ? "Corte de mediodía generado con datos de ejemplo."
      : "Corte de " + nombresCorte[tipo].toLocaleLowerCase("es") + " generado para " + fecha + ".");
    return true;
  });
}

function unirCombos(cortes) {
  const columnasCombo = [];
  const indices = new Map();
  const combos = cortes.flatMap(corte => {
    const nombres = new Map();
    const columnas = corte.columnasCombo.map(([origen, titulo]) => {
      const nombre = canon(titulo);
      const ocurrencia = (nombres.get(nombre) ?? 0) + 1;
      nombres.set(nombre, ocurrencia);
      const clave = JSON.stringify([nombre, ocurrencia]);
      if (!indices.has(clave)) {
        const destino = "col" + columnasCombo.length;
        indices.set(clave, destino);
        columnasCombo.push([destino, titulo]);
      }
      return [origen, indices.get(clave)];
    });
    return corte.combos.map(({ fecha, documento, codigo, combo, unidades, ...datos }) =>
      ({ fecha, documento, codigo, combo, unidades, ...Object.fromEntries(columnas.map(([origen, destino]) => [destino, datos[origen]])) }));
  });
  return { combos, columnasCombo };
}

function verAmbosCortes() {
  const fecha = $("cut-date").value;
  if (!fechaISO(fecha)) return mensaje("Selecciona la fecha de los cortes.", true);
  return consultarCorte(async () => {
    const { mediodia, cierre } = await historialCortes(fecha);
    if (!mediodia || !cierre) return mensaje("Publica Mediodía y Cierre del día para esta fecha antes de ver ambos cortes.", true);
    if (cierre.mediodiaId !== mediodia.id) {
      return mensaje("El mediodía cambió después del cierre. Vuelve a publicar el cierre para consultar ambos juntos.", true);
    }
    const cortes = [mediodia.datos, cierre.datos];
    const validas = cortes.flatMap(item => item.validas);
    const incidencias = cortes.flatMap(item => item.incidencias);
    const { combos, columnasCombo } = unirCombos(cortes);
    const totalCombos = combos.some(item => item.unidades === null) || cortes.some(item => item.totalCombos === null)
      ? null : combos.reduce((total, item) => total + item.unidades, 0);
    if (ejemplo) {
      limpiarEjemplo();
      $("cut-date").value = fecha;
    }
    presentarCorte({ fecha, tipo: "ambos", validas, incidencias, combos, totalCombos, columnasCombo,
      revisadas: cortes.flatMap(item => item.revisadas), usaEquivalencias: cortes.some(item => item.usaEquivalencias),
      resumen: resumirVentas(validas, incidencias) });
    location.hash = "#validacion";
  });
}

const columnas = keys => keys.map(key => [key, campos[key][0]]);
const agregado = columnas(["codigo", "descripcion", "cantidad", "unidad", "empaque", "negocio", "linea", "sublinea"]);
const detalle = [...columnas(Object.keys(campos)), ["origen", "Origen"], ["fila", "Fila"]];
const vistaCombos = [["fecha", "Fecha de creación"], ["documento", "Factura"], ["combo", "Combo"], ["codigo", "Artículo"]];
const incidencias = [["tipo", "Nivel"], ["origen", "Origen"], ["fila", "Fila"], ["documento", "Documento"], ["codigo", "Código"], ["motivo", "Motivo"]];

function tabla(filas, cols, limite = 100) {
  if (!filas.length) return '<div class="empty"><strong>Sin registros en esta vista</strong></div>';
  const encabezados = cols.map(([key, title]) => `<th scope="col" ${key === "cantidad" ? 'class="numeric"' : ""}>${escapeHTML(title)}</th>`).join("");
  const body = filas.slice(0, limite).map(fila => "<tr>" + cols.map(([key]) => key === "cantidad" && typeof fila[key] === "number"
    ? `<td class="numeric">${numero.format(fila[key])}</td>`
    : "<td>" + escapeHTML(fila[key]) + "</td>").join("") + "</tr>").join("");
  return `<div class="table-scroll"><table><thead><tr>${encabezados}</tr></thead><tbody>${body}</tbody></table></div>` +
    (filas.length > limite ? `<p class="table-note">Se muestran ${numero.format(limite)} de ${numero.format(filas.length)} filas. El Excel contiene todas.</p>` : "");
}

function indicadoresCorte({ validas, revisadas, totalCombos, tipo }) {
  const productos = new Set(validas.map(item => llave([item.codigo])));
  const negocios = new Set(validas.map(item => canon(item.negocio)).filter(Boolean));
  const claveDocumento = item => llave([item.origen, item.documento]);
  const documentosIncluidos = new Set(validas.map(claveDocumento));
  const facturasExcluidas = new Set(revisadas.filter(item => item.documento).map(claveDocumento));
  for (const documento of documentosIncluidos) facturasExcluidas.delete(documento);
  return [
    [productos.size, "Productos únicos", "Códigos distintos del detalle del corte."],
    [negocios.size, "Unidades de negocio", "Unidades de negocio identificadas en el detalle del corte."],
    [totalCombos, tipo === "ambos" ? "Total de combos de ambos cortes" : "Total de combos del archivo", totalCombos === null
      ? "No se pudo leer la columna Cantidad de ReporteDeCombos."
      : tipo === "ambos" ? "Suma de los combos de ambos cortes de la fecha seleccionada."
      : tipo === "cierre" ? "Suma de Cantidad del archivo después de excluir los registros de mediodía."
      : "Suma de la columna Cantidad del archivo ReporteDeCombos completo."],
    [facturasExcluidas.size, "Facturas excluidas", "Documentos del día sin registros en el detalle del corte."]
  ];
}

function renderCorte() {
  const vistas = {
    resumen: ["Por producto", corte.resumen, agregado],
    detalle: ["Detalle", corte.validas, detalle],
    combos: ["Combos", corte.combos, vistaCombos],
    incidencias: ["Incidencias", corte.incidencias, incidencias]
  };
  const columnasCombo = corte.columnasCombo;
  const columnasDetalle = corte.usaEquivalencias
    ? [...columnasDinamica.map(campo => [campo, campo]), ["origen", "Origen"], ["fila", "Fila"]]
    : detalle;
  const filasDetalle = corte.validas.map(item => {
    const basico = Object.fromEntries(Object.entries(camposDinamica).map(([comun, columna]) => [columna, item[comun]]));
    return { ...basico, ...item.equivalencias, origen: item.origen, fila: item.fila };
  });
  const errores = corte.incidencias.filter(item => item.tipo === "Error").length;
  const stats = indicadoresCorte(corte);
  const el = $("validation-body");
  el.className = "";
  el.innerHTML = `
    <p class="turno-resumen"><strong>${nombresCorte[corte.tipo]}</strong> · ${escapeHTML(corte.fecha)}</p>
    ${corte.ventasPorLista || corte.combosPorLista ? `<p class="notice">Excluidas por lista: ${numero.format(corte.ventasPorLista)} líneas de venta y ${numero.format(corte.combosPorLista)} filas de combos.</p>` : ""}
    ${corte.tipo === "cierre" ? `<p class="notice">Excluidas del mediodía: ${numero.format(corte.ventasExcluidas)} líneas de venta y ${numero.format(corte.combosExcluidos)} filas de combos.</p>` : ""}
    <div class="stats">${stats.map(([total, label, descripcion]) => `<div class="stat" title="${descripcion}"><b>${total === null ? "—" : numero.format(total)}</b><span>${label}</span></div>`).join("")}</div>
    ${errores ? '<div class="notice error">Corrige los errores del corte antes de descargar o imprimir.</div>' : ""}
    ${!corte.revisadas.length ? '<div class="notice">No se encontraron ventas en la fecha seleccionada.</div>' : ""}
    <div class="result-bar"><div class="tabs" role="group" aria-label="Vista del corte">
      ${Object.entries(vistas).map(([key, [titulo]]) => `<button data-tab="${key}" aria-pressed="${key === tab}">${titulo}</button>`).join("")}
    </div><div class="actions">
      <button id="export-main" class="button secondary" ${errores || !corte.revisadas.length ? "disabled" : ""}>Excel del corte</button>
      <button id="export-combos" class="button secondary" ${errores || !corte.combos.length ? "disabled" : ""}>Excel de combos</button>
    </div></div>` + tabla(vistas[tab][1], vistas[tab][2]);
  el.querySelectorAll("[data-tab]").forEach(item => item.addEventListener("click", () => {
    tab = item.dataset.tab;
    renderCorte();
    el.querySelector('[data-tab="' + tab + '"]').focus();
  }));
  $("export-main").addEventListener("click", () => exportar("corte", [
    ["Por producto", corte.resumen, [...agregado, ["encargado", "Encargado"], ["registros", "Filas de venta"]]],
    ["Detalle sin combos", columnasDetalle === detalle ? corte.validas : filasDetalle, columnasDetalle],
    ["Incidencias", corte.incidencias, incidencias]
  ]));
  $("export-combos").addEventListener("click", () => exportar("ventas-combos", [["Ventas de combos", corte.combos, columnasCombo]]));
}

function exportar(nombre, hojas) {
  const wb = XLSX.utils.book_new();
  for (const [titulo, filas, cols] of hojas) {
    const datos = filas.map(fila => cols.map(([key]) => key === "encargado" ? responsables.get(llave([fila.linea])) ?? "" : fila[key] ?? null));
    const ws = XLSX.utils.aoa_to_sheet([cols.map(([, title]) => title), ...datos]);
    ws["!cols"] = cols.map(([key, title]) => ({ wch: key === "descripcion" || key === "motivo" ? 44 : Math.max(13, title.length + 2) }));
    ws["!autofilter"] = { ref: ws["!ref"] };
    XLSX.utils.book_append_sheet(wb, ws, titulo);
  }
  XLSX.writeFile(wb, nombre + "-" + corte.fecha + "-" + corte.tipo + ".xlsx");
}

function lineasDelCorte(productos) {
  const grupos = new Map();
  for (const item of productos) {
    const key = llave([item.linea]);
    const grupo = grupos.get(key) ?? { key, linea: item.linea, productos: [] };
    grupo.productos.push(item);
    grupos.set(key, grupo);
  }
  return [...grupos.values()];
}

function renderPicking() {
  const publicado = !corte && pickingPublicado;
  const activo = corte ?? pickingPublicado;
  const lineas = lineasDelCorte(activo?.resumen ?? []);
  const asignaciones = publicado ? new Map(publicado.encargados.map(([linea, nombre]) => [llave([linea]), nombre])) : responsables;
  const el = $("picking-body");
  if (!lineas.length) {
    el.className = "empty";
    el.innerHTML = activo
      ? drawIcon("box") + "<strong>Sin productos para separar</strong><p>El corte no contiene cantidades válidas fuera de combos.</p>"
      : drawIcon("box") + "<strong>Sin líneas para asignar</strong><p>Procesa un corte para preparar las hojas de picking.</p>";
    return;
  }
  el.className = "";
  el.innerHTML = `
    ${publicado ? `<p class="message published-picking">Corte publicado del <strong>${escapeHTML(activo.fecha)}</strong></p>
      ${tabla(activo.resumen, agregado, Infinity)}` : ""}
    <div class="assign-grid">${lineas.map(({ key, linea, productos }, i) => `<label class="assignment">
      <strong>${escapeHTML(linea)}</strong><span>${productos.length} grupos de producto</span>
      <input type="text" data-assign="${i}" aria-label="Encargado de ${escapeHTML(linea)}" placeholder="${publicado ? "Pendiente de asignar" : "Nombre del encargado"}" value="${escapeHTML(asignaciones.get(key))}" ${publicado ? "readonly" : ""}>
    </label>`).join("")}</div>
    <div class="picking-bar"><label>Encargado a imprimir<select id="print-filter" aria-label="Encargado a imprimir"></select></label><button id="print" class="button primary">${drawIcon("clipboard")} Imprimir picking</button></div>
    <p id="print-note" class="table-note" role="status"></p>`;
  const grupos = () => {
    const equipos = new Map();
    for (const linea of lineas) {
      const nombre = limpio(asignaciones.get(linea.key));
      if (!nombre) continue;
      const key = llave([nombre]);
      const equipo = equipos.get(key) ?? { nombre, lineas: [] };
      equipo.lineas.push(linea);
      equipos.set(key, equipo);
    }
    return equipos;
  };
  function actualizarFiltro() {
    const filtro = $("print-filter");
    const seleccion = filtro.value;
    const equipos = grupos();
    const falta = lineas.filter(({ key }) => !limpio(asignaciones.get(key))).length;
    const errores = (corte?.incidencias ?? []).some(item => item.tipo === "Error");
    filtro.innerHTML = '<option value="">Todos los encargados</option>' + [...equipos].map(([key, { nombre }]) => `<option value="${escapeHTML(key)}">${escapeHTML(nombre)}</option>`).join("");
    if (equipos.has(seleccion)) filtro.value = seleccion;
    $("print").disabled = errores || falta > 0;
    $("print-note").textContent = errores ? "Corrige las incidencias marcadas como error." : falta ? "Líneas pendientes de asignar: " + falta + "." : "";
  }
  if (!publicado) el.querySelectorAll("[data-assign]").forEach(item => item.addEventListener("input", () => {
    responsables.set(lineas[Number(item.dataset.assign)].key, item.value.trim());
    actualizarFiltro();
  }));
  function prepararImpresion() {
    const filtro = $("print-filter").value;
    const gruposPrint = [...grupos()].filter(([key]) => !filtro || key === filtro).map(([, equipo]) => equipo);
    const columnasPicking = [...columnas(["codigo", "descripcion", "unidad", "empaque", "cantidad"]), ["separado", "Separado"]];
    $("print-area").innerHTML = gruposPrint.map(({ nombre, lineas: lineasEquipo }) => `<section class="print-sheet">
      <h1>Hoja de picking</h1><p>Fecha del corte <b>${escapeHTML(activo.fecha)}</b>${activo.tipo ? " · " + nombresCorte[activo.tipo] : ""} · Encargado <b>${escapeHTML(nombre)}</b>${ejemplo ? " · Ejemplo" : ""}</p>
      ${lineasEquipo.map(({ linea, productos }) => "<h2>" + escapeHTML(linea) + "</h2>" + tabla(productos, columnasPicking, Infinity)).join("")}
      <p class="signature">Revisado por __________________________</p></section>`).join("");
  }
  $("print").addEventListener("click", () => { prepararImpresion(); window.print(); });
  actualizarFiltro();
}

function demoLibro(rows) {
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(rows), "Reporte");
  return libro;
}

function cargarEjemplo() {
  if (ejemplo) {
    limpiarEjemplo();
    renderFuentes();
    mensaje();
    return;
  }
  respaldoEjemplo = { fuentes: [...fuentes], fecha: $("cut-date").value, decimal: $("decimal").value, tipo: tipoSeleccionado() };
  const fecha = "2026-12-14";
  const columnasVenta = [...Object.values(campos).map(([title]) => title), "Tipo de venta", "Código combo"];
  const venta = (doc, codigo, descripcion, cantidad, empaque, linea, sublinea, marca = "", combo = "") =>
    [fecha, doc, "J-DEMO", "Cliente de ejemplo", codigo, descripcion, cantidad, "Unidad", empaque, "Consumo", linea, sublinea, marca, combo];
  const reportes = [
    [columnasVenta,
      venta("NE-101", "00120", "Jugo de naranja 1 L", 24, "Botella", "Bebidas", "Jugos"),
      venta("NE-102", "00440", "Galletas de avena 200 g", 18, "Paquete", "Alimentos", "Galletas"),
      venta("NE-103", "00810", "Detergente 1 L", 8, "Botella", "Hogar", "Limpieza"),
      venta("NE-104", "00120", "Jugo de naranja 1 L", 2, "Botella", "Bebidas", "Jugos", "COMBO", "CB-10"),
      venta("NE-104", "00440", "Galletas de avena 200 g", 3, "Paquete", "Alimentos", "Galletas", "COMBO", "CB-10")],
    [columnasVenta,
      venta("F-501", "00120", "Jugo de naranja 1 L", 36, "Botella", "Bebidas", "Jugos"),
      venta("F-502", "00550", "Pasta corta 500 g", 20, "Bolsa", "Alimentos", "Pastas"),
      venta("F-503", "00730", "Agua mineral 600 ml", 48, "Botella", "Bebidas", "Agua"),
      venta("F-504", "00730", "Agua mineral 600 ml", 6, "Botella", "Bebidas", "Agua", "COMBO", "CB-22")],
    [["Fecha de creación", "Factura", "Artículo", "Combo", "Cantidad", "Cantidad de artículo"],
      [fecha, "NE-104", "00120", "CB-10", 2, 2], [fecha, "NE-104", "00440", "CB-10", null, 3],
      [fecha, "F-504", "00730", "CB-22", 1, 6]]
  ];
  responsables.clear();
  fuentes[3] = tiposFuente[3];
  tiposFuente.slice(0, 3).forEach((fuente, i) => {
    fuentes[i] = prepararLibro(fuente, demoLibro(reportes[i]), ["diamondsoft-demo.xlsx", "mobilvendor-demo.xlsx", "combos-demo.xlsx"][i]);
    if (i !== 2) Object.assign(fuentes[i], { combo: "12", codigoCombo: "13", valoresCombo: ["COMBO"] });
  });
  ejemplo = true;
  $("cut-midday").checked = true;
  $("cut-date").value = fecha;
  $("decimal").value = ",";
  renderFuentes();
  ejecutar();
}

$("cut-date").addEventListener("change", cambiarCorte);
for (const control of document.querySelectorAll('input[name="cut-type"]')) {
  control.addEventListener("change", cambiarCorte);
}
$("decimal").addEventListener("change", invalidar);
$("run").addEventListener("click", async () => {
  if (await ejecutar()) location.hash = "#validacion";
});
$("ver-ambos").addEventListener("click", verAmbosCortes);
$("demo").addEventListener("click", cargarEjemplo);
const enlacesSecciones = [...document.querySelectorAll(".sidebar nav a")];

function navegarSeccion() {
  const vista = enlacesSecciones.find(enlace => enlace.hash === location.hash)?.hash ?? "#inicio";
  for (const enlace of enlacesSecciones) {
    const activa = enlace.hash === vista;
    $(enlace.hash.slice(1)).hidden = !activa;
    enlace.classList.toggle("active", activa);
    if (activa) enlace.setAttribute("aria-current", "page");
    else enlace.removeAttribute("aria-current");
  }
  window.scrollTo(0, 0);
}

if (location.hash && location.hash !== "#inicio") {
  history.replaceState(history.state, "", location.pathname + location.search);
}
window.addEventListener("hashchange", navegarSeccion);
navegarSeccion();
$("cut-midday").checked = false;
$("cut-close").checked = false;
const hoy = new Date();
$("cut-date").value = [hoy.getFullYear(), hoy.getMonth() + 1, hoy.getDate()].map(n => String(n).padStart(2, "0")).join("-");
restaurarReportes();
