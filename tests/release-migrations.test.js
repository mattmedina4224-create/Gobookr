'use strict';
// Release check for the December admin + My Business release: the four new migrations apply cleanly on a
// schema shaped like production, in either order, twice (idempotent), and keep existing rows unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Worker, MessageChannel, receiveMessageOnPort } = require('node:worker_threads');

function database() {
  const worker = process.env.TEST_PG_URL
    ? new Worker(path.join(__dirname, 'helpers/pg-url-worker.js'), { workerData: { url: process.env.TEST_PG_URL } })
    : new Worker(path.join(__dirname, 'helpers/claim-postgres-worker.js'));
  function call(op, sql, args = []) {
    const signalBuffer = new SharedArrayBuffer(4), { port1, port2 } = new MessageChannel();
    worker.postMessage({ op, sql, args, signalBuffer, responsePort: port2 }, [port2]);
    if (Atomics.wait(new Int32Array(signalBuffer), 0, 0, 60000) === 'timed-out') throw new Error('database timeout');
    const msg = receiveMessageOnPort(port1).message; port1.close();
    if (msg.error) { const err = new Error(msg.error); if (msg.code) err.code = msg.code; throw err; }
    return msg.value;
  }
  return { exec: (sql) => call('exec', sql), get: (sql) => call('get', sql), all: (sql) => call('all', sql), close: () => { try { call('close', ''); } catch (_) {} worker.terminate(); } };
}

// Only the production tables and columns these migrations touch or reference (checked against production).
const PROD_SHAPE = `
DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- Like Supabase: new public tables are granted to the API roles by default.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
CREATE TABLE users (id BIGSERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE, role TEXT NOT NULL DEFAULT 'customer');
CREATE TABLE pro_profiles (id BIGSERIAL PRIMARY KEY, user_id BIGINT REFERENCES users(id), business_name TEXT NOT NULL, city TEXT NOT NULL DEFAULT '', workplace_name TEXT NOT NULL DEFAULT '', claim_status TEXT NOT NULL DEFAULT 'unclaimed');
CREATE TABLE shops (id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, owner_user_id BIGINT REFERENCES users(id), claim_status TEXT NOT NULL DEFAULT 'unclaimed');
CREATE TABLE services (id BIGSERIAL PRIMARY KEY, pro_id BIGINT NOT NULL REFERENCES pro_profiles(id), name TEXT NOT NULL, price INTEGER NOT NULL DEFAULT 0, duration_minutes INTEGER NOT NULL DEFAULT 30);
CREATE TABLE pro_specialties (pro_id BIGINT NOT NULL REFERENCES pro_profiles(id) ON DELETE CASCADE, specialty TEXT NOT NULL);
CREATE TABLE shop_team_members (id BIGSERIAL PRIMARY KEY, shop_id BIGINT NOT NULL REFERENCES shops(id), pro_id BIGINT REFERENCES pro_profiles(id), email TEXT NOT NULL DEFAULT '', status TEXT NOT NULL CHECK (status IN ('pending','requested','accepted','declined','rejected','canceled','removed','left')), sort_order INTEGER NOT NULL DEFAULT 0);
INSERT INTO users (email, role) VALUES ('owner@example.test', 'shop_owner'), ('pro@example.test', 'pro');
INSERT INTO pro_profiles (user_id, business_name, city, workplace_name, claim_status) VALUES (2, 'Pro One', 'Denver', 'Shop One', 'claimed'), (NULL, 'Listed Two', 'Denver', 'Shop One', 'unclaimed');
INSERT INTO shops (name, owner_user_id, claim_status) VALUES ('Shop One', 1, 'claimed');
INSERT INTO services (pro_id, name, price) VALUES (1, 'Haircut', 45);
INSERT INTO pro_specialties VALUES (1, 'fades'), (1, 'beard_trim');
INSERT INTO shop_team_members (shop_id, pro_id, email, status) VALUES (1, 1, 'pro@example.test', 'accepted'), (1, NULL, 'new@example.test', 'pending');
`;
const FILES = ['20261203_ai_profile_builder.sql', '20261206_my_business_team.sql', '20261207_recruiting.sql', '20261208_business_ai_assistant.sql'];
const sql = Object.fromEntries(FILES.map((f) => [f, fs.readFileSync(path.join(__dirname, '../db/migrations', f), 'utf8')]));
const snapshot = (db) => JSON.stringify({
  users: db.all('SELECT id, email, role FROM users ORDER BY id'),
  pros: db.all('SELECT id, user_id, business_name, city, workplace_name, claim_status FROM pro_profiles ORDER BY id'),
  shops: db.all('SELECT * FROM shops ORDER BY id'),
  services: db.all('SELECT id, pro_id, name, price FROM services ORDER BY id'),
  specialties: db.all('SELECT * FROM pro_specialties ORDER BY specialty'),
  team: db.all('SELECT id, shop_id, pro_id, email, status, sort_order FROM shop_team_members ORDER BY id'),
});

