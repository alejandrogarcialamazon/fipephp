# Fase 4 — etapa 4.2: registro, acceso y sesión Android

El cliente nativo incorpora formularios de registro/login, perfil real, restauración
y cierre de sesión sobre el contrato `1.0.0-draft.8`. No cambia el esquema SQL ni los
endpoints. Dashboard, movimientos y formulario financiero continúan en etapas siguientes.

## Flujo y decisiones

1. Al abrir la app se comprueba el token local y se consulta `/me` cuando existe
   una sesión vigente. El perfil solo aparece después de una respuesta válida.
2. Sin sesión se muestra Ingresar; desde allí se accede a Crear cuenta. Se validan
   nombre, correo, contraseña y confirmación antes de enviar. El servidor mantiene
   la validación definitiva. Se cuentan caracteres Unicode y no se recorta ni
   normaliza la contraseña. Login admite contraseñas de 1–128 caracteres; registro
   exige 12–128 y coincidencia exacta de confirmación.
3. Registrar devuelve al login con el correo completado. No crea sesión ni hace
   login automático. Si el resultado del registro es incierto por red/respuesta
   inválida, se propone ingresar con esos datos antes de repetir el registro.
4. Login muestra nombre, correo, zona horaria y vencimiento de sesión. El token
   permanece cifrado con el mecanismo Android Keystore de 4.1.
5. Al volver al primer plano se oculta el perfil y se revalida `/me`. Un fallo de
   red/protocolo/almacenamiento muestra una vista con Volver a verificar y Cerrar
   sesión en este dispositivo. No se usa un perfil en disco como fallback offline.
6. Logout elimina de inmediato el perfil de la vista y limpia la sesión local
   antes de intentar la revocación remota. Si esta no puede confirmarse, se informa
   expresamente que el token remoto podría seguir válido hasta vencer. Un fallo
   de almacenamiento bloquea la restauración y no se presenta como cierre correcto.

Los mensajes distinguen credenciales incorrectas (401), correo duplicado (409),
campos inválidos (422), límite de intentos (429, con Retry-After), red y protocolo.
Los campos de error del servidor se muestran junto a sus entradas. Las respuestas
HTML o técnicas no se muestran como mensajes al usuario. No hay reenvíos automáticos.
Un envío activo deshabilita entradas y navegación del formulario para evitar duplicados.

## Implementación

- `core/presentation/AuthController`: máquina de estados Kotlin sin Android;
  Checking, Form, Profile y RestoreUnavailable. Expone StateFlow y no contiene
  contraseña ni token en su estado. Usa un scope y Clock inyectados para probar
  vencimiento y carreras sin temporizadores reales.
- `app/ui/AuthViewModel`: vincula el controlador al viewModelScope; conserva el
  trabajo pendiente al recrear la Activity. `MainActivity` representa esos estados
  mediante vistas nativas y View Binding, con observación repeatOnLifecycle.
- `SessionRepository.sessionStatus`: emite vencimiento y revisión local de sesión
  sin exponer el token. El coordinador notifica login, logout, vencimiento y 401.
  Un cambio de revisión oculta la identidad anterior hasta verificar `/me`.
- El vencimiento retira el perfil incluso durante una consulta de restauración
  lenta. Una generación de operación impide que resultados tardíos de `/me`
  deshagan logout. El repositorio comprueba que el token usado por `/me` siga
  siendo el actual antes de presentar su respuesta.
- Las protecciones de 4.1 ante 401 antiguos y logins tardíos continúan vigentes.
  No se añadieron refresh tokens, almacenamiento financiero ni navegación a
  pantallas todavía pendientes.

Las contraseñas se vacían al enviar una solicitud válida, cambiar de formulario,
recrear/salir de la Activity o pasar a otro estado. No se guardan mediante estado
de vistas, SavedStateHandle ni preferencias. El formulario excluye autofill en esta
entrega y usa campos de contraseña enmascarados. El usuario debe reingresarla tras
un fallo de envío o una rotación. El correo enviado puede permanecer en memoria para
facilitar el siguiente login; el nombre de registro debe reingresarse tras recreación.

La ventana usa FLAG_SECURE para solicitar a Android protección frente a capturas
y vistas en pantallas no seguras. Es una protección del sistema, no una garantía
frente a un dispositivo comprometido. Al detenerse la Activity también se vacían
las vistas del perfil. No hay logs HTTP ni valores de credenciales en toString.

## Compilar e instalar

Se conserva el toolchain de [4.1](android-etapa-4.1.md): JDK17, SDK36, Build Tools
35.0.0, Gradle8.13 y el keystore debug local ignorado en Git. No hace falta crear
otra clave si ya se preparó la anterior etapa.

Desde la raíz del repositorio:

```bash
android/gradlew -p android :core:test :app:assembleDebug \
  :app:assembleDebugAndroidTest :app:lintDebug
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Sin el runner de base desechable, las dos pruebas de integración PHP se omiten
explícitamente. No interpretar un skip como validación del servidor.

Para el emulador estándar, la URL debug sigue siendo
`http://10.0.2.2:8080/api/v1/`. Para dispositivo USB:

