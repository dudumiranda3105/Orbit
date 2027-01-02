import { useState, type FormEvent } from "react";
import { Button } from "../../ui";
import { requestPasswordRecovery, updateRecoveredPassword, verifyRecoveryCode } from "../../lib/services/supabase";
import { ErrorLine, Field } from "./fields";

export function RecoverPassword({ initialEmail, onBack }: {
  initialEmail: string;
  onBack: (email: string, changed: boolean) => void;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (sent && password !== confirmation) {
      setError("As senhas não coincidem.");
      return;
    }
    setBusy(true);
    try {
      if (!sent) {
        await requestPasswordRecovery(email);
        setSent(true);
      } else {
        const verified = token || await verifyRecoveryCode(email, code);
        setToken(verified);
        await updateRecoveredPassword(verified, password);
        onBack(email.trim(), true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível recuperar a senha.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-panel config" onSubmit={(event) => void submit(event)}>
      <h1>{sent ? "Crie uma nova senha" : "Recuperar senha"}</h1>
      {sent ? (
        <>
          <p className="auth-hint" role="status">Se houver uma conta para {email}, você receberá um código por e-mail.</p>
          {!token && <Field key="code" autoFocus label="Código do e-mail" value={code} required
            inputMode="numeric" autoComplete="one-time-code" onChange={(event) => setCode(event.target.value)} disabled={busy} />}
          <Field label="Nova senha" type="password" autoComplete="new-password" minLength={6}
            value={password} required onChange={(event) => setPassword(event.target.value)} disabled={busy} />
          <Field label="Repita a nova senha" type="password" autoComplete="new-password" minLength={6}
            value={confirmation} required onChange={(event) => setConfirmation(event.target.value)} disabled={busy} />
        </>
      ) : (
        <Field key="email" autoFocus label="E-mail da conta" type="email" autoComplete="email" value={email}
          required onChange={(event) => setEmail(event.target.value)} disabled={busy} />
      )}
      <ErrorLine message={error} />
      <div className="auth-actions">
        <Button type="submit" variant="accent" disabled={busy}>
          {busy ? "Aguarde…" : sent ? "Salvar nova senha" : "Enviar código"}
        </Button>
        {sent && <Button disabled={busy} onClick={() => {
          setCode("");
          setToken("");
          setError("");
          setSent(false);
        }}>Solicitar outro código</Button>}
        <Button disabled={busy} onClick={() => onBack(email, false)}>Voltar ao login</Button>
      </div>
    </form>
  );
}
