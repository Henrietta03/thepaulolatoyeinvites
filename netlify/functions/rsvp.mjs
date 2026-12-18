// Saves each RSVP to Airtable and sends a WhatsApp alert to the host's own number.
// Keys stay here on Netlify, never in the page. Set these in Netlify:
// Site configuration > Environment variables
//   AIRTABLE_TOKEN   personal access token with the data.records:write scope, for your base only
//   AIRTABLE_BASE    the base ID, starts with "app" (it's in the base's URL)
//   AIRTABLE_TABLE   table name (optional, defaults to RSVPs)
//   WHATSAPP_PHONE   your WhatsApp number with country code, e.g. +2348012345678
//   CALLMEBOT_KEY    the API key the CallMeBot bot sends you on WhatsApp
// Either part can be left unset: the other still works.

const ANSWERS = { yes: "Accepted", maybe: "Maybe", no: "Declined" };
const ICONS = { Accepted: "🎄", Maybe: "🤔", Declined: "💌" };
const text = (v, max) => String(v ?? "").trim().slice(0, max);

async function saveToAirtable(r) {
  const { AIRTABLE_TOKEN, AIRTABLE_BASE } = process.env;
  if (!AIRTABLE_TOKEN || !AIRTABLE_BASE) throw new Error("Airtable not configured");
  const table = process.env.AIRTABLE_TABLE || "RSVPs";
  const res = await fetch(`https://api.airtable.com/v0/${AIRTABLE_BASE}/${encodeURIComponent(table)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${AIRTABLE_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      typecast: true,
      records: [{ fields: { Name: r.name, Response: r.response, Guests: r.guests, Note: r.note, Invite: r.invite } }],
    }),
  });
  if (!res.ok) throw new Error(`Airtable ${res.status}: ${await res.text()}`);
}

async function sendWhatsApp(r) {
  const { WHATSAPP_PHONE, CALLMEBOT_KEY } = process.env;
  if (!WHATSAPP_PHONE || !CALLMEBOT_KEY) throw new Error("WhatsApp alert not configured");
  const msg =
    `${ICONS[r.response]} *New RSVP: ${r.response}*\n` +
    `Name: ${r.name}\n` +
    (r.response !== "Declined" ? `Guests: ${r.guests}\n` : "") +
    (r.note ? `Note: ${r.note}\n` : "") +
    (r.invite ? `Invite link: #${r.invite}` : "");
  const url = "https://api.callmebot.com/whatsapp.php?phone=" + encodeURIComponent(WHATSAPP_PHONE) +
    "&apikey=" + encodeURIComponent(CALLMEBOT_KEY) + "&text=" + encodeURIComponent(msg.trim());
  const res = await fetch(url);
  const body = await res.text();
  if (!res.ok || /error|invalid/i.test(body)) throw new Error(`CallMeBot ${res.status}: ${body.slice(0, 300)}`);
}

export default async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  let body;
  try { body = await req.json(); } catch { return new Response("Bad request", { status: 400 }); }

  const response = ANSWERS[body.response];
  const r = {
    name: text(body.name, 60),
    response,
    guests: response === "Declined" ? 0 : Math.min(4, Math.max(1, parseInt(body.guests, 10) || 1)),
    note: text(body.note, 300),
    invite: text(body.invite, 40),
  };
  if (!r.name || !r.response) return new Response("Missing name or answer", { status: 400 });

  const [saved, alerted] = await Promise.allSettled([saveToAirtable(r), sendWhatsApp(r)]);
  if (saved.status === "rejected") console.error(saved.reason.message);
  if (alerted.status === "rejected") console.error(alerted.reason.message);

  // Counts as received if it reached you by at least one route.
  if (saved.status === "rejected" && alerted.status === "rejected")
    return new Response("Could not save", { status: 502 });
  return Response.json({ ok: true, airtable: saved.status === "fulfilled", whatsapp: alerted.status === "fulfilled" });
};
