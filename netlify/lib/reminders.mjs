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

const fmt = (iso) =>
  new Intl.DateTimeFormat("sv-SE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${iso}T12:00:00Z`));

const oneLine = (value) => String(value ?? "").replace(/[\r\n\t]+/g, " ").trim();

export function buildEmail({ email, activity, owner, type }, { from, replyTo, url }) {
  const name = oneLine(activity.name);
  const lines = [
    "Hej!",
    "",
    "En påminnelse från årshjulet om en kommande aktivitet:",
    "",
    name,
    `Datum: ${fmt(activity.date)}${activity.periodEnd ? ` – ${fmt(activity.periodEnd)}` : ""}`,
    ...(type ? [`Typ: ${oneLine(type.name)}`] : []),
    `Ansvarig: ${oneLine(owner.name)}`,
    ...(url ? ["", `Öppna årshjulet: ${url}`] : []),
  ];
  return {
    from,
    to: [email],
    subject: `Påminnelse: ${name} (${activity.date})`,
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
        body: JSON.stringify(batch.map((item) => buildEmail(item, config))),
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
