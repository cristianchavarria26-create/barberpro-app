# BarberPro · Sitio de reservas para barberías

Sitio web profesional para barberías y peluquerías, con reservas online, club de clientes con premios y
panel de administración instalable como app. Todo el contenido (textos, colores, fotos, servicios,
barberos, horarios, premios) se edita desde `/admin`: no hay nada fijo de un negocio en el código.

## Qué incluye

- **Reservas online** con abono opcional, pantallazo del pago, bloqueos de horario y calendario.
- **Club de clientes**: los clientes se unen gratis con su correo (código de 6 dígitos, sin contraseña),
  ven su tarjeta digital con premios a las N visitas, su historial de cortes, guardan su estilo preferido
  y reservan "su estilo de siempre" en un clic. Al reservar con sesión iniciada, la visita se suma sola.
- **Avisos de reservas nuevas** en el panel (sonido, tarjeta, contador), notificaciones del sistema,
  Web Push opcional (con el panel cerrado) y WhatsApp automático opcional vía CallMeBot.
- **WhatsApp**: botón flotante en el sitio, botón para escribir al local después de reservar, y
  mensajes ya escritos para confirmar, recordar o reprogramar desde cada reserva.
- **Galería "Nuestros cortes"** administrable, reseñas moderadas, redes sociales.
- **Portal de barberos** (`/barbero`) y **app Android "BarberPro Barberos"**: cada barbero ve su agenda,
  marca asistencia, edita su perfil y su horario semanal, bloquea sus días libres y recibe avisos de reservas nuevas.
- **Horario propio por barbero**: las horas disponibles respetan el horario de cada uno (o el del local si no tiene).
- **Asesor de cortes con IA**: el cliente se saca una selfie y recibe 3 cortes sugeridos para reservar en un toque.
  La foto no se guarda.
- **Sitio interactivo**: animaciones al hacer scroll, encabezado compacto, cifras animadas, "próxima hora libre",
  reserva con días y horas en botones, carrusel de reseñas, galería antes/después y barra de acciones en celulares.
- **Paletas listas** en Apariencia (Clásico dorado, Barber pole, Whisky & cuero, Verde inglés, Urbano negro & neón),
  todas revisadas para contraste AA.
- **SEO**: título, descripción e imagen para redes desde la configuración, datos estructurados
  (HairSalon) para Google, `sitemap.xml`, `robots.txt` e íconos.

## Variables de entorno

| Variable | Obligatoria | Para qué |
| --- | --- | --- |
| `DATABASE_URL` | Sí | PostgreSQL. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Recomendada | Correos de reservas y los códigos del club. Sin ellas el club no puede enviar códigos. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` o `TWILIO_MESSAGING_SERVICE_SID` | No | SMS a clientes sin correo. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:...`) | No | Notificaciones push con el panel cerrado. Genéralas con `npx web-push generate-vapid-keys`. |
| `SITE_URL` | No | Dominio propio para enlaces canónicos (si no, se usa el dominio de la visita). |
| `BARBER_SESSION_SECRET` | No | Clave para firmar las sesiones del portal de barberos. Si no está, se deriva de `DATABASE_URL` (cambiarla cierra todas las sesiones). |
| `FCM_SERVICE_ACCOUNT` | No | JSON de la cuenta de servicio de Firebase, en una línea, para push nativo en la app (opcional; sin esto la app revisa sola). |

El aviso por WhatsApp con CallMeBot se configura desde el panel (pestaña **Avisos**), no con variables.

## Desarrollo

```bash
npm ci
npm run dev          # http://localhost:3000
npm run typecheck && npm run lint
```

La base de datos se prepara sola al primer arranque (ver `docs/DATABASE.md`).

## Qué ve cada uno

- **Panel del dueño (`/admin`) = lo general:** datos del local, apariencia/paleta, textos, fotos y galería, servicios y
  precios, club, asesor IA, avisos, reseñas, horario del local, **cierres del local** y el **equipo** (agregar o quitar
  barberos, el correo con que cada uno puede crear su cuenta, activo sí/no, reiniciar su cuenta). La pestaña
  **Resumen** muestra solo cifras (hoy, 7 días, por barbero, abonos por revisar) y las últimas reservas en una línea
  ("Nueva reserva con Matías, jue 10 dic 16:00"), sin datos de clientes. **Estadísticas** suma totales por barbero.
  Los avisos al dueño (en el panel, push y WhatsApp CallMeBot) también son un resumen sin nombre ni teléfono del cliente.
- **App del barbero (`/barbero` y el APK) = lo individual:** su agenda con los datos y el contacto de cada cliente
  (llamar, WhatsApp con mensajes listos para confirmar/recordar/reprogramar), revisión de comprobantes y abono
  recibido, asistencia, cancelar, su horario semanal, sus días libres, su perfil (nombre, especialidad, foto, datos
  para el abono), sus cifras del mes y avisos de reservas nuevas.

## Cuentas de barberos (correo + contraseña)

1. En el panel, pestaña **Equipo**, agrega al barbero con su **nombre y correo** y copia la invitación.
2. En la app (o `/barbero`), el barbero toca **Crear cuenta**: nombre, ese correo y una contraseña (mínimo 8, repetida).
   Solo funciona si el correo coincide (sin importar mayúsculas) con un barbero activo del equipo que aún no tenga
   cuenta; si no, ve "Pide al dueño que agregue tu correo en el equipo". Se le envía un **código de 6 números** al
   correo (una sola vez, se necesitan las variables SMTP) y con él queda creada la cuenta.
