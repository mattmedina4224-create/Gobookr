-- Invented sample data for the local design-preview database only (never production).
-- Mirrors what real Tovara listings look like: most have no photos, reviews or bios.
INSERT INTO users (id, email, password_hash, role, name) VALUES
 (1, 'pro.sample@example.test', 'x', 'pro', 'Ava Moreno'),
 (2, 'owner.sample@example.test', 'x', 'customer', 'Jordan Ellis'),
 (3, 'customer.sample@example.test', 'x', 'customer', 'Sam Rivera');
SELECT setval('users_id_seq', 10);
INSERT INTO sessions (token, user_id, csrf_token, expires_at) VALUES
 ('design-pro-session', 1, 'csrf-pro', now() + interval '2 days'),
 ('design-owner-session', 2, 'csrf-owner', now() + interval '2 days'),
 ('design-customer-session', 3, 'csrf-customer', now() + interval '2 days');

INSERT INTO pro_profiles (id, user_id, business_name, category, bio, city, state, workplace_name, street_address, zip_code, latitude, longitude, booking_url, claim_status, source_url, source_name, source_checked_at, onboarding_completed, years_experience, price_min, price_max, instagram_url) VALUES
 (1, 1, 'Ava Moreno', 'stylist', 'Lived-in color, soft layers and curly cuts. Ten years behind the chair, the last four at Juniper Studio on Tennyson.', 'Denver', 'CO', 'Juniper Studio', '4120 Tennyson St', '80212', 39.7741, -105.0436, 'https://example.com/book/ava', 'claimed', NULL, NULL, NULL, 1, 10, 65, 240, 'https://instagram.com/example'),
 (2, NULL, 'Marcus Hale', 'barber', '', 'Denver', 'CO', 'North Line Barbers', '2905 Huron St', '80202', 39.7609, -104.9942, 'https://example.com/book/marcus', 'unclaimed', 'https://example.com/source/marcus', 'Booksy', now() - interval '20 days', 0, 0, 0, 0, ''),
 (3, NULL, 'Priya Shah', 'eyebrow_technician', '', 'Denver', 'CO', 'Arch & Thread', '1550 Platte St', '80202', 39.7587, -105.0075, 'https://example.com/book/priya', 'unclaimed', 'https://example.com/source/priya', 'GlossGenius', now() - interval '12 days', 0, 0, 0, 0, ''),
 (4, NULL, 'Lena Brooks', 'nail_technician', '', 'Denver', 'CO', 'Polish Room', '300 S Broadway', '80209', 39.7116, -104.9874, 'https://example.com/book/lena', 'unclaimed', 'https://example.com/source/lena', 'Vagaro', now() - interval '30 days', 0, 0, 0, 0, ''),
 (5, NULL, 'Diego Vargas', 'barber', '', 'Denver', 'CO', 'North Line Barbers', '2905 Huron St', '80202', 39.7609, -104.9942, 'https://example.com/book/diego', 'unclaimed', 'https://example.com/source/diego', 'SQUIRE', now() - interval '9 days', 0, 0, 0, 0, ''),
 (6, NULL, 'Hannah Kim', 'eyelash_technician', '', 'Denver', 'CO', 'Lash Lab Denver', '2400 E 3rd Ave', '80206', 39.7193, -104.9590, 'https://example.com/book/hannah', 'unclaimed', 'https://example.com/source/hannah', 'GlossGenius', now() - interval '15 days', 0, 0, 0, 0, ''),
 (7, NULL, 'Noah Bennett', 'massage_therapist', '', 'Denver', 'CO', 'Stillwater Massage', '1700 Lincoln St', '80203', 39.7440, -104.9861, 'https://example.com/book/noah', 'unclaimed', 'https://example.com/source/noah', 'Square Appointments', now() - interval '18 days', 0, 0, 0, 0, ''),
 (8, NULL, 'Sofia Reyes', 'colorist', '', 'Denver', 'CO', 'Juniper Studio', '4120 Tennyson St', '80212', 39.7741, -105.0436, 'https://example.com/book/sofia', 'unclaimed', 'https://example.com/source/sofia', 'Vagaro', now() - interval '7 days', 0, 0, 0, 0, ''),
 (9, NULL, 'Theo Park', 'tattoo_artist', '', 'Denver', 'CO', 'Ironwood Tattoo', '18 S Broadway', '80209', 39.7155, -104.9875, 'https://example.com/book/theo', 'unclaimed', 'https://example.com/source/theo', 'Square Appointments', now() - interval '25 days', 0, 0, 0, 0, ''),
 (10, NULL, 'Camille Durand', 'waxing_specialist', '', 'Denver', 'CO', 'Smooth Skin Studio', '3000 E 1st Ave', '80206', 39.7175, -104.9530, 'https://example.com/book/camille', 'unclaimed', 'https://example.com/source/camille', 'Booksy', now() - interval '11 days', 0, 0, 0, 0, ''),
 (11, NULL, 'Rosa Jimenez', 'stylist', '', 'Denver', 'CO', 'Juniper Studio', '4120 Tennyson St', '80212', 39.7741, -105.0436, 'https://example.com/book/rosa', 'unclaimed', 'https://example.com/source/rosa', 'Vagaro', now() - interval '6 days', 0, 0, 0, 0, ''),
 (12, NULL, 'Elijah Ward', 'barber', '', 'Aurora', 'CO', 'Fade Factory', '15200 E 6th Ave', '80011', 39.7254, -104.8106, 'https://example.com/book/elijah', 'unclaimed', 'https://example.com/source/elijah', 'Booksy', now() - interval '21 days', 0, 0, 0, 0, ''),
 (13, NULL, 'Mia Thompson', 'makeup_artist', '', 'Denver', 'CO', '', '', '80218', NULL, NULL, 'https://example.com/book/mia', 'unclaimed', 'https://example.com/source/mia', 'GlossGenius', now() - interval '14 days', 0, 0, 0, 0, ''),
 (14, NULL, 'Grace Liu', 'nail_technician', '', 'Lakewood', 'CO', 'Belmar Nail Bar', '7400 W Alaska Dr', '80226', 39.7080, -105.0810, 'https://example.com/book/grace', 'unclaimed', 'https://example.com/source/grace', 'Vagaro', now() - interval '10 days', 0, 0, 0, 0, '');
