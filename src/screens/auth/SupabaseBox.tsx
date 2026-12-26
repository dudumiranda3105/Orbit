import type { KeyboardEvent } from "react";
import { Button, Cloud } from "../../ui";
import { Field } from "./fields";

export function SupabaseBox({ open, configured, url, anonKey, onToggle, onUrl, onKey, onSave }: {
  open: boolean;
  configured: boolean;
  url: string;
  anonKey: string;
  onToggle: () => void;
  onUrl: (url: string) => void;
  onKey: (key: string) => void;
  onSave: () => void;
}) {
  // a caixa fica dentro do passo: Enter aqui salva a configuração, não avança
  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    onSave();
  }
  return (
    <div className="auth-supabase">
      <button type="button" className="auth-link" aria-expanded={open} onClick={onToggle}>
        <Cloud size={17} />
        {configured ? "Projeto Supabase conectado (alterar)" : "Configurar projeto Supabase"}
      </button>
      {open && (
        <>
          <Field label="URL do projeto Supabase" placeholder="https://seu-projeto.supabase.co" value={url} onChange={(e) => onUrl(e.target.value)} onKeyDown={onKeyDown} />
          <Field label="Chave pública (publishable/anon)" type="password" placeholder="sb_publishable_..." value={anonKey} onChange={(e) => onKey(e.target.value)} onKeyDown={onKeyDown} />
          <Button size="sm" onClick={onSave}>Salvar configuração Supabase</Button>
        </>
      )}
    </div>
  );
}
