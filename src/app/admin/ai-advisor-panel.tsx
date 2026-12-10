"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { adminCall } from "./api";
import type { PanelProps } from "./dashboard";
import { DEFAULT_AI_ENDPOINT, resolveSiteConfig } from "@/lib/site-config";

/** On/off switch for the AI cut advisor on the public site, and the address of its analysis service. */
export default function AiAdvisorPanel({ siteConfig, run, pending }: PanelProps & { siteConfig: unknown }) {
  const stored = resolveSiteConfig(siteConfig).aiAdvisor;
  const [form, setForm] = useState(stored);
  const unsaved = JSON.stringify(form) !== JSON.stringify(stored);
  return (
    <form className="admin-card" aria-label="Asesor de cortes con IA" onSubmit={(event) => { event.preventDefault(); run(() => adminCall("saveAiAdvisor", { input: form }), form.enabled ? "Asesor de cortes activado en el sitio." : "Asesor de cortes oculto en el sitio."); }}>
      <h2><Sparkles size={18} /> Asesor de cortes con IA</h2>
      <p className="admin-hint">El cliente se saca una selfie (o sube una foto) y recibe 3 cortes sugeridos para su tipo de rostro, cada uno con un botón para reservarlo. La foto se analiza al momento y no se guarda en ninguna parte del sitio.</p>
      <label className="admin-check brand-hint"><input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} /> Mostrar el asesor en el sitio y en el área del club</label>
      <label className="admin-field brand-hint">Dirección del servicio de análisis
        <input type="url" maxLength={300} value={form.endpoint} onChange={(event) => setForm({ ...form, endpoint: event.target.value })} />
      </label>
      <div className="admin-foot">
        <button type="button" className="admin-btn" disabled={form.endpoint === DEFAULT_AI_ENDPOINT} onClick={() => setForm({ ...form, endpoint: DEFAULT_AI_ENDPOINT })}>Usar la dirección original</button>
        <button className="admin-btn primary" disabled={pending || !unsaved}>Guardar</button>
      </div>
    </form>
  );
}
