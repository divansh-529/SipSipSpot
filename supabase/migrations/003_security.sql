-- Sip Sip Spot: Row Level Security, grants and private document storage
-- Rule: a signed-in user sees and writes only rows of their own business.
-- Nobody (including partners) can DELETE financial rows through the API.

-- ---------------------------------------------------------------------------
-- Grants: anon gets nothing; authenticated gets select/insert/update only
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke delete, truncate on all tables in schema public from authenticated;
revoke insert, update on public.audit_logs from authenticated;
revoke insert, update on public.profiles from authenticated;
grant update (full_name) on public.profiles to authenticated;

-- Default privileges so future tables don't silently expose DELETE
alter default privileges in schema public revoke delete, truncate on tables from authenticated;
alter default privileges in schema public revoke all on tables from anon;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'payment_methods','expense_categories','sales','expenses','suppliers','inventory_items',
    'purchases','purchase_items','supplier_payments','stock_movements','partner_transactions','documents'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "%s_select" on public.%I for select to authenticated
                    using (business_id = public.my_business_id())', t, t);
    execute format('create policy "%s_insert" on public.%I for insert to authenticated
                    with check (business_id = public.my_business_id())', t, t);
    execute format('create policy "%s_update" on public.%I for update to authenticated
                    using (business_id = public.my_business_id())
                    with check (business_id = public.my_business_id())', t, t);
  end loop;
end $$;

alter table public.businesses enable row level security;
create policy businesses_select on public.businesses for select to authenticated
  using (id = public.my_business_id());
create policy businesses_update on public.businesses for update to authenticated
  using (id = public.my_business_id()) with check (id = public.my_business_id());
revoke insert on public.businesses from authenticated;

alter table public.profiles enable row level security;
create policy profiles_select on public.profiles for select to authenticated
  using (business_id = public.my_business_id());
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

alter table public.audit_logs enable row level security;
create policy audit_select on public.audit_logs for select to authenticated
  using (business_id = public.my_business_id());

-- ---------------------------------------------------------------------------
-- Storage: private bucket, files under "{business_id}/..."
-- No update/delete policies -> uploaded bills cannot be overwritten or removed.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 10485760,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf'])
on conflict (id) do update set public = false;

create policy "documents_read_own_business" on storage.objects for select to authenticated
  using (bucket_id = 'documents'
         and (storage.foldername(name))[1] = public.my_business_id()::text);

create policy "documents_upload_own_business" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents'
              and (storage.foldername(name))[1] = public.my_business_id()::text);
