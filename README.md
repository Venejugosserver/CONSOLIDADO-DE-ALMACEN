# CONSOLIDADO-DE-ALMACEN
CORTE DEL CONSOLIDADO DE VENTAS PARA EL PICKING DEL ALMACEN

## Operación

1. En **Carga de Datos**, carga `DINAMICA` del Módulo B, `ReporteGeneral` de Mobilvendor y `ReporteDeCombos`. Se admiten variantes del nombre con el mismo prefijo. La aplicación reconoce los encabezados de los tres formatos y detecta la fila de encabezados de combos. Usa **Configurar** si necesitas cambiar la hoja o el mapeo. El navegador guarda los archivos y su mapeo al cargarlos para recuperarlos al actualizar la página. Usa **Quitar** para retirar un archivo guardado.
2. Elige la fecha y el tipo de corte, **Mediodía** o **Cierre del día**, y pulsa **Procesar corte**. Si preparas el cierre en otro equipo, recupera primero la copia de GitHub que contiene el mediodía. Vuelve a cargar los reportes actualizados del día. El cierre excluye las líneas que coinciden con la referencia de mediodía y conserva las nuevas. Si vuelves a procesar Mediodía, se actualiza esa referencia.
3. Con todos los encargados guardados, el nuevo corte abre **Validación**. Si falta alguno, la herramienta abre **Picking por línea** para completar las asignaciones con **Guardar encargados**. En Validación, **Buscar registro** sirve para las cuatro vistas. Desde el detalle puedes consultar y excluir facturas. Las líneas válidas excluidas pueden reincorporarse desde **Registros excluidos**.
4. **Excel del corte** contiene el picking por producto y la unión de las líneas incluidas de Diamondsoft y Mobilvendor. **Excel de combos** contiene los combos incluidos con cantidades positivas y **Excel de registros excluidos** indica el corte y el motivo de cada exclusión. La tarjeta de combos cuenta los tipos distintos que aparecen en la lista. Las ventas con cantidades vacías, cero o negativas quedan excluidas de los reportes.
5. En **Validación**, selecciona un encargado guardado para imprimir su picking en formato Carta vertical. Su nombre y los encabezados aparecen en cada página. **Imprimir combos** imprime la descripción y cantidad total de cada combo tras guardar las asignaciones. **Reporte Facturación** lista una vez cada factura del detalle y la imprime con espacio para observaciones.

**Facturas a excluir** admite un cuarto archivo opcional con Fecha y Número de documento. Cada coincidencia de fecha y factura excluye todas sus líneas, incluso en el reporte de combos. **Ver ambos cortes** abre **Validación** con la columna **Corte** al principio de cada lista y de sus Excel. La etiqueta **usado en ambos cortes** identifica los registros o grupos que contribuyen a los dos turnos. Si se vuelve a procesar Mediodía, se debe actualizar el Cierre antes de consultar ambos juntos.

En Mobilvendor, si una línea del día indica «solo para firma», «solo firmar» o una variante en **Comentario Cabecera** (columna CB), se excluyen todas las líneas de esa factura y las de ReporteDeCombos que coincidan en fecha y número de factura. La lista, la impresión y el Excel de combos usan los registros incluidos. El motivo aparece en **Registros excluidos** y en su Excel.

En **Archivos cargados**, selecciona **Mediodía** o **Cierre del día** para volver a descargar los originales archivados al procesar el corte en la fecha seleccionada.

## Equivalencias de Mobilvendor

- `rif` proviene de `RucCliente`. Para `codalterno` se une ese valor con `DescZona` sin separador. Se retira el nombre del día al comienzo de la zona, con o sin espacio. Por ejemplo, `LunesD11` aporta `D11`.
- `total_peso_aux` divide `peso_aux` entre `total_emp_aux`. Las divisiones con denominador cero dejan el resultado en blanco.
- `precio_dolar_oferta` se calcula como `PrecioUnitario × (100 − Descuento, %) ÷ 100`.
- `semana` usa el calendario ISO. `ventas_bruta` toma solo cantidades positivas y `devolucion` solo cantidades negativas.

El sitio es estático y puede alojarse en GitHub Pages. Incluye SheetJS Community Edition 0.20.3 y su licencia en `vendor/LICENSE`.

## Sincronización entre dispositivos

### Supabase

Abre el enlace principal e inicia sesión con tu cuenta autorizada de Almacén. En el equipo que prepara el corte, elige los archivos. Puedes hacerlo antes de seleccionar la fecha y el turno. La herramienta guarda los archivos en Supabase para el turno seleccionado y habilita **Procesar corte** al terminar la carga. Cuando el corte se haya guardado en Supabase, la herramienta indica que está disponible en otros equipos. En el segundo equipo, deja activado **Seguir el último corte** para recibir el resultado en **Validación** sin recargar. Si seleccionas otra fecha o turno, la herramienta mantiene esa selección hasta que vuelvas a activar el seguimiento.

