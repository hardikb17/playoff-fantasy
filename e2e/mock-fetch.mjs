// Preloaded only in the isolated test process. Both providers and all RPCs
// are simulated. No test switch exists in application code.
const native = globalThis.fetch;
const league = "10000000-0000-4000-8000-000000000001";
const invitation = "20000000-0000-4000-8000-000000000002";
const user = { id: "30000000-0000-4000-8000-000000000003", email: "user@example.invalid",
  email_confirmed_at: new Date().toISOString(), app_metadata: {}, user_metadata: {} };
const expires_at = new Date(Date.now()+86400000).toISOString();
const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
const jwt = [encode({alg:"HS256",typ:"JWT"}),encode({sub:user.id,exp:Math.floor(Date.now()/1000)+3600}),"ZmFrZQ"].join(".");
let pending = true;
let reservation;
let phase;
let notification;
let recovered = false;
globalThis.fetch = async (input,init) => {
  const url = new URL(input.url ?? input);
  if (["localhost","127.0.0.1","[::1]"].includes(url.hostname)) return native(input,init);
  const req = new Request(input,init);
  const body = req.method === "POST" ? await req.json() : {};
  const json = (data,status=200) => Response.json(data,{status});
  if (url.hostname === "api.resend.com" && phase === "notify" &&
      req.headers.get("Idempotency-Key") && body.to === reservation.email &&
      body.text.includes("http://127.0.0.1:39821/account") && !body.text.includes("token") &&
      JSON.stringify(body) === notification) {
    phase = "sent";
    return json({id:"synthetic"});
  }
  if (url.hostname !== "yxpuuraezuhsnddlluvt.supabase.co") throw Error("External test fetch blocked");
  const rpc = url.pathname.split("/").at(-1);
  switch (rpc) {
    case "verify":
      if (body.type !== "invite") return json({},400);
      return json({user,access_token:jwt,expires_in:3600,refresh_token:"synthetic",token_type:"bearer"});
    case "user": return json(user);
    case "list_my_invitations": return json(pending ? [{invitation_id:invitation,league_id:league,
      league_name:"Synthetic league",display_name:"Taylor",expires_at}] : []);
    case "claim_invitation":
      if (body.p_invitation_id !== invitation || body.p_league_id !== league) return json({},400);
      pending = false;
      return json({status:"claimed"});
    case "leagues": return json([{id:league,name:"Synthetic league",manager_count:3,draft_rounds:8,season_year:2026}]);
    case "league_memberships": case "league_scoring_versions": return json([]);
    case "list_commissioner_invitations": return json(reservation ? [reservation] : []);
    case "issue_invitation":
      reservation = {invitation_id:invitation,email:body.p_email,display_name:body.p_display_name,expires_at,
        state:"pending",attempt_state:"prepared",resend_available_at:new Date(Date.now()+60000).toISOString()};
      return json({status:"prepared",attempt_id:invitation});
    case "prepare_invitation_resend":
      recovered = true;
      return json({status:"prepared",attempt_id:invitation});
    case "revoke_invitation": reservation.state="revoked"; return json({status:"revoked"});
    case "invitation_dispatch":
      if (body.p_actor !== user.id || body.p_attempt_id !== invitation) return json({},403);
      if (body.p_step === "start") {
        phase = "start";
        return json({status:"admitted",email:reservation.email});
      }
      if (body.p_step === "notify" && phase === "existing") {
        phase="notify";
        notification=body.p_body;
        return json({status:"admitted",body:notification,key:invitation});
      }
      if (body.p_step === "accepted" && phase !== "sent") return json({},403);
      reservation.attempt_state=body.p_step;
      return json({status:body.p_step});
    case "invite":
      if (phase !== "start" || body.email !== reservation.email) return json({},400);
      if (!recovered && body.email === "interrupted@example.invalid") {
        // Simulate an expired cooldown without waiting one minute in Chrome.
        reservation.resend_available_at = new Date(Date.now()-1000).toISOString();
        return json({message:"Synthetic unknown outcome"},503);
      }
      if (body.email === "existing@example.invalid") {
        phase = "existing";
        return json({error_code:"email_exists",message:"Synthetic"},422);
      }
      phase = "sent";
      return json(user);
    default: return json({},403);
  }
};
