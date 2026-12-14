"use client";

import { useRef, useState, useEffect, useSyncExternalStore, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { Operation } from "@/lib/invitations";

const messages: Record<string, string> = {
  accepted: "Email accepted for sending. Inbox delivery is not guaranteed.",
  failed: "Email request failed. The spot stays reserved. Check the address before resending.",
  unknown: "Delivery uncertain. Check with the recipient before resending. Another email may arrive.",
  sending: "Sending is in progress. Refresh in 30 seconds to check.",
  prepared: "Reserved. No send has been confirmed.",
  revoked: "Invitation revoked. The reservation is released.",
  expired: "Expired. Issue a new invitation if a spot is available.",
  cancelled: "Delivery cancelled.",
  claimed: "Membership recorded. View your active memberships in My leagues.",
  already_member: "This account is already a member.",
  departed_member: "This account previously left the league. Contact the commissioner.",
  existing_reservation: "A spot is already reserved. Use Resend on that invitation.",
  capacity_full: "No spots available. Active managers and pending invitations both count.",
  cooldown: "Please wait for the resend timer to finish.",
  draft_started: "The draft has started. League membership is locked.",
  unavailable: "Invitation unavailable. Check your account, permissions and the invitation status.",
  signed_out: "Your session has expired. Sign in again.",
  invalid: "Check the name and email address, then try again.",
  unconfigured: "Invitation delivery is not configured. No email was requested.",
  interrupted: "We couldn't confirm the result. Refresh and check the invitation before trying again.",
};

type Offer = { invitation_id: string; display_name: string; expires_at: string };
type Reservation = Offer & { email: string; state: string; attempt_state: string; resend_available_at: string };
type Pending = Offer & { league_id: string; league_name: string };

function date(value: string) {
  return new Date(value).toUTCString();
}

const subscribe = () => () => {};
function useOperation() {
  // FormData and request keys are built by the submit handler. Until hydrated
  // a native POST would omit them and navigate to the JSON endpoint.
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const router = useRouter();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const last = useRef<{ payload: string; key: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>, operation: Operation, league: string, invitation?: string) {
    event.preventDefault();
    if (active.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    data.set("operation", operation);
    data.set("league", league);
    if (invitation) data.set("invitation", invitation);
    const payload = JSON.stringify([...data]);
    if (last.current?.payload !== payload) last.current = { payload, key: crypto.randomUUID() };
    data.set("key", last.current.key);
    active.current = true;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/invitations", {
        method: "POST", body: data, referrerPolicy: "strict-origin", redirect: "error", cache: "no-store",
      });
      const { status } = await response.json();
      setNotice(messages[status] ?? messages.interrupted);
      if (status !== "interrupted") last.current = null;
      if (operation === "issue" && ["accepted", "failed", "unknown", "sending"].includes(status)) form.reset();
    } catch { setNotice(messages.interrupted); }
    finally {
      active.current = false;
      setBusy(false);
      router.refresh();
    }
  }
  return { busy: busy || !ready, submit, feedback: <p role="status" className="text-sm font-medium leading-6 text-slate-800">{busy ? "Working…" : notice}</p> };
}

const button = "rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50";
const field = "mt-1 block w-full rounded-lg border border-slate-400 bg-white px-3 py-2.5 font-normal";
const card = "space-y-3 rounded-xl border border-slate-200 p-4";

export function PendingInvitations({ offers }: { offers: Pending[] }) {
  const { busy, submit, feedback } = useOperation();
  return <section className="space-y-3 border-t border-slate-200 pt-5">
    <h2 className="text-xl font-semibold">Pending invitations</h2>
    {feedback}
    {!offers.length && <p className="text-sm text-slate-600">No pending invitations for this email.</p>}
    {offers.map(o => <form key={o.invitation_id} method="post" action="/invitations" className={card}
      onSubmit={e => submit(e, "claim", o.league_id, o.invitation_id)}>
      <h3 className="break-words font-semibold">{o.league_name}</h3>
      <p className="break-words text-sm">Join as {o.display_name} · Member</p>
      <p className="text-sm text-slate-600">Expires {date(o.expires_at)}</p>
      <button className={button} disabled={busy}>Accept invitation</button>
    </form>)}
  </section>;
}

export function CommissionerInvitations({ league, reservations, available, configured, now }: {
  league: string; reservations: Reservation[]; available: number | null; configured: boolean; now: number;
}) {
  const { busy, submit, feedback } = useOperation();
  const [time, setTime] = useState(now);
  useEffect(() => {
    const timer = setInterval(() => setTime(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const pending = reservations.filter(r => r.state === "pending" && Date.parse(r.expires_at) > time);
  const free = available === null ? null : Math.max(0, available - pending.length);
  return <section className="space-y-4 border-t border-slate-200 pt-6">
    <h2 className="text-xl font-semibold">League invitations</h2>
    <p className="text-sm text-slate-600">{pending.length} reserved · {free === null ? "Capacity unavailable" : free === 0 ? "League full" : free + " open"}. Invitations expire after seven days.</p>
    {!configured && <p role="alert" className="text-sm">{messages.unconfigured}</p>}
    <form className="space-y-3 rounded-xl bg-slate-50 p-4" method="post" action="/invitations"
      onSubmit={e => submit(e, "issue", league)}>
      <div className="grid gap-3 text-sm font-medium sm:grid-cols-2">
        <label>Manager name<input className={field} name="name" required maxLength={100} autoComplete="off" /></label>
        <label>Email address<input className={field} name="email" type="email" required maxLength={254} autoComplete="off" /></label>
      </div>
      <button className={button} disabled={busy || !configured || free === 0}>Invite member</button>
    </form>
    {feedback}
    {reservations.map(r => {
      const state = r.state === "pending" && Date.parse(r.expires_at) <= time ? "expired" : r.state;
      const seconds = Math.max(0, Math.ceil((Date.parse(r.resend_available_at) - time) / 1000));
      return <div key={r.invitation_id} className={card}>
        <div className="flex flex-wrap justify-between gap-2">
          <strong className="break-all">{r.display_name}</strong>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold capitalize">{state}</span>
        </div>
        <p className="break-all text-sm text-slate-600">{r.email}</p>
        {state === "expired" && <p className="text-sm">{messages.expired}</p>}
        {state === "pending" && <>
          <p className="text-sm">Expires {date(r.expires_at)}</p>
          <p className={["failed","unknown"].includes(r.attempt_state) ? "text-sm font-medium text-amber-900" : "text-sm text-slate-600"}>{messages[r.attempt_state] ?? messages.unknown}</p>
          <div className="flex flex-wrap items-center gap-3">
            <form method="post" action="/invitations" onSubmit={e => submit(e, "resend", league, r.invitation_id)}>
              <button className={button} disabled={busy || !configured || seconds > 0}>Resend{seconds > 0 ? ` in ${seconds}s` : ""}</button>
            </form>
            <form method="post" action="/invitations" onSubmit={e => {
              e.preventDefault();
              if (window.confirm("Revoke this invitation and release the reserved spot?")) void submit(e, "revoke", league, r.invitation_id);
            }}>
              <button className="px-2 py-2 text-sm font-medium text-red-800 underline" disabled={busy}>Revoke</button>
            </form>
          </div>
        </>}
      </div>;
    })}
  </section>;
}
