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
    ["zona", "Zona"], ["direccion", "Dirección"], ["estatus", "Estatus"], ["telefono", "Teléfono"], ["chofer", "Chofer"]
  ];
  const filtros = [["chofer", "Todos los choferes"], ["estatus", "Todos los estatus"], ["dia", "Todos los días"]];
  const porPagina = 75;
  const seccion = $("clientes");
  const contenedor = $("clientes-tabla");
  const fechaEntrada = $("clientes-fecha");
  const nota = $("clientes-nota");
  let fechaConsulta = null;
  let consultaActual = 0;
  let maestroEnMemoria;
  let filas = [];
  let visibles = [];
  let contexto = "";
  let pagina = 0;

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

  function valoresFiltro(fila, campo) {
    const valor = limpio(fila[campo]);
    return campo === "dia" ? valor.split(/[,;/|]+|\s+(?:y|e|-)\s+/i).map(limpio).filter(Boolean) : [valor].filter(Boolean);
  }

  function actualizarFiltros() {
    for (const [campo, todos] of filtros) {
      const selector = $("clientes-" + campo);
      const anterior = selector.value;
      const distintos = new Map();
      for (const fila of filas) for (const valor of valoresFiltro(fila, campo)) distintos.set(canon(valor), valor);
      selector.replaceChildren(new Option(todos, ""), ...[...distintos].sort((a, b) => ordenTexto(a[1], b[1]))
        .map(([clave, valor]) => new Option(valor, clave)));
      selector.value = distintos.has(anterior) ? anterior : "";
    }
  }

  function pintarClientes() {
    const seleccion = filtros.map(([campo]) => [campo, $("clientes-" + campo).value]);
    const consulta = canon($("clientes-buscar").value);
    const id = rifCliente(consulta);
    const filtradas = filas.filter(cliente => {
      if (!seleccion.every(([campo, valor]) => !valor || valoresFiltro(cliente, campo).some(item => canon(item) === valor))) return false;
      if (!consulta) return true;
      const texto = [...columnas.map(([campo]) => cliente[campo]), cliente.cerrado].map(canon).join(" ");
      return consulta.split(" ").every(parte => texto.includes(parte)) ||
        (id && [cliente.rif, cliente.telefono].some(dato => rifCliente(dato).includes(id)));
    });
    const paginas = Math.max(1, Math.ceil(filtradas.length / porPagina));
    pagina = Math.min(pagina, paginas - 1);
    visibles = filtradas.slice(pagina * porPagina, (pagina + 1) * porPagina);
    const cols = [...columnas,
      ["cerrado", "Cerrado en guía", fila => `<span class="estado-guia ${canon(fila.cerrado)}">${escapeHTML(fila.cerrado)}</span>`],
      ["registro", "Registro del corte", (fila, i) => fila.productos.length
        ? `<button class="file-button ver-registro" type="button" data-ver-cliente="${i}">Ver registro</button>` : ""]
    ];
    nota.textContent = numero.format(filtradas.length) + " de " + numero.format(filas.length) + " clientes · " + contexto;
    contenedor.innerHTML = tabla(visibles, cols);
    $("clientes-paginacion").hidden = paginas === 1;
    $("clientes-pagina").textContent = "Página " + (pagina + 1) + " de " + paginas;
    $("clientes-anterior").disabled = pagina === 0;
    $("clientes-siguiente").disabled = pagina === paginas - 1;
  }

  function mensajeClientes(texto, contenido = "") {
    filas = [];
    visibles = [];
    nota.textContent = texto;
    contenedor.innerHTML = contenido;
    $("clientes-paginacion").hidden = true;
  }

  async function actualizarClientes() {
    if (seccion.hidden) return;
    const intento = ++consultaActual;
    const fecha = fechaISO(fechaConsulta ?? $("cut-date").value);
    fechaEntrada.value = fecha;
    mensajeClientes("Consultando la maestra de clientes…");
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
      actualizarFiltros();
      pintarClientes();
    } catch {
      if (intento === consultaActual && !seccion.hidden) {
        mensajeClientes("No se pudo consultar la maestra de clientes. Revisa el Excel guardado en Administración.");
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
    avisarModal(cliente.cliente || cliente.rif, detalle.join(" · "), { contenido: tabla(productos, cols) });
  });

  function filtrar() {
    pagina = 0;
    if (filas.length) pintarClientes();
  }
  for (const [campo] of filtros) $("clientes-" + campo).addEventListener("change", filtrar);
  $("clientes-buscar").addEventListener("input", filtrar);
  fechaEntrada.addEventListener("change", () => {
    fechaConsulta = fechaEntrada.value;
    pagina = 0;
    actualizarClientes();
  });
  $("clientes-anterior").addEventListener("click", () => { pagina--; pintarClientes(); });
  $("clientes-siguiente").addEventListener("click", () => { pagina++; pintarClientes(); });
  function seguirFechaCorte() {
    fechaConsulta = null;
    pagina = 0;
    actualizarClientes();
  }
  $("cut-date").addEventListener("change", seguirFechaCorte);
  document.addEventListener("almacen:fecha-restaurada", seguirFechaCorte);
  document.addEventListener("almacen:vista", actualizarClientes);
  document.addEventListener("almacen:maestro", () => {
    maestroEnMemoria = undefined;
    actualizarClientes();
  });
  window.addEventListener("hashchange", actualizarClientes);
}
