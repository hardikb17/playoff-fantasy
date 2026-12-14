import { invitationHost } from "@/lib/invitation-server";
import { supabaseConfig } from "@/lib/supabase/config";
import { handleConfirmation, PRIVATE_AUTH_HEADERS } from "@/lib/auth-confirmation";
import { createServerSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

async function handle(request: Request) {
  try {
    return await handleConfirmation(request, {
      origin: process.env.NEXT_PUBLIC_SITE_URL ?? "",
      async existingSession() {
        // Presence only, never use cookie contents to authorize. Fail closed on error.
        if (supabaseConfig().url !== invitationHost) throw new Error("Development configuration required");
        const client = await createServerSupabase({ writable: true });
        const { data, error } = await client.auth.getSession();
        if (error) throw error;
        return Boolean(data.session);
      },
      async verify(token_hash) {
        const client = await createServerSupabase({ writable: true });
        const { data, error } = await client.auth.verifyOtp({ token_hash, type: "invite" });
        return !error && Boolean(data.session && data.user?.email_confirmed_at);
      },
    });
  } catch {
    return new Response("Confirmation unavailable.", { status: 503, headers: PRIVATE_AUTH_HEADERS });
  }
}
export const GET = handle;
export const POST = handle;
