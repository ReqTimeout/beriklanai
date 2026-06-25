-- P0-23 Tags schema
-- Tables: tags + tag_assignments (polymorphic tag-on-target)
-- Plus seed data: 8 tags across 4 categories + ~14 assignments to real clients

CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT '#64748b',
  category TEXT CHECK(category IN ('priority','status','segment','custom')) DEFAULT 'custom',
  description TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_tags_category ON tags(category);

CREATE TABLE IF NOT EXISTS tag_assignments (
  id TEXT PRIMARY KEY,
  tag_id TEXT NOT NULL,
  target_type TEXT CHECK(target_type IN ('client','invoice','keyword','campaign')) NOT NULL,
  target_id TEXT NOT NULL,
  assigned_by TEXT,
  assigned_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE,
  UNIQUE(tag_id, target_type, target_id)
);

CREATE INDEX IF NOT EXISTS idx_tag_assignments_tag ON tag_assignments(tag_id);
CREATE INDEX IF NOT EXISTS idx_tag_assignments_target ON tag_assignments(target_type, target_id);

-- Seed: 8 tags across 4 categories (priority, status, segment, custom)
-- Only insert if empty

-- Priority tags
INSERT INTO tags (id, name, color, category, description)
SELECT 'tag_vip', 'VIP', '#f59e0b', 'priority', 'Client prioritas tinggi dengan budget besar dan ROAS terbaik.'
WHERE NOT EXISTS (SELECT 1 FROM tags WHERE id='tag_vip');

INSERT INTO tags (id, name, color, category, description)
SELECT 'tag_standard', 'Standard', '#64748b', 'priority', 'Client dengan layanan reguler.'
WHERE NOT EXISTS (SELECT 1 FROM tags WHERE id='tag_standard');

-- Status tags
INSERT INTO tags (id, name, color, category, description)
SELECT 'tag_active', 'Aktif', '#10b981', 'status', 'Client dengan campaign berjalan aktif.'
WHERE NOT EXISTS (SELECT 1 FROM tags WHERE id='tag_active');

INSERT INTO tags (id, name, color, category, description)
SELECT 'tag_paused', 'Pause', '#f97316', 'status', 'Client yang sedang di-pause untuk evaluasi.'
WHERE NOT EXISTS (SELECT 1 FROM tags WHERE id='tag_paused');

-- Segment tags
INSERT INTO tags (id, name, color, category, description)
SELECT 'tag_hospitality', 'Hospitality', '#0ea5e9', 'segment', 'Industri perhotelan dan resort.'
WHERE NOT EXISTS (SELECT 1 FROM tags WHERE id='tag_hospitality');

INSERT INTO tags (id, name, color, category, description)
SELECT 'tag_properti', 'Properti', '#8b5cf6', 'segment', 'Industri properti dan real estate.'
WHERE NOT EXISTS (SELECT 1 FROM tags WHERE id='tag_properti');

INSERT INTO tags (id, name, color, category, description)
SELECT 'tag_pariwisata', 'Pariwisata', '#06b6d4', 'segment', 'Industri pariwisata dan travel.'
WHERE NOT EXISTS (SELECT 1 FROM tags WHERE id='tag_pariwisata');

INSERT INTO tags (id, name, color, category, description)
SELECT 'tag_watchlist', 'Watchlist', '#ef4444', 'custom', 'Client yang perlu dimonitor ketat (ROAS drop / spend tinggi).'
WHERE NOT EXISTS (SELECT 1 FROM tags WHERE id='tag_watchlist');

-- Seed: tag assignments to real clients
-- Real client_ids: menantu_resort, client_1774638038094 (Best Property Listing),
-- client_1774674254550 (ForYourTrip Pariwisata), client_1775882428042 (For You Tour),
-- client_1776762113649 (PT Lisaboy Gaya Cantika), client_1777823399225 (QA Smoke)

-- VIP to high-value clients
INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_001', 'tag_vip', 'client', 'menantu_resort', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_001');

INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_002', 'tag_vip', 'client', 'client_1776762113649', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_002');

-- Standard to QA
INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_003', 'tag_standard', 'client', 'client_1777823399225', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_003');

-- Aktif to running clients
INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_004', 'tag_active', 'client', 'menantu_resort', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_004');

INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_005', 'tag_active', 'client', 'client_1774638038094', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_005');

INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_006', 'tag_active', 'client', 'client_1774674254550', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_006');

-- Pause
INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_007', 'tag_paused', 'client', 'client_1777823399225', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_007');

-- Hospitality
INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_008', 'tag_hospitality', 'client', 'menantu_resort', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_008');

INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_009', 'tag_hospitality', 'client', 'client_1776762113649', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_009');

-- Properti
INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_010', 'tag_properti', 'client', 'client_1774638038094', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_010');

INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_011', 'tag_properti', 'client', 'client_1776762113649', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_011');

-- Pariwisata
INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_012', 'tag_pariwisata', 'client', 'client_1774674254550', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_012');

INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_013', 'tag_pariwisata', 'client', 'client_1775882428042', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_013');

-- Watchlist on QA smoke + tourism
INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_014', 'tag_watchlist', 'client', 'client_1777823399225', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_014');

INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by)
SELECT 'tag_a_015', 'tag_watchlist', 'client', 'client_1775882428042', 'system'
WHERE NOT EXISTS (SELECT 1 FROM tag_assignments WHERE id='tag_a_015');