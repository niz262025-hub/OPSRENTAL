import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const sql = (name) => readFile(new URL('../supabase/proposals/' + name, import.meta.url), 'utf8');

test('existing Rental schema upgrades, rolls back and reapplies with legacy documents intact', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key);
      create table myops_organizations(id uuid primary key);
      set myops.allow_rental_staging = 'wengxxiqwtosirealghx';
    `);
    await db.exec(await sql('20261121104119_rental_staging_foundation.sql'));
    await db.exec(`
      alter table rental_leases alter column monthly_rent type numeric(12,2);
      alter table rental_payments alter column amount type numeric(12,2);
      create policy legacy_document_policy on rental_documents for select to authenticated using (false);
      create policy legacy_document_insert on rental_documents for insert to authenticated with check (true);
      grant select, insert on rental_documents to authenticated;
      insert into auth.users values ('00000000-0000-4000-8000-000000000001');
      insert into myops_organizations values ('00000000-0000-4000-8000-000000000002');
      insert into rental_properties(id,organization_id,name,address,created_by) values
        ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002','Synthetic','Test address','00000000-0000-4000-8000-000000000001');
      insert into rental_leases(id,organization_id,property_id,tenant_user_id,monthly_rent,start_date) values
        ('00000000-0000-4000-8000-000000000004','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001',1200,current_date);
      insert into rental_documents(organization_id,lease_id,uploaded_by,filename,storage_path)
        select organization_id,id,tenant_user_id,'legacy.pdf','legacy.pdf' from rental_leases;
    `);
    const upgrade = await sql('rental_existing_schema_upgrade.sql');
    await assert.rejects(db.exec(upgrade), /Disposable Rental upgrade rehearsal required/);
    const original = (await db.query('select * from rental_documents')).rows;
    const apply = () => db.exec("begin; set local myops.rental_upgrade_rehearsal = 'on';" + upgrade);
    await apply();
    assert.equal((await db.query('select state from rental_documents')).rows[0].state, 'pending');
    await db.exec('rollback');
    assert.deepEqual((await db.query('select * from rental_documents')).rows, original);

    await apply();
    await db.exec('commit');
    await apply();
    await db.exec('commit');
    const [row] = (await db.query('select * from rental_documents')).rows;
    assert.deepEqual(row, { ...original[0], property_id: null, state: 'pending' });
    await assert.rejects(db.exec('update rental_documents set lease_id = null'), /rental_documents_one_association/);
    await assert.rejects(db.exec("update rental_documents set lease_id = null, property_id = gen_random_uuid()"), /rental_documents_property_org_fk/);
    await db.exec(`
      insert into rental_documents(organization_id,property_id,uploaded_by,filename,storage_path)
        select organization_id,id,created_by,'property.pdf','property.pdf' from rental_properties;
    `);
    assert.equal((await db.query('select count(*)::int as total from rental_documents')).rows[0].total, 2);
    await db.exec('set role authenticated');
    const insert = (property, lease, state) => db.query(
      `insert into rental_documents(organization_id,property_id,lease_id,uploaded_by,filename,storage_path,state)
       values ('00000000-0000-4000-8000-000000000002',$1,$2,'00000000-0000-4000-8000-000000000001','new.pdf','new.pdf',$3)`,
      [property, lease, state],
    );
    await assert.rejects(insert('00000000-0000-4000-8000-000000000003', null, 'pending'), /row-level security/);
    await assert.rejects(insert(null, '00000000-0000-4000-8000-000000000004', 'ready'), /row-level security/);
    await insert(null, '00000000-0000-4000-8000-000000000004', 'pending');
    await db.exec('reset role');

    assert.equal((await db.query("select has_table_privilege('authenticated','rental_documents','select') as granted")).rows[0].granted, true);
    assert.equal((await db.query("select policyname from pg_policies where tablename='rental_documents' and policyname='legacy_document_policy'")).rows[0].policyname, 'legacy_document_policy');
  } finally {
    await db.close();
  }
});
