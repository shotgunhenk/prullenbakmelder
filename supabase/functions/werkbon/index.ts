// @ts-nocheck  (gewone JavaScript; geen typecontrole nodig)
// Prullenbakmelder – werkbon
// Supabase Edge Function: maakt van één melding een werkbon (PDF met alle gegevens, kaartlink en foto's)
// en mailt die naar de gekozen monteur. Wordt aangeroepen vanuit kantoor.html ("📄 Werkbon mailen").
//
// Alleen ingelogde gebruikers met rol kantoor of beheerder mogen dit (gecontroleerd met mijn_rol()).
// Body (JSON): { melding: "<id>", monteur: "<id>", opmerking?: "tekst", voorbeeld?: true }
//   voorbeeld: true → stuurt niets, geeft alleen de PDF terug (knop "Voorbeeld" in het kantoor)
//
// Secrets: dezelfde als de dagmail → RESEND_API_KEY, optioneel DAGMAIL_VAN (afzender).
// SUPABASE_URL, SUPABASE_ANON_KEY en SUPABASE_SERVICE_ROLE_KEY zet Supabase zelf.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { jsPDF } from "npm:jspdf@2.5.1";

const TZ = "Europe/Amsterdam";
const env = (k, d = "") => Deno.env.get(k) || d;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/* ==== WERKBON-START (gedeeld met de test in de browser) ==== */
const datumLang = ts => new Date(ts).toLocaleDateString("nl-NL", { timeZone: "Europe/Amsterdam", weekday: "long", day: "numeric", month: "long", year: "numeric" });
const tijdNL = ts => new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ts));
const mapsLink = (lat, lon) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lon.toFixed(6)}`;
const routeLink = (lat, lon) => `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}`;
const escH = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/* werkbonnummer: datum van versturen + begin van de melding-id, bv. WB-20261203-3F9A */
function werkbonNummer(m, nu = Date.now()) {
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(nu)).replaceAll("-", "");
  return `WB-${d}-${String(m.id).replace(/[^a-z0-9]/gi, "").slice(0, 4).toUpperCase()}`;
}

/* m = melding (soorten[], fotos[{data,w,h}], ts als getal), mt = monteur, w = { nummer, opmerking, afzender, nu } */
function maakWerkbon(jsPDF, m, mt, w, logo) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210, H = 297, M = 15, CW = W - 2 * M;
  const groen = [0, 130, 49], roze = [197, 1, 75], grijs = [93, 107, 98], licht = [232, 242, 235];
  // kop
  if (logo) { try { doc.addImage(logo, "JPEG", M, 9, 40, 40 * 288 / 646); } catch (e) {} }
  doc.setTextColor(...groen); doc.setFont("helvetica", "bold"); doc.setFontSize(22);
  doc.text("WERKBON", W - M, 16, { align: "right" });
  doc.setTextColor(0); doc.setFontSize(11); doc.text(w.nummer, W - M, 22.5, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setTextColor(...grijs); doc.setFontSize(9.5);
  doc.text(`Uitgegeven ${datumLang(w.nu)}, ${tijdNL(w.nu)}`, W - M, 27.5, { align: "right" });
  doc.setFillColor(...groen); doc.rect(0, 32, W, 2.2, "F"); doc.setFillColor(...roze); doc.rect(M, 32, 30, 2.2, "F");
  let y = 42;

  // twee vakken: voor wie / van wie
  const vak = (x, bw, titel, regels) => {
    doc.setFillColor(...licht); doc.roundedRect(x, y, bw, 24, 2, 2, "F");
    doc.setTextColor(...grijs); doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); doc.text(titel.toUpperCase(), x + 4, y + 5.5);
    doc.setTextColor(0); doc.setFontSize(11); doc.text(doc.splitTextToSize(regels[0] || "", bw - 8)[0], x + 4, y + 11.5);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9.5);
    regels.slice(1).filter(Boolean).slice(0, 2).forEach((r, i) => doc.text(doc.splitTextToSize(r, bw - 8)[0], x + 4, y + 16.5 + i * 4.5));
  };
  const half = (CW - 6) / 2;
  vak(M, half, "Voor monteur", [mt.naam, mt.email, mt.telefoon]);
  vak(M + half + 6, half, "Opdrachtgever", ["AREA · Meldingen prullenbakken", w.afzender ? `Vragen: ${w.afzender}` : ""]);
  y += 32;

  // locatie
  doc.setTextColor(...groen); doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.text("LOCATIE", M, y); y += 6;
  doc.setTextColor(0); doc.setFontSize(15);
  const kop = doc.splitTextToSize(m.adres || "Onbekende plek", CW); doc.text(kop, M, y); y += kop.length * 6.5 + 1;
  doc.setFont("helvetica", "normal"); doc.setFontSize(10);
  const veld = (label, waarde, link) => {
    if (!waarde) return;
    doc.setFont("helvetica", "bold"); doc.setTextColor(...grijs); doc.text(label, M, y);
    doc.setFont("helvetica", "normal");
    const regels = doc.splitTextToSize(String(waarde), CW - 38);
    if (link) { doc.setTextColor(20, 90, 180); doc.textWithLink(regels[0], M + 38, y, { url: link }); }
    else { doc.setTextColor(0); doc.text(regels, M + 38, y); }
    doc.setTextColor(0); y += Math.max(1, regels.length) * 4.8 + 1.6;
  };
  const heeftLoc = m.lat != null && m.lon != null;
  if (heeftLoc) {
    veld("Coördinaten", `${m.lat.toFixed(6)}, ${m.lon.toFixed(6)}${m.acc ? `  (± ${Math.round(m.acc)} m)` : ""}`);
    veld("Kaart", "Open in Google Maps", mapsLink(m.lat, m.lon));
    veld("Route", "Navigeer erheen", routeLink(m.lat, m.lon));
  }
  veld("Nummer bak", m.nummer);
  y += 3;

  // opdracht
  doc.setTextColor(...groen); doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.text("OPDRACHT", M, y); y += 6.5;
  doc.setFontSize(10);
  veld("Probleem", m.soorten.join(", ") || "Zie toelichting");
  veld("Toelichting", m.tekst);
  veld("Gemeld", `${datumLang(m.ts)}, ${tijdNL(m.ts)} uur${m.melder ? " door " + m.melder : ""}`);
  if (w.opmerking) {
    y += 1;
    const r = doc.splitTextToSize(w.opmerking, CW - 10);
    const h = r.length * 4.8 + 9;
    doc.setFillColor(253, 236, 242); doc.roundedRect(M, y, CW, h, 2, 2, "F");
    doc.setFillColor(...roze); doc.rect(M, y, 1.6, h, "F");
    doc.setTextColor(...roze); doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); doc.text("OPMERKING KANTOOR", M + 5, y + 5);
    doc.setTextColor(0); doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.text(r, M + 5, y + 10);
    y += h + 2;
  }
  y += 3;

  // eerste foto klein op de werkbon zelf, zodat de monteur meteen ziet welke bak het is
  const fotos = m.fotos.filter(f => f.data && f.w && f.h);
  const invulH = 66;   // ruimte voor het invulblok onderaan
  const fotoRuimte = H - 14 - invulH - y - 4;
  if (fotos.length && fotoRuimte > 30) {
    const f = fotos[0], k = Math.min(CW / f.w, fotoRuimte / f.h);
    try { doc.addImage(f.data, "JPEG", M, y, f.w * k, f.h * k, undefined, "FAST"); } catch (e) {}
    if (fotos.length > 1) { doc.setFontSize(8.5); doc.setTextColor(...grijs); doc.text(`+ ${fotos.length - 1} foto${fotos.length > 2 ? "'s" : ""} op de volgende pagina`, M + f.w * k + 4, y + 4); }
  }

  // in te vullen door de monteur
  y = H - 14 - invulH;
  doc.setDrawColor(...groen); doc.setLineWidth(0.5); doc.roundedRect(M, y, CW, invulH, 2, 2, "S");
  doc.setTextColor(...groen); doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.text("IN TE VULLEN DOOR DE MONTEUR", M + 5, y + 7);
  doc.setTextColor(0); doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setDrawColor(170); doc.setLineWidth(0.2);
  let yy = y + 16;
  const lijn = (label, x0 = M + 5, x1 = W - M - 5) => { doc.text(label, x0, yy); doc.line(x0 + doc.getTextWidth(label) + 2, yy + 0.8, x1, yy + 0.8); };
  lijn("Uitgevoerd op:", M + 5, M + CW / 2 - 4); lijn("Tijd besteed:", M + CW / 2 + 4); yy += 10;
  const vinkje = (x, t) => { doc.rect(x, yy - 3.4, 3.8, 3.8); doc.text(t, x + 6, yy); return x + 6 + doc.getTextWidth(t) + 9; };
  let x = vinkje(M + 5, "Gerepareerd"); x = vinkje(x, "Vervangen"); x = vinkje(x, "Geleegd / schoongemaakt"); vinkje(x, "Niet gelukt");
  yy += 10; lijn("Werkzaamheden / materiaal:"); yy += 9; lijn(""); yy += 11;
  lijn("Naam monteur:", M + 5, M + CW / 2 - 4); lijn("Handtekening:", M + CW / 2 + 4);

  // overige foto's groot op een eigen pagina
  if (fotos.length > 1 || (fotos.length === 1 && fotoRuimte <= 30)) {
    const rest = fotoRuimte > 30 ? fotos.slice(1) : fotos;
    doc.addPage(); let fy = 20;
    doc.setTextColor(...groen); doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.text(`Foto's – ${m.adres || "melding"}`, M, fy); fy += 6;
    const n = rest.length, kol = n === 1 ? 1 : 2, gap = 4, cw = (CW - gap * (kol - 1)) / kol;
    const rijen = Math.ceil(n / kol), rh = (H - 16 - fy - gap * (rijen - 1)) / rijen;
    rest.forEach((f, j) => {
      const k = Math.min(cw / f.w, rh / f.h), x0 = M + (j % kol) * (cw + gap), y0 = fy + Math.floor(j / kol) * (rh + gap);
      try { doc.addImage(f.data, "JPEG", x0 + (cw - f.w * k) / 2, y0, f.w * k, f.h * k, undefined, "FAST"); } catch (e) {}
    });
  }
  const tot = doc.getNumberOfPages();
  for (let p = 1; p <= tot; p++) { doc.setPage(p); doc.setFontSize(8); doc.setTextColor(...grijs);
    doc.text(`${w.nummer} · pagina ${p} van ${tot}`, W - M, H - 7, { align: "right" }); doc.text("AREA · Werkbon prullenbak", M, H - 7); }
  return new Uint8Array(doc.output("arraybuffer"));
}

