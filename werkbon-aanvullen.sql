-- Prullenbakmelder: werkbonnen aanvullen voor meldingen die al bij een monteur lagen
-- (verstuurd vóórdat er werkbonnen bestonden). Daarna staan ze op de vaste pagina van die monteur.
-- Mag vaker gedraaid worden: meldingen die al een werkbon hebben worden overgeslagen.

insert into public.werkbonnen (nummer, melding_id, monteur, monteur_email, monteur_tel, monteur_id, created_at, status_at)
select 'WB-' || to_char(coalesce(r.monteur_at, now()) at time zone 'Europe/Amsterdam', 'YYYYMMDD') || '-' || upper(left(replace(r.id::text, '-', ''), 4)),
       r.id, m.naam, m.email, m.telefoon, m.id, coalesce(r.monteur_at, now()), coalesce(r.monteur_at, now())
from public.meldingen r
join public.monteurs m on m.naam = r.monteur
where coalesce(r.monteur, '') <> ''
  and not exists (select 1 from public.werkbonnen w where w.melding_id = r.id);

-- controle
select w.nummer, w.monteur, w.status, (w.monteur_id is not null) as op_vaste_pagina from public.werkbonnen w order by w.created_at;
