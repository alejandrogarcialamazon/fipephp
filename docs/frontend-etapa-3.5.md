# fipephp — Fase 3, etapa 3.5: edición y baja de movimientos

El historial web incorpora Editar y Dar de baja. Se mantienen el formulario de
registro, los reintentos idempotentes de creación, los filtros y las páginas.
No hay migraciones sobre 001+002 ni cambios al contrato `1.0.0-draft.8`.

## Contrato y edición

| Método/ruta bajo /api/v1 | Uso |
|---|---|
| GET /transactions/{id} | Cargar el movimiento actual y su versión |
| PATCH /transactions/{id} | Cambiar cuenta, destino/categoría, importe, fecha y descripción |
| DELETE /transactions/{id} | Baja lógica del movimiento, sin cuerpo |
| GET /accounts y /categories | Resolver referencias activas/archivadas paginadas |
| GET /transactions | Actualizar el listado manteniendo filtros y página |

Todos requieren Bearer. PATCH/DELETE envían X-Expected-Version con el string
canónico recibido, sin comillas adicionales. IDs, versiones e importes conservan
sus tipos JSON. El dueño se deriva del token; la web no envía user_id.

Editar consulta GET de detalle y actualiza las referencias antes de cargar el
formulario. Si falla la lectura, no habilita una edición con referencias sin
validar. El tipo y la moneda se conservan: kind queda deshabilitado, las cuentas
disponibles se restringen a la moneda del movimiento y el PATCH omite kind/currency.
El importe conserva la normalización exacta de etapa 3.4; nunca pasa por float.

Para ingreso/gasto, el resultado exige cuenta y categoría activas del tipo correcto.
Para transferencia exige cuentas activas distintas de la misma moneda, con categoría
null. Las referencias originales archivadas se muestran identificadas y seleccionadas
para entender la historia; guardarlas sin sustituir/restaurar marca el error. Se
puede elegir otra referencia activa compatible en ese mismo PATCH.

Se pueden corregir importe, fecha y descripción, incluida una descripción vacía.
Las fechas se validan hasta hoy en la zona del usuario y el servidor revalida todo.
El contenido Unicode, los espacios y saltos de línea conservan las reglas anteriores.
Cambiar de cuenta/fecha/categoría recalcula efectos anteriores y nuevos mediante la
transacción del backend; la web no mantiene un saldo mutable propio.

Cancelar edición limpia el borrador sin escribir. Elegir otro movimiento carga su
detalle actual y reemplaza el borrador. Navegar a otras secciones conserva el borrador
en memoria mientras no haya una operación pendiente/conflictiva; volver actualiza
las referencias. No se persiste el borrador en storage. El navegador puede mostrar
su aviso nativo al salir con cambios sin guardar, una escritura o un resultado incierto.

## Baja y confirmación

Dar de baja muestra un dialog nativo con tipo, importe, moneda, fecha y descripción
de la fila leída. Cancelar o Escape no escribe. Confirmar envía DELETE sin cuerpo
con la versión de esa fila; no hace una relectura silenciosa que reemplace la versión
antes de borrar.

Una baja confirmada elimina el movimiento del historial y revierte su efecto en
cuentas, categorías y resumen. Una transferencia revierte las dos patas de forma
atómica. Se puede dar de baja con referencias archivadas, sin restaurarlas primero.
La persistencia es lógica (deleted_at); v1 no ofrece restauración ni una interfaz de
revisiones contables inmutables. El dialog lo aclara antes de confirmar.

Mientras una petición está en curso se deshabilitan los controles afectados y el
dialog evita un cierre accidental. Al terminar la baja, el foco vuelve a Actualizar
listado, fuera de la fila que desaparece. Logout/vencimiento cierran y limpian el
dialog; no se conserva descripción o importe personal en su contenido.

## Versiones, conflictos y resultados inciertos

Un 409 VERSION_CONFLICT bloquea otra escritura y permite:

- **Cargar versión actual:** hace GET. Para editar, reemplaza el borrador por los
  datos actuales y requiere guardar de nuevo de forma explícita. Para baja, abre
  una nueva confirmación con la versión y los datos actuales.
- **Cancelar operación:** abandona el intento, limpia el editor y consulta el historial,
  sin repetir la escritura.

El backend sigue rechazando referencias archivadas en el resultado de un PATCH.
Un 409 por archivo no se confunde con VERSION_CONFLICT: muestra el error y permite
actualizar las referencias y corregir el formulario. Los errores 422 se asocian a
los campos. Un 401 termina la sesión. Un 404 informa que el movimiento ya no está
disponible, limpia el editor afectado y actualiza el historial.

Si se pierde una respuesta de PATCH/DELETE, se recibe un 5xx o la respuesta no se
puede validar, no se afirma que el cambio fracasó ni se vuelve a escribir. La vista
queda bloqueada hasta consultar el estado o cerrar explícitamente la operación:

| Consulta de estado actual | Resultado |
|---|---|
| GET devuelve el movimiento para edición | Carga la versión actual; el usuario revisa y decide si guarda |
| GET devuelve el movimiento para baja | Vuelve a pedir confirmación; no repite DELETE automáticamente |
| GET devuelve 404 | Informa que ya no está disponible y actualiza el historial, sin otra baja |
| GET falla por red/servicio | Conserva el bloqueo y permite repetir únicamente la consulta |
| Cerrar operación y ver historial | Descarta el contexto local y consulta la lista, sin reescribir |

La consulta no intenta atribuir un cambio a una sesión concreta: muestra el estado
actual. Si otra sesión cambió el movimiento, siempre se revisa la versión que devolvió
el servidor. PATCH/DELETE no usan Idempotency-Key; la protección de UUID/cuerpo fijo
se conserva exclusivamente para POST de creación, según etapa 3.4.