3. Después entra con **Ingresar** (correo + contraseña). **Olvidé mi contraseña** envía un código y permite elegir una
   nueva. En **Perfil** puede cambiar su contraseña.
4. Seguridad: scrypt (`node:crypto`, N=16384, r=8, p=1) con sal propia y comparación en tiempo constante; 5 intentos
   fallidos bloquean la cuenta 15 minutos (y hay límite por IP). La sesión (cookie `httpOnly` en la web, `Bearer` en la
   app) lleva una versión de contraseña: cambiarla, que el dueño **reinicie la cuenta**, cambie el correo, desactive o
   quite al barbero cierra todas sus sesiones.
5. El dueño nunca ve la contraseña: solo "Cuenta creada / Sin cuenta aún" y el botón **Reiniciar su cuenta**.

**Cómo se guarda (sin tablas ni columnas nuevas):** las cuentas van en `settings.club_config.barberAccounts`
(por id de barbero). `getSettings()` quita esa clave, así que ningún sitio, panel ni API que envíe la configuración
puede filtrarla; solo `src/lib/barber-auth.ts` la lee, con su propia consulta, y cada escritura toca solo la entrada de
ese barbero en una sentencia SQL. Los códigos usan `club_login_codes` con una clave propia por propósito
(crear cuenta / recuperar). El horario va en `barbers.schedule` y los días libres en `blocks`.

API para la app (también sirve para otras integraciones):

- `GET /api/barbero` → `{ portal: "barberpro-barberos" }` (para comprobar que el sitio tiene portal).
- `GET /api/barbero/poll?after=<id>` o `?since=<fecha ISO>` con `Authorization: Bearer <token>` →
  reservas nuevas del barbero `{ bookings, latestId, now }`.

## App Android "BarberPro Barberos" (`/mobile`)

App Capacitor 7 (`cl.barberpro.barberos`) que muestra el portal `/barbero` del sitio y convierte cada reserva nueva en
una **notificación del teléfono**: "Nueva reserva: Juan, Corte clásico, jue 10 dic 16:00".

- Con la app abierta revisa cada minuto; cerrada, Android la deja revisar más o menos **cada 15 minutos**
  (`@capacitor/background-runner`). Algunos teléfonos atrasan estas revisiones para ahorrar batería: en ese caso,
  quitar la optimización de batería para la app.
- **Dirección del sitio**: por defecto `plugins.BarberPro.serverUrl` en `mobile/capacitor.config.json`
  (`https://barberpro-app-omega.vercel.app`). El barbero puede cambiarla en **Ajustes de la app** (botón de engranaje
  en el portal, o en la pantalla de error). Si el sitio todavía no tiene el portal (por ejemplo, producción antes de
  publicar esta versión), la app lo explica y permite reintentar o cambiar la dirección.
- **Descargar el APK**: en GitHub → **Actions** → "Android · BarberPro Barberos (APK)" → la última ejecución verde →
  **Artifacts** → `BarberPro-Barberos-APK` (zip con el `.apk`). Se genera solo con cada push a `pro-v2`
  y también se puede lanzar a mano (**Run workflow**). Para instalarlo en el teléfono hay que permitir
  "instalar apps de origen desconocido". Es un APK de prueba (debug), no firmado para Google Play.
- **Compilar en tu computador** (Node 22, Java 21, Android SDK):

  ```bash
  cd mobile
  npm ci
  npm run android:add      # solo la primera vez: crea mobile/android, íconos y permisos
  npm run android:debug    # genera android/app/build/outputs/apk/debug/app-debug.apk
  ```

- **Push nativo (opcional, Firebase):** el código está listo pero apagado. Para activarlo: crear un proyecto Firebase,
  agregar `@capacitor/push-notifications`, poner `google-services.json` en `mobile/android/app/`, poner `fcm: true` en
  `www/config.js` (vía `scripts/sync-config.mjs`) y definir `FCM_SERVICE_ACCOUNT` en el sitio.

## Asesor de cortes con IA

Sección "¿No sabes qué corte te queda?" en el sitio y acceso desde el área del club. El cliente se saca una selfie
(cámara frontal en el celular) o sube una foto; el navegador la achica a 1024 px (JPEG) y la envía directo al servicio
de análisis, junto con sus preferencias opcionales (largo, estilo, barba). Recibe la forma de su rostro, **3 cortes
sugeridos** (con el porqué y la mantención), un consejo de barba y uno de peinado. Cada corte tiene **Reservar este
corte**: abre la reserva con el servicio más parecido ya elegido y el nombre del corte como nota (la ven el dueño y el
barbero).

- **La foto no se guarda**: no pasa por el servidor del sitio ni por la base de datos.
- Se activa/desactiva y se cambia la dirección del servicio en el panel, pestaña **Club** (se guarda en
  `settings.club_config.aiAdvisor = { enabled, endpoint }`). Por defecto está activo con
  `https://evucdrymkahnkfkjmvnh.supabase.co/functions/v1/corte-ia`.
- Las notas de las reservas se guardan en `settings.club_config.bookingNotes` (no se agregan columnas).
