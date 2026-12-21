-- E-mail timer: makes Supabase start the e-mail job on GitHub
--   • immediately when minutes are queued (meeting closed, or "Send minutes by e-mail"), and
--   • every hour at :17 for the daily reminder and the weekly summary (backup for GitHub's own schedule).
-- The job is idempotent (it checks what was already sent), so extra runs are harmless.
--
-- BEFORE RUNNING: replace PASTE-YOUR-GITHUB-TOKEN-HERE below with a GitHub token
-- (fine-grained, only the JPH-meetings repository, permission "Actions: Read and write").
-- Run it once in Supabase → SQL Editor. Do not save the token anywhere else.

create extension if not exists pg_net;
create extension if not exists pg_cron;

delete from vault.secrets where name = 'github_meetings_token';
select vault.create_secret('PASTE-YOUR-GITHUB-TOKEN-HERE', 'github_meetings_token', 'Starts the JPH Meetings e-mail workflow');

-- Ask GitHub to run .github/workflows/emails.yml (inputs are optional).
create or replace function public.dispatch_email_job(p_request bigint default null) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare tok text;
begin
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'github_meetings_token' limit 1;
  if tok is null then return; end if;
  perform net.http_post(
    url := 'https://api.github.com/repos/j-maintenance/JPH-meetings/actions/workflows/emails.yml/dispatches',
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28', 'User-Agent', 'jph-meetings-db'),
    body := jsonb_build_object('ref', 'main', 'inputs',
      case when p_request is null then '{}'::jsonb else jsonb_build_object('request', p_request::text) end));
end $$;
revoke execute on function public.dispatch_email_job(bigint) from public, anon, authenticated;

-- New minutes request → run the job now.
create or replace function public.email_request_dispatch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.dispatch_email_job(new.id);
  return new;
exception when others then
  return new;  -- never block closing a meeting because GitHub could not be reached
end $$;
drop trigger if exists email_requests_dispatch on public.email_requests;
create trigger email_requests_dispatch after insert on public.email_requests
for each row execute function public.email_request_dispatch();

-- Every hour at minute 17.
select cron.unschedule('jph-meetings-emails') where exists (select 1 from cron.job where jobname = 'jph-meetings-emails');
select cron.schedule('jph-meetings-emails', '17 * * * *', $$ select public.dispatch_email_job(null); $$);

-- Check: the job is listed. After the next run: select status_code, created from net._http_response order by created desc limit 5;  (204 = OK)
select jobname, schedule, active from cron.job where jobname = 'jph-meetings-emails';