```bash
adb reverse tcp:8080 tcp:8080
android/gradlew -p android :app:assembleDebug \
  -Pfipephp.debugApiBaseUrl=http://127.0.0.1:8080/api/v1/
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Para un backend HTTPS propio, sustituir la URL por su host real. No colocar tokens
ni contraseñas en propiedades Gradle. Release sigue exigiendo HTTPS y no incluye
firma de distribución. El backend dockerizado se arranca según la guía PHP; no se
ha desplegado en OCI durante esta etapa.

## Prueba manual en Android de pruebas

1. Con PHP/PostgreSQL disponibles, abrir fipephp. Debe aparecer Ingresá a tu cuenta.
2. Elegir registrarse; enviar campos vacíos, correo inválido, contraseña corta o
   confirmación diferente. Deben aparecer errores sin iniciar solicitudes inválidas.
3. Crear un usuario de prueba nuevo con una contraseña que incluya espacios. Debe
   aparecer Cuenta creada y volver al login sin mostrar perfil.
4. Intentar login con contraseña incorrecta y luego con la exacta, incluyendo sus
   espacios. Solo la segunda debe mostrar el perfil real y su vencimiento.
5. Rotar o volver del segundo plano. El perfil se oculta mientras se valida la
   sesión y vuelve al confirmar `/me`. Los campos de contraseña quedan vacíos.
6. Cerrar/reabrir el proceso sin borrar datos. El token cifrado debe permitir
   recuperar el perfil, con nueva consulta `/me`, sin volver a introducir la clave.
7. Sin red, volver a la app. Debe aparecer el problema de verificación, con opciones
   de reintentar o cerrar la sesión local, sin mostrar el perfil previo.
8. Restablecer red y reintentar; después cerrar sesión. El perfil debe desaparecer
   inmediatamente y no volver al pulsar Atrás o reabrir la app.
9. Repetir logout sin red: debe informar cierre local con revocación no confirmada.
   Tras reabrir, debe solicitar login. No probar límites de intentos con usuarios reales.

Para las seis pruebas instrumentadas de formulario, recreación, segundo plano y
Keystore, elegir previamente un emulador/dispositivo desechable:

```bash
android/gradlew -p android :app:connectedDebugAndroidTest
```

Estas pruebas limpian la sesión del paquete debug. No apuntarlas a una instalación
con datos o sesiones de uso personal.

## Integración y evidencia

Para ejecutar SQL y el cliente Kotlin contra una instancia PHP temporal y una base
PostgreSQL18 desechable:

```bash
python3 tools/run_database_checks.py \
  --bin-dir /usr/lib/postgresql/18/bin --php-bin /usr/bin/php --android-only
```

`--android-tests` añade los tests Kotlin a la regresión PHP/HTTP completa. El runner
controla localhost, prefijo de usuarios `.invalid`, cleanup y AUTH_TEST_MODE;
no se debe apuntar a producción ni a una base existente. Las pruebas Kotlin incluyen
validación Unicode, errores HTTP, carreras, vencimiento con tiempo virtual, cambio
de sesión y respuestas tardías. Un test de integración recorre las 28 operaciones;
el otro ejecuta el controlador de presentación para registro, login incorrecto,
login correcto con espacios, recuperación del token, revocación, logout y duplicado.

Verificación final de esta entrega:

- 35 pruebas Kotlin aprobadas, sin skips: 12 de núcleo, 8 de red, 13 de presentación
  y 2 de integración contra PHP/PostgreSQL reales.
- SQL/PostgreSQL18.7: migraciones, restricciones, dinero exacto, escenarios financieros
  y rollback aprobados. El clúster temporal quedó detenido y eliminado.
- Regresión backend: 87 aserciones PHP y 3777 HTTP aprobadas.
- Validación SQL/PLpgSQL, OpenAPI3.1 y 49 casos JSON aprobados.
- `assembleDebug`, `assembleDebugAndroidTest` y `lintDebug` aprobados; firma debug
  verificada con apksigner. Lint: 0 errores y 8 avisos de versiones de dependencias
  más recientes; se conserva la base de versiones fijada y comprobada.
- Las seis pruebas instrumentadas (tres de interfaz y tres de Keystore) se
  compilaron, pero **no se ejecutaron**.
No hay dispositivo/emulador disponible en este host: la ejecución instrumentada y
la inspección visual en Android siguen pendientes. Compilar sus APK no equivale a
ejecutarlas. Docker/Apache con Engine, OCI y mantenimiento conservan la fase 5.

Siguiente, tras confirmación: **etapa 4.3, dashboard y consulta de movimientos Android**.

## Referencias

- [ViewModel y cambios de configuración](https://developer.android.com/topic/libraries/architecture/viewmodel).
- [Coroutines y ciclo de vida de vistas](https://developer.android.com/topic/libraries/architecture/views/coroutines-views).
- [FLAG_SECURE y sus límites](https://developer.android.com/security/fraud-prevention/activities).
- Contrato del proyecto: [API v1](api-v1.md) y [OpenAPI](openapi.json).