for (const [label, order] of [['filename order', FILES], ['business assistant before profile builder', [FILES[3], FILES[0], FILES[1], FILES[2]]]]) {
  test(`release migrations apply cleanly and idempotently (${label})`, () => {
    const db = database();
    try {
      db.exec(PROD_SHAPE);
      const before = snapshot(db);
      for (const f of order) db.exec(sql[f]);
      for (const f of order) db.exec(sql[f]); // second run is a no-op
      assert.equal(snapshot(db), before, 'existing rows are unchanged');
      const feature = db.get("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'ai_usage_feature_check'");
      for (const f of ['profile_builder', 'business_assistant']) assert.match(feature.d, new RegExp(f));
      assert.equal(db.get("SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid = 'ai_usage'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%feature%'").n, 1, 'one feature check');
      for (const t of ['ai_usage', 'ai_profile_suggestions', 'business_ai_drafts', 'shop_job_posts', 'pro_resumes', 'job_applications', 'application_messages']) {
        assert.equal(db.get(`SELECT relrowsecurity AS r FROM pg_class WHERE oid = 'public.${t}'::regclass`).r, true, `${t} has RLS`);
        for (const role of ['anon', 'authenticated']) assert.equal(db.get(`SELECT has_table_privilege('${role}', 'public.${t}', 'SELECT') AS p`).p, false, `${role} cannot read ${t}`);
      }
      assert.deepEqual(db.all("SELECT title, invited_pro_id FROM shop_team_members ORDER BY id"), [{ title: '', invited_pro_id: null }, { title: '', invited_pro_id: null }]);
      assert.equal(db.get("SELECT count(*)::int AS n FROM services WHERE description = ''").n, 1);
      // New constraints hold.
      assert.throws(() => db.exec(`UPDATE shop_team_members SET title = '${'x'.repeat(41)}' WHERE id = 1`));
      assert.throws(() => db.exec("INSERT INTO pro_specialties VALUES (1, 'FADES')"), 'case-insensitive unique specialty');
      db.exec("INSERT INTO ai_usage (feature, status) VALUES ('business_assistant', 'ok'), ('profile_builder', 'ok')");
    } finally { db.close(); }
  });
}

test('pre-release snapshot copies every table once; schema rollback returns to the production shape', () => {
  const db = database();
  const read = (f) => fs.readFileSync(path.join(__dirname, '../db/release', f), 'utf8');
  const shape = () => JSON.stringify(db.all("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2"));
  const indexes = () => JSON.stringify(db.all("SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1"));
  try {
    db.exec(PROD_SHAPE + 'CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id BIGINT);');
    const before = snapshot(db), cols = shape(), idx = indexes();
    db.exec(read('2026-12-pre-release-backup.sql'));
    const manifest = db.all('SELECT table_name, row_count::int AS n FROM release_backup_20261207._manifest ORDER BY 1');
    assert.deepEqual(manifest.map((m) => m.table_name), ['pro_profiles', 'pro_specialties', 'services', 'shop_team_members', 'shops', 'users']);
    assert.equal(manifest.find((m) => m.table_name === 'pro_profiles').n, 2);
    assert.equal(db.get('SELECT count(*)::int AS n FROM release_backup_20261207.shop_team_members').n, 2);
    assert.throws(() => db.exec(read('2026-12-pre-release-backup.sql')), /already exists/, 'never overwrites a snapshot');
    for (const f of FILES) db.exec(sql[f]);
    db.exec("INSERT INTO shop_job_posts (shop_id, title, employment_type) VALUES (1, 'Barber', 'commission')");
    db.exec(read('2026-12-rollback-schema.sql'));
    assert.equal(shape(), cols, 'columns back to the production shape');
    assert.equal(indexes(), idx, 'indexes back to the production shape');
    assert.equal(snapshot(db), before, 'existing rows untouched by migrate + rollback');
  } finally { db.close(); }
});
