"use strict";

function turnoSincronizacion(ahora) {
  const reloj = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Caracas", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  const partes = Object.fromEntries(reloj.formatToParts(ahora).map(({ type, value }) => [type, value]));
  const minutos = Number(partes.hour) * 60 + Number(partes.minute);
  if (!((minutos >= 710 && minutos <= 780) || (minutos >= 870 && minutos <= 930))) return "";
  return partes.year + "-" + partes.month + "-" + partes.day + ":" + Math.floor(minutos / 5);
}

function iniciarSincronizacion({ solicitarGitHub, comprobarRespuesta, base64, validarConfiguracion }) {
  const ruta = "/contents/almacen-sync/copia-v1.json.gz";
  const configuracionLocal = "almacen.sync.privado.v1:" + new URL(".", location.href).pathname;
  const claveVista = "sync:preferencias";
  const claveRevision = "sync:revision";
  const claveRevisionVista = "sync:revision-vista";
  const claveHistorial = /^cortes:\d{4}-\d{2}-\d{2}$/;
  const claveLegada = /^almacen\.mediodia\.v1:\d{4}-\d{2}-\d{2}$/;
  const esDato = clave => (Number.isInteger(clave) && clave >= 0 && clave < tiposFuente.length) ||
    (typeof clave === "string" && (claveHistorial.test(clave) || clave === claveVista));
  const form = $("sync-form");
  const mensaje = $("sync-message");
  const controles = ["sync-save", "sync-publish", "sync-pull"].map($);
  let config = cargarConfig();
  let ocupado = false;
  let aplicando = false;
  let ultimoTurno = "";
  let intento = 0;
  let turnoVista;
  let ultimoSondeo = 0;

  function leerForm() {
    return { repo: $("sync-repo").value.trim().replace(/^https:\/\/github\.com\//i, "").replace(/\/+$/, "").replace(/\.git$/i, ""),
      branch: $("sync-branch").value.trim().replace(/^refs\/heads\//, ""),
      token: $("sync-token").value.trim(), folder: "" };
  }

  function cargarConfig() {
    try {
      const datos = JSON.parse(localStorage.getItem(configuracionLocal));
      if (!datos) return null;
      validarConfiguracion(datos);
      return datos;
    } catch {
      return null;
    }
  }

  function listo() {
    const campos = leerForm();
    return config && ["repo", "branch", "token"].every(campo => campos[campo] === config[campo]);
  }

  function estado(texto, error = false) {
    mensaje.hidden = !texto;
    mensaje.textContent = texto;
    mensaje.classList.toggle("error", error);
  }

  function trabajandoConReportes() {
    return restaurandoReportes || consultandoCorte || fuentesOcupadas.size > 0 || guardandoRevision || ejemplo;
  }

  function vistaActual() {
    return {
      fecha: $("cut-date").value, tipo: tipoSeleccionado() ?? null, decimal: $("decimal").value,
      corte: corte ? { fecha: corte.fecha, tipo: corte.tipo } : null,
      encargados: corte ? [...responsables] : []
    };
  }

  async function recordarVista(asignacionEditada = false) {
    if (ejemplo || aplicando || restaurandoReportes) return;
    const vista = vistaActual();
    await operarReporte(claveVista, "readwrite", (almacen, actual) => {
      if (JSON.stringify(actual) === JSON.stringify(vista)) return;
      almacen.put(vista, claveVista);
      const revision = crypto.randomUUID();
      almacen.put(revision, claveRevisionVista);
      if (asignacionEditada && JSON.stringify(actual?.encargados) !== JSON.stringify(vista.encargados)) {
        almacen.put(revision, claveRevision);
      }
    }, { marcarCambios: false });
  }

  function identificador(datos) {
    return "sync:destino:" + llave([datos.repo]) + ":" + datos.branch;
  }

  async function leerDatos(datos) {
    const db = await abrirBaseReportes();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("archivos", "readonly");
      const almacen = tx.objectStore("archivos");
      const keys = almacen.getAllKeys();
      const values = almacen.getAll();
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        const mapa = new Map(keys.result.map((clave, i) => [clave, values.result[i]]));
        const referencias = Object.keys(localStorage).filter(clave => claveLegada.test(clave))
          .map(clave => [clave, localStorage.getItem(clave)]);
        resolve({
          registros: [...mapa].filter(([clave]) => esDato(clave)),
          revision: mapa.get(claveRevision) ?? null,
          revisionVista: mapa.get(claveRevisionVista) ?? null,
          remoto: mapa.get(identificador(datos)) ?? null,
          referencias
        });
      };
    });
  }

  async function escribirDatos(datos, copia, esperado, sha) {
    const db = await abrirBaseReportes();
    const revision = crypto.randomUUID();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("archivos", "readwrite");
      const almacen = tx.objectStore("archivos");
      const actual = almacen.get(claveRevision);
      const vista = almacen.get(claveRevisionVista);
      const claves = almacen.getAllKeys();
      let conflicto = false;
      claves.onsuccess = () => {
        if ((actual.result ?? null) !== esperado.revision || (vista.result ?? null) !== esperado.revisionVista) {
          conflicto = true;
          tx.abort();
          return;
        }
        for (const clave of claves.result) {
          if (esDato(clave) || String(clave).startsWith("sync:destino:")) almacen.delete(clave);
        }
        for (const [clave, item] of copia.registros) almacen.put(item, clave);
        almacen.put(revision, claveRevision);
        almacen.put(revision, claveRevisionVista);
        almacen.put({ sha, revision, revisionVista: revision }, identificador(datos));
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(conflicto
        ? new Error("Hubo cambios locales mientras se descargaba la copia. Tus datos locales siguen disponibles.")
        : tx.error);
    });
    for (const clave of Object.keys(localStorage).filter(clave => claveLegada.test(clave))) localStorage.removeItem(clave);
    for (const [clave, valor] of copia.referencias) localStorage.setItem(clave, valor);
  }

  async function aplicarVista(vista) {
    if (!vista) return;
    if (fechaISO(vista.fecha)) $("cut-date").value = vista.fecha;
    if ([",", "."].includes(vista.decimal)) $("decimal").value = vista.decimal;
    for (const control of document.querySelectorAll('input[name="cut-type"]')) control.checked = control.value === vista.tipo;
    if (fechaISO(vista.corte?.fecha) && ["mediodia", "cierre", "ambos"].includes(vista.corte.tipo)) {
      const historial = await historialCortes(vista.corte.fecha);
      const guardado = vista.corte.tipo === "ambos" ? consolidarCortes(vista.corte.fecha, historial) : historial[vista.corte.tipo]?.datos;
      if (guardado) {
        presentarCorte(guardado);
        if (Array.isArray(vista.encargados)) {
          for (const [linea, nombre] of vista.encargados) responsables.set(linea, nombre);
          renderPicking();
          renderCorte();
          renderFacturacion();
        }
      }
    }
    mostrarReferencia();
  }

  async function empaquetar(local) {
    const registros = await Promise.all(local.registros.map(async ([clave, item]) => {
      if (!Number.isInteger(clave)) return [clave, item];
      const { archivo, ...resto } = item;
      return [clave, { ...resto, archivo: {
        nombre: archivo.name, tipo: archivo.type, modificado: archivo.lastModified,
        bytes: base64(new Uint8Array(await archivo.arrayBuffer()))
      } }];
    }));
    const texto = JSON.stringify({ version: 1, registros, referencias: local.referencias });
    const flujo = new Blob([texto]).stream().pipeThrough(new CompressionStream("gzip"));
    const bytes = new Uint8Array(await new Response(flujo).arrayBuffer());
    if (bytes.length > 100 * 1024 * 1024) throw new Error("La copia comprimida supera el límite de 100 MB por archivo de GitHub.");
    return bytes;
  }

  function decodificar(texto) {
    const binario = atob(texto.replace(/\s/g, ""));
    return Uint8Array.from(binario, letra => letra.charCodeAt(0));
  }

  async function desempaquetar(bytes) {
    const flujo = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const { version, registros, referencias } = JSON.parse(await new Response(flujo).text());
    const claves = new Set();
    const validos = Array.isArray(registros) && registros.every(item => {
      if (!Array.isArray(item) || item.length !== 2 || !esDato(item[0]) || claves.has(item[0]) || !item[1]) return false;
      claves.add(item[0]);
      return !Number.isInteger(item[0]) || typeof item[1].archivo?.nombre === "string" && typeof item[1].archivo.bytes === "string";
    });
    if (version !== 1 || !validos || !Array.isArray(referencias) || referencias.some(item => !Array.isArray(item) ||
      item.length !== 2 || !claveLegada.test(item[0]) || typeof item[1] !== "string")) {
      throw new Error("El archivo de GitHub no tiene el formato de copia esperado.");
    }
    return { referencias, registros: registros.map(([clave, item]) => {
      if (!Number.isInteger(clave)) return [clave, item];
      const { archivo, ...resto } = item;
      return [clave, { ...resto, archivo: new File([decodificar(archivo.bytes)], archivo.nombre,
        { type: archivo.tipo, lastModified: archivo.modificado }) }];
    }) };
  }

  async function verificarPrivado(datos) {
    const respuesta = await solicitarGitHub(datos);
    comprobarRespuesta(respuesta, "consultar el repositorio privado", "No se encontró " + datos.repo + " o el token no tiene acceso de lectura.");
    const repo = await respuesta.json();
    if (repo.private !== true || repo.visibility !== "private" || repo.has_pages !== false) {
      throw new Error("Selecciona un repositorio privado, con GitHub Pages desactivado, para guardar los datos.");
    }
    return repo;
  }

  async function verificarRama(datos, repo) {
    const respuesta = await solicitarGitHub(datos, "/branches/" + encodeURIComponent(datos.branch));
    const sugerencia = repo.default_branch ? " La rama predeterminada de GitHub es «" + repo.default_branch + "»." : "";
    comprobarRespuesta(respuesta, "consultar la rama privada",
      "No se pudo abrir la rama «" + datos.branch + "» de " + datos.repo + "." + sugerencia);
    const rama = await respuesta.json();
    const sha = rama.commit?.sha;
    if (!/^[a-f0-9]{40}$/i.test(sha ?? "")) throw new Error("GitHub no devolvió un commit para la rama seleccionada.");
    return rama;
  }

  async function consultarCopia(datos, commit) {
    const respuesta = await solicitarGitHub(datos, ruta + "?ref=" + encodeURIComponent(commit), {
      accept: "application/vnd.github.object+json"
    });
    if (respuesta.status === 404) return null;
    comprobarRespuesta(respuesta, "buscar la copia", "No se encontró la copia.");
    const existente = await respuesta.json();
    if (existente.type !== "file" || !/^[a-f0-9]{40}$/i.test(existente.sha)) throw new Error("La copia en GitHub no es un archivo válido.");
    return existente;
  }

  function mostrarConexion(datos, rama, copia) {
    $("sync-destino").textContent = datos.repo;
    $("sync-rama").textContent = rama.name ?? datos.branch;
    $("sync-copia").textContent = copia ? "Encontrada · " + copia.sha.slice(0, 7) : "Aún no publicada";
  }

  async function descargarCopia(datos, remota) {
    if (remota.encoding === "base64" && remota.content) return desempaquetar(decodificar(remota.content));
    const respuesta = await solicitarGitHub(datos, "/git/blobs/" + remota.sha, { tiempo: 90000 });
    comprobarRespuesta(respuesta, "descargar la copia", "No se pudo recuperar el contenido de la copia.");
    const blob = await respuesta.json();
    return desempaquetar(decodificar(blob.content));
  }

  async function publicarCopia(datos, local, remota) {
    const bytes = await empaquetar(local);
    await verificarPrivado(datos);
    const respuesta = await solicitarGitHub(datos, ruta, { method: "PUT", tiempo: 90000, body: JSON.stringify({
      message: "Sincroniza los datos de almacén",
      branch: datos.branch,
      content: base64(bytes),
      ...(remota ? { sha: remota.sha } : {})
    }) });
    comprobarRespuesta(respuesta, "publicar la copia", "El token no permite escribir en la rama seleccionada.");
    const resultado = await respuesta.json();
    const sha = resultado.content?.sha;
    if (!sha) throw new Error("GitHub no confirmó la escritura de la copia.");
    const db = await abrirBaseReportes();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("archivos", "readwrite");
      tx.objectStore("archivos").put({ sha, revision: local.revision, revisionVista: local.revisionVista }, identificador(datos));
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    return { sha };
  }

  function tieneDatos(local) {
    return local.referencias.length > 0 || local.registros.some(([clave]) => clave !== claveVista);
  }

  async function mismosDatosOperativos(local, copia) {
    const base = new Map(copia.registros.filter(([clave]) => clave !== claveVista));
    const actuales = local.registros.filter(([clave]) => clave !== claveVista);
    if (actuales.length !== base.size || JSON.stringify([...local.referencias].sort()) !==
      JSON.stringify([...copia.referencias].sort())) return false;
    for (const [clave, item] of actuales) {
      const original = base.get(clave);
      if (!original) return false;
      if (!Number.isInteger(clave)) {
        if (JSON.stringify(original) !== JSON.stringify(item)) return false;
        continue;
      }
      const { archivo, ...metadatos } = item;
      const { archivo: archivoOriginal, ...metadatosOriginales } = original;
      if (JSON.stringify(metadatos) !== JSON.stringify(metadatosOriginales) ||
        archivo.name !== archivoOriginal.name || archivo.size !== archivoOriginal.size) return false;
      const bytes = new Uint8Array(await archivo.arrayBuffer());
      const pareja = new Uint8Array(await archivoOriginal.arrayBuffer());
      if (!bytes.every((byte, i) => byte === pareja[i])) return false;
    }
    return true;
  }

  async function sincronizar(modo) {
    if (ocupado || trabajandoConReportes()) {
      if (modo === "publicar" || modo === "traer") estado(ejemplo
        ? "Vuelve a tus archivos reales antes de sincronizar."
        : "Espera a que termine la operación con los reportes y vuelve a intentar.", true);
      return false;
    }
    if (!listo()) {
      if (modo === "publicar" || modo === "traer") estado("Guarda la conexión al repositorio privado antes de sincronizar.", true);
      return false;
    }
    const datos = config;
    ocupado = true;
    controles.forEach(control => { control.disabled = true; });
    try {
      if (modo === "publicar" || modo === "auto") await recordarVista();
      const local = await leerDatos(datos);
      const repo = await verificarPrivado(datos);
      const rama = await verificarRama(datos, repo);
      const remota = await consultarCopia(datos, rama.commit.sha);
      mostrarConexion(datos, rama, remota);
      let cambiosLocales = local.remoto ? local.revision !== local.remoto.revision : tieneDatos(local);
      const cambióRemota = remota && remota.sha !== local.remoto?.sha;
      // Las versiones anteriores registraban tareas de consulta como ediciones.
      if (cambióRemota && cambiosLocales && local.remoto && !("revisionVista" in local.remoto)) {
        try {
          const original = await descargarCopia(datos, { sha: local.remoto.sha });
          cambiosLocales = !await mismosDatosOperativos(local, original);
        } catch {
          // Conserva la protección de conflictos si GitHub no entrega la base anterior.
        }
      }
      if (cambióRemota || (modo === "traer" && remota)) {
        if (cambiosLocales && modo !== "traer") {
          estado("Hay una copia más reciente o sin vincular en GitHub y cambios locales pendientes. Revisa la copia con Traer copia de GitHub.", true);
          return false;
        }
        if (cambiosLocales && !await avisarModal("Recuperar los datos de GitHub",
          "Esta acción reemplaza los archivos, cortes y ajustes locales por la copia de GitHub. ¿Deseas continuar?", { confirmar: true })) return false;
        const copia = await descargarCopia(datos, remota);
        if (trabajandoConReportes()) throw new Error("Termina la operación local antes de recuperar los datos de GitHub.");
        aplicando = true;
        await escribirDatos(datos, copia, local, remota.sha);
        invalidar();
        await restaurarReportes();
        await aplicarVista(copia.registros.find(([clave]) => clave === claveVista)?.[1]);
        estado("Se recuperaron los reportes, cortes y ajustes guardados en GitHub.");
      } else if (modo === "publicar" || modo === "auto") {
        const vistaEditada = modo === "publicar" && local.remoto && local.revisionVista !== (local.remoto.revisionVista ?? null);
        if (cambiosLocales || vistaEditada || (!remota && tieneDatos(local))) {
          const publicada = await publicarCopia(datos, local, remota);
          mostrarConexion(datos, rama, publicada);
          estado("Datos publicados en el repositorio privado. " + new Date().toLocaleTimeString("es-VE", { timeZone: "America/Caracas" }));
        } else if (modo === "publicar") {
          estado(tieneDatos(local) ? "GitHub ya tiene los últimos cambios de este equipo." : "Carga los reportes antes de publicar la primera copia.");
        }
      } else if (modo === "traer") {
        estado("Aún no hay una copia en GitHub. Publica los datos desde el equipo que tiene los reportes.");
      }
      return true;
    } catch (error) {
      estado(error.message || "Falló la sincronización con GitHub.", true);
      return false;
    } finally {
      ocupado = false;
      aplicando = false;
      controles.forEach(control => { control.disabled = false; });
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (ocupado) return;
    ocupado = true;
    controles.forEach(control => { control.disabled = true; });
    const datos = leerForm();
    try {
      validarConfiguracion(datos);
      const repo = await verificarPrivado(datos);
      const rama = await verificarRama(datos, repo);
      const remota = await consultarCopia(datos, rama.commit.sha);
      mostrarConexion(datos, rama, remota);
      localStorage.setItem(configuracionLocal, JSON.stringify(datos));
      config = datos;
      for (const campo of ["repo", "branch"]) $("sync-" + campo).value = datos[campo];
      ultimoTurno = "";
      estado("Conexión privada guardada. La sincronización automática está activa en este navegador.");
    } catch (error) {
      estado(error.message, true);
      return;
    } finally {
      ocupado = false;
      controles.forEach(control => { control.disabled = false; });
    }
    await sincronizar("leer");
  });
  $("sync-publish").addEventListener("click", () => sincronizar("publicar"));
  $("sync-pull").addEventListener("click", () => sincronizar("traer"));
  document.addEventListener("almacen:vista", () => recordarVista().catch(error => estado(error.message, true)));
  document.addEventListener("input", event => {
    if (!event.target.matches("[data-assign]")) return;
    clearTimeout(turnoVista);
    turnoVista = setTimeout(() => recordarVista(true).catch(error => estado(error.message, true)), 250);
  });
  document.addEventListener("change", event => {
    if (event.target.matches('#cut-date, #decimal, input[name="cut-type"], [data-assign]')) {
      recordarVista(event.target.matches("[data-assign]")).catch(error => estado(error.message, true));
    }
  });
  if (config) for (const campo of ["repo", "branch", "token"]) $("sync-" + campo).value = config[campo];
  cargaInicialReportes.then(async () => {
    try {
      const vista = await operarReporte(claveVista, "readonly", (_, registro) => registro);
      aplicando = true;
      await aplicarVista(vista);
    } catch (error) {
      estado(error.message, true);
    } finally {
      aplicando = false;
    }
    await sincronizar("leer");
  });
  window.addEventListener("focus", () => sincronizar("leer"));
  setInterval(async () => {
    const turno = turnoSincronizacion(new Date());
    if (!listo() || ocupado) return;
    if (!turno || turno === ultimoTurno) {
      if (!document.hidden && Date.now() - ultimoSondeo >= 60000) {
        ultimoSondeo = Date.now();
        await sincronizar("leer");
      }
      return;
    }
    if (Date.now() < intento) return;
    intento = Date.now() + 30000;
    if (await sincronizar("auto")) ultimoTurno = turno;
  }, 15000);
}
