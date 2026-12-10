# BarberPro · Plataforma de reservas para barberías

Una sola plataforma para muchas barberías. Cada dueño **crea su barbería** en `/admin`, obtiene su página pública en
**`/<su-slug>`** (por ejemplo `/barrio-barber-club`) y la maneja desde su panel. Sus barberos entran a su propia app
(`/barbero` o el APK). Cristian, como super-admin, ve todas las barberías en `/super` y marca cada una como activa,
en prueba o suspendida. **No hay pagos dentro de la plataforma**: la suscripción se cobra por fuera (transferencia o
link de pago) y el abono de cada reserva se transfiere directo al barbero o al local.

## Direcciones

| Dirección | Para quién | Qué hay |
| --- | --- | --- |
| `/` | Todos | Landing de BarberPro: "Crea tu barbería" e "Ingresar". |
| `/<slug>` | Clientes | La página de una barbería: servicios, equipo, reservas, club, galería, reseñas, asesor IA. Suspendida → "no disponible". Slug inexistente → 404. |
| `/admin` | Dueños | Ingresar, **crear barbería** (nombre, barbería, correo + código de 6 dígitos, contraseña), olvidé mi contraseña. Panel general de su barbería y aviso si está suspendida. `/admin?crear=1` abre el registro. |
| `/barbero` | Barberos | App del barbero (también dentro del APK). |
| `/app` | APK | Primera pantalla de la app Android: "Soy barbero" / "Soy dueño". |
| `/super` | Super-admin | Lista de barberías (dueño, barberos, reservas, última reserva) y su estado `active` / `trial` / `suspended`. |

## Qué ve cada uno

- **Dueño (`/admin`) = lo general de SU barbería:** datos del local y **abono general**, apariencia/paleta, textos, fotos y
  galería, servicios y precios, club, asesor IA, avisos, reseñas, horario del local, cierres del local y el **equipo**
  (agregar barberos con el correo con que crearán su cuenta, activo sí/no, **reiniciar su cuenta**). Resumen y
  estadísticas solo con cifras; los avisos al dueño no llevan datos del cliente.
- **Barbero (`/barbero` y APK) = lo suyo:**
  - **Agenda**: hoy / próximas / anteriores (90 días), búsqueda por cliente, servicio o teléfono y filtro por estado
    (confirmadas, asistió, no vino, canceladas, abono pendiente); llamar, WhatsApp con mensajes listos, comprobantes,
    abono recibido, asistencia, cancelar.
  - **Mis clientes**: todos los que reservaron con él (por teléfono): contacto, visitas, última y próxima visita,
    faltas ("no vino"), total, **notas privadas** y botón de WhatsApp. Orden por recientes, más visitas o más faltas.
  - **Horario** propio (o el del local) y días libres.
  - **Mi abono**: usar el del local, **su propio monto** o **no pedir abono**. La página de reservas usa el abono de
    cada barbero (con "cualquier barbero" muestra el mayor posible y la confirmación dice el real).
  - **Perfil** (nombre, especialidad, foto, datos para transferirle), cifras del mes y cambio de contraseña.
- **Cliente (`/<slug>`)**: reserva sin cuenta; abono por transferencia + pantallazo; club opcional con código por correo.

## Seguridad y aislamiento

- El `shop_id` **nunca** lo manda el navegador: las rutas públicas usan el slug (`?shop=` o `"shop"` en el cuerpo) y
  rechazan barberías suspendidas (403); el panel lo saca de la sesión del dueño; la app del barbero, de su sesión firmada.
- Dueños y barberos: contraseña scrypt (N=16384, r=8, p=1, sal propia), **5 intentos fallidos → bloqueo de 15 min**,
  recuperación con **código de 6 dígitos** por correo (10 min, 5 intentos, máx. 5 por hora), límites por IP.
- Barberos: solo pueden crear cuenta con el correo que el dueño agregó al equipo; un correo de barbero pertenece a
  **una sola barbería en toda la plataforma**. Cambiar la contraseña, que el dueño reinicie la cuenta, cambie el correo
  o desactive al barbero cierra todas sus sesiones.
- `scripts/isolation-test.mjs` crea 2 barberías de prueba por la API, comprueba que A no afecta a B, que el dueño A no
  puede leer ni escribir datos de B, que el barbero solo ve lo suyo y que una barbería suspendida no recibe reservas, y
  luego las borra:

  ```bash
  BASE_URL=http://localhost:3000 DATABASE_URL=... node scripts/isolation-test.mjs
  ```

## Qué incluye

- **Reservas online** con abono opcional por barbero, pantallazo del pago, bloqueos de horario y calendario.
- **Club de clientes**: los clientes se unen gratis con su correo (código de 6 dígitos, sin contraseña),
  ven su tarjeta digital con premios a las N visitas, su historial de cortes, guardan su estilo preferido
  y reservan "su estilo de siempre" en un clic. Al reservar con sesión iniciada, la visita se suma sola.
