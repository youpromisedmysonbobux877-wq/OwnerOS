-- Prepares a throwaway database (supabase_stub.sql + all migrations) for tests/payments.integration.test.ts.
-- Then run PostgREST on it with db-anon-role=anon, db-schemas=public and a jwt-secret, and:
--   TEST_POSTGREST_URL=http://localhost:3999 TEST_JWT_SECRET=... npx vitest run tests/payments.integration.test.ts
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true), current_setting('request.jwt.claims', true)::jsonb ->> 'sub'), '')::uuid
$$;
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename not in
    ('payment_accounts','payment_account_secrets','invoice_pay_links','invoice_checkouts','invoice_reminder_settings','invoice_emails')
  loop execute format('grant all on public.%I to authenticated, service_role', t); end loop;
end $$;
grant usage on schema public, auth to anon, authenticated, service_role;
create function public.test_users(a uuid, b uuid) returns void language sql security definer as $$
  insert into auth.users values (a, 'owner@acme.test', '{}'), (b, 'manager@acme.test', '{}')
$$;
