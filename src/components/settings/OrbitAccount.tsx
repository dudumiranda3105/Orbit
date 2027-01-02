import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Trash, UserCircle } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { deleteOrbitAccount, getSupabaseConfig, signOut, type AuthSession } from "../../lib/services/supabase";
import { Button } from "../../ui";
import { ConfirmDialog } from "../shared/ConfirmDialog";
import { Row } from "./parts";

export function OrbitAccount({ session }: { session: AuthSession | null }) {
  const navigate = useNavigate();
  const [account, setAccount] = useState<AuthSession["user"] | null>(null);
  const remove = useMutation({
    mutationFn: deleteOrbitAccount,
    onSuccess: () => {
      setAccount(null);
      navigate("/entrar");
    },
    onError: () => setAccount(null),
  });
  const logout = useMutation({ mutationFn: signOut, onSuccess: () => navigate("/entrar") });
  if (!getSupabaseConfig()) return null;

  return (
    <>
      <Row icon={<UserCircle size={26} />} title="Conta Orbit"
        desc={session?.user.email || "Entre para acessar seu perfil online."}
        below={remove.error && <p className="so-err" role="alert">{remove.error.message}</p>}>
        {session ? (
          <>
            <Button size="sm" disabled={logout.isPending || remove.isPending} onClick={() => logout.mutate()}>Sair da conta</Button>
            <Button size="sm" variant="danger" disabled={logout.isPending || remove.isPending} onClick={() => {
              remove.reset();
              setAccount(session.user);
            }}>Excluir conta</Button>
          </>
        ) : (
          <Button size="sm" onClick={() => navigate("/entrar")}>Entrar</Button>
        )}
      </Row>
      {account && (
        <ConfirmDialog title="Excluir a conta Orbit?"
          text={`A conta ${account.email}, o perfil e a foto online serão apagados permanentemente. Sua biblioteca e suas conquistas locais ficam neste PC.`}
          confirmLabel="Excluir conta" icon={<Trash size={28} />} busy={remove.isPending}
          onClose={() => setAccount(null)} onConfirm={() => remove.mutate(account.id)} />
      )}
    </>
  );
}
