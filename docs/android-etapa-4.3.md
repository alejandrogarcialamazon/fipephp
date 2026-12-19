# Fase 4 — etapa 4.3: dashboard y consulta de movimientos Android

La app incorpora Resumen, Movimientos y Tu cuenta después de autenticar al usuario.
El dashboard consulta `/summary`; el historial usa `/transactions` con paginación
real. Se conserva el contrato `1.0.0-draft.8`, sin cambios SQL/PHP ni migraciones.
Esta etapa es de consulta. El formulario rápido financiero corresponde a 4.4.

## Comportamiento

- El primer acceso abre Resumen para el mes actual en la zona horaria del usuario,
  en ARS. USD se consulta por separado; nunca se combinan monedas.
- El dashboard muestra cierre del período, apertura, ingresos, gastos y neto, con
  categorías por tipo e importe. El cierre no necesariamente representa el saldo
  de hoy. Sin cuentas en la moneda elegida, se muestra ese estado explícitamente;
  una respuesta fallida no se representa como saldo cero.
- Período y filtros despliega fechas inclusivas AAAA-MM-DD, moneda, tipo, cuenta y
  categoría. Las fechas/moneda aplican a ambas consultas. Tipo, cuenta y categoría
  afectan **solo el historial**: el resumen siempre comprende todas las cuentas
  de la moneda, como indica la pantalla.
- El historial muestra fecha, tipo, importe, ID, referencias y descripción íntegra
  como texto. Las transferencias muestran origen y destino; no se presentan como
  ingresos ni gastos. La cuenta filtra tanto origen como destino.
- Las cuentas/categorías se consultan con `archived=all` y se recorren todas sus
  páginas. Se distinguen por ID, tipo/moneda y estado archivado. Las referencias
  aparecidas durante una modificación concurrente tienen un fallback con su ID.
- El historial conserva el orden del servidor: fecha descendente, luego ID
  descendente. Página anterior/siguiente consulta 20 registros por página y usa
  el total real. Aplicar filtros o Actualizar datos vuelve a la página 1.
- Actualizar vuelve a leer catálogos, resumen e historial. No hay persistencia
  financiera offline, escrituras ni reintentos automáticos.

## Arquitectura y consistencia

`FinanceRepository` define modelos de dominio separados de los DTO. El adaptador
`RemoteFinanceRepository` usa el transporte existente y mapea las respuestas sin
convertir importes/IDs a números de punto flotante. `MoneyDisplay` agrupa dígitos
sobre texto validado; BigDecimal conserva la aritmética y escala exactas.

El repositorio comprueba metadatos de página, moneda/rango de respuesta, relaciones
de transferencia y ecuaciones apertura+neto=cierre e ingresos-gastos=neto. Los
catálogos se leen con páginas de 100. Si cambia su total durante el recorrido,
la carga se rechaza para que el usuario actualice; no se publica un catálogo parcial.
Cada respuesta del servidor mantiene su propio snapshot; varias consultas HTTP no
constituyen un snapshot global de dashboard, catálogos e historial.

`FinanceController` expone StateFlow sin Android. Valida fechas, conserva filtros
aplicados/página al revalidar la misma sesión y cancela cargas anteriores. Una
generación impide que respuestas tardías sustituyan otro período o vuelvan a
presentarse después de logout. Los cambios de identidad restablecen filtros,
página y pestaña.

`FinanceViewModel` observa el estado de autenticación incluso cuando la Activity
no está observando vistas. Checking retira los datos mientras se verifica `/me`;
salir, vencer o perder la sesión elimina datos y referencias. Cada operación de
red financiera queda vinculada al token con el que empezó y confirma que siga
siendo el actual antes de entregar un resultado. Un 401 se propaga al coordinador
de sesión; las protecciones ante respuestas antiguas se conservan.

`FinancePanel` representa las vistas nativas mediante View Binding. Hay como máximo
20 filas de movimientos por página; no se incorporan librerías de gráficos o listas.
Los nombres/descripciones se asignan como texto, sin HTML. En segundo plano se
vacían las vistas financieras y se mantiene FLAG_SECURE. No se guardan filtros,
referencias ni importes en SavedStateHandle, preferencias o estado de vistas.
Solo los filtros aplicados permanecen en memoria durante una revalidación normal;
los cambios de formulario aún no aplicados pueden descartarse al cambiar de vista.

## Compilar y probar

Se conserva el [entorno de 4.1](android-etapa-4.1.md): JDK17, SDK36, Build Tools35,
Gradle Wrapper y keystore debug local. El [acceso de 4.2](android-etapa-4.2.md)
continúa disponible en Tu cuenta.

