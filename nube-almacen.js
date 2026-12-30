"use strict";

const nubeAlmacen = (() => {
  const opciones = new URLSearchParams(location.search);
  const consulta = opciones.has("consulta");
  const activa = consulta || opciones.get("nube") !== "0";
  const claveConsulta = consulta && location.hash.slice(1).split("/")[0];
  const bucket = "almacen-reportes";
  const turnos = ["mediodia", "cierre"];
  const camposArchivo = "id,nombre,tipo_mime,bytes,cargado_en";
  const cache = new Map();
  const cargas = new Map();
  let cliente, canal, rol, usuario, fechaCargada, turnoCargado, filasCorte = [], acciones = [];
  let temporizador, sondeo, actualizando, pendiente, importando, firmaVista, maestroId;
  let estadoSesion = 0;
  let esperandoAcceso = false;
  let ultimaRevision;
  let ultimoVisto;
  let vistaIniciada = false;

  function resultado({data, error}) {
    if (error) throw Object.assign(new Error(error.message), { codigo: error.code });
    return data;
  }

  async function consultarClienteExcluido(fecha, turno, factura) {
    return resultado(await cliente.rpc("almacen_cliente_factura_excluida", {
      enlace: claveConsulta, fecha_consulta: fecha, turno_consulta: turno,
      origen_consulta: factura.origen ?? "", documento_consulta: normalizarDocumento(factura.documento)
    }).abortSignal(AbortSignal.timeout(12000)));
  }

  async function paginar(consulta) {
    const filas = [];
    for (let inicio = 0; ; inicio += 500) {
      const pagina = resultado(await consulta().range(inicio, inicio + 499));
      filas.push(...pagina);
      if (pagina.length < 500) return filas;
    }
  }

  function actualizarEstado(texto, error = false) {
    const el = $("estado-nube");
    el.textContent = texto;
    el.classList.toggle("error", error);
    const avisoCarga = $("sync-inicio");
    avisoCarga.textContent = error ? texto : "";
    avisoCarga.classList.toggle("error", error);
    avisoCarga.hidden = !error;
    $("reintentar-sincronizacion").hidden = !error || !permisoEdicion();
  }

  function avisoDeInteres(clave) {
    return clave === "maestro" || clave === "encargados" || clave === "jornada:" + alcance().fecha ||
      (clave === "ultimo-corte" && $("seguir-ultimo-corte").checked);
  }

  async function leerAvisos(fecha) {
    const claves = ["maestro", "encargados", "jornada:" + fecha];
    if ($("seguir-ultimo-corte").checked) claves.push("ultimo-corte");
    const filas = resultado(await cliente.from("almacen_avisos").select("clave,revision").in("clave", claves).order("clave"));
    return JSON.stringify([fecha, filas]);
  }

  async function comprobarAvisos() {
    if (rol && !actualizando && await leerAvisos(alcance().fecha) !== ultimaRevision) programar();
  }

  function alcance() {
    return { fecha: fechaISO($("cut-date").value), turno: tipoSeleccionado() };
  }

  async function consultarUltimoCorte() {
    const cortes = () => cliente.from("almacen_cortes").select("fecha,turno,id");
    const publicado = resultado(await cortes().not("publicado_en", "is", null)
      .order("publicado_en", {ascending:false}).limit(1).maybeSingle());
    return publicado ?? resultado(await cortes().order("fecha", {ascending:false})
      .order("procesado_en", {ascending:false}).limit(1).maybeSingle());
  }

  function seguirUltimoCorte(seguir) {
    $("seguir-ultimo-corte").checked = seguir;
    localStorage.setItem("almacen.nube.seguir", seguir ? "1" : "0");
  }

  function fijarJornada() {
    seguirUltimoCorte(false);
    guardarPreferencia();
  }

  function mostrarCorteCompartido(datos) {
    $("estado-corte-compartido").textContent = datos
      ? nombresCorte[datos.tipo] + " · " + datos.fecha + " · Disponible en otros equipos"
      : "Esperando un corte compartido";
  }

  function mostrarRevisionPendiente() {
    $("estado-corte-compartido").textContent = "Corrige los errores de Validación para compartir este corte.";
  }

  function ocupado() {
    return importando || consultandoCorte || guardandoRevision || guardandoMaestro ||
      fuentesOcupadas.size > 0 || ejemplo || $("mapping").open || $("aviso-modal").open ||
      document.activeElement?.matches("[data-assign]");
  }

  async function descargar(meta) {
    const blob = resultado(await cliente.storage.from(bucket).download(meta.id));
    if (blob.size !== Number(meta.bytes)) throw new Error("El tamaño del archivo recibido no coincide con el original.");
    return new File([blob], meta.nombre, {type: meta.tipo_mime});
  }

  function esConflicto(error) {
    return error?.codigo === "23505" || error?.codigo === "Duplicate" || error?.codigo === "ResourceAlreadyExists" ||
      /already exists|duplicate/i.test(error?.message ?? "");
  }

  async function subirConProgreso(archivo, meta, informar) {
    const {session} = resultado(await cliente.auth.getSession());
    if (!session?.access_token) throw new Error("Inicia sesión de nuevo para cargar el maestro.");
    informar("Subiendo el maestro a Supabase…", 0);
    return new Promise((resolve, reject) => {
      const peticion = new XMLHttpRequest();
      peticion.upload.addEventListener("progress", evento => {
        informar("Subiendo el maestro a Supabase…", evento.lengthComputable && evento.total > 0
          ? Math.round(evento.loaded * 100 / evento.total) : undefined);
      });
      peticion.upload.addEventListener("load", () => informar("Verificando el archivo en Supabase…"));
      peticion.addEventListener("load", () => {
        if (peticion.status >= 200 && peticion.status < 300) return resolve(null);
        resolve({error:peticion.response?.error, message:peticion.response?.message ?? "HTTP " + peticion.status});
      });
      peticion.addEventListener("error", () => reject(new Error("Se interrumpió la conexión durante la carga del maestro.")));
      peticion.addEventListener("abort", () => reject(new Error("Se canceló la carga del maestro.")));
      peticion.open("POST", configuracionNube.url + "/storage/v1/object/" + bucket + "/" + meta.id);
      peticion.responseType = "json";
      peticion.setRequestHeader("apikey", configuracionNube.clavePublica);
      peticion.setRequestHeader("Authorization", "Bearer " + session.access_token);
      peticion.setRequestHeader("Content-Type", meta.tipo_mime);
      peticion.send(archivo);
    });
  }

  async function guardarOriginal(archivo, cargadoEn, id, informar) {
    const meta = { id, nombre: archivo.name, bytes: archivo.size,
      tipo_mime: archivo.type || "application/octet-stream", cargado_en: cargadoEn ?? new Date().toISOString() };
    const existente = resultado(await cliente.from("almacen_archivos").select(camposArchivo).eq("id", id).maybeSingle());
    if (existente) {
      if (existente.nombre !== meta.nombre || Number(existente.bytes) !== meta.bytes) throw new Error("El original cambió. Vuelve a cargarlo.");
      return existente;
    }
    const error = informar ? await subirConProgreso(archivo, meta, informar)
      : (await cliente.storage.from(bucket).upload(id, archivo, {upsert:false, contentType:meta.tipo_mime})).error;
    if (error && !esConflicto({message:error.message, codigo:error.error})) {
      throw new Error("No se pudo guardar «" + meta.nombre + "» en Supabase. " + error.message);
    }
    informar?.("Registrando el maestro de clientes…");
    resultado(await cliente.from("almacen_archivos").upsert(meta, {onConflict:"id", ignoreDuplicates:true}));
    return meta;
  }

  function exigirEdicion() {
    if (rol !== "edicion") throw new Error("Esta cuenta solo puede consultar los datos.");
  }

  async function guardarCarga(origen, registro) {
    exigirEdicion();
    const {fecha, turno} = alcance();
    if (!fecha || !turno) throw new Error("Selecciona una fecha y Mediodía o Cierre del día antes de cargar archivos.");
    if (fecha !== fechaCargada || turno !== turnoCargado) throw new Error("Espera a que se carguen los datos de este turno.");
    if ($("seguir-ultimo-corte").checked) fijarJornada();
    const anterior = cargas.get(origen);
    if (registro?.archivo) await guardarOriginal(registro.archivo, registro.cargadoEn, registro.id);
    const cambios = {archivo_id: registro?.id ?? null, configuracion: registro?.configuracion ?? {}, revision:crypto.randomUUID()};
    const tabla = cliente.from("almacen_cargas");
    const peticion = anterior
      ? tabla.update(cambios).eq("fecha", fecha).eq("turno", turno).eq("origen", origen).eq("revision", anterior.revision)
      : tabla.insert({fecha, turno, origen, ...cambios});
    let guardado;
    try {
      guardado = resultado(await peticion.select("*, archivo:almacen_archivos(" + camposArchivo + ")").maybeSingle());
    } catch (error) {
      if (!esConflicto(error)) throw error;
    }
    if (!guardado) {
      programar();
      throw new Error("Otro dispositivo cambió este archivo. Revisa la nueva versión y vuelve a intentarlo.");
    }
    cargas.set(origen, guardado);
  }

  async function guardarMaestro(registro, informar) {
    exigirEdicion();
    const meta = await guardarOriginal(registro.archivo, registro.cargadoEn, crypto.randomUUID(), informar);
    resultado(await cliente.from("almacen_maestro").upsert({id:true, archivo_id:meta.id, hojas:registro.hojas}));
    cache.set("maestro-clientes", registro);
    maestroId = meta.id;
  }

  function historialDesdeFilas(filas, eventos, referencia) {
    const historial = {ajustesManuales:{}};
    if (referencia) historial.referenciaCompartida = {id:referencia.mediodia_id, datos:referencia.datos};
    for (const tipo of [...turnos, "ambos"]) {
      const fila = filas.find(item => item.turno === tipo);
      const importadas = tipo === "ambos"
        ? (filas.find(item => item.turno === "cierre") ?? filas[0])?.ajustes_importados?.ambos
        : fila?.ajustes_importados?.[tipo];
      const delTurno = eventos.filter(accion => accion.turno === tipo);
      historial.ajustesManuales[tipo] = [...(importadas ?? []), ...delTurno.map(item => item.datos)];
      if (!fila) continue;
      const nuevas = delTurno.filter(accion => accion.orden > fila.ajustes_hasta);
      const datos = aplicarAjustesManuales(fila.datos, nuevas.map(item => item.datos));
      const id = tipo === "mediodia" && nuevas.length ? nuevas.at(-1).id : fila.id;
      historial[tipo] = { id, datos:{...datos, idLocal:id}, decimal:fila.decimal, mediodiaId:fila.mediodia_id,
        ...(tipo === "mediodia" && fila.referencia ? {referencia:ampliarReferenciaMediodia(fila.referencia, datos)} : {}) };
    }
    if (historial.mediodia) delete historial.referenciaCompartida;
    return historial;
  }

  async function leerJornada(fecha) {
    const [cortes, ajustes, referencia] = await Promise.all([
      cliente.from("almacen_cortes").select("*").eq("fecha", fecha).then(resultado),
      paginar(() => cliente.from("almacen_ajustes").select("*").eq("fecha", fecha).order("orden")),
      cliente.from("almacen_referencias").select("*").eq("fecha", fecha).maybeSingle().then(resultado)
    ]);
    return {cortes, ajustes, historial:historialDesdeFilas(cortes, ajustes, referencia)};
  }

  async function historial(fecha) {
    if (!rol || !fecha) return {};
    if (cache.has("cortes:" + fecha)) return cache.get("cortes:" + fecha);
    return (await leerJornada(fecha)).historial;
  }

  const firmaArchivo = carga => JSON.stringify([carga?.archivo_id, carga?.configuracion]);

  async function actualizar({forzar = false, presentar} = {}) {
    if (!rol || (!forzar && ocupado())) {
      pendiente = true;
      if (rol) programar(600);
      return;
    }
    if (actualizando) {
      pendiente = true;
      await actualizando;
      if (!forzar) return;
    }
    pendiente = false;
    const sesion = estadoSesion;
    actualizando = (async () => {
      const fechaInicial = alcance().fecha;
      const avisoInicial = await leerAvisos(fechaInicial);
      const ultimo = !presentar && $("seguir-ultimo-corte").checked ? await consultarUltimoCorte() : null;
      if (sesion !== estadoSesion || (!forzar && ocupado())) {
        pendiente = true;
        return;
      }
      const seguir = ultimo && $("seguir-ultimo-corte").checked;
      if (seguir) {
        $("cut-date").value = ultimo.fecha;
        $(ultimo.turno === "mediodia" ? "cut-midday" : "cut-close").checked = true;
      }
      const {fecha, turno} = alcance();
      if (!fecha) return;
      const [jornada, borrador, nombres, maestro] = await Promise.all([
        leerJornada(fecha),
        turno ? cliente.from("almacen_cargas").select("*, archivo:almacen_archivos(" + camposArchivo + ")")
          .eq("fecha", fecha).eq("turno", turno).then(resultado) : [],
        cliente.from("almacen_encargados").select("linea,nombre").then(resultado),
        cliente.from("almacen_maestro").select("*, archivo:almacen_archivos(" + camposArchivo + ")")
          .maybeSingle().then(resultado)
      ]);
      if (sesion !== estadoSesion || (!forzar && ocupado())) {
        pendiente = true;
        return;
      }
      if (fecha !== alcance().fecha || turno !== alcance().turno) {
        pendiente = true;
        return;
      }
      const mismoTurno = fecha === fechaCargada && turno === turnoCargado;
      const siguientes = new Map(borrador.map(item => [item.origen, item]));
      const nuevoMaestro = maestro?.archivo_id ?? null;
      const cambioMaestro = maestroId !== nuevoMaestro;
      const maestroPrevio = cache.get("maestro-clientes");
      filasCorte = jornada.cortes;
      acciones = jornada.ajustes;
      cache.clear();
      cache.set("encargados-por-linea", nombres.map(item => [item.linea, item.nombre]));
      cache.set("cortes:" + fecha, jornada.historial);
      if (maestroPrevio) cache.set("maestro-clientes", maestroPrevio);
      await restaurarEncargados();
      const nuevoUltimo = seguir && ultimo.id !== ultimoVisto;
      const tipoVista = presentar ?? (!nuevoUltimo && corte?.fecha === fecha && corte.tipo === "ambos" ? "ambos" : turno);
      const nuevoCorte = tipoVista === "ambos" ? consolidarCortes(fecha, jornada.historial) : jornada.historial[tipoVista]?.datos;
      const firma = JSON.stringify([fecha, tipoVista, nuevoCorte?.idLocal, nuevoCorte?.revision,
        nuevoCorte?.encargados, ...acciones.map(item => item.id)]);
      if (nuevoCorte && (firma !== firmaVista || !corte)) {
        presentarCorte(nuevoCorte, corte?.fecha === nuevoCorte.fecha && corte?.tipo === nuevoCorte.tipo);
      } else if (!nuevoCorte && corte && (!mismoTurno || tipoVista === "ambos")) {
        invalidar();
      }
      if (nuevoCorte && nuevoUltimo) {
        ultimoVisto = ultimo.id;
        if (vistaIniciada && ["", "#inicio"].includes(location.hash)) location.hash = "#validacion";
      }
      firmaVista = firma;
      vistaIniciada = true;
      if (nuevoCorte || !corte || !mismoTurno) mostrarCorteCompartido(nuevoCorte);
      renderFuentes();
      await mostrarReferencia(fecha);

      // La consulta del corte publicado no depende de descargar los Excel del borrador.
      fechaCargada = turnoCargado = null;
      const [originales, maestroLocal] = await Promise.all([
        Promise.all(tiposFuente.map(async (_, i) => {
          const item = siguientes.get(i);
          if (!item?.archivo) return null;
          if (mismoTurno && firmaArchivo(item) === firmaArchivo(cargas.get(i)) && fuentes[i].id === item.archivo_id) return fuentes[i];
          return abrirArchivo(i, await descargar(item.archivo), item.archivo_id, item.configuracion.hoja ? item.configuracion : undefined,
            item.archivo.cargado_en);
        })),
        !cambioMaestro ? maestroPrevio : maestro && descargar(maestro.archivo).then(archivo =>
          ({archivo, hojas:maestro.hojas, cargadoEn:maestro.archivo.cargado_en}))
      ]);
      if (sesion !== estadoSesion || fecha !== alcance().fecha || turno !== alcance().turno || (!forzar && ocupado())) {
        pendiente = true;
        return;
      }
      fechaCargada = fecha;
      turnoCargado = turno;
      ultimaRevision = fecha === fechaInicial ? avisoInicial : null;
      cargas.clear();
      for (const [indice, item] of siguientes) cargas.set(indice, item);
      originales.forEach((item, i) => { fuentes[i] = item ?? tiposFuente[i]; });
      if (maestroLocal) cache.set("maestro-clientes", maestroLocal);
      else cache.delete("maestro-clientes");
      maestroId = nuevoMaestro;
      if (cambioMaestro) mostrarMaestro(maestroLocal);
      actualizarEstado("Datos sincronizados con Supabase.");
    })();
    try {
      await actualizando;
    } finally {
      actualizando = null;
      if (rol) renderFuentes();
      if (pendiente) programar(350);
    }
  }

  function programar(espera = 160) {
    clearTimeout(temporizador);
    if (!rol) return;
    temporizador = setTimeout(() => actualizar().catch(error =>
      actualizarEstado("No se pudo sincronizar. " + error.message, true)), espera);
  }

  async function refrescarDatos() {
    const boton = $("refrescar-datos");
    if (ocupado()) {
      actualizarEstado("Los datos se refrescarán cuando termine la operación en curso.");
      programar(0);
      return;
    }
    boton.disabled = true;
    actualizarEstado("Refrescando datos desde Supabase…");
    try {
      await actualizar();
    } catch (error) {
      actualizarEstado("No se pudo refrescar. " + error.message, true);
    } finally {
      boton.disabled = false;
    }
  }

  function seleccionarOtraCarga() {
    fechaCargada = null;
    turnoCargado = null;
    fuentes.splice(0, fuentes.length, ...tiposFuente);
    renderFuentes();
    programar();
  }

  async function guardarCorte(fecha, turno, registro, mediodiaId) {
    exigirEdicion();
    const actual = filasCorte.find(item => item.turno === turno);
    const archivos = [...cargas.values()].filter(item => item.archivo).map(item =>
      ({...item.archivo, origen:item.origen, configuracion:item.configuracion})).sort((a, b) => a.origen - b.origen);
    const fuenteActual = await cliente.from("almacen_cargas").select("origen,revision").eq("fecha", fecha).eq("turno", turno).then(resultado);
    if (fuenteActual.length !== cargas.size || fuenteActual.some(item => cargas.get(item.origen)?.revision !== item.revision)) {
      programar();
      throw new Error("Los archivos del turno cambiaron. Revisa la carga antes de volver a procesar.");
    }
    if (turno === "cierre") {
      const jornada = await leerJornada(fecha);
      if (idDelMediodia(jornada.historial) !== mediodiaId) {
        programar();
        throw new Error("El mediodía cambió. Revisa la referencia antes de procesar el cierre.");
      }
    }
    const fila = {fecha, turno, id:registro.id, decimal:registro.decimal, archivos,
      datos:registro.datos, referencia:registro.referencia ?? null, mediodia_id:mediodiaId ?? null,
      ajustes_hasta:acciones.filter(item => item.turno === turno).at(-1)?.orden ?? 0, procesado_en:new Date().toISOString(),
      publicado_en:new Date().toISOString()};
    const tabla = cliente.from("almacen_cortes");
    const peticion = actual ? tabla.update(fila).eq("fecha", fecha).eq("turno", turno).eq("id", actual.id) : tabla.insert(fila);
    const guardado = resultado(await peticion.select("id").maybeSingle());
    if (!guardado) {
      programar();
      throw new Error("El corte cambió en otro dispositivo. Vuelve a revisar los datos.");
    }
    const posicion = filasCorte.findIndex(item => item.turno === turno);
    const nueva = {...fila, ajustes_importados:actual?.ajustes_importados ?? {}};
    if (posicion < 0) filasCorte.push(nueva);
    else filasCorte[posicion] = nueva;
    const previa = cache.get("cortes:" + fecha);
    const referencia = previa?.referenciaCompartida;
    cache.set("cortes:" + fecha, historialDesdeFilas(filasCorte, acciones,
      referencia && {mediodia_id:referencia.id, datos:referencia.datos}));
    ultimoVisto = registro.id;
    mostrarCorteCompartido(registro.datos);
    programar();
  }

  async function guardarRevision(anterior, asignaciones, ajuste) {
    exigirEdicion();
    if (ajuste) {
      const id = crypto.randomUUID();
      resultado(await cliente.from("almacen_ajustes").insert({id, fecha:anterior.fecha, turno:anterior.tipo, datos:ajuste}));
    }
    if (asignaciones) {
      const ids = filasCorte.filter(item => anterior?.fecha === item.fecha &&
        (anterior.tipo === "ambos" || anterior.tipo === item.turno)).map(item => item.id);
      resultado(await cliente.rpc("almacen_guardar_encargados", {asignaciones, cortes:ids}));
    }
    await actualizar({forzar:true,presentar:anterior?.tipo});
  }

  function archivosDeCorte(tipo) {
    const archivos = filasCorte.find(item => item.fecha === alcance().fecha && item.turno === tipo)?.archivos ?? [];
    return [...archivos].sort((a, b) => a.origen - b.origen);
  }

  async function iniciarSesion(sesion) {
    if (!sesion?.user) return cerrarVista();
    if (usuario === sesion.user.id && rol || esperandoAcceso) return;
    esperandoAcceso = true;
    try {
      const acceso = resultado(await cliente.rpc("almacen_mi_rol"));
      if (!acceso) {
        await cliente.auth.signOut({scope:"local"});
        cerrarVista("Esta cuenta aún no tiene acceso a Almacén. Verifica que el correo esté confirmado.");
        return;
      }
      rol = acceso;
      usuario = sesion.user.id;
      estadoSesion++;
      $("cuenta-nube").textContent = sesion.user.email;
      $("recuperacion-nube").hidden = rol !== "edicion" || opciones.get("recuperar") !== "1";
      $("gestion-enlace").hidden = rol !== "edicion";
      $("modo-consulta").hidden = rol !== "consulta";
      const anterior = localStorage.getItem("almacen.nube.fecha");
      const seguir = localStorage.getItem("almacen.nube.seguir") !== "0";
      $("seguir-ultimo-corte").checked = seguir;
      if (!seguir && anterior) {
        const [fecha, tipo] = anterior.split("/");
        if (fechaISO(fecha) === fecha) $("cut-date").value = fecha;
        if (turnos.includes(tipo)) $(tipo === "mediodia" ? "cut-midday" : "cut-close").checked = true;
      }
      canal = cliente.channel("almacen-jornadas").on("postgres_changes",
        {event:"*", schema:"public", table:"almacen_avisos"}, evento => {
          if (avisoDeInteres(evento.new?.clave)) programar();
        }).subscribe(estado => {
          if (estado === "SUBSCRIBED") programar();
        });
      sondeo = setInterval(() => comprobarAvisos().catch(error =>
        actualizarEstado("No se pudo comprobar la conexión. " + error.message, true)), 15000);
      try {
        await actualizar({forzar:true});
      } catch (error) {
        actualizarEstado("No se pudo recuperar la jornada. " + error.message, true);
      }
      $("inicio-nube").hidden = true;
      $("almacen-aplicacion").hidden = false;
      $("corte-en-vivo").hidden = false;
      document.documentElement.dataset.accesoNube = "conectado";
      document.dispatchEvent(new Event("almacen:fecha-restaurada"));
    } finally {
      esperandoAcceso = false;
    }
  }

  function cerrarVista(texto = "") {
    estadoSesion++;
    usuario = null;
    rol = null;
    clearTimeout(temporizador);
    clearInterval(sondeo);
    if (canal) cliente.removeChannel(canal);
    canal = null;
    cargas.clear();
    cache.clear();
    archivosPendientes.clear();
    filasCorte = [];
    acciones = [];
    maestroId = null;
    ultimaRevision = null;
    ultimoVisto = null;
    vistaIniciada = false;
    fechaCargada = turnoCargado = null;
    corte = null;
    pickingPublicado = null;
    encargadosPorLinea.clear();
    responsables.clear();
    fuentes.splice(0, fuentes.length, ...tiposFuente);
    $("print-area").replaceChildren();
    $("gestion-enlace").open = false;
    $("enlace-consulta").value = "";
    $("etiqueta-enlace").hidden = true;
    document.documentElement.dataset.accesoNube = "pendiente";
    $("almacen-aplicacion").hidden = true;
    $("inicio-nube").hidden = false;
    $("estado-acceso-nube").textContent = texto;
  }

  async function cargarCliente() {
    if (!globalThis.supabase) {
      await new Promise((resolve, reject) => {
        const sdk = document.createElement("script");
        sdk.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.99.2/dist/umd/supabase.js";
        sdk.integrity = "sha384-gR+nPwX1PwdgknfqcTGf0tHzK6EMViTnsFoV4WNsEHSjlrbmXQRotyhvmrj/BYHn";
        sdk.crossOrigin = "anonymous";
        sdk.onload = resolve;
        sdk.onerror = () => reject(new Error("No se pudo cargar la conexión con Supabase. Recarga la página."));
        document.head.append(sdk);
      });
    }
    const auth = consulta ? {persistSession:false, autoRefreshToken:false, detectSessionInUrl:false}
      : {storageKey:"venejugos-almacen-supabase"};
    cliente = globalThis.supabase.createClient(configuracionNube.url, configuracionNube.clavePublica, {auth});
  }

  function prepararGestionEnlace() {
    const panel = $("gestion-enlace");
    const campo = $("enlace-consulta");
    const estado = $("estado-enlace");
    const botones = ["copiar-enlace", "renovar-enlace", "desactivar-enlace"].map($);
    const [copiar, renovar, desactivar] = botones;
    let gestionando = false;
    async function gestionar(accion) {
      if (!permisoEdicion() || gestionando) return;
      gestionando = true;
      const sesion = estadoSesion;
      botones.forEach(boton => { boton.disabled = true; });
      estado.textContent = "Consultando el enlace…";
      try {
        const clave = resultado(await cliente.rpc("almacen_enlace_consulta", {accion}));
        if (estadoSesion !== sesion) return;
        const url = new URL("./?consulta=1", location.href);
        url.hash = clave ?? "";
        campo.value = clave ? url.href : "";
        $("etiqueta-enlace").hidden = !clave;
        estado.textContent = clave ? "Enlace activo." : "El enlace está desactivado.";
      } catch {
        if (estadoSesion === sesion) estado.textContent = "No se pudo consultar el enlace. Intenta de nuevo.";
      } finally {
        gestionando = false;
        renovar.textContent = campo.value ? "Renovar enlace" : "Generar enlace";
        copiar.disabled = desactivar.disabled = !campo.value;
        renovar.disabled = !permisoEdicion();
      }
    }
    panel.addEventListener("toggle", () => { if (panel.open) gestionar("leer"); });
    copiar.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(campo.value);
        estado.textContent = "Enlace copiado.";
      } catch {
        campo.select();
        estado.textContent = "Copia el enlace seleccionado.";
      }
    });
    renovar.addEventListener("click", async () => {
      if (!campo.value || await avisarModal("Renovar enlace", "El enlace anterior dejará de funcionar.", {confirmar:true})) {
        await gestionar("renovar");
      }
    });
    desactivar.addEventListener("click", async () => {
      if (await avisarModal("Desactivar enlace", "Se cerrará el acceso de quienes estén consultando el corte.", {confirmar:true})) {
        await gestionar("desactivar");
      }
    });
  }

  async function iniciarConsulta() {
    const estado = $("estado-consulta");
    const selector = $("consulta-turno");
    let revision = null, ultimo = null, disponibles = {};
    let conectado = false, actualizandoConsulta = false, otraActualizacion = false;

    function mostrarEstadoConsulta() {
      estado.textContent = corte ? nombresCorte[corte.tipo] + " · " + corte.fecha + " · Consulta en vivo"
        : "Esperando que almacén procese el primer corte.";
    }

    function presentarTurno() {
      const datos = disponibles[selector.value];
      if (!datos) return;
      presentarCorte(datos, Boolean(corte));
      mostrarEstadoConsulta();
    }

    function cerrarConsulta(texto) {
      conectado = false;
      clearInterval(sondeo);
      if (canal) cliente.removeChannel(canal);
      canal = null;
      disponibles = {};
      $("aviso-modal").close();
      invalidar();
      $("almacen-aplicacion").hidden = true;
      $("inicio-nube").hidden = false;
      $("estado-acceso-nube").textContent = texto;
      document.documentElement.dataset.accesoNube = "pendiente";
    }

    async function actualizarConsulta() {
      if (!conectado) return;
      if (actualizandoConsulta) {
        otraActualizacion = true;
        return;
      }
      actualizandoConsulta = true;
      try {
        const datos = resultado(await cliente.rpc("almacen_consultar_en_vivo", {
          enlace:claveConsulta, revision_conocida:revision
        }).abortSignal(AbortSignal.timeout(12000)));
        if (!datos) return cerrarConsulta("El enlace de consulta ya no está vigente. Pide un enlace actualizado.");
        if (datos.revision === revision) return mostrarEstadoConsulta();
        const filas = datos.cortes.map(fila => ({...fila, datos:{
          ...fila.datos, resumen:resumirVentas(fila.datos.validas, []), columnasCombo:[]
        }}));
        const jornada = historialDesdeFilas(filas, datos.ajustes);
        disponibles = Object.fromEntries(turnos.filter(turno => jornada[turno]).map(turno => [turno, jornada[turno].datos]));
        const ambos = consolidarCortes(datos.fecha, jornada);
        if (ambos) disponibles.ambos = ambos;
        const previo = selector.value;
        selector.replaceChildren(...Object.keys(disponibles).map(turno => new Option(nombresCorte[turno], turno)));
        $("consulta-turnos").hidden = !selector.options.length;
        selector.value = datos.ultimo === ultimo && disponibles[previo] ? previo : datos.turno ?? "";
        if (selector.value) presentarTurno();
        else {
          invalidar();
          mostrarEstadoConsulta();
        }
        ultimo = datos.ultimo;
        revision = datos.revision;
        $("inicio-nube").hidden = true;
        $("almacen-aplicacion").hidden = false;
        document.documentElement.dataset.accesoNube = "conectado";
      } catch {
        const aviso = "La conexión se interrumpió. Reintentando…";
        estado.textContent = aviso;
        $("estado-acceso-nube").textContent = aviso;
      } finally {
        actualizandoConsulta = false;
        if (otraActualizacion) {
          otraActualizacion = false;
          void actualizarConsulta();
        }
      }
    }

    $("inicio-nube").hidden = false;
    $("acceso-nube").hidden = true;
    $("titulo-nube").textContent = "Consulta de almacén";
    $("estado-acceso-nube").textContent = "Abriendo el enlace de consulta…";
    if (!/^[0-9a-f]{64}$/.test(claveConsulta)) return cerrarConsulta("Pide el enlace completo de consulta a almacén.");
    await cargarCliente();
    conectado = true;
    $("consulta-en-vivo").hidden = false;
    $("nota-sincronizacion").textContent = "Consulta en vivo";
    selector.addEventListener("change", presentarTurno);
    canal = cliente.channel("almacen-consulta").on("postgres_changes", {
      event:"UPDATE", schema:"public", table:"almacen_avisos", filter:"clave=eq.consulta-en-vivo"
    }, actualizarConsulta).subscribe(estadoCanal => {
      if (estadoCanal === "SUBSCRIBED") void actualizarConsulta();
    });
    sondeo = setInterval(actualizarConsulta, 10000);
    window.addEventListener("online", actualizarConsulta);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) void actualizarConsulta(); });
    await actualizarConsulta();
  }

  const permisoEdicion = () => rol === "edicion";

  async function iniciar(recuperarGitHub) {
    if (consulta) {
      try { await iniciarConsulta(); }
      catch (error) { $("estado-acceso-nube").textContent = error.message; }
      return;
    }
    cerrarVista("Conectando con Supabase…");
    $("github-sincronizacion").hidden = true;
    $("panel-nube").hidden = false;
    $("sesion-nube").hidden = false;
    $("nota-sincronizacion").textContent = "Sincronización con Supabase";
    try {
      await cargarCliente();
      prepararGestionEnlace();
      await iniciarSesion(resultado(await cliente.auth.getSession()).session);
      cliente.auth.onAuthStateChange((evento, sesion) => {
        if (evento === "SIGNED_OUT") cerrarVista();
        if (evento === "SIGNED_IN") setTimeout(() => iniciarSesion(sesion).catch(error => cerrarVista(error.message)));
      });
      $("acceso-nube").addEventListener("submit", async event => {
        event.preventDefault();
        const boton = event.submitter;
        boton.disabled = true;
        $("estado-acceso-nube").textContent = "Comprobando el acceso…";
        try {
          const comprobacion = await cliente.auth.signInWithPassword({
            email:$("correo-nube").value.trim(), password:$("clave-nube").value
          });
          if (comprobacion.error) throw new Error("Revisa el correo y la contraseña, o confirma tu cuenta en Supabase.");
          $("clave-nube").value = "";
          await iniciarSesion(comprobacion.data.session);
        } catch (error) {
          cerrarVista(error.message);
        } finally {
          boton.disabled = false;
        }
      });
      $("salir-nube").addEventListener("click", async () => {
        await cliente.auth.signOut({scope:"local"});
        cerrarVista();
      });
      $("refrescar-datos").addEventListener("click", refrescarDatos);
      $("importar-nube").addEventListener("click", () => importar().catch(error => actualizarEstado(error.message, true)));
      $("importar-copia-github").addEventListener("click", () =>
        importar(recuperarGitHub).catch(error => avisarModal("No se pudo completar la importación", error.message)));
      $("reintentar-sincronizacion").addEventListener("click", () => programar(0));
      window.addEventListener("focus", () => programar());
      window.addEventListener("online", () => programar());
      $("cut-date").addEventListener("change", fijarJornada);
      for (const input of document.querySelectorAll('input[name="cut-type"]')) input.addEventListener("change", fijarJornada);
      $("seguir-ultimo-corte").addEventListener("change", evento => {
        seguirUltimoCorte(evento.target.checked);
        if (evento.target.checked) programar();
        else guardarPreferencia();
      });
    } catch (error) {
      cerrarVista(error.message);
    }
  }

  function guardarPreferencia() {
    const {fecha, turno} = alcance();
    localStorage.setItem("almacen.nube.fecha", fecha + "/" + (turno ?? ""));
  }

  async function idOriginal(archivo, cargadoEn) {
    const datos = await crypto.subtle.digest("SHA-256", await new Blob([
      JSON.stringify(["almacen", archivo.name, archivo.size, cargadoEn ?? null]) + "\n", archivo
    ]).arrayBuffer());
    const h = [...new Uint8Array(datos).slice(0, 16)].map(n => n.toString(16).padStart(2, "0")).join("");
    return [h.slice(0,8), h.slice(8,12), "4" + h.slice(13,16), "8" + h.slice(17,20), h.slice(20)].join("-");
  }

  async function leerNavegadorOriginal() {
    const db = await abrirBaseReportes(true);
    return new Promise((resolve, reject) => {
      const datos = new Map();
      const tx = db.transaction("archivos", "readonly");
      tx.oncomplete = () => resolve(datos);
      tx.onabort = () => reject(tx.error);
      const cursor = tx.objectStore("archivos").openCursor();
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (!item) return;
        const clave = item.key;
        if (Number.isInteger(clave) || /^(cortes:|archivo-corte:|sync:preferencias$|maestro-clientes$|encargados-por-linea$)/.test(clave)) {
          datos.set(clave, item.value);
        }
        item.continue();
      };
    });
  }

  async function abrirCopiaDeGitHub(recuperarGitHub) {
    const abrir = await avisarModal("Abrir la última copia de GitHub",
      "Escribe la frase que usaste para proteger la copia o déjala vacía si ya está guardada en este navegador.", {
        confirmar: true,
        contenido: '<label>Frase para proteger datos<input id="frase-importacion-github" type="password" autocomplete="off"></label>'
      });
    const campo = $("frase-importacion-github");
    const frase = campo.value;
    campo.value = "";
    if (!abrir) return null;
    actualizarEstado("Abriendo la última copia cifrada de GitHub…");
    return recuperarGitHub(frase);
  }

  async function importar(recuperarGitHub) {
    exigirEdicion();
    if (importando) return;
    importando = true;
    $("importar-nube").disabled = true;
    $("importar-copia-github").disabled = true;
    try {
      const desdeGitHub = Boolean(recuperarGitHub);
      const copia = desdeGitHub ? await abrirCopiaDeGitHub(recuperarGitHub) : { registros: await leerNavegadorOriginal(), avisos: [] };
      if (!copia) return;
      const local = copia.registros;
      const jornadas = new Map([...local].filter(([clave]) => /^cortes:\d{4}-\d{2}-\d{2}$/.test(clave)));
      if (!desdeGitHub) {
        for (const clave of Object.keys(localStorage)) {
          const fecha = /^almacen\.mediodia\.v1:(\d{4}-\d{2}-\d{2})$/.exec(clave)?.[1];
          if (fecha && leerMediodiaAnterior(fecha) && !jornadas.has("cortes:" + fecha)) jornadas.set("cortes:" + fecha, {});
        }
      }
      const maestro = local.get("maestro-clientes");
      const encargados = local.get("encargados-por-linea") ?? [];
      const actuales = tiposFuente.map((_, i) => local.get(i));
      if (!jornadas.size && !maestro && !encargados.length && !actuales.some(Boolean)) {
        throw new Error(desdeGitHub ? "La copia de GitHub no contiene datos que se puedan importar." :
          "Este navegador no tiene datos anteriores de Almacén. Abre este enlace en el equipo que conserva el histórico.");
      }
      const vista = local.get("sync:preferencias");
      const origen = desdeGitHub ? "la copia de GitHub" : "este navegador";
      const fecha = desdeGitHub && fechaISO(vista?.fecha);
      if (!await avisarModal(desdeGitHub ? "Importar la copia de GitHub" : "Importar el histórico de este navegador",
        (fecha ? `La copia corresponde a la jornada del ${fecha}. ` : "") +
        "Se copiarán los cortes, originales, maestro y encargados disponibles. Si ya existe un corte en Supabase, se conserva esa versión." +
        (copia.avisos.length ? " " + copia.avisos.join(" ") : ""), { confirmar: true })) {
        if (desdeGitHub) actualizarEstado("Importación cancelada.");
        return;
      }
      const archivos = new Map();
      async function original(registro) {
        if (!registro?.archivo) return null;
        const id = await idOriginal(registro.archivo, registro.cargadoEn);
        if (!archivos.has(id)) archivos.set(id, await guardarOriginal(registro.archivo, registro.cargadoEn, id));
        return archivos.get(id);
      }
      const importarFila = (tabla, datos, conflicto) => cliente.from(tabla)
        .upsert(datos, {onConflict:conflicto, ignoreDuplicates:true}).select().then(resultado);
      actualizarEstado("Importando los datos de " + origen + "…");
      let maestros = 0;
      if (maestro?.archivo) {
        const meta = await original(maestro);
        maestros = (await importarFila("almacen_maestro", {id:true, archivo_id:meta.id, hojas:maestro.hojas}, "id")).length;
      }
      if (encargados.length) await importarFila("almacen_encargados",
        encargados.filter(([, nombre]) => nombre?.trim()).map(([linea, nombre]) => ({linea, nombre})), "linea");
      let cantidad = 0;
      let omitidos = 0;
      let originales = 0;
      let sinOriginales = 0;
      for (const [clave, contenido] of [...jornadas].sort(([a], [b]) => a.localeCompare(b))) {
        const fecha = clave.slice(7);
        actualizarEstado("Importando la jornada del " + fecha + "…");
        const referencia = referenciaDelMediodia(fecha, contenido, !desdeGitHub);
        const mediodiaId = idDelMediodia(contenido) ?? (referencia ? crypto.randomUUID() : null);
        if (referencia && mediodiaId && !contenido.mediodia) {
          await importarFila("almacen_referencias", {fecha, mediodia_id:mediodiaId, datos:referencia}, "fecha");
        }
        for (const turno of turnos) {
          const corteLocal = contenido[turno];
          if (!corteLocal?.datos || (turno === "mediodia" && !referencia) ||
              (turno === "cierre" && !(corteLocal.mediodiaId ?? mediodiaId))) continue;
          const existe = resultado(await cliente.from("almacen_cortes").select("id").eq("fecha", fecha).eq("turno", turno).maybeSingle());
          if (existe) {
            omitidos++;
            continue;
          }
          const guardados = [];
          for (let origen = 0; origen < tiposFuente.length; origen++) {
            const vigente = actuales[origen];
            const firma = vigente?.archivo && [vigente.archivo.name, vigente.archivo.size, vigente.cargadoEn ?? null];
            const archivo = local.get(claveArchivoCorte(fecha, turno, origen)) ??
              (firma && JSON.stringify(firma) === JSON.stringify(corteLocal.archivos?.[origen]) ? vigente : null);
            const meta = await original(archivo);
            if (meta) guardados.push({...meta, origen, configuracion:archivo.configuracion ?? {}});
            else if (origen < 3 || corteLocal.archivos?.[origen]) sinOriginales++;
          }
          const ajustes = Object.fromEntries([turno, ...(turno === "cierre" ? ["ambos"] : [])]
            .map(tipo => [tipo, ajustesManualesDelCorte(contenido, tipo)]));
          const insertados = await importarFila("almacen_cortes", {fecha, turno, id:corteLocal.id,
            decimal:corteLocal.decimal ?? ",", archivos:guardados, datos:corteLocal.datos, ajustes_importados:ajustes,
            referencia:turno === "mediodia" ? referencia : null,
            mediodia_id:turno === "cierre" ? corteLocal.mediodiaId ?? mediodiaId : null}, "fecha,turno");
          cantidad += insertados.length;
          originales += insertados.length ? guardados.length : 0;
        }
      }
      let cargasCopiadas = 0;
      const turnoGuardado = turnos.includes(vista?.tipo) ? vista.tipo : vista?.corte?.tipo;
      if (fechaISO(vista?.fecha) && turnos.includes(turnoGuardado)) {
        for (let origen = 0; origen < actuales.length; origen++) {
          const meta = await original(actuales[origen]);
          if (meta) cargasCopiadas += (await importarFila("almacen_cargas", {fecha:vista.fecha, turno:turnoGuardado, origen,
            archivo_id:meta.id, configuracion:actuales[origen].configuracion ?? {}}, "fecha,turno,origen")).length;
        }
      }
      if (desdeGitHub && fecha) {
        seguirUltimoCorte(false);
        $("cut-date").value = fecha;
        if (turnos.includes(turnoGuardado)) $(turnoGuardado === "mediodia" ? "cut-midday" : "cut-close").checked = true;
        guardarPreferencia();
      }
      await actualizar({forzar:true});
      await avisarModal("Importación completada", `Cortes copiados: ${cantidad}. Originales asociados: ${originales}. Cortes ya existentes: ${omitidos}.` +
        (desdeGitHub ? ` Archivos de la carga copiados: ${cargasCopiadas}. Maestro copiado: ${maestros}.` : "") +
        (sinOriginales ? ` Originales esperados que ${origen} ya no conserva: ${sinOriginales}.` : ""));
    } finally {
      importando = false;
      $("importar-nube").disabled = false;
      $("importar-copia-github").disabled = false;
      renderFuentes();
      programar();
    }
  }

  return {activa, consulta, claveConsulta, iniciar, permisoEdicion, fijarJornada,
    lista:() => Boolean(rol && fechaCargada && !actualizando && !importando),
    leer:clave => cache.get(clave), historial, seleccionarOtraCarga, guardarCarga, guardarMaestro, guardarCorte, guardarRevision,
    archivosDeCorte, descargar, consultarClienteExcluido, programar, mostrarRevisionPendiente};
})();