## Listado e integración

La actualización conserva los filtros y la página; si una baja vacía la última
página, se ajusta a la última disponible. La lista refleja el backend actual, no un
recibo original de creación. Una edición puede salir de la selección si cambió de
fecha, cuenta o categoría. Los filtros no se reinicializan al editar o dar de baja.

Los intentos de cambio y la resolución de estados externos invalidan Resumen para
que vuelva a consultar al entrar, conservando el período. Cuentas carga los saldos
vigentes al volver. No se aplican incrementos/restas optimistas en JavaScript.

Cada lectura/escritura comprueba generación, operación y token actual antes de
actualizar la vista. Logout/vencimiento cancelan peticiones y limpian borrador,
versiones, confirmaciones e historial. Una respuesta tardía de otra sesión no puede
restaurar esos datos. Cancelar la conexión no garantiza que el servidor no haya
confirmado: tras iniciar sesión de nuevo, consultar el historial antes de repetir.

Los nombres y descripciones se crean con nodos de texto. Se mantiene CSP, recursos
locales, formato exacto, etiquetas y foco visibles. La tabla añade acciones con nombres
accesibles y mantiene la adaptación móvil como tarjetas. No se agregan frameworks
ni dependencias de producción.

## Archivos y ejecución

| Archivo | Cambio |
|---|---|
| backend/public/app/assets/movements.js | Editor, versiones, conflictos, bajas y consultas de estado |
| backend/resources/web/app.html | Acciones, estados de recuperación y dialog de baja |
| backend/public/app/assets/styles.css | Editor, acciones responsive y confirmación |
| tools/movement_actions_browser.mjs | Integración real de edición/baja y casos de concurrencia/red |
| backend/tests/web_browser.py | Incluye movement_actions en la ejecución por defecto |

Con el entorno de [etapa 3.1](frontend-etapa-3.1.md) configurado:

```bash
docker compose up --build -d --wait
```

Abrir [http://127.0.0.1:8080/app/](http://127.0.0.1:8080/app/) e ingresar.
No se necesita npm para usar la web. Una instalación de etapa 3.4 no necesita SQL
nuevo ni reinicializar el volumen. El arranque nativo PHP/PostgreSQL se conserva.

Comprobación manual:

1. Registrar un ingreso 1000,20, un gasto 100,05 y transferencia 50,01 entre cuentas
   ARS. Editar el gasto a 120,10 y otra cuenta; revisar saldos y el resumen.
2. Editar la transferencia para cambiar destino e importe. El destino anterior
   debe recuperar su saldo y el nuevo recibir el importe, sin cambiar flujos globales.
3. Modificar una fecha para mover el gasto de período y comparar ambos resúmenes.
   El tipo y la moneda no deben poder cambiarse desde el editor.
4. Abrir el mismo movimiento en dos sesiones; guardar una y tratar de guardar o
   dar de baja con la versión antigua. Revisar la actual o cancelar; nunca sobrescribir
   sin esa revisión.
5. Archivar una referencia desde su sección. Editar conservándola debe exigir una
   alternativa activa o su restauración. Dar de baja debe seguir permitido.
6. Abrir la confirmación de baja y cancelar/Escape primero. Confirmar después y
   comprobar historial, ambas cuentas de una transferencia y resumen. No hay restauración v1.

Pruebas completas con Node >=20, Chrome/CHROME_BIN, PHP 8.5, PostgreSQL 18 y las
dependencias Python de tools/requirements-validation.txt:

```bash
npm ci --ignore-scripts --no-audit --no-fund
python3 tools/run_database_checks.py --php-bin /ruta/a/php --web-tests
```

Agregar --bin-dir/--share-dir si corresponde. Para iterar solo esta etapa:

```bash
WEB_TEST_SUITES=movement_actions python3 tools/run_database_checks.py \
  --php-bin /ruta/a/php --web-only
```

Por defecto las suites web son auth,dashboard,catalog,movements,movement_actions,
con las siete pruebas Node. Se mantienen el clúster desechable, el puerto aleatorio
y la limpieza de usuarios sintéticos. Nunca usar una base de producción. Las
capturas opcionales WEB_SCREENSHOTS=1 quedan en `.artifacts/`, ignorado por Git/Docker,
sin trazas ni credenciales.

La suite nueva comprueba campos/cabeceras, cambios en cuentas y períodos, importes
mayores al entero seguro, transferencias, conflictos reales, archivo y sustitución
de referencias, cancelación, baja de última fila/página, 404, respuesta perdida antes
y después de confirmar, consulta sin reescritura, 401, descripción con HTML, respuestas
tardías tras logout e aislamiento. Recorre 320/390/768/1440 px y conserva la regresión
de todas las etapas previas.

La evidencia usa PHP/PostgreSQL nativos y Chrome headless. Docker Engine sigue sin
estar disponible: Apache en contenedor, otros navegadores y dispositivos reales
quedan pendientes. No se desplegó en OCI.

Verificado el 18/12/2026: 109 comprobaciones Chrome nuevas y 435 totales (75 acceso,
59 dashboard, 96 catálogo, 96 creación/historial y 109 edición/baja). Pasaron 87
aserciones PHP, 3777 HTTP, siete pruebas Node, 49 casos JSON y validaciones SQL/OpenAPI.
También se revisó la sintaxis de los 70 archivos PHP, módulos JS y runner Python,
y se inspeccionaron las capturas de escritorio, móvil y confirmación de baja.

Con esta etapa se completa el alcance web previsto. Siguiente, tras confirmación:
**Fase 4, etapa 4.1: estructura Android Kotlin, DTO, red y almacenamiento seguro del token**.
