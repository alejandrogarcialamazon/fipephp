# Fase 4 — etapa 4.1: base Android

Cliente nativo Kotlin para el contrato existente `1.0.0-draft.8`. Esta etapa entrega
el proyecto compilable, los DTO de las 28 operaciones, Retrofit/OkHttp, repositorio
de sesión y almacenamiento cifrado. La pantalla inicial permite comprobar
`health/ready`. Login/registro visual se implementarán en 4.2, tras confirmación;
dashboard y movimientos se incorporarán después. No cambia SQL, PHP ni la web.

## Arquitectura y contrato

- `android/core`: biblioteca Kotlin/JVM; `domain` contiene resultados, usuario,
  credenciales, puertos de repositorio y aritmética decimal sin dependencias de
  Android/Retrofit. `data` adapta respuestas y coordina sesión; `network` contiene
  Retrofit, transporte y errores; `dto` refleja el JSON; `session` define persistencia,
  coordinación y cifrado independiente de Android.
- `android/app`: Android Keystore y preferencias privadas cifradas, composición
  explícita de dependencias, Activity con View Binding y ViewModel/StateFlow.
  La Activity observa el estado según su ciclo de vida. No se requiere framework DI.
- IDs, versiones e importes permanecen strings. Los serializadores rechazan números
  JSON en esos campos, fechas imposibles e importes de entrada fuera del contrato.
  `ExactMoney` usa BigDecimal desde texto y escala 2 sin redondeo; los saldos agregados
  admiten más dígitos que el límite de un movimiento individual. No usar Double/Float.
- El envelope exige `data`, `error` y `meta`; se mantienen request_id, paginación,
  X-Resource-Version, Retry-After, Idempotency-Replayed y campos de error. Un error
  de red no implica que una escritura haya fallado en el servidor.
- PATCH omite campos sin cambios, conserva `false` y `description: ""`. Al ser
  inmutables tipo y moneda, las relaciones válidas no necesitan cambiar a null:
  ingreso/gasto conserva categoría y transferencia conserva destino.
- Las mutaciones envían explícitamente X-Expected-Version y la creación de
  movimientos exige Idempotency-Key. No hay reintentos automáticos ni redirects.
  Las futuras pantallas decidirán cuándo releer o repetir una creación con la misma
  clave/cuerpo; no deberán repetir PATCH/DELETE ante respuestas inciertas.

## Sesión y transporte

El token opaco, su vencimiento y el endpoint se guardan en un único blob AES-256-GCM
con IV aleatorio y endpoint como datos autenticados. La clave se genera en Android
Keystore; no se exporta ni se escribe en el repositorio. Las preferencias quedan
excluidas de backups y transferencia. No se persisten contraseña, perfil ni datos
financieros; los toString de credenciales/sesión ocultan sus valores. No hay logger HTTP.

La disponibilidad de respaldo por hardware depende del dispositivo: no se exige
StrongBox ni se afirma que todos los equipos lo proporcionen. La implementación usa
Android Keystore directamente, evitando las APIs security-crypto deprecadas.

Una sesión vencida, de otro endpoint o imposible de descifrar se descarta. El cierre
local precede a la revocación remota. Una respuesta 401 antigua no borra una sesión
nueva; un login que llega después de logout no restaura el token. El logout remoto
se vincula al token original, incluso si aparece otro login simultáneo. Si la red
falla al revocar, la sesión remota puede durar hasta vencer, aunque ya no se conserve
localmente. No existe refresh token en el contrato actual.

HTTPS es obligatorio en release. Debug permite HTTP solo para localhost, 127.0.0.1
y 10.0.2.2. La política de red XML y las validaciones de Gradle/runtime aplican la
misma restricción. No hay certificados de confianza añadidos ni validaciones TLS
omitidas. Los tokens solo se adjuntan al origen/ruta configurados y nunca a salud,
registro o login.

## Preparación y compilación

Base fijada y comprobada: JDK 17, Gradle Wrapper 8.13, AGP 8.13.2, Kotlin 2.2.21,
SDK Android 36 y Build Tools 35.0.0. Min SDK 26 (Android 8); target 36. Retrofit 3.0.0,
OkHttp 4.12.0 y kotlinx.serialization 1.9.0. Son versiones fijadas compatibles,
no una afirmación de que sean las últimas disponibles.

Abrir `android/` en Android Studio o instalar esos componentes mediante SDK Manager.
Configurar JAVA_HOME con un JDK 17 completo y `android/local.properties` con
`sdk.dir=/ruta/absoluta/al/Android/Sdk`. Este archivo no se publica. El wrapper
verifica el SHA-256 de la distribución de Gradle; su JAR también fue cotejado con
el checksum oficial durante esta entrega.

Desde la raíz del repositorio, crear **una vez** la clave local exclusivamente debug:

```bash
mkdir -p android/.local
keytool -genkeypair -keystore android/.local/debug.keystore \
  -storepass android -keypass android -alias androiddebugkey \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -dname 'CN=Android Debug,O=Android,C=US'

android/gradlew -p android :core:test :app:assembleDebug :app:lintDebug
```

