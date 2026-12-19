-- Local disposable rehearsal only. Production validation requires separate review.
do $$ begin
  if current_setting('myops.rental_upgrade_rehearsal', true) is distinct from 'on' then
    raise exception 'Disposable Rental upgrade rehearsal required';
  end if;
end $$;
alter table public.rental_documents validate constraint rental_documents_property_org_fk;
alter table public.rental_documents validate constraint rental_documents_one_association;
alter table public.rental_documents validate constraint rental_documents_state_check;