- **Avisos de reservas nuevas** en el panel (sonido, tarjeta, contador), notificaciones del sistema,
  Web Push opcional (con el panel cerrado) y WhatsApp automático opcional vía CallMeBot.
- **WhatsApp**: botón flotante en el sitio, botón para escribir al local después de reservar, y
  mensajes ya escritos para confirmar, recordar o reprogramar desde cada reserva.
- **Galería "Nuestros cortes"** administrable, reseñas moderadas, redes sociales.
- **App del barbero** (`/barbero`) y **app Android "BarberPro"**: agenda con filtros, Mis clientes, abono propio,
  horario, días libres y avisos de reservas nuevas.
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
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Recomendada | Correos de reservas y **todos los códigos** (registro de dueños y barberos, contraseña olvidada, club). Sin ellas nadie puede crear cuenta. |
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
npm run typecheck && npm run lint && npm run build
```

Las tablas `bp_` se crean solas al primer arranque (ver `docs/DATABASE.md`).

## App Android "BarberPro" (`/mobile`)

App Capacitor 7 (`cl.barberpro.barberos`, nombre visible "BarberPro") para **dueños y barberos**. Abre `/app` del
servidor: "Soy barbero" lleva a `/barbero?app=1` (agenda, clientes, abono y **notificaciones** de reservas nuevas:
cada minuto con la app abierta, ~15 min en segundo plano) y "Soy dueño" al panel `/admin`. Los clientes usan solo la web.

- **Dirección del servidor**: `plugins.BarberPro.serverUrl` en `mobile/capacitor.config.json`
  (`https://barberpro-app-omega.vercel.app`, producción). Mientras producción no tenga esta versión, la app dice
  "BarberPro aún no disponible"; se puede cambiar la dirección en sus ajustes.
- **Descargar el APK**: GitHub → **Actions** → "Android · BarberPro Barberos (APK)" → última ejecución verde →
  **Artifacts** → `BarberPro-Barberos-APK`. Se genera con cada push a `pro-v2` o a mano (**Run workflow**). Es un APK de
  prueba (debug); para Google Play hace falta firmarlo.
- **Compilar localmente** (Node 22, Java 21, Android SDK): `cd mobile && npm ci && npm run android:add && npm run android:debug`.
- **Push nativo (opcional, Firebase)**: preparado pero apagado (`FCM_SERVICE_ACCOUNT` + `google-services.json`).
- **Para publicar el panel del dueño en el teléfono** sin APK también sirve instalar `/admin` como app desde el navegador.

## API

- Públicas (por barbería): `GET /api/availability?shop=<slug>&…`, `POST /api/appointments` (`shop`),
  `POST /api/appointments/receipt` (form `shop`), `GET|POST /api/club` (`?shop=` / `shop`), `POST /api/reviews` (`shop`).
- Dueños: `POST /api/admin` (`login`, `signupStart`, `signupFinish`, `resetStart`, `resetFinish`, `state`, … con `token`),
  `POST /api/admin/upload`.
- Barberos: `POST /api/barbero` (`signupStart/Finish`, `login`, `resetStart/Finish`, `state`, `saveDeposit`, `clients`,
  `saveClientNote`, …), `GET /api/barbero/poll?after=<id>` con `Authorization: Bearer <token>`.
- Super-admin: `POST /api/super` (`list`, `setPlan` con `shopId` y `status`).

## Asesor de cortes con IA

Sección "¿No sabes qué corte te queda?" en el sitio y acceso desde el área del club. El cliente se saca una selfie
(cámara frontal en el celular) o sube una foto; el navegador la achica a 1024 px (JPEG) y la envía directo al servicio
de análisis, junto con sus preferencias opcionales (largo, estilo, barba). Recibe la forma de su rostro, **3 cortes
sugeridos** (con el porqué y la mantención), un consejo de barba y uno de peinado. Cada corte tiene **Reservar este
corte**: abre la reserva con el servicio más parecido ya elegido y el nombre del corte como nota (la ven el dueño y el
barbero).

- **La foto no se guarda**: no pasa por el servidor del sitio ni por la base de datos.
- Se activa/desactiva y se cambia la dirección del servicio en el panel, pestaña **Club** (se guarda en
  `bp_shops.club_config.aiAdvisor = { enabled, endpoint }`). Por defecto está activo con
  `https://evucdrymkahnkfkjmvnh.supabase.co/functions/v1/corte-ia`.
- La nota del corte sugerido se guarda en la reserva (`bp_appointments.note`) y la ve el barbero en su app.
