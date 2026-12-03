-- Prullenbakmelder: rechten per gebruiker (eenmalig uitvoeren in Supabase → SQL Editor → Run)
--
-- Rollen:
--   geblokkeerd  kan niets meer (ook niet inloggen in de app of het kantoor)
--   melder       meldingen maken en zijn/haar eigen meldingen wijzigen of verwijderen; geen kantoor
--   kantoor      alles zien en beheren in het kantoor: verstuurd, monteur, doorsturen, verwijderen
--   beheerder    kantoor + rechten van anderen aanpassen
--
-- Vul hieronder bij STAP 6 je eigen e-mailadres in (dat wordt beheerder) voordat je op Run drukt.

-- 1. tabel met de rol per gebruiker
create table if not exists public.profielen (
  user_id    uuid primary key references auth.users on delete cascade,
  email      text not null default '',
  naam       text not null default '',
  rol        text not null default 'melder' check (rol in ('geblokkeerd', 'melder', 'kantoor', 'beheerder')),
  created_at timestamptz not null default now()
);
alter table public.profielen enable row level security;
grant select, update on public.profielen to authenticated;

-- 2. de rol van wie er nu is ingelogd (onbekend = geblokkeerd)
create or replace function public.mijn_rol() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select rol from public.profielen where user_id = auth.uid()), 'geblokkeerd')
$$;
revoke all on function public.mijn_rol() from public;
grant execute on function public.mijn_rol() to authenticated;

-- 3. nieuw account in Supabase aangemaakt? dan krijgt het automatisch de rol melder
create or replace function public.nieuw_profiel() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profielen (user_id, email) values (new.id, coalesce(new.email, '')) on conflict do nothing;
  return new;
end $$;
drop trigger if exists nieuw_profiel on auth.users;
create trigger nieuw_profiel after insert on auth.users for each row execute function public.nieuw_profiel();

-- 4. wie al een account heeft, houdt voorlopig dezelfde rechten als nu (kantoor); pas daarna aan in het kantoor
insert into public.profielen (user_id, email, rol)
select id, coalesce(email, ''), 'kantoor' from auth.users
on conflict (user_id) do nothing;

-- 5. regels
drop policy if exists "profiel lezen" on public.profielen;
drop policy if exists "profiel wijzigen" on public.profielen;
create policy "profiel lezen"    on public.profielen for select to authenticated using (user_id = auth.uid() or public.mijn_rol() = 'beheerder');
create policy "profiel wijzigen" on public.profielen for update to authenticated
  using (public.mijn_rol() = 'beheerder') with check (public.mijn_rol() = 'beheerder');

drop policy if exists "team leest"      on public.meldingen;
drop policy if exists "team voegt toe"  on public.meldingen;
drop policy if exists "team wijzigt"    on public.meldingen;
drop policy if exists "team verwijdert" on public.meldingen;
create policy "team leest"      on public.meldingen for select to authenticated using (public.mijn_rol() <> 'geblokkeerd');
create policy "team voegt toe"  on public.meldingen for insert to authenticated
  with check (public.mijn_rol() in ('kantoor', 'beheerder') or (public.mijn_rol() = 'melder' and user_id = auth.uid()));
create policy "team wijzigt"    on public.meldingen for update to authenticated
  using (public.mijn_rol() in ('kantoor', 'beheerder') or (public.mijn_rol() = 'melder' and user_id = auth.uid()))
  with check (public.mijn_rol() in ('kantoor', 'beheerder') or (public.mijn_rol() = 'melder' and user_id = auth.uid()));
create policy "team verwijdert" on public.meldingen for delete to authenticated
  using (public.mijn_rol() in ('kantoor', 'beheerder') or (public.mijn_rol() = 'melder' and user_id = auth.uid()));

drop policy if exists "team monteurs" on public.monteurs;
create policy "team monteurs" on public.monteurs for all to authenticated
  using (public.mijn_rol() in ('kantoor', 'beheerder')) with check (public.mijn_rol() in ('kantoor', 'beheerder'));

drop policy if exists "team fotos lezen"       on storage.objects;
drop policy if exists "team fotos uploaden"    on storage.objects;
drop policy if exists "team fotos wijzigen"    on storage.objects;
drop policy if exists "team fotos verwijderen" on storage.objects;
create policy "team fotos lezen"       on storage.objects for select to authenticated using (bucket_id = 'fotos' and public.mijn_rol() <> 'geblokkeerd');
create policy "team fotos uploaden"    on storage.objects for insert to authenticated with check (bucket_id = 'fotos' and public.mijn_rol() <> 'geblokkeerd');
create policy "team fotos wijzigen"    on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and (public.mijn_rol() in ('kantoor', 'beheerder') or (public.mijn_rol() = 'melder' and owner_id = auth.uid()::text)));
create policy "team fotos verwijderen" on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and (public.mijn_rol() in ('kantoor', 'beheerder') or (public.mijn_rol() = 'melder' and owner_id = auth.uid()::text)));

-- 6. jij wordt beheerder: vul je eigen e-mailadres in tussen de aanhalingstekens
update public.profielen set rol = 'beheerder' where lower(email) = lower('JOUW-EMAILADRES');

-- controle: hier moet jouw adres met rol 'beheerder' bij staan
select email, rol from public.profielen order by rol, email;
