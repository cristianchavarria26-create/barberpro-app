"use client";

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, Lock, Scissors } from "lucide-react";
import { LegalNotice } from "@/app/components/legal";

export type AuthMode = "login" | "signup" | "forgot";
export type AuthSubmit = { mode: AuthMode; step: "form" | "code"; name: string; shopName: string; email: string; password: string; confirm: string; code: string };
type Props = { initial: AuthMode; notice: string; brand?: string; onSubmit: (input: AuthSubmit) => Promise<{ error?: string; codeSent?: boolean } | null> };

/** Ingresar, Crear tu barbería (with an email code) and Olvidé mi contraseña for shop owners. */
export default function AuthForm({ initial, notice, brand, onSubmit }: Props) {
  const [mode, setMode] = useState<AuthMode>(initial);
  const [step, setStep] = useState<"form" | "code">("form");
  const [name, setName] = useState("");
  const [shopName, setShopName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [pending, startTransition] = useTransition();
  const creating = mode !== "login";

  const switchTo = (next: AuthMode) => { setMode(next); setStep("form"); setCode(""); setError(""); setInfo(""); setPassword(""); setConfirm(""); };

  function send(nextStep: "form" | "code") {
    startTransition(async () => {
      const answer = await onSubmit({ mode, step: nextStep, name, shopName, email, password, confirm, code });
      if (!answer) return;
      if (answer.error) { setError(answer.error); return; }
      if (answer.codeSent) {
        setStep("code");
        setInfo(mode === "signup" ? `Te enviamos un código de 6 números a ${email.trim()}. Revisa también spam.` : `Si ${email.trim()} tiene una cuenta, le llegó un código de 6 números. Revisa también spam.`);
      }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (creating && step === "form") {
      if (password.length < 8) { setError("La contraseña debe tener al menos 8 caracteres."); return; }
      if (password !== confirm) { setError("Las contraseñas no coinciden."); return; }
    }
    send(step);
  }

  const title = mode === "signup" ? "Crea tu barbería" : mode === "forgot" ? "Nueva contraseña" : "Ingresa a tu panel";
  return (
    <main className="auth-page">
      {brand && <p className="auth-brand"><Scissors size={16} aria-hidden="true" /> {brand}</p>}
      <div className="auth-card">
        <span className="auth-icon"><Lock size={19} /></span>
        <h1>{title}</h1>
        <p>
          {mode === "signup"
            ? "Tu página de reservas queda lista en minutos. Después agregas servicios, fotos y a tu equipo."
            : mode === "forgot"
              ? "Escribe tu correo y elige una contraseña nueva. Te enviaremos un código para confirmar que eres tú."
              : "Ingresa con tu correo y contraseña para gestionar tu barbería."}
        </p>
        {notice && !error && <p className="admin-warning" role="status">{notice}</p>}
        {step === "form" ? (
          <form onSubmit={submit}>
            {mode === "signup" && (
              <>
                <label className="admin-field">Tu nombre
                  <input required minLength={2} maxLength={100} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} />
                </label>
                <label className="admin-field">Nombre de tu barbería
                  <input required minLength={3} maxLength={80} value={shopName} onChange={(event) => setShopName(event.target.value)} placeholder="Ej: Barbería Don Pepe" />
                </label>
              </>
            )}
            <label className="admin-field">Correo
              <input type="email" required maxLength={160} autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} />
            </label>
            <label className="admin-field">{mode === "login" ? "Contraseña" : mode === "signup" ? "Crea una contraseña (mínimo 8)" : "Nueva contraseña (mínimo 8)"}
              <input type="password" required minLength={creating ? 8 : 1} maxLength={200} autoComplete={creating ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            {creating && (
              <label className="admin-field">Repite la contraseña
                <input type="password" required minLength={8} maxLength={200} autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
              </label>
            )}
            {error && <p className="form-error" role="alert">{error}</p>}
            {mode === "signup" && <LegalNotice action="Al crear tu barbería" className="admin-legal" refunds />}
            <button className="admin-btn primary auth-submit" disabled={pending}>
              {pending ? "Un momento..." : mode === "login" ? "Entrar" : "Enviarme el código"}
            </button>
          </form>
        ) : (
          <form onSubmit={submit}>
            {info && <p className="admin-warning" role="status">{info}</p>}
            <label className="admin-field">Código de 6 números
              <input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} />
            </label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="admin-btn primary auth-submit" disabled={pending || code.length !== 6}>
              {pending ? "Revisando..." : mode === "signup" ? "Crear mi barbería" : "Guardar contraseña y entrar"}
            </button>
            <button type="button" className="admin-btn" disabled={pending} onClick={() => { setStep("form"); setCode(""); setError(""); }}>Volver</button>
            <button type="button" className="admin-btn" disabled={pending} onClick={() => { setError(""); send("form"); }}>Reenviar código</button>
          </form>
        )}
        <div className="auth-switch">
          {mode !== "login" && <button type="button" className="auth-link" onClick={() => switchTo("login")}>Ya tengo cuenta: ingresar</button>}
          {mode === "login" && <button type="button" className="auth-link" onClick={() => switchTo("signup")}>¿No tienes cuenta? Crea tu barbería</button>}
          {mode === "login" && <button type="button" className="auth-link" onClick={() => switchTo("forgot")}>Olvidé mi contraseña</button>}
        </div>
        <Link href="/" className="auth-back"><ArrowLeft size={14} /> VOLVER A BARBERPRO</Link>
      </div>
    </main>
  );
}