Desde la raíz del repositorio:

```bash
android/gradlew -p android :core:test :app:assembleDebug \
  :app:assembleDebugAndroidTest :app:lintDebug
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Las tres pruebas PHP se omiten explícitamente en `core:test` sin runner de base.
Para ejecutarlas con SQL/PHP/PostgreSQL18 desechables:

```bash
python3 tools/run_database_checks.py \
  --bin-dir /usr/lib/postgresql/18/bin --php-bin /usr/bin/php --android-only
```

`--android-tests` añade esos casos a la regresión PHP/HTTP completa. El runner usa
localhost, AUTH_TEST_MODE y usuarios `.invalid` con prefijo privado; crea y elimina
su clúster. No se debe apuntar a producción ni a una base con datos existentes.

En emulador estándar, el backend local usa `http://10.0.2.2:8080/api/v1/`. Para un
dispositivo USB, ejecutar `adb reverse tcp:8080 tcp:8080` y compilar con
`-Pfipephp.debugApiBaseUrl=http://127.0.0.1:8080/api/v1/`. Un backend propio por
Internet requiere HTTPS. No incluir credenciales en parámetros de compilación.
Release sigue exigiendo HTTPS y firma de distribución pendiente.

### Recorrido manual en Android de pruebas

1. Preparar ingresos, gastos y transferencias de prueba mediante la web o API,
   incluyendo ARS/USD, más de 20 movimientos y referencias archivadas.
2. Ingresar en Android: Resumen debe mostrar el mes local y los importes de ARS.
3. Desplegar Período y filtros, elegir rango y USD, y aplicar. Deben aparecer solo
   importes de esa moneda. Probar también una moneda sin cuentas.
4. Ir a Movimientos, avanzar/retroceder páginas y filtrar tipo, cuenta de destino
   de una transferencia y categoría archivada. Aplicar vuelve a página 1.
5. Comprobar que un filtro de categoría/tipo del historial no cambia el alcance
   global del resumen. Las fechas y moneda sí cambian ambas consultas.
6. Enviar una fecha imposible o Desde posterior a Hasta: deben aparecer errores
   sin consulta nueva y sin conservar cifras anteriores como si correspondieran
   a esos filtros. Corregir y aplicar para continuar.
7. Sin red, actualizar: debe aparecer el error y desaparecer los resultados;
   volver a conectar y actualizar. No mostrar saldo cero como fallback.
8. Cambiar rápidamente período/moneda y cerrar sesión durante una carga. Ninguna
   respuesta anterior debe reaparecer. Reingresar con otro usuario: no deben
   conservarse sus catálogos, filtros ni cifras.
9. Rotar o volver del segundo plano: se revalida `/me`, se vuelve a leer la
   información y se conservan filtros aplicados de la misma sesión.

Las nueve pruebas instrumentadas (tres de formulario, tres de Keystore y tres del
panel financiero) requieren un emulador/dispositivo desechable seleccionado:

```bash
android/gradlew -p android :app:connectedDebugAndroidTest
```

## Evidencia y límites

Verificación de la entrega:

- 49 pruebas Kotlin aprobadas, sin skips: incluyen tres casos contra PHP real,
  ocho del controlador financiero y cinco de la red financiera.
- La integración comprobó 23 movimientos ARS en dos páginas, USD separado,
  referencias archivadas, cuenta destino, categorías, logout y un saldo exacto
  de `100000000000000000.14` sin punto flotante.
- PostgreSQL18.7: migraciones, restricciones, precisión y escenarios financieros
  aprobados; clúster temporal detenido y eliminado.
- Regresión backend: 87 aserciones PHP y 3777 HTTP aprobadas.
- SQL/PLpgSQL, OpenAPI3.1 y 49 casos JSON aprobados.
- APK debug y las nueve pruebas instrumentadas compilados; firma debug comprobada
  con apksigner. Lint: 0 errores y 8 avisos de versiones de dependencias más
  recientes, conservadas fijadas para esta base comprobada. La ejecución de esas
  nueve pruebas en Android está pendiente. No hay emulador/dispositivo disponible en este host: las pruebas
instrumentadas y la inspección visual en Android no se consideran ejecutadas por
el hecho de compilar sus APK. Se mantienen pendientes Docker/Apache con Engine,
despliegue OCI, integración final y mantenimiento de fase 5.

Siguiente, tras confirmación: **4.4, formulario rápido de gasto/ingreso Android**.
