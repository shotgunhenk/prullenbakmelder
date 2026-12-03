-- Prullenbakmelder: rechten aanscherpen (eenmalig uitvoeren in Supabase → SQL Editor → Run)
-- Uit de Security Advisor van Supabase.

-- 1. nieuw_profiel is alleen voor de trigger bij een nieuw account; niemand hoeft hem zelf aan te roepen
revoke execute on function public.nieuw_profiel() from public, anon, authenticated;

-- 2. mijn_rol is nodig voor ingelogde gebruikers (rechtenregels), niet voor bezoekers zonder account
revoke execute on function public.mijn_rol() from public, anon;
grant execute on function public.mijn_rol() to authenticated;

-- 3. kantoor mag een werkbon weghalen die nooit verstuurd is (venster gesloten of delen geannuleerd)
grant delete on public.werkbonnen to authenticated;

-- controle
select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as ingelogd
from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1;
