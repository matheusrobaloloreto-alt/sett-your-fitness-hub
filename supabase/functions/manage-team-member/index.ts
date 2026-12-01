import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requireCompanyFeature } from "../_shared/company-feature-entitlements.ts";
import { HttpError } from "../_shared/tenant-auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Verify caller identity using getClaims
    const anonClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: userData, error: userError } = await anonClient.auth.getUser();
    if (userError || !userData?.user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const callerId = userData.user.id;

    // Check caller has admin or master role
    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: callerRoles } = await adminClient
      .from("user_roles")
      .select("role")
      .eq("user_id", callerId);

    const roles = callerRoles?.map((r: any) => r.role) || [];
    if (!roles.includes("admin") && !roles.includes("master")) {
      return new Response(JSON.stringify({ error: "Forbidden: admin or master role required" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const { action } = body;

    const isMaster = roles.includes("master");

    // Resolve caller's company once. Admins are ALWAYS scoped to their own company —
    // body.company_id is ignored for admins. Only master may target another company.
    const { data: callerCompany } = await adminClient
      .from("company_members")
      .select("company_id")
      .eq("user_id", callerId)
      .limit(1)
      .maybeSingle();

    const callerCompanyId: string | null = callerCompany?.company_id ?? null;

    const resolveTargetCompanyId = (requestCompanyId?: string | null): string | null => {
      if (isMaster) return requestCompanyId ?? callerCompanyId ?? null;
      // admin (or any non-master): always their own company, never trust body
      return callerCompanyId;
    };

    // Gate before auth-admin calls: a DB membership guard after user creation is too late.
    // Master account maintenance without company context keeps its existing contract.
    const featureCompanyId = resolveTargetCompanyId(body.company_id);
    if (!isMaster || action === "create" || action === "list-members" || body.company_id) {
      await requireCompanyFeature(adminClient, featureCompanyId || "", "hasTeam");
    }

    const requireCredentialUpdateAccess = async (targetUserId: string) => {
      if (isMaster) return;
      const forbidden = "Forbidden: target user is not in your company";
      if (!callerCompanyId) throw new HttpError(403, forbidden);

      const { data: membership, error: membershipError } = await adminClient
        .from("company_members")
        .select("company_id")
        .eq("user_id", targetUserId)
        .eq("company_id", callerCompanyId)
        .maybeSingle();
      if (membershipError) throw new HttpError(503, "Não foi possível validar o vínculo do usuário.");
      if (!membership) throw new HttpError(403, forbidden);

      const { data: targetIsMaster, error: targetRoleError } = await adminClient.rpc("has_role", {
        _user_id: targetUserId,
        _role: "master",
      });
      if (targetRoleError || typeof targetIsMaster !== "boolean") {
        throw new HttpError(503, "Não foi possível validar as permissões da conta.");
      }
      if (targetIsMaster) {
        throw new HttpError(403, "Somente uma conta master pode alterar as credenciais de outra conta master.");
      }
    };

    if (action === "list-members") {
      const { company_id: requestCompanyId } = body;
      const targetCompanyId = resolveTargetCompanyId(requestCompanyId);

      if (!targetCompanyId) {
        return new Response(JSON.stringify({ error: "Não foi possível determinar a empresa de destino" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: companyMembers, error: membersError } = await adminClient
        .from("company_members")
        .select("user_id")
        .eq("company_id", targetCompanyId);

      if (membersError) {
        return new Response(JSON.stringify({ error: membersError.message }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const companyUserIds = [...new Set((companyMembers ?? []).map((member: any) => member.user_id).filter(Boolean))];
      if (companyUserIds.length === 0) {
        return new Response(JSON.stringify({ members: [], available_users: [] }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const [{ data: memberRoles, error: rolesError }, { data: profiles, error: profilesError }] = await Promise.all([
        adminClient
          .from("user_roles")
          .select("user_id, role")
          .in("user_id", companyUserIds),
        adminClient
          .from("profiles")
          .select("user_id, full_name")
          .in("user_id", companyUserIds),
      ]);

      if (rolesError || profilesError) {
        return new Response(JSON.stringify({ error: rolesError?.message || profilesError?.message }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const profileMap = new Map((profiles ?? []).map((profile: any) => [profile.user_id, profile.full_name]));
      const rolesByUser = new Map<string, string[]>();
      for (const roleRow of memberRoles ?? []) {
        if (!rolesByUser.has(roleRow.user_id)) rolesByUser.set(roleRow.user_id, []);
        rolesByUser.get(roleRow.user_id)!.push(roleRow.role);
      }

      const teamMembers = [];
      for (const uid of companyUserIds) {
        const userRoles = rolesByUser.get(uid) ?? [];
        const visibleRoles = userRoles.filter((roleName) => roleName !== "student" && roleName !== "master");
        if (visibleRoles.length === 0) continue;

        const { data: accountData, error: accountError } = await adminClient.auth.admin.getUserById(uid);
        const authUser = accountError ? null : accountData?.user ?? null;

        teamMembers.push({
          user_id: uid,
          full_name: profileMap.get(uid) || "Sem nome",
          email: authUser?.email ?? null,
          auth_exists: !!authUser,
          email_confirmed: !!authUser?.email_confirmed_at,
          banned: !!authUser?.banned_until && new Date(authUser.banned_until).getTime() > Date.now(),
          last_sign_in_at: authUser?.last_sign_in_at ?? null,
          roles: visibleRoles,
        });
      }

      const availableUsers = companyUserIds.map((uid) => ({
        user_id: uid,
        full_name: profileMap.get(uid) || null,
      }));

      return new Response(JSON.stringify({
        members: teamMembers.sort((a, b) => String(a.full_name).localeCompare(String(b.full_name), "pt-BR")),
        available_users: availableUsers.sort((a, b) => String(a.full_name || "").localeCompare(String(b.full_name || ""), "pt-BR")),
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "create") {
      const { full_name, email, password, role } = body;
      const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

      if (!full_name || !normalizedEmail || !password || !role) {
        throw new HttpError(400, "Missing required fields");
      }

      const validRoles = ["admin", "coordinator", "trainer"];
      if (!validRoles.includes(role)) {
        throw new HttpError(400, "Invalid role");
      }

      // The feature check above already used this same tenant.
      if (!featureCompanyId) {
        throw new HttpError(400, "Não foi possível determinar a empresa de destino");
      }

      const pendingMessage = "Não foi possível confirmar o cadastro. Confira a equipe e, se o membro não aparecer, solicite a revisão da conta.";
      // Auth enforces email uniqueness, including simultaneous requests.
      // An existing account must never be modified as part of creation.
      const { data: newUser, error: createError } = await adminClient.auth.admin.createUser({
        email: normalizedEmail,
        password,
        email_confirm: true,
        user_metadata: { full_name },
      });
      if (createError) {
        if (
          createError.code === "email_exists" || createError.code === "user_already_exists" ||
          /already (?:been )?registered/i.test(createError.message)
        ) {
          throw new HttpError(409, "Este e-mail já está em uso. Use outro e-mail para criar um membro.");
        }
        if (!createError.status || createError.status >= 500) {
          throw new HttpError(503, pendingMessage);
        }
        throw new HttpError(400, createError.message);
      }
      const userId = newUser?.user?.id;
      if (!userId || newUser.user.email?.toLowerCase() !== normalizedEmail) {
        throw new HttpError(503, pendingMessage);
      }

      // Attach only a fresh account and never overwrite a membership.
      const { error: memberError } = await adminClient.from("company_members").insert({
        user_id: userId,
        company_id: featureCompanyId,
      });
      if (memberError) {
        console.error("team member membership could not be confirmed", userId, memberError.code);
        throw new HttpError(503, pendingMessage);
      }

      const { error: roleError } = await adminClient.from("user_roles").upsert(
        { user_id: userId, role },
        { onConflict: "user_id,role", ignoreDuplicates: true },
      );
      if (roleError) {
        // A lost response can follow a successful write. Preserve the account for review.
        console.error("team member role could not be confirmed", userId, roleError.code);
        throw new HttpError(503, pendingMessage);
      }

      return new Response(JSON.stringify({ success: true, user_id: userId }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "update-password" || action === "update-email") {
      const { user_id, new_password, email } = body;
      const changingPassword = action === "update-password";
      const value = changingPassword ? new_password : email;
      if (typeof user_id !== "string" || !user_id || typeof value !== "string" || !value) {
        throw new HttpError(400, "Missing required fields");
      }
      if (changingPassword && value.length < 6) {
        throw new HttpError(400, "Password must be at least 6 characters");
      }

      const targetUserId = user_id.toLowerCase();
      await requireCredentialUpdateAccess(targetUserId);
      const { data: guardReady, error: guardError } = await adminClient.rpc("service_team_credential_guard_ready");
      if (guardError || guardReady !== true) {
        throw new HttpError(503, "Não foi possível validar a proteção da conta.");
      }
      const { data, error } = await adminClient.auth.admin.updateUserById(
        targetUserId,
        {
          ...(changingPassword ? { password: value } : { email: value }),
          app_metadata: { sett_team_credential_actor: callerId },
        },
      );
      if (error) await requireCredentialUpdateAccess(targetUserId);
      if (error?.status === 404 && error.code === "user_not_found") {
        return new Response(JSON.stringify({
          error: "Este registro é histórico e ainda não possui uma conta de acesso neste ambiente.",
          code: "AUTH_ACCOUNT_MISSING",
        }), {
          status: 409,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (error?.status && error.status < 500) throw new HttpError(400, error.message);
      if (error || data?.user?.id !== targetUserId) {
        throw new HttpError(503, "Não foi possível confirmar a alteração das credenciais.");
      }

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "list-emails") {
      const { user_ids } = body;
      if (!user_ids || !Array.isArray(user_ids) || user_ids.length === 0) {
        return new Response(JSON.stringify({ error: "Missing user_ids array" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Restrict admins to user_ids inside their own company. Master sees all.
      let allowedUids = user_ids.slice(0, 100) as string[];
      if (!isMaster) {
        if (!callerCompanyId) {
          return new Response(JSON.stringify({ emails: [] }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const { data: members } = await adminClient
          .from("company_members")
          .select("user_id")
          .eq("company_id", callerCompanyId)
          .in("user_id", allowedUids);
        const allowed = new Set((members ?? []).map((m: any) => m.user_id));
        allowedUids = allowedUids.filter((u) => allowed.has(u));
      }

      const results: { user_id: string; email: string }[] = [];
      const accounts: Array<{
        user_id: string;
        auth_exists: boolean;
        email: string | null;
        email_confirmed: boolean;
        banned: boolean;
        last_sign_in_at: string | null;
      }> = [];
      for (const uid of allowedUids) {
        const { data: userData, error: userError } = await adminClient.auth.admin.getUserById(uid);
        const authUser = !userError ? userData?.user : null;
        if (authUser?.email) {
          results.push({ user_id: uid, email: authUser.email });
        }
        accounts.push({
          user_id: uid,
          auth_exists: !!authUser,
          email: authUser?.email ?? null,
          email_confirmed: !!authUser?.email_confirmed_at,
          banned: !!authUser?.banned_until && new Date(authUser.banned_until).getTime() > Date.now(),
          last_sign_in_at: authUser?.last_sign_in_at ?? null,
        });
      }

      return new Response(JSON.stringify({
        emails: results,
        accounts,
        missing_user_ids: accounts.filter((account) => !account.auth_exists).map((account) => account.user_id),
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Invalid action" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro interno";
    return new Response(JSON.stringify({ error: message }), {
      status: err instanceof HttpError ? err.status : 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
