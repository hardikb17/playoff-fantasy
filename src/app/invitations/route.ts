import { applicationOrigin } from "@/lib/auth-flow";
import { confirmationPostValidation, PRIVATE_AUTH_HEADERS } from "@/lib/auth-confirmation";
import { databaseOperation, invitationInput } from "@/lib/invitations";
import { deliveryConfig, dispatch, invitationHost } from "@/lib/invitation-server";
import { createServerSupabase } from "@/lib/supabase/server";
import { supabaseConfig } from "@/lib/supabase/config";

function reply(status: string, code = 200) {
  return Response.json({ status }, { status: code, headers: PRIVATE_AUTH_HEADERS });
}

export async function POST(request: Request) {
  try {
    const origin = applicationOrigin(process.env.NEXT_PUBLIC_SITE_URL);
    if (confirmationPostValidation(request, origin).validation !== "accepted" ||
        supabaseConfig().url !== invitationHost) return reply("unavailable", 403);
    let form: FormData;
    try { form = await request.formData(); } catch { return reply("invalid", 400); }
    const input = invitationInput(form);
    if (!input) return reply("invalid", 400);
    const client = await createServerSupabase({ writable: true });
    const { data: { user }, error } = await client.auth.getUser();
    if (error || !user?.email_confirmed_at) return reply("signed_out", 401);
    const sending = input.op === "issue" || input.op === "resend";
    const config = sending ? deliveryConfig() : null;
    if (sending && !config) return reply("unconfigured", 503);
    const result = await databaseOperation(() => client.rpc(input.rpc, input.args).retry(false));
    if (result.error) {
      if (result.error.code === "42501") return reply("unavailable", 403);
      if (result.error.code === "22023") return reply("invalid", 400);
      return reply("interrupted", 503);
    }
    if (config && result.data?.status === "prepared") {
      return reply(await dispatch(config, client, user.id, input.args.p_league_id, result.data.attempt_id, origin));
    }
    return reply(result.data?.status ?? "interrupted");
  } catch {
    return reply("interrupted", 503);
  }
}
