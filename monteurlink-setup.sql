-- Prullenbakmelder: vaste link per monteur (eenmalig uitvoeren in Supabase → SQL Editor → Run)
--
-- Elke monteur krijgt één vaste, geheime link (monteur.html?m=...). Daarop ziet hij al zijn klussen:
-- open bovenaan, afgerond eronder. Kantoor kopieert die link in het venster "Stuur naar monteur".
-- Wordt een monteur uit de lijst gehaald, dan werkt zijn link niet meer.

-- 1. geheime code per monteur (bestaande monteurs krijgen er meteen een)
alter table public.monteurs add column if not exists token text unique
  default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

-- 2. bij elke werkbon onthouden welke monteur het is
alter table public.werkbonnen add column if not exists monteur_id uuid references public.monteurs on delete set null;
create index if not exists werkbonnen_monteur_idx on public.werkbonnen (monteur_id);

-- oude werkbonnen op naam koppelen (als die er zijn)
update public.werkbonnen w set monteur_id = m.id from public.monteurs m
  where w.monteur_id is null and w.monteur = m.naam;

-- 3. de functie "werkbon" (service role) mag de monteur opzoeken
grant select on public.monteurs to service_role;

-- controle: elke monteur heeft een code
select naam, length(token) as code from public.monteurs order by naam;
