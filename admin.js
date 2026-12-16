"use strict";

{
  const claveConfiguracion = "almacen.github.v1";
  const archivoPublicado = "datos/picking.json";
  const archivosSitio = [
    "index.html", "styles.css", "engine.js", "reportes.js", "app.js", "admin.js", "vistas.js", "sincronizacion.js",
    "vendor/xlsx.full.min.js", "vendor/LICENSE"
  ];
  const camposGitHub = ["repo", "branch", "folder", "token"];
  const form = $("github-form");
  const guardar = $("github-save");
  const publicar = $("github-publish");
  let configuracion = cargarConfiguracion();
  let ocupado = false;

  function leerFormulario() {
    const datos = Object.fromEntries(camposGitHub.map(campo => [campo, $("github-" + campo).value.trim()]));
    datos.repo = datos.repo.replace(/^https:\/\/github\.com\//i, "").replace(/\/+$/, "").replace(/\.git$/i, "");
    datos.branch = datos.branch.replace(/^refs\/heads\//, "");
    return datos;
  }

  function validarConfiguracion({ repo, branch, folder, token }) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      throw new Error("Escribe el repositorio con el formato propietario/repositorio.");
    }
    if (!branch || /[\s\x00-\x1f~^:?*\[\\]/.test(branch) || branch.includes("..") || branch.includes("@{")) {
      throw new Error("Escribe un nombre de rama válido.");
    }
    if (folder && folder.split("/").some(parte => !parte || parte === "." || parte === "..")) {
      throw new Error("Escribe la carpeta como una ruta relativa, por ejemplo docs.");
    }
    if (!/^[!-~]+$/.test(token)) throw new Error("Ingresa un token de acceso sin espacios.");
  }

  function cargarConfiguracion() {
    try {
      const datos = JSON.parse(localStorage.getItem(claveConfiguracion));
      if (!datos || camposGitHub.some(campo => typeof datos[campo] !== "string")) return null;
      validarConfiguracion(datos);
      return datos;
    } catch {
      return null;
    }
  }

  function completarFormulario(datos) {
    for (const campo of camposGitHub) $("github-" + campo).value = datos[campo];
  }

  function avisar(texto, error = false) {
    const mensaje = $("github-message");
    mensaje.textContent = texto;
    mensaje.hidden = !texto;
    mensaje.classList.toggle("error", error);
  }

  function conexionPendiente() {
    const formulario = leerFormulario();
    return !configuracion || camposGitHub.some(campo => formulario[campo] !== configuracion[campo]);
  }

  function validarPublicacion() {
    if (ocupado) return false;
    if (!conexionPendiente()) return true;
    avisar("Completa los datos y pulsa Guardar y probar conexión antes de publicar.", true);
    return false;
  }

  function estadoPublicacion() {
    guardar.disabled = ocupado;
    publicar.disabled = ocupado;
  }

  function solicitarGitHub(datos, ruta = "", { accept = "application/vnd.github+json", tiempo = 15000, ...opciones } = {}) {
    const repo = datos.repo.split("/").map(encodeURIComponent).join("/");
    return fetch("https://api.github.com/repos/" + repo + ruta, {
      ...opciones,
      headers: {
        Accept: accept,
        Authorization: "Bearer " + datos.token,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(opciones.body ? { "Content-Type": "application/json" } : {})
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(tiempo)
    });
  }

  function comprobarRespuesta(respuesta, accion, noExiste) {
    if (respuesta.ok) return;
    if (respuesta.status === 401) throw new Error("GitHub rechazó el token. Revisa si es correcto y si está vigente.");
    if (respuesta.status === 403) throw new Error("GitHub denegó el acceso al " + accion + ". Revisa el permiso Contents y el acceso del token al repositorio.");
    if (respuesta.status === 404) throw new Error(noExiste);
    if (respuesta.status === 409 || respuesta.status === 422) {
      throw new Error("GitHub rechazó el cambio. Revisa las reglas de la rama y vuelve a intentar si hubo una publicación simultánea.");
    }
    throw new Error("GitHub devolvió el error " + respuesta.status + " al " + accion + ".");
  }

  async function probarConexion(datos) {
    const repo = await solicitarGitHub(datos);
    comprobarRespuesta(repo, "consultar el repositorio", "GitHub no encontró el repositorio o el token no tiene acceso.");
    const informacion = await repo.json();
    const permisos = (repo.headers.get("X-OAuth-Scopes") ?? "").split(",").map(scope => scope.trim()).filter(Boolean);
    const permisoClasico = permisos.includes("repo") || (!informacion.private && permisos.includes("public_repo"));
    if (informacion.permissions?.push === false || (permisos.length && !permisoClasico)) {
      throw new Error("El acceso detectado es de solo lectura. Usa un token con permiso Contents: Read and write.");
    }
    const rama = await solicitarGitHub(datos, "/branches/" + encodeURIComponent(datos.branch));
    comprobarRespuesta(rama, "consultar la rama",
      "GitHub no encontró la rama «" + datos.branch + "». Rama predeterminada: " + (informacion.default_branch ?? "desconocida") + ".");
    const confirmada = await rama.json();
    if (datos.folder) {
      const ruta = datos.folder.split("/").map(encodeURIComponent).join("/");
      const carpeta = await solicitarGitHub(datos, "/contents/" + ruta + "?ref=" + encodeURIComponent(datos.branch));
      comprobarRespuesta(carpeta, "consultar la carpeta", "La carpeta del sitio no existe en esta rama.");
      if (!Array.isArray(await carpeta.json())) throw new Error("La ruta del sitio debe apuntar a una carpeta.");
    }
    const sitio = await solicitarGitHub(datos, "/pages")
      .then(respuesta => respuesta.ok ? respuesta.json() : null).catch(() => null);
    const publicada = sitio?.source
      ? " GitHub Pages publica desde " + sitio.source.branch + " · " + sitio.source.path + "."
      : "";
    $("app-connection").textContent = datos.repo + " · " + (confirmada.name ?? datos.branch) + "." + publicada;
  }

  function base64(bytes) {
    let binario = "";
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      binario += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    return btoa(binario);
  }

  async function leerArchivoSitio(nombre, carpeta, revision) {
    const url = new URL("./" + nombre, location.href);
    url.searchParams.set("publicacion", revision);
    const respuesta = await fetch(url, {
      cache: "no-store",
      mode: "same-origin",
      redirect: "error",
      signal: AbortSignal.timeout(15000)
    });
    if (!respuesta.ok) throw new Error("No se pudo leer el archivo del sitio " + nombre + ".");
    const tipo = respuesta.headers.get("Content-Type") ?? "";
    if (nombre !== "index.html" && tipo.includes("text/html")) {
      throw new Error("La dirección de " + nombre + " devolvió una página en lugar del archivo.");
    }
    const bytes = new Uint8Array(await respuesta.arrayBuffer());
    const cabecera = new TextEncoder().encode("blob " + bytes.length + "\0");
    const objeto = new Uint8Array(cabecera.length + bytes.length);
    objeto.set(cabecera);
    objeto.set(bytes, cabecera.length);
    // Git identifica estos archivos con el SHA-1 de su representación como blob.
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", objeto));
    const sha = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
    const path = carpeta ? carpeta + "/" + nombre : nombre;
    return { path, sha, bytes };
  }

  async function gitDatos(datos, ruta, accion, solicitud) {
    const opciones = solicitud && { method: solicitud.metodo ?? "POST", body: JSON.stringify(solicitud.cuerpo) };
    const respuesta = await solicitarGitHub(datos, ruta, opciones);
    comprobarRespuesta(respuesta, accion, "GitHub no encontró el repositorio o la rama configurada.");
    return respuesta.json();
  }

  async function subirSitio(datos) {
    if (!crypto.subtle || !["https:", "http:"].includes(location.protocol)) {
      throw new Error("Abre la herramienta desde GitHub Pages o desde un servidor local para publicar sus archivos.");
    }
    const rama = await gitDatos(datos, "/branches/" + encodeURIComponent(datos.branch), "consultar la rama");
    const base = rama.commit.sha;
    const arbolBase = rama.commit.commit.tree.sha;
    const arbol = await gitDatos(datos, "/git/trees/" + arbolBase + "?recursive=1", "leer los archivos de la rama");
    const remotos = new Map(arbol.tree.filter(item => item.type === "blob").map(item => [item.path, item.sha]));
    const revision = String(Date.now());
    const archivos = await Promise.all(archivosSitio.map(nombre => leerArchivoSitio(nombre, datos.folder, revision)));
    const modificados = archivos.filter(({ path, sha }) => remotos.get(path) !== sha);
    if (!modificados.length) return false;
    const tree = await Promise.all(modificados.map(async ({ path, bytes }) => {
      const blob = await gitDatos(datos, "/git/blobs", "subir los archivos del sitio", {
        cuerpo: { content: base64(bytes), encoding: "base64" }
      });
      return { path, mode: "100644", type: "blob", sha: blob.sha };
    }));
    const nuevoArbol = await gitDatos(datos, "/git/trees", "preparar los archivos del sitio", {
      cuerpo: { base_tree: arbolBase, tree }
    });
    const commit = await gitDatos(datos, "/git/commits", "preparar la publicación", {
      cuerpo: { message: "Actualiza la herramienta de cortes de picking", tree: nuevoArbol.sha, parents: [base] }
    });
    const ref = datos.branch.split("/").map(encodeURIComponent).join("/");
    await gitDatos(datos, "/git/refs/heads/" + ref, "publicar los cambios del sitio", {
      metodo: "PATCH", cuerpo: { sha: commit.sha, force: false }
    });
    return true;
  }

  async function cargarPickingPublicado() {
    if (!["https:", "http:"].includes(location.protocol)) return;
    try {
      const respuesta = await fetch(new URL("./" + archivoPublicado, location.href), { cache: "no-store" });
      if (!respuesta.ok) return;
      const datos = await respuesta.json();
      const productosValidos = Array.isArray(datos?.resumen) && datos.resumen.length && datos.resumen.every(item =>
        item && Number.isFinite(item.cantidad) && item.cantidad > 0 &&
        columnasPicking.every(([campo]) => campo === "cantidad" || typeof item[campo] === "string"));
      const encargadosValidos = Array.isArray(datos?.encargados) && datos.encargados.every(par =>
        Array.isArray(par) && par.length === 2 && par.every(valor => typeof valor === "string"));
      if (datos?.version === 1 && fechaISO(datos.fecha) === datos.fecha && productosValidos && encargadosValidos) {
        pickingPublicado = datos;
        if (!corte) renderPicking();
      }
    } catch {
      // La carga local de los reportes sigue disponible si no se puede leer el corte publicado.
    }
  }

  async function ejecutarAccion(texto, accion) {
    ocupado = true;
    estadoPublicacion();
    avisar(texto);
    try {
      await accion();
    } catch (error) {
      const mensaje = error.name === "TimeoutError" || error instanceof TypeError
        ? "No se pudo conectar con GitHub. Revisa la conexión e inténtalo de nuevo."
        : error.message;
      avisar(mensaje, true);
    } finally {
      ocupado = false;
      estadoPublicacion();
    }
  }

  if (configuracion) {
    completarFormulario(configuracion);
    avisar("Configuración guardada en este navegador.");
  }
  form.addEventListener("input", () => {
    avisar("");
    estadoPublicacion();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (ocupado) return;
    const datos = leerFormulario();
    ejecutarAccion("Probando la conexión con GitHub…", async () => {
      validarConfiguracion(datos);
      await probarConexion(datos);
      try {
        localStorage.setItem(claveConfiguracion, JSON.stringify(datos));
      } catch {
        throw new Error("El navegador impide guardar la configuración. Habilita el almacenamiento para este sitio.");
      }
      configuracion = datos;
      completarFormulario(datos);
      avisar("Configuración guardada. Repositorio y rama verificados. El permiso de escritura se confirma al publicar.");
    });
  });
  publicar.addEventListener("click", () => {
    if (!validarPublicacion()) return;
    ejecutarAccion("Publicando los archivos del sitio en GitHub…", async () => {
      const publicado = await subirSitio(configuracion);
      avisar(publicado
        ? "Archivos del sitio publicados en GitHub. Los demás equipos los verán cuando termine el despliegue de GitHub Pages."
        : "Los archivos de esta versión ya están publicados en la rama seleccionada.");
    });
  });
  estadoPublicacion();
  cargarPickingPublicado();
  iniciarSincronizacion({ solicitarGitHub, comprobarRespuesta, base64, validarConfiguracion });
}