Las contraseñas anteriores son las convencionales de debug; nunca usarlas para
firma de producción. `.local`, keystores, SDK, caches, builds y local.properties se
ignoran en Git. Todo `android/` queda fuera del contexto Docker del backend.

APK: `android/app/build/outputs/apk/debug/app-debug.apk`, ID
`ar.com.fipephp.debug`. Instalar solo en un emulador/dispositivo de pruebas elegido:

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Con el backend local escuchando en 8080, el emulador estándar accede mediante
`http://10.0.2.2:8080/api/v1/` (valor debug por defecto). Pulsar **Comprobar conexión**;
el resultado debe indicar API disponible si PHP puede consultar PostgreSQL.
Para un teléfono de pruebas por USB, usar:

```bash
adb reverse tcp:8080 tcp:8080
android/gradlew -p android :app:assembleDebug \
  -Pfipephp.debugApiBaseUrl=http://127.0.0.1:8080/api/v1/
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Para un servidor HTTPS propio, sustituir por su dirección real:

```bash
android/gradlew -p android :app:assembleDebug \
  -Pfipephp.debugApiBaseUrl=https://SU-HOST/api/v1/
android/gradlew -p android :app:assembleRelease \
  -Pfipephp.apiBaseUrl=https://SU-HOST/api/v1/
```

Release sin endpoint HTTPS válido falla antes de compilar. La tarea genera un APK
sin firma: firma de distribución, publicación y servidor OCI siguen pendientes.
No colocar token ni contraseña en parámetros Gradle ni en BuildConfig.

## Pruebas reproducibles

`core:test` ejecuta pruebas JVM de serialización, dinero exacto, sobrescrituras de
sesión, AES-GCM y red con MockWebServer. Sin el runner privado, el caso de integración
PHP se omite explícitamente. No requiere emulador ni ejecución del SDK.

Con PostgreSQL 18, PHP con PDO PostgreSQL/BCMath/mbstring y JDK17 disponibles:

```bash
python3 tools/run_database_checks.py \
  --bin-dir /usr/lib/postgresql/18/bin --php-bin /usr/bin/php --android-only
```

El runner crea y elimina un clúster PostgreSQL privado, levanta PHP en un puerto
localhost aleatorio y ejecuta `core:test` con una URL y prefijo desechables. Comprueba
las 28 operaciones, login/logout reales, paginación, archivo/restauración, idempotencia,
conflicto de versión, transferencias, saldo, resumen y presupuestos. No toca usuarios
ni bases existentes. No ejecutar el test de integración apuntándolo a producción.
`--android-tests` añade este caso a la regresión PHP/HTTP habitual; `--android-only`
ejecuta SQL y Android sin repetir esas suites.

Para las tres pruebas instrumentadas de persistencia/clave/tampering, con emulador
o dispositivo de pruebas ya seleccionado:

```bash
android/gradlew -p android :app:assembleDebugAndroidTest
android/gradlew -p android :app:connectedDebugAndroidTest
```

La ejecución de Keystore y la inspección visual en Android requieren ese entorno;
compilar los tests no demuestra su comportamiento en un dispositivo.

## Evidencia de esta entrega

Verificación del 18/12/2026:

- 20 pruebas JVM aprobadas: 12 de núcleo, 7 de red y 1 de integración real PHP.
  Esta última recorrió las 28 operaciones REST, sin omisiones.
- PostgreSQL 18.7: migraciones, restricciones, precisión, 17 aserciones financieras,
  2 escrituras condicionales y rollback de datos de prueba aprobados.
- Regresión backend: 87 aserciones PHP y 3777 HTTP aprobadas.
- SQL/PLpgSQL, OpenAPI 3.1 y 49 casos JSON aprobados.
- Compilación final debug y APK de pruebas instrumentadas aprobada; firma debug
  verificada con apksigner. Lint: 0 errores y 7 avisos de versiones más recientes,
  mantenidas fijadas para esta base comprobada. Endpoint HTTPS de release aceptado;
  release sin endpoint y con HTTP rechazados por el motivo esperado.
- Las pruebas instrumentadas se compilaron. Las tres pruebas Keystore
  **no se ejecutaron**: no hay dispositivo/emulador disponible y el host no tiene
  `/dev/kvm`. Tampoco se inspeccionó la pantalla en un Android en ejecución.

El cifrado AES-GCM y la coordinación de sesión sí se ejecutaron en JVM con claves
exclusivas de prueba; eso no sustituye la validación del proveedor Android Keystore.
No se ha desplegado en OCI ni probado la imagen Docker/Apache con Engine.

## Fuentes de las decisiones

- [Compatibilidad AGP 8.13](https://developer.android.com/build/releases/agp-8-13-0-release-notes).
- [Versiones Kotlin](https://kotlinlang.org/docs/releases.html).
- [Android Keystore](https://developer.android.com/privacy-and-security/keystore).
- [Deprecación de security-crypto](https://developer.android.com/reference/kotlin/androidx/security/crypto/package-summary).
- [Red del emulador](https://developer.android.com/studio/run/emulator-networking).
- [Metadatos publicados de Retrofit 3.0.0](https://repo.maven.apache.org/maven2/com/squareup/retrofit2/retrofit/3.0.0/retrofit-3.0.0.pom).
