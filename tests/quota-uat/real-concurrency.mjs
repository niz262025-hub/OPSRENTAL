import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const original = new URL(process.env.DB_URL);
if (!['localhost','127.0.0.1'].includes(original.hostname) || !['postgres:', 'postgresql:'].includes(original.protocol)) {
  throw new Error('A disposable loopback PostgreSQL database is required');
}
const database = 'opsrental_quota_concurrency';
const isolated = new URL(original);
isolated.pathname = '/' + database;
const run = async (url, ...args) => (await exec('psql', [
  url.href, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', ...args,
], { timeout: 20_000 })).stdout.trim();
const query = (sql) => run(isolated, '-c', sql);
const file = (path) => run(isolated, '-f', new URL(path, import.meta.url).pathname);
const rowId = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const create = (n) => `select pg_backend_pid(), myops_rental_trial_create(
  '${rowId(4)}','${rowId(2)}','${rowId(n)}','properties',
  '{"name":"Synthetic property","address":"Test address"}'::jsonb)`;

await run(original, '-c', 'create database ' + database);
try {
  const setup = await readFile(new URL('./fixture.sql', import.meta.url), 'utf8');
  await query(setup);
  await run(isolated, '-c', "alter database " + database + " set myops.allow_rental_staging='wengxxiqwtosirealghx'");
  for (const path of [
    '../../supabase/proposals/20261121104119_rental_staging_foundation.sql',
    '../../supabase/proposals/rental_trial_atomic.sql',
    '../../supabase/proposals/rental_document_management.sql',
    '../../supabase/proposals/rental_trial_upload.sql',
    '../../supabase/migrations/20261124082735_rental_bound_trial_session.sql',
  ]) await file(path);
  for (let n = 10; n < 39; n++) await query(create(n));

  const firstConnection = new URL(isolated);
  const secondConnection = new URL(isolated);
  firstConnection.searchParams.set('application_name', 'quota-first');
  secondConnection.searchParams.set('application_name', 'quota-second');
  const observe = async (name, event) => {
    for (let attempt = 0; attempt < 30; attempt++) {
      if (await query(`select count(*) from pg_stat_activity where application_name='${name}' and wait_event_type='${event}'`) === '1') return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Did not observe expected PostgreSQL wait: ' + name + ' ' + event);
  };
  const winner = run(firstConnection, '-c', 'begin; ' + create(40) + '; select pg_sleep(8); commit');
  const requests = [winner];
  let results;
  try {
    await observe('quota-first', 'Timeout');
    requests.push(run(secondConnection, '-c', create(41)));
    await observe('quota-second', 'Lock');
    results = await Promise.all(requests);
  } finally {
    await Promise.allSettled(requests);
  }
  const rows = results.map((result) => {
    const [pid, payload] = result.trim().split('|');
    return { pid, result: JSON.parse(payload) };
  });
  assert.notEqual(rows[0].pid, rows[1].pid);
  assert.equal(rows.filter(({ result }) => result.used === 30 && result.item).length, 1);
  assert.equal(rows.filter(({ result }) => result.error === 'trial_limit_reached').length, 1);
  assert.equal(await query("select count(*) from myops_rental_trial_operations where status='completed'"), '30');
  const accepted = rows[0].result.item ? 40 : 41;
  assert.equal(JSON.parse((await query(create(accepted))).split('|')[1]).replayed, true);
  console.log('Two independent PostgreSQL sessions: one final operation committed, one rejected, retry deduplicated.');
} finally {
  await run(original, '-c', 'drop database ' + database);
}
