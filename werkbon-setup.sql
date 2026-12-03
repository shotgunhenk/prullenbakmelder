-- Prullenbakmelder: werkbonnen + monteurspagina (eenmalig uitvoeren in Supabase → SQL Editor → Run)
--
-- Elke keer dat kantoor een melding naar een monteur stuurt, komt er een werkbon met een geheime link
-- (monteur.html?t=...). Via die link ziet de monteur alleen zijn eigen werkbon en geeft hij door wat hij
-- gedaan heeft (onderweg / voldaan / bak verwijderd / niet gelukt), met opmerking en foto.
-- De monteurspagina praat alleen met de Edge Function "werkbon"; monteurs kunnen zelf niet in de tabellen.

-- 1. werkbonnen
create table if not exists public.werkbonnen (
  id            uuid primary key default gen_random_uuid(),
  token         text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  nummer        text not null default '',
  melding_id    uuid not null references public.meldingen on delete cascade,
  monteur       text not null default '',
  monteur_email text not null default '',
  monteur_tel   text not null default '',
  opmerking     text not null default '',
  status        text not null default 'verstuurd'
                check (status in ('verstuurd', 'gezien', 'onderweg', 'voldaan', 'verwijderd', 'niet_gelukt', 'ingetrokken')),
  status_at     timestamptz not null default now(),
  verloopt_at   timestamptz not null default now() + interval '30 days',
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now()
);
create index if not exists werkbonnen_melding_idx on public.werkbonnen (melding_id);

-- 2. wat de monteur heeft doorgegeven (tijdlijn)
create table if not exists public.werkbon_log (
  id          uuid primary key default gen_random_uuid(),
  werkbon_id  uuid not null references public.werkbonnen on delete cascade,
  status      text not null,
  opmerking   text not null default '',
  foto        text,                       -- pad in bucket "fotos" (map werkbon/...)
  created_at  timestamptz not null default now()
);
create index if not exists werkbon_log_werkbon_idx on public.werkbon_log (werkbon_id);

-- 3. rechten: kantoor en beheerder mogen werkbonnen maken, zien en intrekken; de functie (service role) doet de rest
alter table public.werkbonnen  enable row level security;
alter table public.werkbon_log enable row level security;
grant select, insert, update on public.werkbonnen to authenticated;
grant select on public.werkbon_log to authenticated;
grant select, insert, update, delete on public.werkbonnen, public.werkbon_log to service_role;
grant select on public.meldingen to service_role;

drop policy if exists "kantoor werkbonnen" on public.werkbonnen;
drop policy if exists "kantoor werkbon log" on public.werkbon_log;
create policy "kantoor werkbonnen" on public.werkbonnen for all to authenticated
  using (public.mijn_rol() in ('kantoor', 'beheerder')) with check (public.mijn_rol() in ('kantoor', 'beheerder'));
create policy "kantoor werkbon log" on public.werkbon_log for select to authenticated
  using (public.mijn_rol() in ('kantoor', 'beheerder'));

-- controle
select table_name from information_schema.tables where table_schema = 'public' and table_name like 'werkbon%';