/* de mail zelf: alles wat nodig is ook zonder de PDF te openen */
function werkbonHtml(m, mt, w, fotoLinks) {
  const heeftLoc = m.lat != null && m.lon != null;
  const rij = (k, v) => v ? `<tr><td style="padding:5px 12px 5px 0;color:#5d6b62;vertical-align:top;white-space:nowrap">${k}</td><td style="padding:5px 0">${v}</td></tr>` : "";
  const knop = (href, t) => `<a href="${escH(href)}" style="display:inline-block;background:#008231;color:#fff;text-decoration:none;font-weight:bold;padding:10px 16px;border-radius:8px;margin:0 8px 8px 0">${t}</a>`;
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111a14;max-width:620px">
  <div style="border-bottom:4px solid #008231;padding-bottom:8px;margin-bottom:14px">
    <div style="color:#008231;font-size:22px;font-weight:bold">Werkbon ${escH(w.nummer)}</div>
    <div style="color:#5d6b62">Prullenbak · ${escH(datumLang(w.nu))}</div></div>
  <p style="margin:0 0 12px">Hallo ${escH(mt.naam)},</p>
  <p style="margin:0 0 14px">Wil je deze prullenbak bekijken / repareren? De volledige werkbon met foto's en een invulblok zit als PDF in de bijlage.</p>
  <div style="font-size:18px;font-weight:bold;margin:0 0 6px">${escH(m.adres || "Onbekende plek")}</div>
  <table style="border-collapse:collapse;font-size:14px;margin-bottom:12px">
    ${rij("Probleem", escH(m.soorten.join(", ")))}
    ${rij("Toelichting", escH(m.tekst))}
    ${rij("Nummer bak", escH(m.nummer))}
    ${rij("Gemeld", escH(`${datumLang(m.ts)}, ${tijdNL(m.ts)} uur${m.melder ? " door " + m.melder : ""}`))}
    ${heeftLoc ? rij("Coördinaten", `${m.lat.toFixed(6)}, ${m.lon.toFixed(6)}`) : ""}
  </table>
  ${w.opmerking ? `<div style="background:#fdecf2;border-left:4px solid #c5014b;padding:10px 12px;margin:0 0 14px"><b style="color:#c5014b">Opmerking kantoor</b><br>${escH(w.opmerking).replace(/\n/g, "<br>")}</div>` : ""}
  <div style="margin:4px 0 10px">${heeftLoc ? knop(routeLink(m.lat, m.lon), "Navigeer erheen") + knop(mapsLink(m.lat, m.lon), "Bekijk op de kaart") : ""}</div>
  ${fotoLinks.length ? `<p style="margin:6px 0">Foto's (link 7 dagen geldig): ${fotoLinks.map((u, i) => `<a href="${escH(u)}">foto ${i + 1}</a>`).join(" · ")}</p>` : ""}
  <p style="margin:16px 0 0;color:#5d6b62;font-size:13px">${w.afzender ? `Vragen? Antwoord op deze mail, dan komt die bij ${escH(w.afzender)}.` : ""}<br>AREA · Meldingen prullenbakken</p>
  </div>`;
}
/* ==== WERKBON-EINDE ==== */

function base64(bytes) {
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ fout: "alleen POST" }, 405);
  try {
    // wie roept aan? met de sleutel van de ingelogde gebruiker, zodat mijn_rol() klopt
    const auth = req.headers.get("Authorization") || "";
    const gebruiker = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: u } = await gebruiker.auth.getUser();
    if (!u?.user) return json({ fout: "niet ingelogd" }, 401);
    const { data: rol, error: rolFout } = await gebruiker.rpc("mijn_rol");
    if (!rolFout && rol !== "kantoor" && rol !== "beheerder") return json({ fout: "geen rechten (alleen kantoor of beheerder)" }, 403);

    const body = await req.json().catch(() => ({}));
    if (!body.melding || !body.monteur) return json({ fout: "melding en monteur zijn nodig" }, 400);
    const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
    const [{ data: r, error: e1 }, { data: mt, error: e2 }] = await Promise.all([
      sb.from("meldingen").select("*").eq("id", body.melding).maybeSingle(),
      sb.from("monteurs").select("*").eq("id", body.monteur).maybeSingle(),
    ]);
    if (e1 || !r) return json({ fout: "melding niet gevonden" }, 404);
    if (e2 || !mt) return json({ fout: "monteur niet gevonden" }, 404);
    if (!body.voorbeeld && !mt.email) return json({ fout: "deze monteur heeft geen e-mailadres" }, 400);

    const fotos = [], paden = [];
    for (const f of r.fotos || []) {
      if (!f.path) continue; paden.push(f.path);
      const { data: blob, error: e } = await sb.storage.from("fotos").download(f.path);
      if (!e && blob) fotos.push({ data: new Uint8Array(await blob.arrayBuffer()), w: f.w, h: f.h });
    }
    const m = { ...r, soorten: r.soorten || [], ts: Date.parse(r.ts), fotos };
    let logo = null;
    try { const x = await fetch(env("DAGMAIL_LOGO", "https://shotgunhenk.github.io/prullenbakmelder/logo-area.jpg")); if (x.ok) logo = new Uint8Array(await x.arrayBuffer()); } catch (e) {}
    const nu = Date.now();
    const w = { nummer: werkbonNummer(r, nu), opmerking: String(body.opmerking || "").slice(0, 2000), afzender: u.user.email, nu };
    const pdf = maakWerkbon(jsPDF, m, mt, w, logo);
    if (body.voorbeeld) return new Response(pdf, { headers: { ...CORS, "Content-Type": "application/octet-stream" } });

    let fotoLinks = [];
    if (paden.length) { const { data } = await sb.storage.from("fotos").createSignedUrls(paden, 7 * 24 * 3600); fotoLinks = (data || []).map(d => d.signedUrl).filter(Boolean); }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env("DAGMAIL_VAN", "Prullenbakmelder <onboarding@resend.dev>"),
        to: [mt.email], reply_to: u.user.email,
        subject: `Werkbon ${w.nummer}: ${r.adres || "prullenbak"}${m.soorten.length ? " – " + m.soorten.join(", ") : ""}`,
        html: werkbonHtml(m, mt, w, fotoLinks),
        attachments: [{ filename: `${w.nummer}.pdf`, content: base64(pdf) }],
      }),
    });
    if (!res.ok) return json({ fout: "mail niet verstuurd", resend: await res.text() }, 502);
    await sb.from("meldingen").update({ monteur: mt.naam, monteur_at: new Date(nu).toISOString(), updated_at: new Date(nu).toISOString() }).eq("id", r.id);
    return json({ verstuurd: true, nummer: w.nummer, aan: mt.email, pdfKb: Math.round(pdf.length / 1024) });
  } catch (e) { return json({ fout: String(e?.message || e) }, 500); }
});
