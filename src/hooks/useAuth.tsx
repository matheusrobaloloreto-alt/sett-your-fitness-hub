import { useState, useEffect, createContext, useContext, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { User, Session } from "@supabase/supabase-js";

import { operationalRole, type AppRole, type StaffRole } from "@/lib/staffRole";

const ROLE_PRIORITY: StaffRole[] = ["master", "admin", "coordinator", "trainer", "secretary", "student"];

function resolvePrimaryRole(roles: unknown[]): StaffRole | null {
  const roleSet = new Set(roles.filter((value): value is StaffRole => (
    typeof value === "string" && ROLE_PRIORITY.includes(value as StaffRole)
  )));

  return ROLE_PRIORITY.find((candidate) => roleSet.has(candidate)) ?? null;
}

interface AuthContextType {
  user: User | null;
  session: Session | null;
  role: AppRole;
  /** Papel real; difere de `role` só para a secretária (role = "trainer"). */
  actualRole?: StaffRole | null;
  companyId: string | null;
  loading: boolean;
  accessLookupFailed?: boolean;
  retryAccessLookup?: () => void;
  passwordRecovery: boolean;
  completePasswordRecovery: () => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  role: null,
  companyId: null,
  loading: true,
  passwordRecovery: false,
  completePasswordRecovery: () => {},
  signOut: async () => {},
});

// Esperas entre novas tentativas de descobrir o papel/empresa do usuário.
const ACCESS_LOOKUP_RETRY_DELAYS_MS = [700, 2000];

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [actualRole, setActualRole] = useState<StaffRole | null>(null);
  const role = operationalRole(actualRole);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [accessLookupFailed, setAccessLookupFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [passwordRecovery, setPasswordRecovery] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("type") === "recovery");
  const activeUserId = useRef<string | null>(null);
  const roleFetchedFor = useRef<string | null>(null);
  const roleFetchInFlight = useRef<{ userId: string; promise: Promise<void> } | null>(null);

  const fetchRoleAndCompany = async (userId: string) => {
    if (roleFetchedFor.current === userId) {
      setLoading(false);
      return;
    }
    if (roleFetchInFlight.current?.userId === userId) {
      await roleFetchInFlight.current.promise;
      return;
    }

    const lookupOnce = async () => {
      const [roleRes, companyRes] = await Promise.all([
        supabase.rpc("get_user_role", { _user_id: userId }),
        supabase.from("company_members").select("company_id").eq("user_id", userId).limit(1),
      ]);

      let lookupFailed = false;
      let resolvedRole = (roleRes.data as StaffRole) || null;

      if (roleRes.error || !resolvedRole) {
        if (roleRes.error) {
          console.warn("Failed to resolve role via RPC, falling back to user_roles:", roleRes.error.message);
        }

        const fallbackRes = await supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", userId);

        if (fallbackRes.error) {
          lookupFailed = true;
          resolvedRole = null;
          console.error("Failed to resolve role from user_roles:", fallbackRes.error.message);
        } else {
          resolvedRole = resolvePrimaryRole((fallbackRes.data || []).map((row) => row.role));
        }
      }

      if (companyRes.error) {
        // Sem empresa o painel quebra em silêncio: trata como falha para tentar de novo.
        lookupFailed = true;
        console.warn("Failed to resolve company membership:", companyRes.error.message);
      }
      return { resolvedRole, companyId: companyRes.data?.[0]?.company_id || null, lookupFailed };
    };

    const request = (async () => {
      // Celular voltando do segundo plano costuma perder a 1a requisição (rede ainda acordando).
      // Tenta de novo sozinho antes de mostrar a tela de erro.
      for (let attempt = 0; attempt <= ACCESS_LOOKUP_RETRY_DELAYS_MS.length; attempt += 1) {
        if (attempt > 0) {
          await new Promise((resolve) => setTimeout(resolve, ACCESS_LOOKUP_RETRY_DELAYS_MS[attempt - 1]));
        }
        if (activeUserId.current !== userId) return;
        let result: Awaited<ReturnType<typeof lookupOnce>> | null = null;
        try {
          result = await lookupOnce();
        } catch (err) {
          console.error("Failed to fetch role/company:", err);
        }
        if (activeUserId.current !== userId) return;
        if (result && !result.lookupFailed) {
          setActualRole(result.resolvedRole);
          setCompanyId(result.companyId);
          setAccessLookupFailed(false);
          roleFetchedFor.current = userId;
          break;
        }
        if (attempt === ACCESS_LOOKUP_RETRY_DELAYS_MS.length) {
          setActualRole(result?.resolvedRole ?? null);
          setCompanyId(result?.companyId ?? null);
          setAccessLookupFailed(true);
        }
      }
      if (activeUserId.current === userId) setLoading(false);
    })();

    roleFetchInFlight.current = { userId, promise: request };
    try {
      await request;
    } finally {
      if (roleFetchInFlight.current?.promise === request) roleFetchInFlight.current = null;
    }
  };

  useEffect(() => {
    let authEventRevision = 0;
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (_event, session) => {
        if (_event === "PASSWORD_RECOVERY") setPasswordRecovery(true);
        if (_event === "SIGNED_OUT") setPasswordRecovery(false);
        authEventRevision += 1;
        const nextUserId = session?.user.id ?? null;
        activeUserId.current = nextUserId;
        if (nextUserId && roleFetchedFor.current !== nextUserId) {
          setAccessLookupFailed(false);
          setActualRole(null);
          setCompanyId(null);
          setLoading(true);
          roleFetchedFor.current = null;
        }
        setSession(session);
        setUser(session?.user ?? null);
        if (session?.user) {
          setTimeout(() => fetchRoleAndCompany(session.user.id), 0);
        } else {
          setActualRole(null);
          setCompanyId(null);
          roleFetchedFor.current = null;
          setLoading(false);
        }
      }
    );

    const bootstrapRevision = authEventRevision;
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (authEventRevision !== bootstrapRevision) return;
      activeUserId.current = session?.user.id ?? null;
      setSession(session);
      setUser(session?.user ?? null);
      if (session?.user) {
        fetchRoleAndCompany(session.user.id);
      } else {
        setLoading(false);
      }
    });

    return () => {
      authEventRevision += 1;
      subscription.unsubscribe();
    };
  }, []);

  // Se a verificação falhou (sem internet), tenta de novo quando a rede volta ou o app volta à tela.
  useEffect(() => {
    if (!accessLookupFailed) return;
    const retry = () => {
      if (document.visibilityState !== "visible" || !activeUserId.current) return;
      setLoading(true);
      void fetchRoleAndCompany(activeUserId.current);
    };
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", retry);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", retry);
    };
  }, [accessLookupFailed]);

  const signOut = async () => {
    activeUserId.current = null;
    await supabase.auth.signOut();
    setUser(null);
    setSession(null);
    setActualRole(null);
    setCompanyId(null);
    roleFetchedFor.current = null;
    roleFetchInFlight.current = null;
  };

  const retryAccessLookup = () => {
    if (!activeUserId.current) return;
    setLoading(true);
    void fetchRoleAndCompany(activeUserId.current);
  };

  return (
    <AuthContext.Provider value={{ user, session, role, actualRole, companyId, loading, accessLookupFailed, retryAccessLookup, signOut, passwordRecovery, completePasswordRecovery: () => setPasswordRecovery(false) }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
