"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { fetchAdminState, requestCode, setToken, signIn, type Panel } from "./api";
import AuthForm, { type AuthMode, type AuthSubmit } from "./auth-form";
import Dashboard, { type AdminData } from "./dashboard";

type View = { state: "loading" | "error" } | Panel<AdminData>;

const EXPIRED = "Tu sesión terminó. Ingresa de nuevo para seguir.";

export default function AdminApp({ brand = "", startWith = "login" }: { brand?: string; startWith?: AuthMode }) {
  const [view, setView] = useState<View>({ state: "loading" });
  const [notice, setNotice] = useState("");

  const load = useCallback(
    () =>
      fetchAdminState<AdminData>()
        .then(({ panel, expired }) => {
          setView(panel);
          if (expired) setNotice(EXPIRED);
        })
        .catch(() => setView({ state: "error" })),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  /** One step of signing in, signing up or resetting the password. */
  async function submit(input: AuthSubmit): Promise<{ error?: string; codeSent?: boolean } | null> {
    if (input.mode !== "login" && input.step === "form") {
      const sent = input.mode === "signup"
        ? await requestCode("signupStart", { name: input.name, shopName: input.shopName, email: input.email, password: input.password, confirm: input.confirm })
        : await requestCode("resetStart", { email: input.email });
      return sent.ok ? { codeSent: true } : { error: sent.error };
    }
    const result = input.mode === "login"
      ? await signIn<AdminData>("login", { email: input.email, password: input.password })
      : input.mode === "signup"
        ? await signIn<AdminData>("signupFinish", { name: input.name, shopName: input.shopName, email: input.email, password: input.password, confirm: input.confirm, code: input.code })
        : await signIn<AdminData>("resetFinish", { email: input.email, password: input.password, confirm: input.confirm, code: input.code });
    if (result.ok) {
      setNotice("");
      setView(result.panel);
      return null;
    }
    return { error: result.error };
  }

  if (view.state === "ready") {
    return <Dashboard data={view.data} onReload={load} onExpired={() => { setNotice(EXPIRED); setView({ state: "login" }); }} />;
  }
  if (view.state === "noshop") {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <h1>Tu cuenta no tiene barbería</h1>
          <p>Ingresaste como {view.email}.</p>
          {view.isSuperAdmin && <p><Link href="/super">Ir a la administración de BarberPro</Link></p>}
          <button type="button" className="admin-btn" onClick={() => { setToken(""); setView({ state: "login" }); }}>Salir</button>
        </div>
      </main>
    );
  }
  if (view.state === "login") {
    return <AuthForm initial={startWith} notice={notice} brand={brand} onSubmit={submit} />;
  }

  return (
    <main className="auth-page">
      <div className="auth-card admin-loading" role="status">
        {view.state === "loading" ? (
          <p>Cargando el panel…</p>
        ) : (
          <>
            <p>No pudimos cargar el panel. Revisa tu conexión e inténtalo de nuevo.</p>
            <button type="button" className="admin-btn primary" onClick={() => { setView({ state: "loading" }); void load(); }}>Reintentar</button>
          </>
        )}
      </div>
    </main>
  );
}
