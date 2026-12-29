import { createHash } from "node:crypto";
import { writeJSON } from "./store.mjs";

export const LEAD_DAYS = 3;

const addDays = (iso, delta) => {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
};

export const todayInStockholm = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/** Dagen påminnelsen ska gå: tre dagar före start, på fredagen om det blir en helg. */
export function reminderDate(start) {
  const due = addDays(start, -LEAD_DAYS);
  const day = new Date(`${due}T12:00:00Z`).getUTCDay();
  if (day === 6) return addDays(due, -1);
  if (day === 0) return addDays(due, -2);
  return due;
}

export const hashKey = (value) => createHash("sha256").update(value).digest("hex").slice(0, 32);

/** Alla påminnelser som är aktuella idag: en per aktivitet och mottagare. */
export function dueReminders(data, today) {
  const result = [];
  for (const activity of data.activities || []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(activity?.date || "")) continue;
    // Aktiviteter som lagts in sent påminns nästa körning, men aldrig på eller efter startdagen.
    if (today >= activity.date || today < reminderDate(activity.date)) continue;
    const owner = (data.owners || []).find((item) => item.id === activity.ownerId);
    const type = (data.types || []).find((item) => item.id === activity.typeId);
    const emails = [...new Set((owner?.emails || []).map((email) => email.toLowerCase()))];
    for (const email of emails) {
      result.push({ key: `sent/${activity.id}/${activity.date}/${hashKey(email)}`, email, activity, owner, type });
    }
  }
  return result;
}

const format = (iso, options) =>
  new Intl.DateTimeFormat("sv-SE", { ...options, timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
const longDate = (iso) => format(iso, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortDate = (iso) => format(iso, { weekday: "short", day: "numeric", month: "short" });

const oneLine = (value) => String(value ?? "").replace(/[\r\n\t]+/g, " ").trim();
const escapeHtml = (value) =>
  oneLine(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const countdown = (today, start) => {
  const days = Math.round((new Date(`${start}T12:00:00Z`) - new Date(`${today}T12:00:00Z`)) / 86400000);
  return days === 1 ? "I morgon" : `Om ${days} dagar`;
};

// Tabeller och inbäddade stilar, eftersom Outlook inte klarar modern CSS. Inga bilder.
function html({ activity, owner, type }, { url, today }) {
  const color = /^#[0-9a-f]{6}$/i.test(type?.color || "") ? type.color : "#1c5d49";
  const font = "font-family:'Segoe UI',Helvetica,Arial,sans-serif";
  const row = (label, value) => `<tr>
<td style="${font};padding:10px 16px 10px 0;border-top:1px solid #deded7;font-size:13px;color:#707a76;width:90px;vertical-align:top">${label}</td>
<td style="${font};padding:10px 0;border-top:1px solid #deded7;font-size:15px;color:#18352d">${value}</td></tr>`;
  const period = activity.periodEnd ? `${longDate(activity.date)} – ${longDate(activity.periodEnd)}` : longDate(activity.date);
  return `<!DOCTYPE html>
<html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1efe9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1efe9"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fffdfa;border:1px solid #deded7;border-radius:12px">
<tr><td style="${font};padding:18px 28px;background:#1c5d49;border-radius:11px 11px 0 0;color:#ffffff;font-size:13px;font-weight:bold;letter-spacing:1px">PERIFICS ÅRSHJUL</td></tr>
<tr><td style="padding:28px">
<p style="${font};margin:0 0 8px;font-size:14px;font-weight:bold;color:#1c5d49">${countdown(today, activity.date)}</p>
<h1 style="${font};margin:0 0 22px;font-size:24px;line-height:1.3;color:#18352d;border-left:4px solid ${color};padding-left:12px">${escapeHtml(activity.name)}</h1>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${row("Datum", period)}
${type ? row("Typ", escapeHtml(type.name)) : ""}
${row("Ansvarig", escapeHtml(owner.name))}
</table>
${url ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:24px"><tr><td style="background:#1c5d49;border-radius:8px">
<a href="${escapeHtml(url)}" style="${font};display:inline-block;padding:12px 22px;font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none">Öppna årshjulet</a></td></tr></table>` : ""}
</td></tr>
<tr><td style="${font};padding:14px 28px;border-top:1px solid #deded7;font-size:12px;line-height:1.5;color:#707a76">Du får det här mejlet för att din adress står som ansvarig i årshjulet.</td></tr>
</table></td></tr></table></body></html>`;
}

export function buildEmail(reminder, { from, replyTo, url, today }) {
  const { email, activity, owner, type } = reminder;
  const name = oneLine(activity.name);
  const lines = [
    `${countdown(today, activity.date)}: ${name}`,
    "",
    `Datum: ${longDate(activity.date)}${activity.periodEnd ? ` – ${longDate(activity.periodEnd)}` : ""}`,
    ...(type ? [`Typ: ${oneLine(type.name)}`] : []),
    `Ansvarig: ${oneLine(owner.name)}`,
    ...(url ? ["", `Öppna årshjulet: ${url}`] : []),
    "",
    "Du får det här mejlet för att din adress står som ansvarig i årshjulet.",
  ];
  return {
    from,
    to: [email],
    subject: `Påminnelse: ${name} – ${shortDate(activity.date)}`,
    html: html(reminder, { url, today }),
    text: lines.join("\n"),
    ...(replyTo ? { reply_to: replyTo } : {}),
  };
}

/**
 * Reserverar varje påminnelse i loggen före utskick, så att två körningar aldrig skickar samma mejl.
 * Misslyckas utskicket släpps reservationen och nästa körning försöker igen.
 */
export async function sendReminders({ data, today, store, config, fetchImpl = fetch }) {
  const claimed = [];
  for (const reminder of dueReminders(data, today)) {
    const { modified } = await writeJSON(store, reminder.key, { claimedAt: new Date().toISOString() }, { onlyIfNew: true });
    if (modified) claimed.push(reminder);
  }

  let sent = 0;
  const failures = [];
  for (let start = 0; start < claimed.length; start += 100) {
    const batch = claimed.slice(start, start + 100);
    const release = (items) => Promise.all(items.map((item) => store.delete(item.key)));
    try {
      const response = await fetchImpl("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          "content-type": "application/json",
          "x-batch-validation": "permissive",
          "idempotency-key": hashKey(batch.map((item) => item.key).join("|")),
        },
        body: JSON.stringify(batch.map((item) => buildEmail(item, { ...config, today }))),
      });
      if (!response.ok) throw new Error(`Resend svarade ${response.status}: ${(await response.text()).slice(0, 300)}`);
      const rejected = (await response.json()).errors || [];
      await release(rejected.map((error) => batch[error.index]).filter(Boolean));
      rejected.forEach((error) => failures.push(error.message));
      sent += batch.length - rejected.length;
    } catch (error) {
      await release(batch);
      failures.push(error.message);
    }
  }
  return { sent, failures };
}