En **Carga de Datos → Archivos cargados**, elige **Mediodía** o **Cierre del día** para descargar los originales del turno. Los borradores y los archivos procesados de ambos turnos se guardan por separado.

En **Administración → Enlace de consulta en vivo**, una cuenta de edición puede copiar el enlace activo, renovarlo o desactivarlo. Cualquiera que tenga ese enlace puede entrar sin cuenta y consultar la última jornada procesada. La vista sigue el último corte y permite elegir entre los turnos publicados de esa jornada. Muestra validación, picking y facturación, con las exclusiones y las asignaciones guardadas. El maestro, los archivos originales, la carga de documentos y la edición requieren la cuenta de Almacén.

Desde el navegador donde se guardaron los datos anteriores, abre **Administración → Importar datos de este navegador** e inicia la importación con una cuenta de edición. Puedes repetirla en otros equipos que tengan históricos. Si ya existe un corte para la misma fecha y turno en Supabase, se conserva la versión de Supabase. El resumen indica cuántos cortes y archivos pudo recuperar del navegador. La rutina diaria usa Supabase y los archivos se almacenan en un bucket privado.

En **Administración → Importar copia de GitHub** puedes recuperar la última copia publicada desde cualquier equipo. Escribe la frase original de cifrado en el formulario o usa la clave que ya esté guardada en ese navegador. Revisa la fecha de la copia antes de confirmar. La importación recupera los datos disponibles de esa publicación, que puede contener una referencia de mediodía sin sus archivos originales.

### Copia anterior de GitHub

La vista anterior se puede abrir con `?nube=0` para consultar o recuperar datos de GitHub.

1. En **Administración**, usa el repositorio público `Venejugosserver/CONSOLIDADO-DE-ALMACEN` y la rama `main`. Ingresa un token con permiso de lectura y escritura en **Contents** para este repositorio y una frase de cifrado exclusiva de al menos 16 caracteres. Pulsa **Guardar y probar conexión**. Cada navegador conserva su token y su acceso de cifrado localmente.
2. Selecciona la fecha en **Carga de Datos** y pulsa **Publicar cambios** en **Administración**. La publicación incluye el maestro, los archivos de la carga actual con sus mapeos y horas de carga, y las exclusiones y reincorporaciones manuales de ese día. Los resultados se reconstruyen con esos mismos archivos y la referencia de Mediodía cuando corresponda.
3. En el segundo equipo, abre **Conexión de este dispositivo** y guarda la misma rama y frase. Para consultar basta con la frase. La copia se recupera al guardar la conexión, abrir la aplicación o recargar la página. Usa **Traer copia de GitHub** para comprobar manualmente la última publicación.

Mientras la herramienta está abierta, se sincroniza cada cinco minutos de 11:50 a 13:00 y de 14:30 a 15:30 (hora de Venezuela). Si hay cambios incompatibles entre equipos, se conserva la copia local y se indica que existe otra en GitHub. **Traer copia de GitHub** permite recuperarla manualmente y pide confirmación si hay cambios locales pendientes.

**Publicar cambios** está disponible a cualquier hora. La herramienta cifra la jornada y la publica en bloques dentro de un solo commit. Si se pierde la confirmación, comprueba el commit antes de volver a subir. El archivo diario en GitHub corresponde a la última jornada publicada. Los históricos y las asignaciones permanecen en el navegador donde se guardaron.

Si GitHub devuelve **HTTP 401**, **Guardar y probar conexión** permite comprobar el token guardado. Cuando GitHub confirma que el token de la cuenta fue rechazado, se pausan los intentos automáticos en ese navegador hasta verificar la conexión de nuevo. Puedes reemplazar el token sin cambiar la frase de cifrado guardada para ese repositorio y rama.

En **Administración → Maestro de clientes**, carga un Excel que incluya las hojas **MAESTRO CLIENTES** y **CLIENTE CON DOS SUCURSALES**. La herramienta conserva el archivo para usarlo en futuras validaciones.

En **Maestro de clientes**, consulta la fecha seleccionada en Carga de Datos o elige otra fecha. Busca por cualquiera de sus datos y combina varias opciones de chofer, estatus, día de visita y **Cerrado en guía**. El filtro de estatus agrupa como inactivos los registros INACTIVO, CAMBIO DE RAZÓN SOCIAL, RIESGO FINANCIERO y CERRADO. La tabla muestra el estatus del maestro.

**Cerrado en guía** muestra **Sí** si hay productos incluidos en algún corte de la fecha, **Excluido** si solo hay registros excluidos y **No** si el cliente no aparece. Para los clientes cerrados en guía con día de visita registrado, **En guía** indica que la fecha coincide con su programación y **Fuera de ruta** indica que cae en otro día. **Ampliar lista** abre la tabla en toda la ventana. **Ver registro** muestra los productos, las cantidades y los motivos de exclusión.

Pulsa un encabezado de columna para alternar el orden de las tablas en pantalla. Las impresiones y los archivos Excel conservan su orden de generación.
