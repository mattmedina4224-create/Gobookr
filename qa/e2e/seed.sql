-- Fictional fixtures only.
INSERT INTO pro_profiles (business_name, category, city, state, workplace_name, street_address, zip_code, booking_url, claim_status, source_url, source_name, source_checked_at)
VALUES ('Avery Fade QA', 'barber', 'Denver', 'CO', 'Larimer Cuts QA', '1600 Larimer St', '80202', 'https://example.com/book/avery', 'unclaimed', 'https://example.com/source/avery', 'QA fixture', now());
INSERT INTO pro_categories (pro_id, category) SELECT id, 'barber' FROM pro_profiles WHERE business_name = 'Avery Fade QA';
INSERT INTO shops (name, city, state, street_address, zip_code, claim_status, source_url, source_name, source_checked_at, operational_status)
VALUES ('Larimer Cuts QA', 'Denver', 'CO', '1600 Larimer St', '80202', 'unclaimed', 'https://example.com/source/larimer', 'QA fixture', now(), 'verified');
INSERT INTO shop_categories (shop_id, category) SELECT id, 'barber' FROM shops WHERE name = 'Larimer Cuts QA';
