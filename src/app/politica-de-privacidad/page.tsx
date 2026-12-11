import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, Mail, Section } from "@/app/components/legal";
import { LEGAL } from "@/lib/legal";
import "../landing.css";
import "../legal.css";

export const metadata: Metadata = {
  title: { absolute: `Política de privacidad | ${LEGAL.productName}` },
  description: `Qué datos personales trata ${LEGAL.productName}, para qué, con quién se comparten y cómo ejercer tus derechos.`,
  alternates: { canonical: "/politica-de-privacidad" },
};

export default function PrivacyPage() {
  const P = LEGAL.productName;
  return (
    <LegalPage
      title="Política de privacidad"
      intro={
        <>
          <p>{P} es una plataforma de software para barberías: cada barbería tiene su página de reservas, un panel para su dueño y una app para sus barberos. Esta política explica qué datos personales tratamos, para qué, con quién los compartimos y cómo puedes ejercer tus derechos.</p>
          <p>Se rige por la <strong>Ley N° 19.628</strong> sobre protección de la vida privada, hoy vigente. La <strong>Ley N° 21.719</strong>, que la reforma, entra en vigencia el <strong>15 de octubre de 2027</strong> (fecha fijada por la Ley N° 21.855); desde entonces la aplicaremos y actualizaremos esta política.</p>
        </>
      }
    >
      <Section title="1. Quién es responsable">
        <p>El responsable de {P} es <strong>{LEGAL.ownerName}</strong>, con domicilio en {LEGAL.city}. Contacto para todo lo relacionado con tus datos: <Mail />.</p>
        <p><strong>Dos papeles distintos.</strong> Los datos de las cuentas de la plataforma (dueños de barberías y barberos) los trata {P} para prestar su servicio. Los datos de los clientes de cada barbería (reservas, club, reseñas) se recogen en la página de esa barbería y {P} los guarda y procesa <strong>por cuenta de esa barbería</strong>, que decide cómo atiende y contacta a sus clientes. Cada barbería solo ve los datos de sus propios clientes: las barberías están separadas entre sí.</p>
      </Section>

      <Section title="2. Qué datos tratamos">
        <h3>Si reservas una hora en una barbería</h3>
        <ul>
          <li>Nombre, teléfono y, si lo das, correo electrónico.</li>
          <li>Datos de la reserva: servicio, barbero, fecha, hora, duración, precio, una nota opcional (por ejemplo, el corte sugerido por el asesor con IA) y el estado de la reserva.</li>
          <li>Si la barbería cobra abono: el monto, si está pagado y, si pagas con Mercado Pago, el identificador y estado del pago que nos informa Mercado Pago. Si pagas por transferencia y subes el comprobante, guardamos esa imagen de forma privada (solo la ve la barbería).</li>
          <li>Si el barbero confirma tu hora por WhatsApp, el registro de que se confirmó.</li>
        </ul>
        <h3>Si te unes al club de clientes de una barbería</h3>
        <ul>
          <li>Nombre, correo, teléfono (opcional) y estilo preferido.</li>
          <li>Tus visitas, premios canjeados y las notas que el barbero agregue sobre tus cortes y preferencias.</li>
          <li>Un código de 6 números que te enviamos por correo para ingresar (lo guardamos cifrado y vence en minutos).</li>
        </ul>
        <h3>Si dejas una reseña</h3>
        <ul><li>El nombre que escribas, la calificación y el comentario. Se publican solo si la barbería los aprueba.</li></ul>
        <h3>Si usas el asesor de cortes con IA</h3>
        <ul><li>La selfie que tomes o elijas y tus preferencias se envían a un servicio de análisis (una función en Supabase que usa el modelo Gemini de Google) solo para sugerirte cortes. <strong>{P} no guarda la foto</strong>: solo recibe las sugerencias. Si reservas uno de esos cortes, su nombre queda como nota de la reserva.</li></ul>
        <h3>Si tienes una barbería (dueño)</h3>
        <ul>
          <li>Tu nombre, correo y contraseña (guardada solo como huella cifrada, nunca legible).</li>
          <li>Los datos de tu barbería: nombre, dirección, teléfono, correo, horarios, servicios, precios, fotos, textos, redes sociales y los datos para recibir transferencias que decidas publicar.</li>
          <li>Tu plan, el estado de tu suscripción, el correo de tu cuenta de Mercado Pago y el historial de pagos (monto, fecha, estado e identificadores de Mercado Pago). <strong>No recibimos ni guardamos los datos de tu tarjeta</strong>: los ingresas directamente en Mercado Pago.</li>
          <li>Si conectas tu propia cuenta de Mercado Pago para cobrar abonos, su credencial de acceso (token), guardada <strong>cifrada</strong> (AES-256-GCM) y usada solo para crear los cobros de abono hacia tu cuenta.</li>
          <li>Si activas los avisos por WhatsApp, tu número y la clave del servicio CallMeBot.</li>
        </ul>
        <h3>Si eres barbero de una barbería</h3>
        <ul>
          <li>Nombre, cargo, foto, correo, contraseña (como huella cifrada), horario, días libres, datos para recibir tu abono y las notas que escribas sobre tus clientes.</li>
          <li>Si usas la app y aceptas las notificaciones, el identificador de tu dispositivo para enviarte avisos push (Firebase Cloud Messaging).</li>
        </ul>
        <h3>Datos técnicos</h3>
        <ul>
          <li>Tu dirección IP se usa al momento para frenar intentos repetidos (por ejemplo, de inicio de sesión); no la guardamos en nuestra base de datos.</li>
          <li>Nuestro proveedor de hosting (Vercel) registra datos técnicos de cada visita, como IP, navegador y hora, para operar y proteger el servicio.</li>
          <li>Lo que guardamos en tu navegador está explicado en la <Link href="/politica-de-cookies">Política de cookies</Link>.</li>
        </ul>
      </Section>

      <Section title="3. Para qué los usamos">
        <ul>
          <li>Registrar y gestionar reservas, y mostrar la disponibilidad de cada barbero.</li>
          <li>Enviarte la confirmación de tu reserva por correo (si lo diste), avisar al barbero y, si la barbería lo activó, al dueño (correo, notificación push o WhatsApp).</li>
          <li>Cobrar y registrar abonos, cuando la barbería los usa.</li>
          <li>Llevar tu tarjeta de visitas y premios del club.</li>
          <li>Crear y proteger las cuentas de dueños, barberos y socios del club (códigos de verificación, sesiones, bloqueo ante intentos fallidos).</li>
          <li>Cobrar la suscripción de las barberías y mantener su plan al día.</li>
          <li>Responder solicitudes de soporte y cumplir obligaciones legales.</li>
        </ul>
        <p><strong>No vendemos tus datos</strong>, no los usamos para publicidad propia ni para crear perfiles, y no tomamos decisiones automatizadas que te afecten: las sugerencias del asesor con IA son solo referenciales.</p>
      </Section>

      <Section title="4. Base legal">
        <p>Tratamos tus datos con tu consentimiento, que entregas al ingresarlos voluntariamente para reservar, unirte a un club, dejar una reseña o crear una cuenta, y en la medida necesaria para prestar el servicio que pediste (Ley N° 19.628). Puedes retirar tu consentimiento cuando quieras escribiéndonos; eso no afecta lo ya realizado y puede impedir que sigamos prestándote el servicio (por ejemplo, mantener una reserva).</p>
      </Section>

      <Section title="5. Con quién los compartimos">
        <p>Solo con la barbería que corresponde y con proveedores que necesitamos para funcionar, que tratan los datos por nuestra cuenta:</p>
        <div className="lg-wrap">
          <table className="lg-table">
            <thead><tr><th>Proveedor</th><th>Para qué</th></tr></thead>
            <tbody>
              <tr><td>Vercel Inc.</td><td>Alojamiento (hosting) de la página y del servidor.</td></tr>
              <tr><td>Supabase</td><td>Base de datos PostgreSQL donde se guarda la información, y la función del asesor de cortes con IA.</td></tr>
              <tr><td>Google (Gmail)</td><td>Envío de correos: confirmaciones, avisos y códigos de verificación.</td></tr>
              <tr><td>Google (Firebase Cloud Messaging)</td><td>Notificaciones push a la app de los barberos.</td></tr>
              <tr><td>Google (Gemini)</td><td>Análisis de la selfie en el asesor de cortes con IA, solo si lo usas.</td></tr>
              <tr><td>Mercado Pago</td><td>Pago de suscripciones de las barberías y de abonos (estos últimos, hacia la cuenta de Mercado Pago de cada barbería).</td></tr>
              <tr><td>CallMeBot</td><td>Aviso de reserva nueva al WhatsApp del dueño, solo si la barbería lo activa.</td></tr>
              <tr><td>Servicio de notificaciones del navegador</td><td>Avisos en el navegador del panel del dueño, solo si los activa.</td></tr>
            </tbody>
          </table>
        </div>
        <p>Algunos de estos proveedores tienen servidores fuera de Chile (por ejemplo, en Estados Unidos), por lo que tus datos pueden almacenarse o procesarse en el extranjero, con medidas de seguridad adecuadas. También entregaremos datos si una autoridad competente lo exige conforme a la ley.</p>
        <p>Cuando hablas con la barbería por WhatsApp, pagas en Mercado Pago o abres Google Maps desde la página, esos servicios tratan tus datos según sus propias políticas.</p>
      </Section>

      <Section title="6. Cuánto tiempo los guardamos">
        <ul>
          <li>Datos de reservas, club y reseñas: mientras la barbería siga en la plataforma, o hasta que pidas su eliminación (o la barbería los elimine). Si una barbería se elimina de la plataforma, se eliminan con ella los datos de sus clientes.</li>
          <li>Cuentas de dueños y barberos: mientras la cuenta exista. Al eliminarla, borramos sus datos, salvo lo que debamos conservar por ley (por ejemplo, registros de pagos con fines contables o tributarios).</li>
          <li>Códigos de verificación: vencen en minutos. Sesiones: 30 días en el panel del dueño y 60 días en el portal del barbero y en el club, o hasta que cierres sesión.</li>
          <li>Fotos del asesor con IA: no se guardan.</li>
        </ul>
      </Section>

      <Section title="7. Cómo los protegemos">
        <p>Conexión cifrada (HTTPS), contraseñas guardadas solo como huellas cifradas, credenciales de Mercado Pago cifradas, comprobantes de transferencia privados, separación de datos entre barberías y límite de intentos en los inicios de sesión. Ningún sistema es infalible: si detectamos un incidente que afecte tus datos, te avisaremos según exija la ley.</p>
      </Section>

      <Section id="derechos" title="8. Tus derechos">
        <p>Puedes pedir, en forma <strong>gratuita</strong>:</p>
        <ul>
          <li><strong>Acceso:</strong> saber qué datos tuyos tenemos, de dónde vienen y para qué se usan.</li>
          <li><strong>Rectificación:</strong> corregir datos erróneos, inexactos o incompletos.</li>
          <li><strong>Cancelación o supresión:</strong> que eliminemos tus datos.</li>
          <li><strong>Bloqueo</strong> temporal de tus datos y <strong>oposición</strong> a un tratamiento determinado.</li>
        </ul>
        <p>Escríbenos a <Mail /> desde el correo que usaste (o indicando tu nombre, teléfono y la barbería), diciendo qué derecho quieres ejercer. Podemos pedirte algún dato adicional para confirmar que eres tú. Responderemos dentro de los plazos legales. Si tu solicitud es sobre los datos que tiene una barbería, también puedes dirigirte a ella; si nos escribes a nosotros, la coordinamos con la barbería.</p>
        <p>Desde el 15 de octubre de 2027, con la Ley N° 21.719, también tendrás derecho a la portabilidad de tus datos y podrás reclamar ante la Agencia de Protección de Datos Personales.</p>
      </Section>

      <Section title="9. Menores de edad">
        <p>{P} no está dirigido a menores de 14 años. Si la reserva es para un niño o niña, debe hacerla su madre, padre o un adulto responsable, con sus propios datos de contacto.</p>
      </Section>

      <Section title="10. Cambios a esta política">
        <p>Si cambiamos esta política publicaremos la nueva versión aquí, con su fecha. Si el cambio es importante, avisaremos también por correo a los dueños de barberías.</p>
      </Section>
    </LegalPage>
  );
}