SELECT setval('pro_profiles_id_seq', 50);
INSERT INTO pro_categories (pro_id, category) VALUES (1,'stylist'),(1,'colorist'),(2,'barber'),(3,'eyebrow_technician'),(4,'nail_technician'),(5,'barber'),(6,'eyelash_technician'),(7,'massage_therapist'),(8,'colorist'),(9,'tattoo_artist'),(10,'waxing_specialist'),(11,'stylist'),(12,'barber'),(13,'makeup_artist'),(14,'nail_technician');
INSERT INTO pro_specialties (pro_id, specialty) VALUES (1,'balayage'),(1,'curly-hair'),(2,'skin-fade'),(5,'beard-shaping'),(6,'lash-extensions');
INSERT INTO services (pro_id, name, price, duration_minutes, description) VALUES
 (1, 'Women''s cut and style', 85, 60, 'Consultation, wash, precision cut and blowout.'),
 (1, 'Lived-in balayage', 240, 180, ''),
 (1, 'Curly cut', 95, 75, '');
INSERT INTO subscriptions (pro_id, status) VALUES (1, 'trialing');
INSERT INTO reviews (pro_id, customer_id, rating, comment) VALUES (1, 3, 5, 'Ava listened and my color grew out beautifully.');

INSERT INTO shops (id, owner_user_id, name, description, city, state, street_address, zip_code, phone, website_url, booking_url, claim_status, source_name, source_url, source_checked_at, latitude, longitude, operational_status, tagline, neighborhood, hours, specialties, amenities, profile_published_at) VALUES
 (1, 2, 'Juniper Studio', 'A light-filled hair studio on Tennyson Street focused on lived-in color, modern cuts and curly hair.', 'Denver', 'CO', '4120 Tennyson St', '80212', '(303) 555-0142', 'https://example.com/juniper', 'https://example.com/book/juniper', 'claimed', NULL, NULL, NULL, 39.7741, -105.0436, 'verified', 'Lived-in color and modern cuts', 'Berkeley', '{"mon":{"closed":true},"tue":{"open":"10:00","close":"19:00"},"wed":{"open":"10:00","close":"19:00"},"thu":{"open":"10:00","close":"20:00"},"fri":{"open":"09:00","close":"18:00"},"sat":{"open":"09:00","close":"16:00"},"sun":{"closed":true}}', '["Balayage","Curly hair","Color correction"]', '["Wheelchair accessible","Street parking"]', now() - interval '10 days'),
 (2, NULL, 'North Line Barbers', '', 'Denver', 'CO', '2905 Huron St', '80202', '(303) 555-0187', 'https://example.com/northline', '', 'unclaimed', 'Colorado DORA Shop Registration', 'https://example.com/source/northline', now() - interval '20 days', 39.7609, -104.9942, 'verified', '', '', '{}', '[]', '[]', NULL),
 (3, NULL, 'Polish Room', '', 'Denver', 'CO', '300 S Broadway', '80209', '', 'https://example.com/polish', '', 'unclaimed', 'OpenStreetMap contributors', 'https://example.com/source/polish', now() - interval '8 days', 39.7116, -104.9874, 'verified', '', '', '{}', '[]', '[]', NULL),
 (4, NULL, 'Stillwater Massage', '', 'Denver', 'CO', '1700 Lincoln St', '80203', '(720) 555-0110', 'https://example.com/stillwater', '', 'unclaimed', 'OpenStreetMap contributors', 'https://example.com/source/stillwater', now() - interval '8 days', 39.7440, -104.9861, 'verified', '', '', '{}', '[]', '[]', NULL),
 (5, NULL, 'Lash Lab Denver', '', 'Denver', 'CO', '2400 E 3rd Ave', '80206', '', 'https://example.com/lashlab', '', 'unclaimed', 'Colorado DORA Shop Registration', 'https://example.com/source/lashlab', now() - interval '8 days', 39.7193, -104.9590, 'verified', '', '', '{}', '[]', '[]', NULL);
