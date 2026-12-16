"use strict";

const columnas = keys => keys.map(key => [key, campos[key][0]]);
const columnasPicking = [
  ["codigo", "Código"], ["descripcion", "Nombre del producto"], ["negocio", "Unidad de negocio"],
  ["linea", "Línea"], ["empaque", "Tipo de empaque"], ["unidad", "Tipo de unidad"], ["cantidad", "Cantidad"]
];
const columnasProducto = [
  ...columnasPicking.slice(0, 2), ["cantidad", "Cantidad (venta neta)"], columnasPicking[5], columnasPicking[2],
  columnasPicking[4], columnasPicking[3], ["encargado", "Encargado"]
];
const columnasFactura = [["origen", "Origen"], ["documento", "Número de documento"], ["rif", "RIF"], ["cliente", "Nombre del cliente"]];
const columnasRegistro = [...columnasPicking.slice(0, 2), ["linea", "Línea"], ["sublinea", "Sublínea"],
  ["unidad", "Tipo de unidad"], ["empaque", "Tipo de empaque"], ["cantidad", "Cantidad"]];
const columnasCombo = [["combo", "Combo"], ["descripcion", "Tipo de combo"], ["unidades", "Cantidad"]];
const columnasImpresionCombos = [["descripcion", "Descripción del combo"], ["unidades", "Cantidad"]];
const columnasExclusion = [
  ["origen", "Origen"], ["documento", "Documento"], ["codigo", "Código"], ["descripcion", "Nombre del producto"],
  ["unidad", "Tipo de unidad"], ["cantidad", "Cantidad"], ["motivo", "Motivo"]
];
const columnasFacturacion = [["origen", "Sistema"], ["documento", "Número de factura"], ["cliente", "Nombre del cliente"], ["observaciones", "Observaciones"]];

let consultaDetalle = "";
const facturasSeleccionadas = new Set();
const registrosSeleccionados = new Set();
let guardandoRevision = false;

function reiniciarRevision() {
  consultaDetalle = "";
  facturasSeleccionadas.clear();
  registrosSeleccionados.clear();
}

