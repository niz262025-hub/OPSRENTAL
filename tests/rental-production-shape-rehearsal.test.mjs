import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const metadata = JSON.parse(await readFile(new URL('./fixtures/rental-production-metadata.json', import.meta.url), 'utf8'));
const proposal = name => readFile(new URL('../supabase/proposals/' + name, import.meta.url), 'utf8');
const ident = value => '"' + value.replaceAll('"', '""') + '"';
const uid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('production-shaped Rental schema retains legacy rows and policies through additive upgrade', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated, anon, service_role;
      create table public.myops_organizations(id uuid primary key);
      create table public.myops_memberships(organization_id uuid, user_id uuid, status text, role text);
      grant select on public.myops_memberships, auth.users to authenticated;
    `);
    for (const table of metadata.tables) {
      const cols = metadata.columns.filter(c => c.table_name === table.relname).map(c => {
        const type = c.data_type === 'numeric' ? 'numeric(12,2)' : c.data_type;
        return ident(c.column_name) + ' ' + type + (c.column_default ? ' default ' + c.column_default : '') +
          (c.is_nullable === 'NO' ? ' not null' : '');
      });
      await db.exec('create table public.' + ident(table.relname) + '(' + cols.join(',') + ')');
    }
    const rank = d => d.startsWith('FOREIGN KEY') ? 1 : 0;
    for (const c of [...metadata.constraints].sort((a,b) => rank(a.definition) - rank(b.definition))) {
      await db.exec('alter table public.' + ident(c.relname) + ' add constraint ' + ident(c.conname) + ' ' + c.definition);
    }
    for (const i of metadata.indexes) {
      if (!metadata.constraints.some(c => c.conname === i.indexname)) await db.exec(i.indexdef);
    }
    for (const t of metadata.tables) await db.exec('alter table public.' + ident(t.relname) + ' enable row level security');
    for (const p of metadata.policies) {
      assert.equal(p.roles, '{authenticated}');
      await db.exec('create policy ' + ident(p.policyname) + ' on public.' + ident(p.tablename) +
        ' for ' + p.cmd + ' to authenticated' + (p.qual ? ' using (' + p.qual + ')' : '') +
        (p.with_check ? ' with check (' + p.with_check + ')' : ''));
    }
    for (const g of metadata.grants) {
      assert.ok(['anon','authenticated','service_role'].includes(g.grantee));
      assert.ok(['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'].includes(g.privilege_type));
      await db.exec('grant ' + g.privilege_type + ' on public.' + ident(g.table_name) + ' to ' + ident(g.grantee));
    }
    await db.exec(`
      insert into auth.users values ('${uid(1)}'),('${uid(2)}');
      insert into myops_organizations values ('${uid(3)}'),('${uid(4)}');
      insert into myops_memberships values ('${uid(3)}','${uid(1)}','active','owner');
      insert into rental_properties(id,organization_id,name,address,created_by) values
        ('${uid(5)}','${uid(3)}','Synthetic A','Synthetic','${uid(1)}'),
        ('${uid(6)}','${uid(4)}','Synthetic B','Synthetic','${uid(2)}');
      insert into rental_leases(id,organization_id,property_id,tenant_user_id,monthly_rent,start_date) values
        ('${uid(7)}','${uid(3)}','${uid(5)}','${uid(1)}',100,current_date),
        ('${uid(8)}','${uid(4)}','${uid(6)}','${uid(2)}',100,current_date);
      insert into rental_documents(id,organization_id,lease_id,uploaded_by,filename,storage_path) values
        ('${uid(9)}','${uid(3)}','${uid(7)}','${uid(1)}','legacy.pdf','synthetic/legacy.pdf');
    `);
    const original = (await db.query('select * from rental_documents')).rows;
    const upgrade = await proposal('rental_existing_schema_upgrade.sql');
    const validate = await proposal('rental_existing_schema_validate_rehearsal.sql');
    await assert.rejects(db.exec(upgrade), /Disposable Rental upgrade rehearsal required/);
    const apply = async () => db.exec("begin; set local myops.rental_upgrade_rehearsal = 'on';" + upgrade);
    await apply();
    await db.exec('rollback');
    assert.deepEqual((await db.query('select * from rental_documents')).rows, original);
    await apply();
    await db.exec(validate);
    await db.exec('commit');
    await apply();
    await db.exec(validate);
    await db.exec('commit');
    assert.deepEqual((await db.query('select * from rental_documents')).rows, [{...original[0], property_id:null, state:'pending'}]);
    assert.equal((await db.query("select count(*)::int as n from pg_constraint where conrelid='rental_documents'::regclass and conname in ('rental_documents_property_org_fk','rental_documents_one_association','rental_documents_state_check') and convalidated")).rows[0].n, 3);
    await assert.rejects(db.exec(`update rental_documents set lease_id=null, property_id='${uid(6)}'`), /rental_documents_property_org_fk/);
    await db.exec("set role authenticated; select set_config('request.jwt.claim.sub','" + uid(1) + "',false)");
    assert.equal((await db.query('select count(*)::int as n from rental_documents')).rows[0].n, 1);
    await assert.rejects(db.exec(`insert into rental_documents(organization_id,property_id,uploaded_by,filename,storage_path)
      values ('${uid(3)}','${uid(5)}','${uid(1)}','new.pdf','synthetic/new.pdf')`), /row-level security/);
    await assert.rejects(db.exec(`insert into rental_documents(organization_id,lease_id,uploaded_by,filename,storage_path,state)
      values ('${uid(4)}','${uid(8)}','${uid(1)}','new.pdf','synthetic/new.pdf','ready')`), /row-level security/);
    await db.exec(`insert into rental_documents(organization_id,lease_id,uploaded_by,filename,storage_path)
      values ('${uid(3)}','${uid(7)}','${uid(1)}','new.pdf','synthetic/new.pdf')`);
    await db.exec('reset role');
    assert.equal((await db.query("select count(*)::int as n from pg_policies where tablename='rental_documents' and policyname in ('rental_documents_insert','rental_documents_select')")).rows[0].n, 2);
  } finally {
    await db.close();
  }
});
