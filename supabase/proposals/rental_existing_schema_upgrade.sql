-- Isolated rehearsal for the existing five-table production layout.
-- Run inside a transaction on a disposable copy of the schema.
do $$
declare
  rental_table text;
begin
  if current_setting('myops.rental_upgrade_rehearsal', true) is distinct from 'on' then
    raise exception 'Disposable Rental upgrade rehearsal required';
  end if;

  foreach rental_table in array array['rental_properties', 'rental_leases',
    'rental_payments', 'rental_tickets', 'rental_documents']
  loop
    if not exists (
      select from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = rental_table
        and c.relkind = 'r' and c.relrowsecurity
    ) then
      raise exception 'Expected existing RLS-enabled Rental table: %', rental_table;
    end if;
  end loop;

  if (select count(*) from information_schema.columns where table_schema = 'public'
      and ((table_name = 'rental_leases' and column_name = 'monthly_rent')
        or (table_name = 'rental_payments' and column_name = 'amount'))
      and data_type = 'numeric' and numeric_precision = 12 and numeric_scale = 2) <> 2 then
    raise exception 'Expected existing Rental monetary precision numeric(12,2)';
  end if;
  if exists (select from information_schema.columns where table_schema = 'public'
      and table_name = 'rental_documents' and column_name = 'property_id' and data_type <> 'uuid')
    or exists (select from information_schema.columns where table_schema = 'public'
      and table_name = 'rental_documents' and column_name = 'state'
      and (data_type <> 'text' or is_nullable <> 'NO')) then
    raise exception 'Unexpected partial Rental document schema; review required';
  end if;
end
$$;

-- Preserve the existing lease foreign key and unique storage path index.
-- Legacy paths require validation before their state can become ready.
alter table public.rental_documents
  add column if not exists property_id uuid,
  add column if not exists state text not null default 'pending',
  alter column lease_id drop not null;

do $$
begin
  if not exists (select from pg_constraint where conrelid = 'public.rental_documents'::regclass
      and conname = 'rental_documents_property_org_fk') then
    alter table public.rental_documents add constraint rental_documents_property_org_fk
      foreign key (property_id, organization_id) references public.rental_properties(id, organization_id) not valid;
  end if;
  if not exists (select from pg_constraint where conrelid = 'public.rental_documents'::regclass
      and conname = 'rental_documents_one_association') then
    alter table public.rental_documents add constraint rental_documents_one_association
      check ((lease_id is null) <> (property_id is null)) not valid;
  end if;
  if not exists (select from pg_constraint where conrelid = 'public.rental_documents'::regclass
      and conname = 'rental_documents_state_check') then
    alter table public.rental_documents add constraint rental_documents_state_check
      check (state in ('pending', 'ready', 'deleting')) not valid;
  end if;
end
$$;

create index if not exists rental_documents_org_lease_idx
  on public.rental_documents(organization_id, lease_id);
create index if not exists rental_documents_org_property_idx
  on public.rental_documents(organization_id, property_id);

-- Keep the existing authenticated insert path limited to legacy lease metadata.
-- Property-linked documents and readiness transitions use the server workflow.
do $$
begin
  if not exists (select from pg_policies where schemaname = 'public'
      and tablename = 'rental_documents' and policyname = 'rental_documents_legacy_insert_guard') then
    create policy rental_documents_legacy_insert_guard on public.rental_documents
      as restrictive for insert to authenticated
      with check (property_id is null and lease_id is not null and state = 'pending');
  end if;
end
$$;
