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

El aviso por WhatsApp con CallMeBot se configura desde el panel (pestaña **Avisos**), no con variables.

## Desarrollo

```bash
npm ci
npm run dev          # http://localhost:3000
npm run typecheck && npm run lint
```

La base de datos se prepara sola al primer arranque (ver `docs/DATABASE.md`).
