import { test } from "node:test";
import assert from "node:assert/strict";
import { handleConfirmation } from "./auth-confirmation";
import { classifyInviteError, databaseOperation, deliver, invitationInput, type Delivery } from "./invitations";

const origin = "http://localhost:3000";
const invite = origin + "/auth/invite/confirm";
const token = "synthetic_token_for_unit_tests";
const values = () => new URLSearchParams({ type:"invite", token_hash:token });
const post = (body = values(), headers: Record<string,string> = { origin }) =>
  new Request(invite, { method:"POST", body, headers });

test("invitation confirmation has its own purpose, strict origin and no GET verification", async () => {
  let checks = 0;
  const deps = { origin, async existingSession(){ checks++; return false; },
    async verify(hash:string){ checks++; assert.equal(hash,token); return true; } };
  const get = await handleConfirmation(new Request(invite+"?"+values()),deps);
  assert.equal(get.headers.get("referrer-policy"), "strict-origin");
  assert.match(await get.text(), /name="type" value="invite"/);
  for (const headers of [{}, {origin:"null"}, {origin:"https://other.invalid"}, {origin,"sec-fetch-site":"same-site"}]) {
    assert.equal((await handleConfirmation(post(values(),headers as Record<string,string>),deps)).status,403);
  }
  const duplicate = values();
  duplicate.append("token_hash",token);
  for (const input of [duplicate,new URLSearchParams({type:"email",token_hash:token})]) {
    assert.equal((await handleConfirmation(post(input),deps)).headers.get("location"),invite);
  }
  assert.equal(checks,0);
  const response = await handleConfirmation(post(),deps);
  assert.equal(response.status,303);
  assert.equal(response.headers.get("location"),origin+"/account");
  assert.equal(checks,2);
  const existing = await handleConfirmation(post(),{...deps,existingSession:async()=>true});
  assert.equal(existing.headers.get("location"),origin+"/account?invite=signed-in");
  assert.equal(checks,2);
  const expired = await handleConfirmation(post(),{...deps,verify:async()=>false});
  assert.equal(expired.headers.get("location"),invite);
});

test("only approved fields reach issue and claim RPCs, including canonical plus addresses",()=>{
  const body = new FormData();
  const league = crypto.randomUUID(), key = crypto.randomUUID(), id = crypto.randomUUID();
  for (const [name,value] of Object.entries({operation:"issue",name:" Taylor ",email:" T.EsT+1@EXAMPLE.invalid ",
    league,key,role:"commissioner",actor:"forged"})) body.set(name,value);
  assert.deepEqual(invitationInput(body)?.args,{p_league_id:league,p_request_key:key,p_display_name:"Taylor",p_email:"t.est+1@example.invalid"});
  body.set("email","x@example.invalid,y@example.invalid");
  assert.equal(invitationInput(body),null);
  body.set("operation","claim");
  body.set("invitation",id);
  assert.deepEqual(invitationInput(body)?.args,{p_league_id:league,p_request_key:key,p_invitation_id:id});
  body.append("key",key);
  assert.equal(invitationInput(body),null);
});

test("retry whole database calls only for 40001 and 40P01, at most three attempts",async()=>{
  for (const [code,expected] of [["40001",3],["40P01",3],["42501",1],["",1],["57014",1]] as const) {
    let calls=0;
    await databaseOperation(async()=>{ calls++; return {data:null,error:{code}}; });
    assert.equal(calls,expected);
  }
  let count=0;
  const result=await databaseOperation(async()=>++count===1 ? {data:null,error:{code:"40001"}} : {data:"done",error:null});
  assert.equal(result.data,"done");
  assert.equal(count,2);
});

test("only structured email_exists selects notification, never a timeout, SMTP error or rate limit",()=>{
  assert.equal(classifyInviteError({status:422,code:"email_exists"}),"exists");
  for (const status of [0,408,409,500,502,503]) assert.equal(classifyInviteError({status,code:"email_exists"}),"unknown");
  for (const status of [400,401,403,422,429]) assert.equal(classifyInviteError({status,code:"other"}),"failed");
});

function mockDelivery(trace:string[]):Delivery {
  return {
    async transition(step,body){
      trace.push(step);
      if(step==="start") return {status:"admitted",email:"stored@example.invalid"};
      if(step==="notify") return {status:"admitted",body,key:"stable-key"};
      return {status:step};
    },
    async invite(email){ trace.push(email); return "exists"; },
    content: email=>"notice "+email,
    async notify(body,key){trace.push(body,key);return "accepted";},
  };
}

test("mocked delivery reauthorizes fallback and uses the stored recipient",async()=>{
  const trace:string[]=[];
  assert.equal(await deliver(mockDelivery(trace)),"accepted");
  assert.deepEqual(trace,["start","stored@example.invalid","notify","notice stored@example.invalid","stable-key","accepted"]);
  for (const denied of ["start","notify"]) {
    const events:string[]=[];
    const mock=mockDelivery(events);
    assert.equal(await deliver({...mock,transition:async (step,body)=>step===denied?{status:"unavailable"}:mock.transition(step,body)}),"unavailable");
    assert.deepEqual(events,denied==="start"?[]:["start","stored@example.invalid"]);
  }
});

test("mocked ambiguity never retries a send, unknown notification recovery preserves bytes and key",async()=>{
  const trace:string[]=[];
  const d=mockDelivery(trace);
  assert.equal(await deliver({...d,invite:async()=>{trace.push("timeout");throw Error();}}),"unknown");
  assert.deepEqual(trace,["start","timeout","unknown"]);
  trace.length=0;
  assert.equal(await deliver({...d,transition:async step=>step==="start"
    ? {status:"admitted",email:"stored@example.invalid",body:"original",key:"original-key"}:d.transition(step)}),"accepted");
  assert.deepEqual(trace,["original","original-key","accepted"]);
  trace.length=0;
  assert.equal(await deliver({...d,transition:async(step,body)=>{
    if(step==="accepted") throw Error();
    return d.transition(step,body);
  }}),"unknown");
  assert.deepEqual(trace,["start","stored@example.invalid","notify","notice stored@example.invalid","stable-key"]);
  trace.length=0;
  assert.equal(await deliver({...d,transition:async()=>({status:"sending"})}),"sending");
  assert.deepEqual(trace,[]);
});
