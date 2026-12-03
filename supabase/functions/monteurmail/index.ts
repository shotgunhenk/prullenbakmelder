// @ts-nocheck  (gewone JavaScript; geen typecontrole nodig)
// Prullenbakmelder – monteurmail
// Supabase Edge Function: verstuurt vanuit het kantoor ("📎 E-mail met PDF") op de achtergrond een mail met de
// PDF van een melding naar een monteur uit de lijst. De PDF maakt het kantoor zelf en stuurt hem mee.
//
// Alleen ingelogde gebruikers met rol kantoor of beheerder (gecontroleerd met mijn_rol()), en alleen naar
// monteurs die in de tabel monteurs staan (geen vrije adressen: zo kan niemand er willekeurig mee mailen).
// Body (JSON): { melding: "<id>", monteur: "<id>", onderwerp, tekst: "inhoud van de mail", pdf: "<base64>", bestandsnaam: "x.pdf" }
//
// Secrets: RESEND_API_KEY (bestaat al voor de dagmail) en
//   MONTEUR_VAN  afzender op je eigen, bij Resend geverifieerde domein, bv. "AREA Meldingen <meldingen@jouwdomein.nl>"
// Zolang MONTEUR_VAN ontbreekt, antwoordt de functie "niet ingesteld" en valt het kantoor terug op het deelmenu/mailprogramma.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const env = (k, d = "") => Deno.env.get(k) || d;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ fout: "alleen POST" }, 405);
  try {
    if (!env("MONTEUR_VAN") || !env("RESEND_API_KEY")) return json({ fout: "niet ingesteld", nietIngesteld: true }, 503);
    // als de ingelogde gebruiker werken, zodat de rechten (RLS en mijn_rol) gewoon gelden
    const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"),
      { global: { headers: { Authorization: req.headers.get("Authorization") || "" } }, auth: { persistSession: false } });
    const { data: u } = await sb.auth.getUser();
    if (!u?.user) return json({ fout: "niet ingelogd" }, 401);
    const { data: rol, error: rolFout } = await sb.rpc("mijn_rol");
    if (rolFout || (rol !== "kantoor" && rol !== "beheerder")) return json({ fout: "geen rechten (alleen kantoor of beheerder)" }, 403);

    const b = await req.json().catch(() => ({}));
    if (!b.melding || !b.monteur || !b.pdf) return json({ fout: "melding, monteur en pdf zijn nodig" }, 400);
    if (String(b.pdf).length > 20e6) return json({ fout: "PDF te groot" }, 413);
    const [{ data: r }, { data: mt }] = await Promise.all([
      sb.from("meldingen").select("id,adres,soorten").eq("id", b.melding).maybeSingle(),
      sb.from("monteurs").select("naam,email").eq("id", b.monteur).maybeSingle(),
    ]);
    if (!r) return json({ fout: "melding niet gevonden" }, 404);
    if (!mt) return json({ fout: "monteur niet gevonden" }, 404);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mt.email || "")) return json({ fout: "deze monteur heeft geen geldig e-mailadres" }, 400);

    const tekst = String(b.tekst || "").slice(0, 5000);
    const naam = (String(b.bestandsnaam || "melding.pdf").replace(/[^\w.\-]/g, "") || "melding.pdf").slice(0, 80);
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env("MONTEUR_VAN"), to: [mt.email], reply_to: u.user.email,
        subject: String(b.onderwerp || `Prullenbak: ${r.adres || "melding"}${(r.soorten || []).length ? " – " + r.soorten.join(", ") : ""}`).replace(/[\r\n]+/g, " ").slice(0, 200),
        text: tekst,
        html: `<div style="font-family:Arial,sans-serif;font-size:14px;white-space:pre-wrap">${esc(tekst)}</div>`,
        attachments: [{ filename: naam, content: String(b.pdf) }],
      }),
    });
    if (!res.ok) return json({ fout: "mail niet verstuurd", resend: (await res.text()).slice(0, 500) }, 502);
    return json({ verstuurd: true, aan: mt.email });
  } catch (e) { return json({ fout: String(e?.message || e) }, 500); }
});
