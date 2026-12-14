import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseConfig } from "./supabase/config";
import { classifyInviteError, databaseOperation, deliver, providerFailure, type Step } from "./invitations";

export const invitationHost = "https://yxpuuraezuhsnddlluvt.supabase.co";

export function deliveryConfig() {
  const { url } = supabaseConfig();
  const secret = process.env.SUPABASE_SECRET_KEY;
  const resend = process.env.RESEND_API_KEY;
  const from = process.env.INVITATION_FROM;
  if (url !== invitationHost || !secret?.startsWith("sb_secret_") ||
      !resend?.startsWith("re_") || !from || !/^[^\s@,<>]+@[^\s@,<>]+$/.test(from)) return null;
  return { url, secret, resend, from };
}

export async function dispatch(config: NonNullable<ReturnType<typeof deliveryConfig>>,
  user: SupabaseClient, actor: string, league: string, attempt: string, origin: string) {
  const admin = createClient(config.url, config.secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, {
      ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
    }) },
  });
  const id = crypto.randomUUID();
  return deliver({
    async transition(step: Step, body?: string) {
      if (step === "start" || step === "notify") {
        const verified = await user.auth.getUser();
        if (verified.error || verified.data.user?.id !== actor || !verified.data.user.email_confirmed_at)
          return { status: "unavailable" };
      }
      const args = { p_league_id: league, p_attempt_id: attempt, p_actor: actor,
        p_dispatch_id: id, p_step: step, p_body: body ?? null };
      const { data, error } = await databaseOperation(() => admin.rpc("invitation_dispatch", args).retry(false));
      if (error || !data) throw new Error("Delivery state unavailable");
      return data;
    },
    async invite(email) {
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email);
      if (!error) return data.user?.id ? "accepted" : "unknown";
      return classifyInviteError(error);
    },
    content: to => JSON.stringify({ from: config.from, to, subject: "Your Playoff Fantasy invitation",
      text: `You have a league invitation for the 2026 NFL season (playoffs concluding in 2027). Review and accept it at ${origin}/account using this email address. If you weren't expecting an invitation, ignore this message.` }),
    async notify(body, key) {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${config.resend}`, "Content-Type": "application/json",
          "Idempotency-Key": key }, body,
      });
      if (!response.ok) return providerFailure(response.status);
      return (await response.json())?.id ? "accepted" : "unknown";
    },
  });
}
