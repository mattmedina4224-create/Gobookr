-- Invented sample barbershop for the scheduler preview and its end-to-end test (never production).
-- Loaded after tests/fixtures/design/schema.sql + seed.sql and db/migrations/20261231_shop_scheduler.sql.
-- Accounts: owner = Jordan Ellis (session design-owner-session); manager = Riley Cole; staff = Jamal Ortiz.
INSERT INTO users (id, email, password_hash, role, name) VALUES
 (40, 'manager.sample@example.test', 'x', 'pro', 'Riley Cole'),
 (41, 'staff.sample@example.test', 'x', 'pro', 'Jamal Ortiz'),
 (42, 'barber3.sample@example.test', 'x', 'pro', 'Andre Lewis'),
 (43, 'outsider.sample@example.test', 'x', 'pro', 'Kai Morgan')
ON CONFLICT (id) DO NOTHING;
INSERT INTO sessions (token, user_id, csrf_token, expires_at) VALUES
 ('sched-manager-session', 40, 'csrf-manager', now() + interval '2 days'),
 ('sched-staff-session', 41, 'csrf-staff', now() + interval '2 days'),
 ('sched-outsider-session', 43, 'csrf-outsider', now() + interval '2 days')
ON CONFLICT DO NOTHING;

INSERT INTO pro_profiles (id, user_id, business_name, category, bio, city, state, workplace_name, claim_status, onboarding_completed) VALUES
 (40, 40, 'Riley Cole', 'barber', '', 'Castle Rock', 'CO', 'Sample Barber Co.', 'claimed', 1),
 (41, 41, 'Jamal Ortiz', 'barber', '', 'Castle Rock', 'CO', 'Sample Barber Co.', 'claimed', 1),
 (42, 42, 'Andre Lewis', 'barber', '', 'Castle Rock', 'CO', 'Sample Barber Co.', 'claimed', 1),
 (43, 43, 'Kai Morgan', 'barber', '', 'Denver', 'CO', '', 'claimed', 1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO shops (id, owner_user_id, name, description, city, state, street_address, zip_code, phone, booking_url, claim_status, latitude, longitude, operational_status, hours, specialties, amenities, profile_published_at, timezone) VALUES
 (50, 2, 'Sample Barber Co.', 'Invented barbershop used to preview the Tovara calendar.', 'Castle Rock', 'CO', '100 Sample St', '80104', '(303) 555-0199', 'https://example.com/book/sample', 'claimed', 39.3722, -104.8561, 'verified', '{}', '[]', '[]', now(), 'America/Denver')
ON CONFLICT (id) DO NOTHING;

INSERT INTO shop_services (id, shop_id, category, name, price_cents, price_type, duration_minutes, sort_order) VALUES
 (500, 50, 'barber', 'Haircut', 4000, 'fixed', 30, 1),
 (501, 50, 'barber', 'Skin fade', 4500, 'fixed', 45, 2),
 (502, 50, 'barber', 'Beard trim', 2000, 'fixed', 15, 3),
 (503, 50, 'barber', 'Haircut and beard', 5500, 'fixed', 45, 4),
 (504, 50, 'barber', 'Kids cut', 3000, 'fixed', 30, 5)
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('shop_services', 'id'), GREATEST(600, (SELECT MAX(id) FROM shop_services)));

INSERT INTO shop_team_members (id, shop_id, email, pro_id, status, accepted_at, sort_order, title, schedule_role) VALUES
 (500, 50, 'manager.sample@example.test', 40, 'accepted', now() - interval '30 days', 1, 'Shop manager', 'manager'),
 (501, 50, 'staff.sample@example.test', 41, 'accepted', now() - interval '20 days', 2, 'Barber', 'staff'),
 (502, 50, 'barber3.sample@example.test', 42, 'accepted', now() - interval '10 days', 3, 'Barber', 'staff')
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('shop_team_members', 'id'), GREATEST(600, (SELECT MAX(id) FROM shop_team_members)));

-- Every day 9:00–18:00 (Saturday 8:00–16:00), lunch 12:00–12:30. Andre is off Sundays and Mondays.
INSERT INTO schedule_staff (member_id, shop_id, online_booking) VALUES (500, 50, TRUE), (501, 50, TRUE), (502, 50, TRUE) ON CONFLICT DO NOTHING;
INSERT INTO schedule_hours (member_id, shop_id, weekday, start_min, end_min)
SELECT m, 50, w, CASE WHEN w = 6 THEN 480 ELSE 540 END, CASE WHEN w = 6 THEN 960 ELSE 1080 END
FROM unnest(ARRAY[500, 501, 502]) m, generate_series(0, 6) w WHERE NOT (m = 502 AND w IN (0, 1)) ON CONFLICT DO NOTHING;
INSERT INTO schedule_breaks (member_id, shop_id, weekday, start_min, end_min, label)
SELECT member_id, 50, weekday, 720, 750, 'Lunch' FROM schedule_hours WHERE shop_id = 50 ON CONFLICT DO NOTHING;
INSERT INTO schedule_member_services (member_id, service_id, shop_id)
SELECT m, s, 50 FROM unnest(ARRAY[500, 501, 502]) m, unnest(ARRAY[500, 501, 502, 503, 504]) s WHERE NOT (m = 502 AND s = 504) ON CONFLICT DO NOTHING;

-- A few test appointments today (local time).
INSERT INTO schedule_entries (shop_id, member_id, kind, starts_at, ends_at, service_id, service_name, price_cents, customer_name, customer_phone, source, is_test)
SELECT 50, m, k, ((now() AT TIME ZONE 'America/Denver')::date + st) AT TIME ZONE 'America/Denver', ((now() AT TIME ZONE 'America/Denver')::date + st + make_interval(mins => d)) AT TIME ZONE 'America/Denver', s, n, p, c, '(303) 555-0100', src, TRUE
FROM (VALUES
  (500, 'appointment', time '09:30', 30, 500, 'Haircut', 4000, 'Chris P.', 'staff'),
  (500, 'appointment', time '10:30', 45, 501, 'Skin fade', 4500, 'Mateo R.', 'online'),
  (501, 'appointment', time '09:00', 45, 503, 'Haircut and beard', 5500, 'Devon W.', 'online'),
  (501, 'walk_in', time '11:00', 30, 500, 'Haircut', 4000, 'Walk-in', 'walk_in'),
  (502, 'appointment', time '14:00', 30, 504, 'Kids cut', 3000, 'Liam (age 7)', 'staff')
) AS x(m, k, st, d, s, n, p, c, src)
WHERE EXTRACT(DOW FROM (now() AT TIME ZONE 'America/Denver')) NOT IN (0, 1) OR m <> 502;
INSERT INTO schedule_entries (shop_id, member_id, kind, starts_at, ends_at, block_reason, source, is_test)
SELECT 50, 502, 'block', ((now() AT TIME ZONE 'America/Denver')::date + time '16:00') AT TIME ZONE 'America/Denver', ((now() AT TIME ZONE 'America/Denver')::date + time '18:00') AT TIME ZONE 'America/Denver', 'Time off', 'staff', TRUE
WHERE EXTRACT(DOW FROM (now() AT TIME ZONE 'America/Denver')) NOT IN (0, 1);
