// Escala Log — notify-customer
// Envia as notificações enfileiradas em customer_notifications (status
// 'queued') pelo WhatsApp Cloud API. Sem WHATSAPP_TOKEN /
// WHATSAPP_PHONE_NUMBER_ID, roda em MODO TESTE: marca 'test' e não
// chama nada externo. Pensada para ser chamada por cron (1x/min).
//
// Secrets (supabase secrets set ... / Dashboard → Edge Functions):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  (injetados pelo Supabase)
//   CRON_SECRET                (opcional; se definido, exige o header
//                               x-cron-secret com o mesmo valor)
//   WHATSAPP_TOKEN             (token da Cloud API)
//   WHATSAPP_PHONE_NUMBER_ID   (id do número remetente)
//   WHATSAPP_TEMPLATE_TO_STORE / _OUT_FOR_DELIVERY / _DELAY /
//   WHATSAPP_TEMPLATE_ARRIVING / _DELIVERED / _DEFAULT (opcionais:
//   nome do template aprovado; sem template, envia texto livre, que
//   só funciona dentro da janela de 24h da conversa)
//   WHATSAPP_TEMPLATE_LANG     (opcional, padrão pt_BR)
// NENHUM desses valores vai para o frontend (nada de VITE_*).

import { createClient } from "jsr:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

// Telefone BR → formato internacional só com dígitos (55 + DDD + número).
function normalizePhone(raw: string | null): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (digits.length === 10 || digits.length === 11) return "55" + digits;
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
    return digits;
  }
  return null;
}

Deno.serve(async (req) => {
  const cronSecret = Deno.env.get("CRON_SECRET");
  if (cronSecret && req.headers.get("x-cron-secret") !== cronSecret) {
    return json({ error: "unauthorized" }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    return json({ error: "SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY ausentes" }, 500);
  }
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  const { data: queued, error } = await supabase
    .from("customer_notifications")
    .select("id, kind, recipient, body")
    .eq("status", "queued")
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) return json({ error: error.message }, 500);
  if (!queued?.length) return json({ processed: 0, sent: 0, test: 0, failed: 0, skipped: 0 });

  const token = Deno.env.get("WHATSAPP_TOKEN");
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  const testMode = !token || !phoneNumberId;
  const counts = { processed: 0, sent: 0, test: 0, failed: 0, skipped: 0 };

  for (const n of queued) {
    counts.processed++;
    const to = normalizePhone(n.recipient);
    if (!to) {
      await supabase.from("customer_notifications")
        .update({ status: "skipped" }).eq("id", n.id);
      counts.skipped++;
      continue;
    }
    if (testMode) {
      await supabase.from("customer_notifications")
        .update({ status: "test", sent_at: new Date().toISOString() })
        .eq("id", n.id);
      counts.test++;
      continue;
    }

    const template =
      Deno.env.get(`WHATSAPP_TEMPLATE_${String(n.kind).toUpperCase()}`) ??
      Deno.env.get("WHATSAPP_TEMPLATE_DEFAULT");
    const payload = template
      ? {
          messaging_product: "whatsapp",
          to,
          type: "template",
          template: {
            name: template,
            language: { code: Deno.env.get("WHATSAPP_TEMPLATE_LANG") ?? "pt_BR" },
            components: [{
              type: "body",
              parameters: [{ type: "text", text: n.body }],
            }],
          },
        }
      : {
          messaging_product: "whatsapp",
          to,
          type: "text",
          text: { body: n.body },
        };

    try {
      const res = await fetch(
        `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        await supabase.from("customer_notifications").update({
          status: "sent",
          sent_at: new Date().toISOString(),
          provider_message_id: data?.messages?.[0]?.id ?? null,
        }).eq("id", n.id);
        counts.sent++;
      } else {
        console.error("whatsapp send failed", n.id, res.status, JSON.stringify(data));
        await supabase.from("customer_notifications")
          .update({ status: "failed" }).eq("id", n.id);
        counts.failed++;
      }
    } catch (e) {
      console.error("whatsapp send error", n.id, e);
      await supabase.from("customer_notifications")
        .update({ status: "failed" }).eq("id", n.id);
      counts.failed++;
    }
  }

  return json({ ...counts, mode: testMode ? "test" : "whatsapp" });
});
