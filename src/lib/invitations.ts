import { isLeagueId } from "./league-overview";

export type Operation = "issue" | "resend" | "revoke" | "claim";
export function invitationInput(form: FormData) {
  function field(name: string) {
    const value = form.get(name);
    return form.getAll(name).length === 1 && typeof value === "string" ? value : "";
  }
  const op = field("operation");
  const league = field("league");
  const key = field("key");
  if (!isLeagueId(league) || !isLeagueId(key)) return null;
  const common = { p_league_id: league, p_request_key: key };
  if (op === "issue") {
    const email = field("email").replace(/^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g, "");
    const name = field("name").trim();
    if (!name || name.length > 100 || email.length > 254 ||
        !/^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(email)) return null;
    return { op, rpc: "issue_invitation", args: { ...common, p_display_name: name, p_email: email.toLowerCase() } };
  }
  const id = field("invitation");
  if (!isLeagueId(id) || (op !== "claim" && op !== "revoke" && op !== "resend")) return null;
  return { op, rpc: op === "resend" ? "prepare_invitation_resend" : op + "_invitation",
    args: { ...common, p_invitation_id: id } };
}

// Each callback constructs a fresh RPC transaction with identical inputs.
// A transport failure is ambiguous and must never repeat a provider call.
export async function databaseOperation<T>(run: () => PromiseLike<{data: T; error: {code?: string} | null}>) {
  for (let index = 0; ; index++) {
    const result = await run();
    if (index >= 2 || !["40001", "40P01"].includes(result.error?.code ?? "")) return result;
    await new Promise(resolve => setTimeout(resolve, 25 * 2 ** index + Math.random() * 20));
  }
}

export type Outcome = "accepted" | "failed" | "unknown";
export type Step = "start" | "notify" | Outcome;
export type Admission = { status: string; email?: string; body?: string; key?: string };
export interface Delivery {
  transition: (step: Step, body?: string) => Promise<Admission>;
  invite: (email: string) => Promise<Outcome | "exists">;
  content: (email: string) => string;
  notify: (body: string, key: string) => Promise<Outcome>;
}

export function providerFailure(status?: number): Outcome {
  return status && status >= 400 && status < 500 && ![408, 409, 425].includes(status)
    ? "failed" : "unknown";
}

export function classifyInviteError(error: {code?: string; status?: number}): Outcome | "exists" {
  return error.code === "email_exists" && (error.status === 400 || error.status === 422)
    ? "exists" : providerFailure(error.status);
}

export async function deliver(d: Delivery): Promise<string> {
  let outcome: Outcome = "unknown";
  try {
    let grant = await d.transition("start");
    if (grant.status !== "admitted" || !grant.email) return grant.status;
    if (!grant.body) {
      const response = await d.invite(grant.email);
      if (response === "exists") {
        grant = await d.transition("notify", d.content(grant.email));
        if (grant.status !== "admitted") return grant.status;
      } else outcome = response;
    }
    // An explicit recovery may already have a stored notification and key.
    if (grant.body && grant.key) outcome = await d.notify(grant.body, grant.key);
  } catch {
    // Admission or a network response may have been lost. Never guess or resend.
    outcome = "unknown";
  }
  try { return (await d.transition(outcome)).status; }
  catch { return "unknown"; }
}