SELECT setval('shops_id_seq', 50);
INSERT INTO shop_categories (shop_id, category, source) VALUES (1,'stylist','owner'),(1,'colorist','owner'),(2,'barber','registered_name'),(3,'nail_technician','map_tag_or_name'),(4,'massage_therapist','map_tag_or_name'),(5,'eyelash_technician','registered_name');
INSERT INTO shop_services (shop_id, category, name, description, price_cents, price_type, duration_minutes, sort_order) VALUES
 (1, 'stylist', 'Haircut and style', 'Consultation, wash, cut and finish.', 7500, 'from', 60, 1),
 (1, 'colorist', 'Lived-in balayage', 'Hand-painted highlights with toner.', 22000, 'from', 180, 2),
 (1, 'colorist', 'Root touch-up', '', 9500, 'fixed', 90, 3),
 (1, 'colorist', 'Gloss and treatment', '', 6000, 'fixed', 45, 4);
INSERT INTO shop_subscriptions (shop_id, status) VALUES (1, 'inactive');
INSERT INTO shop_team_members (shop_id, email, pro_id, status, accepted_at, sort_order, title) VALUES
 (1, 'pro.sample@example.test', 1, 'accepted', now() - interval '9 days', 1, 'Senior stylist'),
 (1, 'sofia@example.test', 8, 'accepted', now() - interval '5 days', 2, 'Colorist'),
 (1, 'rosa@example.test', 11, 'pending', NULL, 3, '');
INSERT INTO shop_job_posts (shop_id, title, specialties, employment_type, compensation, location, schedule, description, status) VALUES
 (1, 'Booth renter, stylist', '{stylist}', 'booth_rental', '$275/week', 'Denver, CO', 'Flexible', 'Join a calm, color-focused studio.', 'open');
INSERT INTO pro_events (pro_id, event_type, created_at) SELECT 1, CASE WHEN g % 4 = 0 THEN 'booking_click' ELSE 'profile_view' END, now() - (g || ' hours')::interval FROM generate_series(1, 90) g;
INSERT INTO shop_events (shop_id, event_type, created_at) SELECT 1, CASE WHEN g % 5 = 0 THEN 'booking_click' ELSE 'profile_view' END, now() - (g || ' hours')::interval FROM generate_series(1, 60) g;
