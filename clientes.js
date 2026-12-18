"use strict";

{
  const camposMaestra = {
    rif: ["RIF", "RIF cliente", "RIF del cliente", "RUC", "RucCliente", "Identificación del cliente", "Identificación fiscal", "Cédula o RIF", "Cédula"],
    cliente: ["Razón social", "Cliente (razón social)", "Razón social del cliente", "Nombre del cliente", "Cliente", "Nombre cliente", "Nomclie", "Nombre comercial", "Nombre"],
    asesor: ["Asesor actual", "Asesor asignado", "Nombre del asesor", "Asesor de ventas", "Asesor", "Vendedor actual", "Vendedor", "Nombre vendedor", "Nomvend"],
    dia: ["Día de visita", "Días de visita", "Día visita", "Día de atención", "Día de ruta", "Visita", "Día"],
    zona: ["Zona", "Zona del cliente", "DescZona", "Descripción de la zona", "Zona de venta", "Zona de visita", "Sector"],
    direccion: ["Dirección", "Dirección del cliente", "Dirección fiscal", "Dirección de entrega", "DirecCliente", "Domicilio"],
    estatus: ["Estatus", "Estatus del cliente", "Status", "Estado del cliente", "Estado", "Activo", "Situación"],
    telefono: ["Teléfono", "Teléfonos", "Teléfono del cliente", "Teléfono de contacto", "Nro teléfono", "Tel", "Celular", "Móvil", "Contacto"],
    chofer: ["Ruta chofer", "Chofer (ruta chofer)", "Ruta del chofer", "Ruta de chofer", "Chofer asignado", "Chofer", "Ruta de despacho", "Ruta despacho", "Ruta de entrega", "Transportista", "Ruta"],
    codigoCliente: ["Código de cliente", "Código del cliente", "Código cliente", "Codclie", "Código"]
  };
  const columnas = [
    ["rif", "RIF"], ["cliente", "Cliente (razón social)"], ["asesor", "Asesor actual"], ["dia", "Día de visita"],
    ["zona", "ZONA / Dirección", fila => `<span class="cliente-zona">${escapeHTML(fila.zona)}</span>` +
      (fila.direccion ? `<small class="cliente-direccion">${escapeHTML(fila.direccion)}</small>` : ""),
      fila => [fila.zona, fila.direccion].filter(Boolean).join(" / ")],
    ["estatus", "Estatus"], ["telefono", "Teléfono"], ["chofer", "Chofer"]
  ];
  const opcionesEstatus = [["activos", "Activos"], ["inactivos", "Inactivos"]];
  const opcionesGuia = [["si", "Sí"], ["no", "No"], ["excluido", "Excluido"]];
  const filtros = new Map([
    ["chofer", { titulo: "Chofer", sinValor: "Sin chofer" }],
    ["estatus", { titulo: "Estatus", opcionesFijas: opcionesEstatus }],
    ["dia", { titulo: "Día de visita", sinValor: "Sin día de visita" }],
    ["cerrado", { titulo: "Cerrado en guía", opcionesFijas: opcionesGuia }]
  ].map(([campo, filtro]) => [campo, { ...filtro, seleccion: null, opciones: new Map() }]));
  const estadosInactivos = new Set(["inactivo", "cambio de razon social", "riesgo financiero", "cerrado"]);
  const diasSemana = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
  const diasPorNombre = new Map(diasSemana.flatMap((dia, indice) => [[canon(dia), indice], [canon(dia).slice(0, 3), indice]]));
  const estadoRuta = { fuera: "Fuera de ruta", en: "En guía" };
  const seccion = $("clientes");
  const contenedor = $("clientes-tabla");
  const contenido = $("clientes-contenido");
  const pantalla = $("clientes-pantalla");
  const ampliar = $("clientes-ampliar");
  const selectores = $("clientes-selectores");
  const buscador = $("clientes-buscar");
  const fechaEntrada = $("clientes-fecha");
  const nota = $("clientes-nota");
  let fechaConsulta = null;
  let consultaActual = 0;
  let maestroEnMemoria;
  let filas = [];
  let visibles = [];
  let contexto = "";
  let filtroRuta = "";
  let posicionAlVolver;

  const rifCliente = dato => {
    const id = encabezado(dato);
    return /\d/.test(id) ? id : "";
  };

  function leerHojaMaestra(libro, nombre) {
    const hoja = libro.Sheets[nombre];
    if (!hoja?.["!ref"]) return [];
    const rango = XLSX.utils.decode_range(hoja["!ref"]);
    const cabeceras = [];
    for (let r = rango.s.r; r <= Math.min(rango.e.r, rango.s.r + 39); r++) {
      const { headers } = leerHoja(libro, nombre, r + 1, true);
      const titulos = headers.map(encabezado);
      const campos = Object.entries(camposMaestra).map(([campo, variantes]) => {
        const indice = variantes.map(alias => titulos.indexOf(encabezado(alias))).find(i => i >= 0);
        return [campo, indice];
      }).filter(([, indice]) => indice !== undefined);
      if (campos.some(([campo]) => campo === "rif" || campo === "cliente")) cabeceras.push({ r, campos });
    }
    const cabecera = cabeceras.sort((a, b) => b.campos.length - a.campos.length)[0];
    if (!cabecera) return [];
    const identidades = new Set(cabecera.campos.filter(([campo]) => campo === "rif" || campo === "cliente").map(([, c]) => c));
    const combinadas = new Map();
    for (const { s, e } of hoja["!merges"] ?? []) {
      if (!identidades.has(s.c) || s.c !== e.c || s.r <= cabecera.r) continue;
      const origen = hoja[XLSX.utils.encode_cell(s)];
      for (let r = s.r + 1; r <= Math.min(e.r, rango.e.r); r++) combinadas.set(XLSX.utils.encode_cell({ r, c: s.c }), origen);
    }
    const clientes = [];
    for (let r = cabecera.r + 1; r <= rango.e.r; r++) {
      const valores = cabecera.campos.map(([campo, c]) => {
        const celda = XLSX.utils.encode_cell({ r, c });
        const dato = hoja[celda] ?? combinadas.get(celda);
        return [campo, limpio(dato?.w ?? dato?.v)];
      });
      const cliente = Object.fromEntries(valores);
      if (rifCliente(cliente.rif) || (cliente.cliente && !/^(?:total|totales|total general)$/i.test(cliente.cliente))) clientes.push(cliente);
    }
    return clientes;
  }

  function unirClientes(hojas) {
    const grupos = new Map();
    const clientes = [];
    for (const fila of hojas.flat()) {
      const clave = rifCliente(fila.rif) || "nombre:" + canon(fila.cliente);
      const grupo = grupos.get(clave) ?? [];
      const compatibles = grupo.filter(cliente => ["cliente", "codigoCliente", "direccion", "zona", "chofer"]
        .every(campo => !cliente[campo] || !fila[campo] || encabezado(cliente[campo]) === encabezado(fila[campo])));
      if (compatibles.length === 1) {
        for (const [campo, dato] of Object.entries(fila)) if (!compatibles[0][campo]) compatibles[0][campo] = dato;
      } else if (!compatibles.length) {
        const cliente = { ...fila, cliente: fila.cliente || grupo[0]?.cliente };
        grupo.push(cliente);
        grupos.set(clave, grupo);
        clientes.push(cliente);
      }
    }
    return clientes.sort((a, b) => ordenTexto(a.cliente ?? "", b.cliente ?? "") || ordenTexto(a.direccion ?? "", b.direccion ?? ""));
  }

  async function obtenerMaestra() {
    const guardado = await operarReporte(claveMaestro, "readonly", (_, dato) => dato);
    if (!guardado) return null;
    const firma = JSON.stringify([guardado.cargadoEn, guardado.archivo.name, guardado.archivo.size]);
    if (maestroEnMemoria?.firma !== firma) {
      const lectura = guardado.archivo.arrayBuffer().then(bytes => {
        const libro = XLSX.read(bytes, { type: "array", sheets: guardado.hojas });
        return unirClientes(guardado.hojas.map(hoja => leerHojaMaestra(libro, hoja)));
      });
      maestroEnMemoria = { firma, lectura };
    }
    return maestroEnMemoria.lectura;
  }

  function corteParaClientes(fecha, historial) {
    const ambos = consolidarCortes(fecha, historial);
    const guardado = ambos ?? historial.mediodia?.datos ?? historial.cierre?.datos;
    return guardado ?? (!ejemplo && corte?.fecha === fecha ? corte : null);
  }

  function datosDeCombo(item, mapeo, factura) {
    const datos = Object.fromEntries(Object.entries(mapeo).map(([campo, clave]) => [campo, item[campo] || item[clave]]));
    const cantidadArticulo = typeof datos.cantidadArticulo === "number" ? datos.cantidadArticulo
      : cantidadNumerica(datos.cantidadArticulo, ",") ?? cantidadNumerica(datos.cantidadArticulo, ".");
    const esArticulo = item.codigo && cantidadArticulo > 0;
    return {
      ...item, ...datos, origen: "ReporteDeCombos", rif: datos.rif || factura?.rif, cliente: datos.cliente || factura?.cliente,
      codigoCliente: datos.codigoCliente || factura?.equivalencias?.codclie, equivalencias: factura?.equivalencias,
      codigo: esArticulo ? item.codigo : item.combo || item.codigo,
      descripcion: esArticulo ? datos.nombreArticulo || item.descripcion : item.descripcion || item.combo,
      unidad: esArticulo ? "" : "Combo", cantidad: esArticulo ? cantidadArticulo : item.unidades ?? item.cantidad
    };
  }

  function movimientosDelDia(datos) {
    if (!datos) return [];
    const incluidos = datos.validas ?? [];
    const combos = datos.combos ?? [];
    const excluidos = (datos.incidencias ?? []).filter(item => (item.excluido || item.tipo === "Error") &&
      (item.fecha ? item.fecha === datos.fecha : !/fecha.*inv[aá]lida/i.test(item.motivo ?? "")));
    const facturas = new Map();
    for (const item of [...(datos.revisadas ?? []), ...excluidos, ...incluidos]) {
      const doc = normalizarDocumento(item.documento);
      if (doc && item.origen === "Mobilvendor" && (item.rif || item.cliente)) facturas.set(doc, item);
    }
    const mapeo = camposClienteCombo(datos.columnasCombo ?? []);
    const comboCliente = item => datosDeCombo(item, mapeo, facturas.get(normalizarDocumento(item.documento)));
    const clavesVentas = new Set(incluidos.map(claveVentaVisible));
    const clavesCombos = new Set(combos.map(claveComboVisible));
    const articulosCombo = new Set(combos.map(item => llave([normalizarDocumento(item.documento), item.codigo])));
    const relevantes = excluidos.filter(item => {
      if (item.motivo === "Línea ya procesada al mediodía." && clavesVentas.has(claveVentaVisible(item))) return false;
      if (item.motivo === "Combo ya procesado al mediodía." && clavesCombos.has(claveComboVisible(item))) return false;
      return item.motivo !== "Venta incluida en el reporte de combos." || item.origen !== "Mobilvendor" ||
        !articulosCombo.has(llave([normalizarDocumento(item.documento), codigoVisible(item)]));
    });
    const formatear = (item, estado) => ({
      ...item, codigo: codigoVisible(item), estado, turno: nombresCorte[item.tipoCorte ?? datos.tipo]
    });
    return [
      ...incluidos.map(item => formatear(item, "Incluido")),
      ...combos.map(item => formatear(comboCliente(item), "Incluido")),
      ...relevantes.map(item => formatear(item.tipoRegistro === "combo" || item.origen === "ReporteDeCombos" ? comboCliente(item) : item, "Excluido"))
    ];
  }

  function cruzarClientes(clientes, movimientos) {
    const resultado = clientes.map(cliente => ({ ...cliente, productos: [], rifCompartido: false }));
    const porRif = new Map();
    const porNombre = new Map();
    const agregar = (mapa, clave, fila) => {
      if (!clave) return;
      if (!mapa.has(clave)) mapa.set(clave, []);
      mapa.get(clave).push(fila);
    };
    for (const fila of resultado) {
      agregar(porRif, rifCliente(fila.rif), fila);
      agregar(porNombre, canon(fila.cliente), fila);
    }
    for (const item of movimientos) {
      const rif = rifCliente(item.rif);
      const nombre = canon(item.cliente);
      let coincidencias = porRif.get(rif) ?? (porNombre.get(nombre) ?? []).filter(cliente => {
        const otro = rifCliente(cliente.rif);
        return !rif || !otro || (/^\d+$/.test(rif) || /^\d+$/.test(otro)) && rif.replace(/^[a-z]+/, "") === otro.replace(/^[a-z]+/, "");
      });
      const criterios = [
        ["cliente", item.cliente], ["codigoCliente", item.codigoCliente || item.equivalencias?.codclie],
        ["direccion", item.equivalencias?.direccion], ["zona", item.equivalencias?.ruta]
      ];
      for (const [campo, valor] of criterios) {
        if (coincidencias.length < 2) break;
        if (!limpio(valor)) continue;
        const precisas = coincidencias.filter(fila => encabezado(fila[campo]) === encabezado(valor));
        if (precisas.length) coincidencias = precisas;
      }
      for (const cliente of coincidencias) {
        cliente.productos.push(item);
        if (coincidencias.length > 1) cliente.rifCompartido = true;
      }
    }
    for (const fila of resultado) {
      fila.cerrado = fila.productos.some(item => item.estado === "Incluido") ? "Sí" : fila.productos.length ? "Excluido" : "No";
    }
    return resultado;
  }

  function diasDeVisita(valor) {
    const texto = canon(valor);
    if (/^(?:diario|todos los dias)$/.test(texto)) return diasSemana.map((_, i) => i);
    const palabras = texto.match(/[a-z]+/g) ?? [];
    if (palabras.length === 3 && palabras[1] === "a" && diasPorNombre.has(palabras[0]) && diasPorNombre.has(palabras[2])) {
      const inicio = diasPorNombre.get(palabras[0]);
      const fin = diasPorNombre.get(palabras[2]);
      return Array.from({ length: ((fin - inicio + 7) % 7) + 1 }, (_, i) => (inicio + i) % 7);
    }
    return [...new Set(palabras.map(palabra => diasPorNombre.get(palabra)).filter(dia => dia !== undefined))];
  }

  function valoresFiltro(fila, campo, filtro) {
    if (campo === "estatus") return [estadosInactivos.has(canon(fila.estatus)) ? "Inactivos" : "Activos"];
    if (campo === "dia" && fila.dias.length) return fila.dias.map(dia => diasSemana[dia]);
    const valor = limpio(fila[campo]);
    return [valor || filtro.sinValor];
  }

  selectores.innerHTML = [...filtros].map(([campo, filtro]) => `<details id="clientes-${campo}" class="cliente-selector" data-cliente-filtro="${campo}">
    <summary><span class="filtro-titulo">${filtro.titulo}</span><span class="filtro-cuenta"></span></summary>
    <div class="cliente-selector-lista">
      <div class="cliente-selector-acciones">
        <button type="button" class="file-button" data-seleccion="todas">Seleccionar todo</button>
        <button type="button" class="file-button" data-seleccion="ninguna">Deseleccionar todo</button>
      </div>
      <div class="cliente-selector-opciones" role="group" aria-label="${filtro.titulo}"></div>
    </div>
  </details>`).join("");

  function cuentaDelFiltro(panel, filtro) {
    const cuenta = filtro.seleccion?.size ?? filtro.opciones.size;
    let texto = "Todas las opciones";
    if (!cuenta) texto = "Ninguna opción";
    else if (cuenta !== filtro.opciones.size) {
      texto = cuenta === 1 ? filtro.opciones.get(filtro.seleccion.values().next().value) : numero.format(cuenta) + " seleccionadas";
    }
    panel.querySelector(".filtro-cuenta").textContent = texto;
  }

  function actualizarFiltros() {
    for (const [campo, filtro] of filtros) {
      const panel = $("clientes-" + campo);
      const distintos = new Map();
      if (!filtro.opcionesFijas) {
        for (const fila of filas) for (const valor of valoresFiltro(fila, campo, filtro)) distintos.set(canon(valor), valor);
      }
      const opciones = filtro.opcionesFijas ?? [...distintos].sort((a, b) => ordenTexto(a[1], b[1]));
      filtro.opciones = new Map(opciones);
      if (filtro.seleccion) filtro.seleccion = new Set([...filtro.seleccion].filter(valor => filtro.opciones.has(valor)));
      panel.querySelector(".cliente-selector-opciones").innerHTML = opciones.map(([valor, rotulo]) =>
        `<label><input type="checkbox" value="${escapeHTML(valor)}" ${!filtro.seleccion || filtro.seleccion.has(valor) ? "checked" : ""}>${escapeHTML(rotulo)}</label>`).join("");
      cuentaDelFiltro(panel, filtro);
    }
  }

  function actualizarSeleccion(panel) {
    const filtro = filtros.get(panel.dataset.clienteFiltro);
    const seleccion = new Set(Array.from(panel.querySelectorAll("input:checked"), item => item.value));
    filtro.seleccion = seleccion.size === filtro.opciones.size ? null : seleccion;
    cuentaDelFiltro(panel, filtro);
    pintarClientes();
  }

  function cerrarSelectores(excepto) {
    for (const panel of selectores.querySelectorAll("details[open]")) if (panel !== excepto) panel.open = false;
  }

  selectores.addEventListener("toggle", event => {
    if (event.target.open) cerrarSelectores(event.target);
  }, true);
  selectores.addEventListener("change", event => {
    if (event.target.type === "checkbox") actualizarSeleccion(event.target.closest("details"));
  });
  selectores.addEventListener("click", event => {
    const boton = event.target.closest("[data-seleccion]");
    if (!boton) return;
    const panel = boton.closest("details");
    for (const control of panel.querySelectorAll("input[type=checkbox]")) control.checked = boton.dataset.seleccion === "todas";
    actualizarSeleccion(panel);
  });
  document.addEventListener("click", event => {
    if (!selectores.contains(event.target)) cerrarSelectores();
  });
  document.addEventListener("keydown", event => {
    const abierto = selectores.querySelector("details[open]");
    if (event.key !== "Escape" || !abierto) return;
    event.preventDefault();
    abierto.open = false;
    abierto.querySelector("summary").focus();
  });

  function pintarClientes() {
    const elegidos = [...filtros].filter(([, filtro]) => filtro.seleccion !== null);
    const consulta = canon(buscador.value);
    const terminos = consulta.split(" ");
    const id = rifCliente(consulta);
    visibles = filas.filter(cliente => {
      if (filtroRuta && cliente.rutaGuia !== filtroRuta) return false;
      if (!elegidos.every(([campo, filtro]) => valoresFiltro(cliente, campo, filtro).some(item => filtro.seleccion.has(canon(item))))) return false;
      return !consulta || terminos.every(parte => cliente.textoBusqueda.includes(parte)) ||
        (id && [cliente.rif, cliente.telefono].some(dato => rifCliente(dato).includes(id)));
    });
    const cols = [...columnas,
      ["cerrado", "Cerrado en guía", fila => `<span class="estado-guia ${canon(fila.cerrado)}">${escapeHTML(fila.cerrado)}</span>`],
      ["rutaGuia", "Estado de ruta", fila => fila.rutaGuia
        ? `<span class="estado-guia ruta-${fila.rutaGuia}">${estadoRuta[fila.rutaGuia]}</span>` : "—", fila => estadoRuta[fila.rutaGuia]],
      ["registro", "Registro del corte", (fila, i) => fila.productos.length
        ? `<button class="file-button ver-registro" type="button" data-ver-cliente="${i}">Ver registro</button>` : ""]
    ];
    nota.textContent = numero.format(visibles.length) + " de " + numero.format(filas.length) + " clientes · " + contexto;
    contenedor.innerHTML = tabla(visibles, cols, { orden: "maestro-clientes" });
  }

  function mensajeClientes(texto, resultado = "") {
    filas = [];
    visibles = [];
    nota.textContent = texto;
    contenedor.innerHTML = resultado;
    ampliar.hidden = true;
  }

  async function actualizarClientes() {
    if (seccion.hidden) return;
    const intento = ++consultaActual;
    const fecha = fechaISO(fechaConsulta ?? $("cut-date").value);
    fechaEntrada.value = fecha;
    mensajeClientes("Consultando el maestro de clientes…");
    try {
      const [maestra, historial] = await Promise.all([obtenerMaestra(), fecha ? historialCortes(fecha) : {}]);
      if (intento !== consultaActual || seccion.hidden) return;
      $("clientes-filtros").hidden = false;
      if (!maestra) {
        $("clientes-filtros").hidden = true;
        mensajeClientes("", '<div class="empty"><strong>Carga el maestro de clientes</strong><p>El Excel se carga desde <a class="cliente-maestro-link" href="#administracion">Administración</a>.</p></div>');
        return;
      }
      if (!maestra.length) {
        $("clientes-filtros").hidden = true;
        mensajeClientes("", '<div class="empty"><strong>No se encontraron clientes en el Excel</strong><p>Revisa los encabezados de RIF y razón social en las hojas del maestro.</p></div>');
        return;
      }
      const datos = fecha ? corteParaClientes(fecha, historial) : null;
      contexto = datos ? nombresCorte[datos.tipo] : fecha ? "Sin cortes guardados para esta fecha" : "Selecciona la fecha del corte";
      filas = cruzarClientes(maestra, movimientosDelDia(datos));
      const diaDelCorte = fecha ? new Date(fecha + "T00:00:00Z").getUTCDay() : null;
      for (const cliente of filas) {
        cliente.dias = diasDeVisita(cliente.dia);
        cliente.rutaGuia = cliente.cerrado === "Sí" && cliente.dias.length && diaDelCorte !== null
          ? (cliente.dias.includes(diaDelCorte) ? "en" : "fuera") : "";
        cliente.textoBusqueda = [...columnas.map(([campo]) => cliente[campo]), cliente.direccion,
          cliente.cerrado, estadoRuta[cliente.rutaGuia]].map(canon).join(" ");
      }
      actualizarFiltros();
      pintarClientes();
      ampliar.hidden = false;
    } catch {
      if (intento === consultaActual && !seccion.hidden) {
        mensajeClientes("No se pudo consultar el maestro de clientes. Revisa el Excel guardado en Administración.");
      }
    }
  }

  contenedor.addEventListener("click", event => {
    const boton = event.target.closest("[data-ver-cliente]");
    if (!boton) return;
    const cliente = visibles[Number(boton.dataset.verCliente)];
    const cols = [
      ["origen", "Origen"], ["documento", "Factura o documento"], ["codigo", "Código"], ["descripcion", "Producto"],
      ["cantidad", "Cantidad"], ["unidad", "Tipo de unidad"], ["turno", "Corte"], ["estado", "Estado"], ["motivo", "Motivo de exclusión"]
    ];
    const detalle = [cliente.rif, fechaEntrada.value, cliente.rifCompartido ? "Hay coincidencias por cliente o RIF compartido entre sucursales." : ""].filter(Boolean);
    const productos = [...cliente.productos].sort((a, b) => ordenTexto(a.documento ?? "", b.documento ?? "") || ordenProducto(a, b));
    avisarModal(cliente.cliente || cliente.rif, detalle.join(" · "), { contenido: tabla(productos, cols, { orden: "productos-cliente" }) });
  });

  function posicionTabla() {
    const vista = contenedor.querySelector(".table-scroll");
    return vista && { top: vista.scrollTop, left: vista.scrollLeft };
  }

  function moverContenido(destino, posicion = posicionTabla()) {
    cerrarSelectores();
    destino.append(contenido);
    if (posicion) contenedor.querySelector(".table-scroll")?.scrollTo(posicion);
  }

  ampliar.addEventListener("click", () => {
    pantalla.showModal();
    moverContenido(pantalla);
  });
  function cerrarPantalla() {
    posicionAlVolver = posicionTabla();
    pantalla.close();
  }
  $("clientes-volver").addEventListener("click", cerrarPantalla);
  pantalla.addEventListener("cancel", () => { posicionAlVolver = posicionTabla(); });
  pantalla.addEventListener("close", () => {
    moverContenido(seccion, posicionAlVolver);
    posicionAlVolver = undefined;
    if (!seccion.hidden) ampliar.focus();
  });

  for (const boton of contenido.querySelectorAll("[data-ruta-cliente]")) boton.addEventListener("click", () => {
    filtroRuta = filtroRuta === boton.dataset.rutaCliente ? "" : boton.dataset.rutaCliente;
    for (const opcion of contenido.querySelectorAll("[data-ruta-cliente]")) {
      opcion.setAttribute("aria-pressed", String(opcion.dataset.rutaCliente === filtroRuta));
    }
    if (filas.length) pintarClientes();
  });
  buscador.addEventListener("input", () => { if (filas.length) pintarClientes(); });
  fechaEntrada.addEventListener("change", () => {
    fechaConsulta = fechaEntrada.value;
    actualizarClientes();
  });
  function seguirFechaCorte() {
    fechaConsulta = null;
    actualizarClientes();
  }
  $("cut-date").addEventListener("change", seguirFechaCorte);
  document.addEventListener("almacen:fecha-restaurada", seguirFechaCorte);
  document.addEventListener("almacen:vista", actualizarClientes);
  document.addEventListener("almacen:maestro", () => {
    maestroEnMemoria = undefined;
    actualizarClientes();
  });
  window.addEventListener("hashchange", () => {
    if (seccion.hidden && pantalla.open) cerrarPantalla();
    actualizarClientes();
  });
}
