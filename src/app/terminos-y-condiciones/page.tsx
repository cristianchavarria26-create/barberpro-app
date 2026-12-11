import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, Mail, Section } from "@/app/components/legal";
import { LEGAL } from "@/lib/legal";
import { PLANS, TRIAL_DAYS, formatCLP } from "@/lib/plans";
import { RENEWAL_GRACE_MS } from "@/lib/billing-rules";
import "../landing.css";
import "../legal.css";

export const metadata: Metadata = {
  title: { absolute: `Términos y condiciones | ${LEGAL.productName}` },
  description: `Condiciones de uso de ${LEGAL.productName} para clientes que reservan y para barberías suscritas: planes, cobros, cancelación y responsabilidades.`,
  alternates: { canonical: "/terminos-y-condiciones" },
};

const GRACE_DAYS = Math.round(RENEWAL_GRACE_MS / 86_400_000);

export default function TermsPage() {
  const P = LEGAL.productName;
  return (
    <LegalPage
      title="Términos y condiciones"
      intro={
        <p>Estos términos regulan el uso de {P}: por los <strong>clientes</strong> que reservan en la página de una barbería y por las <strong>barberías</strong> (sus dueños y barberos) que usan la plataforma. Al reservar, unirte a un club, crear una barbería o suscribirte, los aceptas. Léelos junto con la <Link href="/politica-de-privacidad">Política de privacidad</Link>, la <Link href="/politica-de-cookies">Política de cookies</Link> y la <Link href="/devoluciones">Política de devoluciones</Link>.</p>
      }
    >
      <Section title="1. Quiénes somos">
        <p>{P} es operado por <strong>{LEGAL.ownerName}</strong>, con domicilio en {LEGAL.city}. Contacto: <Mail />.</p>
      </Section>

      <Section title="2. Qué es (y qué no es) BarberPro">
        <p>{P} es una <strong>plataforma de software</strong>: entrega a cada barbería una página de reservas, un panel de administración, una app para sus barberos, club de clientes, avisos y la posibilidad de cobrar abonos.</p>
        <p>{P} <strong>no presta servicios de barbería</strong> y no es parte del acuerdo entre el cliente y la barbería. Cada barbería es la única responsable de sus servicios, su atención, sus precios, sus horarios, su abono, sus políticas de cancelación y de lo que publica en su página.</p>
      </Section>

      <Section title="3. Para clientes que reservan">
        <ul>
          <li>Reservar es gratis para el cliente. Debes entregar datos reales (nombre y teléfono; el correo es opcional) para que la barbería pueda atenderte y contactarte.</li>
          <li>Los servicios, precios, duración, barberos disponibles y condiciones de la reserva los define cada barbería. El servicio se paga directamente a la barbería.</li>
          <li><strong>Abono:</strong> algunas barberías piden un abono para confirmar la hora. Se paga <strong>a la barbería</strong>: con Mercado Pago, en la cuenta de Mercado Pago de la propia barbería, o por transferencia a la cuenta que indique la barbería o su barbero. {P} no recibe ese dinero. Si corresponde devolverlo, lo decide y lo hace la barbería según su política (ver <Link href="/devoluciones">Devoluciones</Link>).</li>
          <li>Para cambiar o cancelar una hora, contacta a la barbería (su teléfono y WhatsApp aparecen en su página).</li>
          <li>El club de clientes, sus premios y requisitos los define cada barbería.</li>
          <li>Las reseñas deben ser respetuosas y sobre tu experiencia real. La barbería decide cuáles publica.</li>
          <li>Las sugerencias del asesor de cortes con IA son referenciales y pueden no ser exactas.</li>
        </ul>
      </Section>

      <Section id="suscripcion" title="4. Para barberías: cuenta, prueba y planes">
        <h3>Cuenta</h3>
        <p>Para crear una barbería necesitas un correo válido y una contraseña. Eres responsable de mantener tu contraseña en reserva y de las cuentas de los barberos que agregues a tu equipo. Debes ser mayor de edad y tener facultades para contratar en nombre de la barbería.</p>
        <h3>Prueba gratis</h3>
        <p>Al crear tu barbería tienes <strong>{TRIAL_DAYS} días de prueba gratis</strong>, sin ingresar tarjeta. Si al terminar la prueba no tienes un plan pagado, tu barbería queda <strong>suspendida</strong>: tu página muestra “no disponible” y no recibe reservas. Tus datos se conservan y la barbería se reactiva en cuanto pagues un plan. No hay cobro automático al terminar la prueba si no elegiste un plan.</p>
        <h3>Planes y precios</h3>
        <p>Los planes vigentes son los que se muestran en el panel, en pesos chilenos (CLP), impuestos incluidos:</p>
        <div className="lg-wrap">
          <table className="lg-table">
            <thead><tr><th>Plan</th><th>Precio</th><th>Se cobra</th></tr></thead>
            <tbody>
              {PLANS.map((plan) => (
                <tr key={plan.id}><td>{plan.label}</td><td>{formatCLP(plan.price)}</td><td>{plan.every}{plan.months > 1 ? ` (equivale a ${formatCLP(Math.round(plan.price / plan.months))} al mes)` : ""}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3>Cómo se cobra</h3>
        <ul>
          <li>El pago es con tarjeta mediante <strong>Mercado Pago Suscripciones</strong>: se cobra al inicio de cada período (cada mes en el plan Mensual, cada 6 meses en el Semestral, cada 12 meses en el Anual) y se <strong>renueva automáticamente</strong> hasta que canceles. {P} no ve ni guarda los datos de tu tarjeta.</li>
          <li>Si pagas durante la prueba gratis, tu período pagado empieza cuando termina la prueba: no pierdes días de prueba.</li>
          <li>Si un cobro de renovación es rechazado, Mercado Pago lo reintenta y tu barbería sigue activa hasta {GRACE_DAYS} días después del fin del período pagado. Si no se logra cobrar, la barbería queda suspendida hasta que pagues.</li>
          <li>Para cambiar de plan, cancela la suscripción actual y elige el nuevo desde el panel.</li>
          <li>El precio de una suscripción vigente no cambia sin tu aceptación expresa. Si cambiamos los precios de los planes, los nuevos valores se aplicarán a las nuevas contrataciones o cuando aceptes el cambio.</li>
          <li>Mientras los pagos con tarjeta no estén disponibles, o por acuerdo directo, el plan también puede pagarse por transferencia; en ese caso lo activamos manualmente.</li>
        </ul>
        <h3>Cómo cancelar</h3>
        <p>Puedes cancelar cuando quieras desde tu panel: <strong>/admin › Plan y pago › Cancelar suscripción</strong>, o escribiendo a <Mail />. Al cancelar no se hacen más cobros y tu barbería <strong>sigue activa hasta el fin del período ya pagado</strong>; después queda suspendida. Cancelar no genera multas. Lo que corresponde devolver (incluido tu derecho a retracto) está en la <Link href="/devoluciones">Política de devoluciones</Link>.</p>
      </Section>

      <Section title="5. Responsabilidades de cada barbería">
        <ul>
          <li>Publicar información verdadera y actualizada: servicios, precios, horarios, dirección, contacto y condiciones del abono.</li>
          <li>Prestar sus servicios y cumplir con sus clientes la Ley N° 19.496 sobre Protección de los Derechos de los Consumidores y demás normas aplicables.</li>
          <li><strong>El abono es de la barbería</strong>: se cobra con su propia cuenta de Mercado Pago (o en su cuenta bancaria), bajo los términos y comisiones de Mercado Pago. La barbería decide su política de devolución de abonos, la informa a sus clientes y hace las devoluciones. {P} no cobra comisión por los abonos.</li>
          <li>Usar los datos de sus clientes solo para atenderlos y gestionar su relación con ellos, y atender sus solicitudes sobre esos datos.</li>
          <li>Tener los derechos sobre las fotos, logos y textos que sube.</li>
          <li>No usar la plataforma para fines ilícitos, para enviar spam ni para intentar acceder a datos de otras barberías.</li>
        </ul>
      </Section>

      <Section title="6. Nuestras responsabilidades">
        <ul>
          <li>Mantener la plataforma funcionando con un nivel de cuidado razonable, proteger los datos según la <Link href="/politica-de-privacidad">Política de privacidad</Link> y mantener separadas las barberías entre sí.</li>
          <li>{P} depende de proveedores externos (hosting, base de datos, correo, notificaciones, Mercado Pago). Puede haber interrupciones o mantenciones; procuraremos que sean breves y avisar las programadas.</li>
          <li>{P} no responde por los servicios que prestan las barberías, por sus precios ni por los acuerdos entre barberías y clientes, ni por los servicios de Mercado Pago u otros terceros. Respondemos por nuestros propios incumplimientos conforme a la ley.</li>
        </ul>
      </Section>

      <Section title="7. Propiedad intelectual y contenido">
        <p>El software, el diseño y la marca de la plataforma pertenecen a su responsable. El contenido que sube cada barbería (fotos, logo, textos) sigue siendo suyo; nos autoriza a almacenarlo y mostrarlo en su página mientras use {P}.</p>
      </Section>

      <Section title="8. Suspensión y término">
        <p>Podemos suspender una barbería por falta de pago (según la sección 4) o por un uso que infrinja estos términos o la ley, avisando a su dueño. La barbería puede dejar de usar {P} cuando quiera, cancelando su suscripción. Si quieres que eliminemos tu barbería y sus datos, escríbenos.</p>
      </Section>

      <Section title="9. Cambios a estos términos">
        <p>Podemos actualizar estos términos; publicaremos la nueva versión aquí, con su fecha. Si un cambio afecta a las barberías suscritas, les avisaremos por correo antes de que se aplique.</p>
      </Section>

      <Section title="10. Ley aplicable y tribunales">
        <p>Estos términos se rigen por las <strong>leyes de la República de Chile</strong>. Cualquier controversia se someterá a los <strong>tribunales de justicia de {LEGAL.courts}</strong>, Región del Biobío, sin perjuicio del derecho de los consumidores a reclamar ante el Juzgado de Policía Local de su domicilio o ante el SERNAC, conforme a la Ley N° 19.496.</p>
      </Section>
    </LegalPage>
  );
}
