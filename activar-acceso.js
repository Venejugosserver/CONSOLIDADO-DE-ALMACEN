"use strict";

(() => {
  const formulario = document.getElementById("formulario-activacion");
  const clave = document.getElementById("nueva-clave");
  const confirmacion = document.getElementById("repetir-clave");
  const estado = document.getElementById("estado-activacion");
  const codigo = new URLSearchParams(location.hash.slice(1)).get("codigo");
  if (location.hash) history.replaceState(history.state, "", location.pathname + location.search);
  window.addEventListener("hashchange", () => {
    if (new URLSearchParams(location.hash.slice(1)).has("codigo")) location.reload();
  });

  if (!/^[\w-]{20,200}$/.test(codigo ?? "")) {
    estado.textContent = "Abre el enlace de activación personal que te dio Administración.";
    return;
  }
  if (!globalThis.supabase) {
    estado.textContent = "La conexión con Supabase no se cargó. Vuelve a abrir el enlace de activación.";
    return;
  }

  const cliente = globalThis.supabase.createClient(configuracionNube.url, configuracionNube.clavePublica, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "almacen-activacion" }
  });
  let sesionDeActivacion = false;
  estado.textContent = "Elige la contraseña que usarás para entrar en Almacén.";
  formulario.hidden = false;

  confirmacion.addEventListener("input", () => confirmacion.setCustomValidity(""));
  clave.addEventListener("input", () => confirmacion.setCustomValidity(""));
  formulario.addEventListener("submit", async evento => {
    evento.preventDefault();
    if (clave.value !== confirmacion.value) {
      confirmacion.setCustomValidity("Las contraseñas deben coincidir.");
      confirmacion.reportValidity();
      return;
    }
    const boton = formulario.querySelector("button");
    boton.disabled = true;
    estado.textContent = "Guardando la contraseña…";
    try {
      if (!sesionDeActivacion) {
        const verificacion = await cliente.auth.verifyOtp({ token_hash: codigo, type: "invite" });
        if (verificacion.error || !verificacion.data.session) {
          const codigoError = verificacion.error?.code;
          if (["otp_expired", "otp_disabled", "access_denied"].includes(codigoError)) formulario.hidden = true;
          estado.textContent = formulario.hidden
            ? "Este enlace venció o ya se usó. Si todavía falta activar tu cuenta, pide un enlace nuevo a Administración."
            : "No se pudo verificar el enlace. Comprueba tu conexión y vuelve a intentarlo.";
          return;
        }
        sesionDeActivacion = true;
      }
      const guardado = await cliente.auth.updateUser({ password: clave.value });
      if (guardado.error) {
        estado.textContent = "Supabase no aceptó la contraseña. Prueba otra más larga con letras, números y símbolos.";
        return;
      }
      formulario.reset();
      formulario.hidden = true;
      estado.textContent = "Tu cuenta está activa. Ya puedes iniciar sesión en Almacén con tu correo y esta contraseña.";
      await cliente.auth.signOut({ scope: "local" }).catch(() => {});
    } catch {
      estado.textContent = "No se pudo completar la solicitud. Comprueba tu conexión y vuelve a intentarlo.";
    } finally {
      boton.disabled = false;
    }
  });
})();
