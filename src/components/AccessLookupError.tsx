import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";

export function AccessLookupError() {
  const { retryAccessLookup, signOut } = useAuth();
  return (
    <main className="min-h-screen grid place-content-center gap-4 px-6 text-center">
      <h2 className="text-xl font-semibold">Não foi possível verificar seu acesso</h2>
      <p className="max-w-sm text-sm text-muted-foreground">
        Geralmente é a conexão com a internet. Confira o Wi-Fi ou os dados móveis e toque em "Tentar novamente".
        Assim que a internet voltar, o app tenta sozinho.
      </p>
      <Button type="button" onClick={retryAccessLookup}>Tentar novamente</Button>
      <Button type="button" variant="ghost" onClick={() => void signOut()}>Sair</Button>
    </main>
  );
}
