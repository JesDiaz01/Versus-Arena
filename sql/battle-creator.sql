-- sql/battle-creator.sql
-- Records who actually ran a battle, used by api/battle.js and api/delete-battle.js.
--
-- Run this once in the Supabase SQL editor. It is idempotent, so re-running it is safe.
--
-- WHY: battles are shared. Running a matchup that already exists serves the stored battle
-- and links it to the second person too, and that link used to be all "Delete" checked. So
-- anyone with an account could re-run a shared matchup and erase it for everybody.
--
--   true  = this user's run produced the battle, so they may erase it
--   false = they were handed a battle that already existed, so they may only unlink it
--   null  = saved before this column existed; treated as before (may erase)
--
-- The API works without this column (it falls back to the old check), but the hole stays
-- open until this has been run.
alter table public.saved_battles add column if not exists is_creator boolean;

-- Only the API writes this table, using the service role. Without this, a signed-in user
-- could reach it directly through Supabase's own REST API and, if a policy allowed it, give
-- themselves a link to any battle.
revoke insert, update, delete on public.saved_battles from anon, authenticated;
