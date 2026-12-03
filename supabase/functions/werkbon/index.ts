// @ts-nocheck  (gewone JavaScript; geen typecontrole nodig)
// Prullenbakmelder – werkbon (voor de monteurspagina monteur.html)
// De monteur heeft geen account: hij heeft alleen de geheime link van zijn werkbon (monteur.html?t=<token>).
// Deze functie kijkt met die token welke werkbon het is en geeft alleen die terug, of slaat op wat de monteur doorgeeft.
//
// Body (JSON):
//   { token }                                      → werkbon openen (eerste keer: status "gezien")
//   { token, actie: "status", status, opmerking?, foto? (base64 jpeg) }
//        status: voldaan | verwijderd | niet_gelukt
//   { monteur }                                    → vaste link van de monteur: lijst met al zijn klussen (zie monteurlink-setup.sql)
// SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY zet Supabase zelf. Tabellen: zie werkbon-setup.sql.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const env = (k, d = "") => Deno.env.get(k) || d;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const MAG = ["voldaan", "verwijderd", "niet_gelukt"];

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ fout: "alleen POST" }, 405);
  try {
    const b = await req.json().catch(() => ({}));
    const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
    if (b.monteur !== undefined) return await klussen(sb, String(b.monteur || ""));
    const token = String(b.token || "");
    if (!/^[a-f0-9]{64}$/.test(token)) return json({ fout: "Deze link klopt niet." }, 404);

    const { data: wb, error } = await sb.from("werkbonnen").select("*").eq("token", token).maybeSingle();
    if (error) return json({ fout: error.message }, 500);
    if (!wb) return json({ fout: "Deze werkbon bestaat niet (meer)." }, 404);
    if (wb.status === "ingetrokken") return json({ fout: "Deze werkbon is ingetrokken door kantoor." }, 410);
    if (Date.parse(wb.verloopt_at) < Date.now()) return json({ fout: "Deze link is verlopen. Vraag kantoor om een nieuwe werkbon." }, 410);
    const nu = new Date().toISOString();

    if (b.actie === "status") {
      if (!MAG.includes(b.status)) return json({ fout: "onbekende status" }, 400);
      let foto = null;
      if (b.foto) {
        const s = String(b.foto).replace(/^data:image\/\w+;base64,/, "");
        if (s.length > 8e6) return json({ fout: "Foto is te groot." }, 413);
        const bytes = Uint8Array.from(atob(s), c => c.charCodeAt(0));
        foto = `werkbon/${wb.id}/${Date.now()}.jpg`;
        const { error: e } = await sb.storage.from("fotos").upload(foto, bytes, { contentType: "image/jpeg" });
        if (e) return json({ fout: "Foto opslaan mislukt: " + e.message }, 500);
      }
      const { error: e1 } = await sb.from("werkbon_log").insert({ werkbon_id: wb.id, status: b.status, opmerking: String(b.opmerking || "").slice(0, 2000), foto });
      if (e1) return json({ fout: e1.message }, 500);
      await sb.from("werkbonnen").update({ status: b.status, status_at: nu }).eq("id", wb.id);
      wb.status = b.status; wb.status_at = nu;
    } else if (wb.status === "verstuurd" && !b.bekijk) {   // eerste keer geopend door de monteur (niet als kantoor meekijkt)
      await sb.from("werkbon_log").insert({ werkbon_id: wb.id, status: "gezien" });
      await sb.from("werkbonnen").update({ status: "gezien", status_at: nu }).eq("id", wb.id);
      wb.status = "gezien"; wb.status_at = nu;
    }

    const [{ data: m }, { data: log }] = await Promise.all([
      sb.from("meldingen").select("adres,soorten,tekst,nummer,lat,lon,acc,ts,melder,fotos").eq("id", wb.melding_id).maybeSingle(),
      sb.from("werkbon_log").select("status,opmerking,foto,created_at").eq("werkbon_id", wb.id).order("created_at"),
    ]);
    if (!m) return json({ fout: "De melding bij deze werkbon bestaat niet meer." }, 404);
    const paden = [...(m.fotos || []).map(f => f.path), ...(log || []).map(l => l.foto)].filter(Boolean);
    const url = {};
    if (paden.length) { const { data } = await sb.storage.from("fotos").createSignedUrls(paden, 3600); (data || []).forEach(d => d.signedUrl && (url[d.path] = d.signedUrl)); }
    return json({
      werkbon: { nummer: wb.nummer, monteur: wb.monteur, opmerking: wb.opmerking, status: wb.status, status_at: wb.status_at, created_at: wb.created_at },
      melding: { adres: m.adres, soorten: m.soorten || [], tekst: m.tekst, nummer: m.nummer, lat: m.lat, lon: m.lon, acc: m.acc, ts: m.ts, melder: m.melder },
      fotos: (m.fotos || []).map(f => url[f.path]).filter(Boolean),
      log: (log || []).map(l => ({ status: l.status, opmerking: l.opmerking, created_at: l.created_at, foto: l.foto ? url[l.foto] || null : null })),
    });
  } catch (e) { return json({ fout: String(e?.message || e) }, 500); }
});

/* vaste link van de monteur (monteur.html?m=...): al zijn klussen van de laatste 30 dagen */
async function klussen(sb, mtoken) {
  if (!/^[a-f0-9]{64}$/.test(mtoken)) return json({ fout: "Deze link klopt niet." }, 404);
  const { data: mt, error } = await sb.from("monteurs").select("id,naam").eq("token", mtoken).maybeSingle();
  if (error) return json({ fout: error.message }, 500);
  if (!mt) return json({ fout: "Deze link werkt niet meer. Vraag kantoor om je nieuwe link." }, 404);
  const nu = new Date().toISOString();
  const { data: wbs, error: e1 } = await sb.from("werkbonnen").select("token,nummer,status,status_at,created_at,opmerking,melding_id")
    .eq("monteur_id", mt.id).neq("status", "ingetrokken").gte("verloopt_at", nu).order("created_at", { ascending: false }).limit(300);
  if (e1) return json({ fout: e1.message }, 500);
  const ids = [...new Set((wbs || []).map(w => w.melding_id))];
  const md = new Map();
  for (let i = 0; i < ids.length; i += 150) {
    const { data } = await sb.from("meldingen").select("id,adres,soorten,nummer,lat,lon").in("id", ids.slice(i, i + 150));
    (data || []).forEach(m => md.set(m.id, m));
  }
  // per melding alleen de nieuwste werkbon (een melding kan opnieuw gestuurd zijn)
  const gezien = new Set(), lijst = [];
  for (const w of wbs || []) {
    const m = md.get(w.melding_id); if (!m || gezien.has(w.melding_id)) continue; gezien.add(w.melding_id);
    lijst.push({ token: w.token, nummer: w.nummer, status: w.status, status_at: w.status_at, created_at: w.created_at, opmerking: w.opmerking,
      adres: m.adres, soorten: m.soorten || [], bak: m.nummer, lat: m.lat, lon: m.lon });
  }
  return json({ monteur: { naam: mt.naam }, klussen: lijst });
}