function descargarBlob(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = nombre;
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderArchivosCargados(fuentes) {
  const el = $("archivos-cargados");
  const cargados = fuentes.filter(fuente => fuente.archivoLocal);
  el.hidden = !cargados.length;
  el.innerHTML = cargados.length ? `<h3 id="archivos-titulo">Archivos cargados</h3>
    <ul>${cargados.map((fuente, i) => `<li>
      <div><strong>${escapeHTML(fuente.archivo)}</strong>
      <small>${escapeHTML(fuente.nombre)} · ${fuente.cargadoEn
        ? escapeHTML(new Date(fuente.cargadoEn).toLocaleString("es-VE", { dateStyle: "short", timeStyle: "medium" }))
        : "Fecha de carga sin registrar"}</small></div>
      <button data-descargar-original="${i}" class="button secondary" type="button"
        aria-label="Descargar original de ${escapeHTML(fuente.nombre)}">Descargar original</button>
    </li>`).join("")}</ul>` : "";
  el.querySelectorAll("[data-descargar-original]").forEach(boton => boton.addEventListener("click", () => {
    const fuente = cargados[Number(boton.dataset.descargarOriginal)];
    descargarBlob(fuente.archivoLocal, fuente.archivo);
  }));
}

function avisarModal(titulo, texto = "", { contenido = "", confirmar = false } = {}) {
  const modal = $("aviso-modal");
  modal.returnValue = "";
  $("aviso-titulo").textContent = titulo;
  $("aviso-texto").textContent = texto;
  $("aviso-contenido").innerHTML = contenido;
  $("aviso-cancelar").hidden = !confirmar;
  return new Promise(resolve => {
    modal.addEventListener("close", () => resolve(modal.returnValue === "aceptar"), { once: true });
    modal.showModal();
  });
}

function tabla(filas, cols, opciones = {}) {
  if (!filas.length) return '<div class="empty"><strong>Sin registros en esta vista</strong></div>';
  const encabezados = cols.map(([key, titulo]) => `<th scope="col"${key === "unidad" ? ' class="unidad-destacada"' : ""}>${escapeHTML(titulo)}</th>`).join("");
  const cuerpo = filas.map((fila, index) => "<tr>" + cols.map(([key, , render]) => {
    const dato = fila[key];
    const numerico = key === "cantidad" || key === "unidades";
    const clase = numerico ? ' class="numeric"' : key === "unidad" ? ' class="unidad-destacada"' : "";
    const texto = render ? render(fila, index) : numerico && typeof dato === "number" ? numero.format(dato) : escapeHTML(dato);
    return `<td${clase}>${texto}</td>`;
  }).join("") + "</tr>").join("");
  return `<div class="table-scroll${opciones.impresion ? " tabla-impresion" : ""}"><table>
    ${opciones.anchos ? `<colgroup>${opciones.anchos.map(ancho => `<col style="width:${ancho}%">`).join("")}</colgroup>` : ""}
    <thead><tr>${encabezados}</tr></thead><tbody>${cuerpo}</tbody></table></div>`;
}

function agruparFacturas(lineas) {
  const documentos = new Map();
  for (const item of [...lineas].sort(ordenProducto)) {
    const clave = claveFactura(item);
    const factura = documentos.get(clave) ?? { origen: item.origen, documento: item.documento, rif: item.rif, cliente: item.cliente,
      clave, negocio: item.negocio, linea: item.linea, productos: [] };
    factura.productos.push(item);
    documentos.set(clave, factura);
  }
  return [...documentos.values()];
}

const claveFactura = item => llave([item.origen, normalizarDocumento(item.documento)]);

function productosDelCorte() {
  const nombres = new Map(corte.encargados ?? []);
  return [...corte.resumen].sort(ordenProducto).map(item => ({
    ...item, encargado: nombres.get(llave([item.linea])) ?? ""
  }));
}

function encargadosGuardados() {
  if (!Array.isArray(corte?.encargados) || corte.incidencias.some(item => item.tipo === "Error")) return false;
  const guardados = new Map(corte.encargados);
  return lineasDelCorte(corte.resumen).every(({ key }) => guardados.has(key) && guardados.get(key) === limpio(responsables.get(key)));
}

function datosImprimibles() {
  return Boolean(corte?.resumen.length && encargadosGuardados());
}

function mostrarAvisoImpresion() {
  if (corte?.incidencias.some(item => item.tipo === "Error")) {
    return avisarModal("Revisa los registros excluidos", "Corrige los errores del corte antes de imprimir.");
  }
  return avisarModal("Guarda los encargados", corte?.resumen.length
    ? "Completa las asignaciones en Picking por línea y pulsa Guardar encargados antes de imprimir."
    : "En Picking por línea, pulsa Guardar encargados y confirma el corte antes de imprimir los combos.");
}
function indicadoresCorte({ validas, revisadas, totalCombos, tipo }) {
  const productos = new Set(validas.map(item => llave([item.codigo])));
  const negocios = new Set(validas.map(item => canon(item.negocio)).filter(Boolean));
  const claveDocumento = claveFactura;
  const documentosIncluidos = new Set(validas.map(claveDocumento));
  const facturasExcluidas = new Set(revisadas.filter(item => item.documento).map(claveDocumento));
  for (const documento of documentosIncluidos) facturasExcluidas.delete(documento);
  return [
    [productos.size, "Productos únicos", "Códigos distintos del detalle del corte."],
    [negocios.size, "Unidades de negocio", "Unidades de negocio identificadas en el detalle del corte."],
    [totalCombos, tipo === "ambos" ? "Total de combos de ambos cortes" : "Total de combos del archivo", totalCombos === null
      ? "No se pudo leer la columna Cantidad de ReporteDeCombos."
      : tipo === "ambos" ? "Suma de los combos de ambos cortes de la fecha seleccionada."
      : "Suma de los valores numéricos de la columna de cantidad de combos del archivo original."],
    [facturasExcluidas.size, "Facturas excluidas", "Documentos del día sin registros en el detalle del corte."]
  ];
}


function renderCorte() {
  const errores = corte.incidencias.some(item => item.tipo === "Error");
  const vistas = [["detalle", "Detalle"], ["resumen", "Por producto"], ["combos", "Combos"], ["incidencias", "Registros excluidos"]];
  const el = $("validation-body");
  el.className = "";
  el.innerHTML = `
    <p class="turno-resumen"><strong>${nombresCorte[corte.tipo]}</strong> · ${escapeHTML(corte.fecha)}</p>
    ${corte.ventasPorLista || corte.combosPorLista ? `<p class="notice">Excluidas por lista: ${numero.format(corte.ventasPorLista)} líneas de venta y ${numero.format(corte.combosPorLista)} filas de combos.</p>` : ""}
    ${corte.tipo === "cierre" ? `<p class="notice">Excluidas del mediodía: ${numero.format(corte.ventasExcluidas)} líneas de venta y ${numero.format(corte.combosExcluidos)} filas de combos.</p>` : ""}
    <div class="stats">${indicadoresCorte(corte).map(([total, label, descripcion]) => `<div class="stat" title="${descripcion}"><b>${total === null ? "—" : numero.format(total)}</b><span>${label}</span></div>`).join("")}</div>
    ${errores ? '<div class="notice error">Revisa los registros excluidos por errores en el archivo antes de descargar o imprimir.</div>' : ""}
    <div class="result-bar"><div class="tabs" role="group" aria-label="Vista del corte">
      ${vistas.map(([key, titulo]) => `<button data-tab="${key}" aria-pressed="${key === tab}">${titulo}</button>`).join("")}
    </div><div class="actions">
      <button id="export-main" class="button secondary" ${errores || !corte.validas.length ? "disabled" : ""}>Excel del corte</button>
      <button id="export-combos" class="button secondary" ${errores || !corte.combos.some(item => item.unidades > 0) ? "disabled" : ""}>Excel de combos</button>
    </div></div>
    <div id="vista-validacion"></div>
    <div id="controles-impresion"></div>`;
  el.querySelectorAll("[data-tab]").forEach(boton => boton.addEventListener("click", () => {
    tab = boton.dataset.tab;
    el.querySelectorAll("[data-tab]").forEach(item => item.setAttribute("aria-pressed", String(item.dataset.tab === tab)));
    renderVistaValidacion();
  }));
  $("export-main").addEventListener("click", exportarCorte);
  $("export-combos").addEventListener("click", () => exportar("ventas-combos", [
    ["Ventas de combos", corte.combos.filter(item => item.unidades > 0).sort(ordenCombos), columnasCombo]
  ]));
  renderVistaValidacion();
  renderControlesImpresion();
}

function ordenCombos(a, b) {
  return ordenTexto(a.negocio ?? "", b.negocio ?? "") || ordenTexto(a.linea ?? "", b.linea ?? "") ||
    ordenTexto(a.combo, b.combo);
}

function consolidarCombos(filas) {
  const grupos = new Map();
  for (const item of filas) {
    if (!(item.unidades > 0)) continue;
    const clave = canon(item.combo || item.descripcion);
    const grupo = grupos.get(clave) ?? { ...item, unidades: 0 };
    if (!grupo.descripcion && item.descripcion) grupo.descripcion = item.descripcion;
    grupo.unidades = Number((grupo.unidades + item.unidades).toPrecision(15));
    grupos.set(clave, grupo);
  }
  return [...grupos.values()].map(item => ({ ...item, descripcion: item.descripcion || item.combo })).sort(ordenCombos);
}

function renderVistaValidacion() {
  const el = $("vista-validacion");
  if (tab === "resumen") {
    el.innerHTML = tabla(productosDelCorte(), columnasProducto);
  } else if (tab === "combos") {
    el.innerHTML = tabla(consolidarCombos(corte.combos), columnasCombo);
  } else if (tab === "incidencias") {
    renderExclusiones(el);
  } else {
    renderDetalleFacturas(el);
  }
}

function casilla(datos, etiqueta, marcada, habilitada = true) {
  return `<input type="checkbox" ${datos} aria-label="${escapeHTML(etiqueta)}" ${marcada ? "checked" : ""} ${habilitada ? "" : "disabled"}>`;
}

function renderDetalleFacturas(el) {
  const facturas = agruparFacturas(corte.validas);
  el.innerHTML = `<div class="revision-bar">
    <label for="buscar-factura">Buscar registro<input type="search" id="buscar-factura" placeholder="Factura, cliente, producto…" value="${escapeHTML(consultaDetalle)}"></label>
    <button id="excluir-facturas" class="button secondary">Excluir facturas seleccionadas</button>
    <p id="seleccion-facturas" class="table-note" role="status"></p>
    </div><div id="tabla-facturas"></div>`;
  const boton = $("excluir-facturas");
  const actualizarSeleccion = () => {
    boton.disabled = !facturasSeleccionadas.size || guardandoRevision;
    $("seleccion-facturas").textContent = facturasSeleccionadas.size ? numero.format(facturasSeleccionadas.size) + " seleccionadas" : "";
  };
  const pintar = () => {
    const consulta = canon(consultaDetalle);
    const visibles = facturas.filter(factura => !consulta || [
      factura.origen, factura.documento, factura.rif, factura.cliente,
      ...factura.productos.flatMap(item => columnasRegistro.map(([clave]) => clave === "codigo" ? codigoVisible(item) : item[clave]))
    ].some(valor => canon(valor).includes(consulta)));
    const contenedor = $("tabla-facturas");
    contenedor.innerHTML = tabla(visibles, [
      ["seleccion", "Seleccionar", (fila, i) => casilla("data-factura=" + i, "Seleccionar factura " + fila.documento, facturasSeleccionadas.has(fila.clave))],
      ...columnasFactura,
      ["accion", "Registro", (_, i) => `<button class="text-button" data-ver-factura="${i}">Ver registro</button>`]
    ]);
    contenedor.querySelectorAll("[data-factura]").forEach(input => input.addEventListener("change", () => {
      const { clave } = visibles[Number(input.dataset.factura)];
      if (input.checked) facturasSeleccionadas.add(clave);
      else facturasSeleccionadas.delete(clave);
      actualizarSeleccion();
    }));
    contenedor.querySelectorAll("[data-ver-factura]").forEach(item => item.addEventListener("click", () => {
      const factura = visibles[Number(item.dataset.verFactura)];
      avisarModal("Documento " + factura.documento, factura.origen + " · " + factura.cliente, {
        contenido: tabla(factura.productos.map(fila => ({ ...fila, codigo: codigoVisible(fila) })), columnasRegistro)
      });
    }));
  };
  $("buscar-factura").addEventListener("input", event => {
    consultaDetalle = event.target.value;
    pintar();
  });
  boton.addEventListener("click", excluirFacturas);
  actualizarSeleccion();
  pintar();
}

function renderExclusiones(el) {
  const filas = corte.incidencias.map((item, i) => ({ ...item, codigo: codigoVisible(item), indice: i }))
    .filter(item => item.excluido || item.tipo === "Error").sort(ordenProducto);
  el.innerHTML = `<div class="revision-bar"><button id="anadir-registros" class="button primary">Añadir al reporte</button>
    <p class="table-note">Puedes reincorporar registros válidos con cantidad positiva.</p></div>` +
    tabla(filas, [
      ["seleccion", "Seleccionar", item => casilla("data-excluido=" + item.indice, "Seleccionar registro " + (item.codigo || item.documento),
        registrosSeleccionados.has(item.indice), item.reintegrable)],
      ...columnasExclusion
    ]);
  const boton = $("anadir-registros");
  boton.disabled = !registrosSeleccionados.size || guardandoRevision;
  el.querySelectorAll("[data-excluido]").forEach(input => input.addEventListener("change", () => {
    const indice = Number(input.dataset.excluido);
    if (input.checked) registrosSeleccionados.add(indice);
    else registrosSeleccionados.delete(indice);
    boton.disabled = !registrosSeleccionados.size || guardandoRevision;
  }));
  boton.addEventListener("click", restaurarRegistros);
}

function recalcularRevision(actual, validas, incidencias, combos = actual.combos) {
  return { ...actual, validas, incidencias, combos, resumen: resumirVentas(validas, []) };
}

async function guardarRevision(siguiente, cambioDatos = false) {
  if (guardandoRevision) return false;
  const anterior = corte;
  guardandoRevision = true;
  try {
    if (!ejemplo && (anterior.idLocal || anterior.tipo === "ambos")) {
      const clave = "cortes:" + anterior.fecha;
      await operarReporte(clave, "readwrite", (almacen, historial) => {
        if (anterior.tipo === "ambos") {
          const revision = llave([historial?.mediodia?.id, historial?.cierre?.id]);
          if (revision !== anterior.revision) throw new Error("Los cortes cambiaron. Abre Ver ambos cortes nuevamente.");
          almacen.put({ ...historial, ambos: { revision, datos: siguiente } }, clave);
          return;
        }
        const registro = historial?.[anterior.tipo];
        if (registro?.id !== anterior.idLocal) throw new Error("El corte cambió en otra pestaña. Vuelve a publicarlo.");
        const actualizado = { ...registro, datos: siguiente };
        if (cambioDatos && anterior.tipo === "mediodia") {
          actualizado.id = crypto.randomUUID();
          siguiente.idLocal = actualizado.id;
          const mas = (guardadas, actuales) => {
            const referencia = new Map(guardadas);
            for (const [clave, cantidad] of contarRepeticiones(actuales)) {
              referencia.set(clave, Math.max(cantidad, referencia.get(clave) ?? 0));
            }
            return [...referencia];
          };
          actualizado.referencia = {
            ventas: mas(registro.referencia.ventas, siguiente.validas.map(claveVenta)),
            combos: mas(registro.referencia.combos, siguiente.combos.map(item => item.claveCorte))
          };
        }
        almacen.put({ ...historial, [anterior.tipo]: actualizado }, clave);
      });
    }
    if (corte !== anterior) return false;
    corte = siguiente;
    guardandoRevision = false;
    renderCorte();
    renderPicking();
    renderFacturacion();
    document.dispatchEvent(new Event("almacen:vista"));
    return true;
  } catch (error) {
    await avisarModal("No se pudieron guardar los cambios", error.message || "Revisa el almacenamiento del navegador.");
    return false;
  } finally {
    guardandoRevision = false;
  }
}

async function excluirFacturas() {
  const seleccion = new Set(facturasSeleccionadas);
  if (!seleccion.size || guardandoRevision) return;
  const excluidas = corte.validas.filter(item => seleccion.has(claveFactura(item)));
  const facturasCombos = new Set(excluidas.filter(item => item.origen === "Mobilvendor").map(item => normalizarDocumento(item.documento)));
  const combosExcluidos = corte.combos.filter(item => facturasCombos.has(normalizarDocumento(item.documento)));
  const indicesCombos = new Set(combosExcluidos);
  const cambio = recalcularRevision(corte, corte.validas.filter(item => !seleccion.has(claveFactura(item))), [
    ...corte.incidencias,
    ...excluidas.map(item => ({ ...item, tipo: "Aviso", excluido: true, reintegrable: true, motivo: "Factura excluida manualmente." })),
    ...combosExcluidos.map(item => ({ ...item, origen: "ReporteDeCombos", cantidad: item.unidades, tipo: "Aviso",
      excluido: true, reintegrable: true, tipoRegistro: "combo", motivo: "Factura excluida manualmente." }))
  ], corte.combos.filter(item => !indicesCombos.has(item)));
  facturasSeleccionadas.clear();
  if (!await guardarRevision(cambio, true)) for (const clave of seleccion) facturasSeleccionadas.add(clave);
}

async function restaurarRegistros() {
  if (!registrosSeleccionados.size || guardandoRevision) return;
  const seleccion = new Set(registrosSeleccionados);
  const recuperar = corte.incidencias.filter((item, i) => seleccion.has(i) && item.reintegrable && item.cantidad > 0);
  const ventas = recuperar.filter(item => item.tipoRegistro !== "combo");
  const combos = recuperar.filter(item => item.tipoRegistro === "combo");
  const seleccionados = new Set(recuperar);
  const limpiarRegistro = ({ tipo, motivo, excluido, reintegrable, tipoRegistro, ...item }) => item;
  const cambio = recalcularRevision(corte, [...corte.validas, ...ventas.map(limpiarRegistro)],
    corte.incidencias.filter(item => !seleccionados.has(item)), [...corte.combos, ...combos.map(limpiarRegistro)]);
  registrosSeleccionados.clear();
  if (!await guardarRevision(cambio, true)) for (const indice of seleccion) registrosSeleccionados.add(indice);
}

function lineasDelCorte(productos) {
  const grupos = new Map();
  for (const item of [...productos].sort(ordenProducto)) {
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
  const soloCombos = !lineas.length && corte?.combos.some(item => item.unidades > 0);
  if (!lineas.length && !soloCombos) {
    el.className = "empty";
    el.innerHTML = drawIcon("box") + (activo
      ? "<strong>Sin productos para separar</strong><p>El corte no contiene cantidades válidas para picking.</p>"
      : "<strong>Sin líneas para asignar</strong><p>Procesa un corte para preparar las hojas de picking.</p>");
    return;
  }
  el.className = "";
  el.innerHTML = `
    <p class="turno-resumen"><strong>${escapeHTML(nombresCorte[activo.tipo] ?? "Corte publicado")}</strong> · ${escapeHTML(activo.fecha)}</p>
    ${soloCombos ? '<p class="notice">Este corte contiene combos y no requiere asignaciones por línea. Confirma el guardado para imprimirlos.</p>' : ""}
    <div class="assign-grid">${lineas.map(({ key, linea, productos }, i) => `<label class="assignment">
      <strong>${escapeHTML(linea)}</strong><span>${productos.length} grupos de producto</span>
      <input type="text" data-assign="${i}" aria-label="Encargado de ${escapeHTML(linea)}" placeholder="Nombre del encargado"
        value="${escapeHTML(asignaciones.get(key))}" ${publicado ? "readonly" : ""}>
    </label>`).join("")}</div>
    ${publicado ? "" : '<div class="revision-bar"><button id="guardar-encargados" class="button primary">Guardar encargados</button><p id="estado-encargados" class="table-note" role="status"></p></div>'}`;
  if (publicado) return;
  function indicarEstado() {
    $("estado-encargados").textContent = encargadosGuardados() ? "Corte listo para imprimir en Validación."
      : soloCombos ? "Confirma el corte para habilitar la impresión de combos." : "Guarda los encargados para poder imprimir.";
  }
  el.querySelectorAll("[data-assign]").forEach(item => item.addEventListener("input", () => {
    responsables.set(lineas[Number(item.dataset.assign)].key, item.value.trim());
    indicarEstado();
  }));
  $("guardar-encargados").addEventListener("click", async () => {
    if (guardandoRevision) return;
    const asignados = lineas.map(({ key }) => [key, limpio(responsables.get(key))]);
    const faltantes = asignados.filter(([, nombre]) => !nombre).length;
    if (faltantes) {
      await avisarModal("Faltan encargados", "Asigna un encargado a cada línea para guardar. Líneas pendientes: " + faltantes + ".");
      return;
    }
    const titulo = soloCombos ? "Confirmar corte de combos" : "Confirmar encargados";
    const pregunta = soloCombos ? "¿Deseas confirmar el corte para imprimir los combos?" : "¿Deseas guardar los encargados de este corte?";
    if (!await avisarModal(titulo, pregunta, { confirmar: true })) return;
    if (await guardarRevision({ ...corte, encargados: asignados })) {
      location.hash = "#validacion";
      avisarModal("Cambios guardados", soloCombos ? "Ya puedes imprimir los combos en Validación." : "Los encargados ya aparecen en Validación.");
    }
  });
  indicarEstado();
}

function renderControlesImpresion() {
  const contenedor = $("controles-impresion");
  if (!contenedor) return;
  const guardados = datosImprimibles();
  const combos = consolidarCombos(corte.combos);
  const encargados = new Map((corte.encargados ?? []).map(([, nombre]) => [llave([nombre]), nombre]));
  contenedor.innerHTML = `<div class="picking-bar controles-impresion">
    <label for="print-filter">Encargado a imprimir<select id="print-filter" ${guardados ? "" : "disabled"}>
      <option value="">Selecciona un encargado</option>
      ${[...encargados].sort((a, b) => ordenTexto(a[1], b[1])).map(([key, nombre]) =>
        `<option value="${escapeHTML(key)}">${escapeHTML(nombre)}</option>`).join("")}
    </select></label>
    <div class="acciones-impresion">
      <span id="print-wrap" class="${guardados ? "" : "requiere-guardado"}">
        <button id="print" class="button primary" disabled>${drawIcon("clipboard")} Imprimir picking</button>
      </span>
      <button id="print-combos" class="button primary" ${combos.length ? "" : "disabled"}>${drawIcon("clipboard")} Imprimir combos</button>
    </div>
  </div>${guardados ? "" : '<button id="aviso-impresion" class="text-button">Guarda los encargados antes de imprimir</button>'}`;
  const filtro = $("print-filter");
  const imprimir = $("print");
  filtro.addEventListener("change", () => { imprimir.disabled = !guardados || !encargados.has(filtro.value); });
  $("aviso-impresion")?.addEventListener("click", mostrarAvisoImpresion);
  if (!guardados) $("print-wrap").addEventListener("click", mostrarAvisoImpresion);
  $("print-combos").addEventListener("click", () => {
    if (!encargadosGuardados()) return mostrarAvisoImpresion();
    imprimirLista("Lista de combos", combos, columnasImpresionCombos, [80, 20]);
  });
  imprimir.addEventListener("click", () => {
    if (!datosImprimibles()) return mostrarAvisoImpresion();
    const nombre = encargados.get(filtro.value);
    if (!nombre) return;
    imprimirLista(nombre, productosDelCorte().filter(item => llave([item.encargado]) === filtro.value),
      columnasPicking, [11, 27, 17, 14, 10, 11, 10]);
  });
}

function imprimirLista(titulo, filas, cols, anchos) {
  const pie = "Fecha del corte: " + corte.fecha + " · " + nombresCorte[corte.tipo];
  // La caja de margen se repite en cada página sin ocupar espacio de la tabla.
  $("print-page-style").textContent = `@page { size: letter portrait; margin: 14mm 11mm 17mm;
    @bottom-center { content: ${JSON.stringify(pie)}; font: 9pt sans-serif; } }`;
  $("print-area").innerHTML = `<section class="print-sheet"><h1>${escapeHTML(titulo)}</h1>
    ${tabla(filas, cols, { impresion: true, anchos })}</section>`;
  window.print();
}

function renderFacturacion() {
  const filas = corte ? agruparFacturas(corte.validas).sort((a, b) =>
    ordenTexto(a.documento, b.documento) || ordenTexto(a.origen, b.origen)) : [];
  const el = $("facturacion-body");
  el.innerHTML = tabla(filas, columnasFacturacion) + (filas.length
    ? '<div class="revision-bar"><button id="print-facturacion" class="button primary">Imprimir reporte de facturación</button></div>' : "");
  $("print-facturacion")?.addEventListener("click", () => {
    if (!datosImprimibles()) return mostrarAvisoImpresion();
    imprimirLista("Reporte Facturación", filas, columnasFacturacion, [18, 19, 33, 30]);
  });
}

function exportarCorte() {
  const cols = corte.usaEquivalencias
    ? [...columnasDinamica.map(campo => [campo, campo]), ["origen", "Origen"], ["fila", "Fila"]]
    : [...columnas(Object.keys(campos)), ["origen", "Origen"], ["fila", "Fila"]];
  const detalle = [...corte.validas].sort(ordenProducto).map(item => {
    if (!corte.usaEquivalencias) return { ...item, codigo: codigoVisible(item) };
    const basico = Object.fromEntries(Object.entries(camposDinamica).map(([comun, columna]) => [columna, item[comun]]));
    return { ...basico, ...item.equivalencias, codprod: codigoVisible(item), origen: item.origen, fila: item.fila };
  });
  exportar("corte", [["Por producto", productosDelCorte(), columnasProducto], ["Detalle", detalle, cols]]);
}

function exportar(nombre, hojas) {
  const libro = XLSX.utils.book_new();
  const destacar = [];
  for (const [titulo, filas, cols] of hojas) {
    const datos = [cols.map(([, titulo]) => titulo), ...filas.map(fila => cols.map(([campo]) => fila[campo] ?? null))];
    const hoja = XLSX.utils.aoa_to_sheet(datos);
    hoja["!cols"] = cols.map(([campo, titulo]) => ({ wch: ["descripcion", "producto"].includes(campo) ? 44 : Math.max(13, titulo.length + 2) }));
    hoja["!autofilter"] = { ref: hoja["!ref"] };
    XLSX.utils.book_append_sheet(libro, hoja, titulo);
    const unidad = cols.findIndex(([campo]) => campo === "unidad");
    destacar.push(unidad < 0 ? null : XLSX.utils.encode_col(unidad));
  }
  const archivo = XLSX.write(libro, { type: "array", bookType: "xlsx" });
  const bytes = destacar.some(Boolean) ? aplicarNegritaExcel(archivo, destacar) : archivo;
  descargarBlob(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    nombre + "-" + corte.fecha + "-" + corte.tipo + ".xlsx");
}

function aplicarNegritaExcel(archivo, columnas) {
  // SheetJS Community escribe el libro. Agregamos el estilo a sus partes Open XML.
  const contenedor = XLSX.CFB.read(new Uint8Array(archivo), { type: "array" });
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  const codificador = new TextEncoder();
  const decodificador = new TextDecoder();
  const encontrar = ruta => XLSX.CFB.find(contenedor, ruta);
  const escribir = (entrada, contenido) => {
    entrada.content = codificador.encode(contenido);
    entrada.size = entrada.content.length;
  };
  const estilos = encontrar("/xl/styles.xml");
  const xml = parser.parseFromString(decodificador.decode(estilos.content), "application/xml");
  const fonts = xml.getElementsByTagName("fonts")[0];
  const formatos = xml.getElementsByTagName("cellXfs")[0];
  const fuente = fonts.firstElementChild.cloneNode(true);
  fuente.prepend(xml.createElementNS(xml.documentElement.namespaceURI, "b"));
  const formato = formatos.firstElementChild.cloneNode(true);
  formato.setAttribute("fontId", String(fonts.children.length));
  formato.setAttribute("applyFont", "1");
  const estilo = formatos.children.length;
  fonts.append(fuente);
  formatos.append(formato);
  fonts.setAttribute("count", String(fonts.children.length));
  formatos.setAttribute("count", String(formatos.children.length));
  escribir(estilos, serializer.serializeToString(xml));
  columnas.forEach((columna, i) => {
    if (!columna) return;
    const entrada = encontrar("/xl/worksheets/sheet" + (i + 1) + ".xml");
    const patron = new RegExp('(<c\\b[^>]*\\br="' + columna + '\\d+"[^>]*?)(/?>)', "g");
    const hoja = decodificador.decode(entrada.content).replace(patron, (_, celda, cierre) =>
      celda.replace(/ s="\d+"/, "") + ' s="' + estilo + '"' + cierre);
    escribir(entrada, hoja);
  });
  return XLSX.CFB.write(contenedor, { fileType: "zip", type: "array" });
}
