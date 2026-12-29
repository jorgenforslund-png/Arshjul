import { openStore } from "../lib/store.mjs";
import { sendReminders, todayInStockholm } from "../lib/reminders.mjs";

export default async () => {
  const config = {
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.MAIL_FROM,
    replyTo: process.env.MAIL_REPLY_TO,
    url: process.env.URL,
  };
  if (!config.apiKey || !config.from) {
    console.warn("Påminnelser är avstängda: RESEND_API_KEY och MAIL_FROM måste vara satta i Netlify.");
    return;
  }

  // Schemalagda funktioner körs bara på den publicerade sajten, alltså mot produktionsdatan.
  const store = openStore();
  const data = await store.get("production/state", { consistency: "strong", type: "json" });
  if (!data) return;

  const { sent, failures } = await sendReminders({ data, today: todayInStockholm(), store, config });
  console.log(`Påminnelser skickade: ${sent}. Misslyckade: ${failures.length}.`);
  if (failures.length) throw new Error(failures.join(" | "));
};

// UTC: kl. 08 svensk vintertid, kl. 09 sommartid.
export const config = { schedule: "0 7 * * *" };
