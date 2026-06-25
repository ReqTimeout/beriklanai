-- P0-22 Teams schema
-- Tables: teams + team_members + team_assignments
-- Plus seed data: 3 teams (Google Ads / SEO / Content) with members + client assignments

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  status TEXT CHECK(status IN ('active','archived')) DEFAULT 'active',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_teams_status ON teams(status);

CREATE TABLE IF NOT EXISTS team_members (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  member_name TEXT NOT NULL,
  member_email TEXT,
  role TEXT CHECK(role IN ('lead','member')) DEFAULT 'member',
  joined_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_team_members_team ON team_members(team_id);
CREATE INDEX IF NOT EXISTS idx_team_members_role ON team_members(role);

CREATE TABLE IF NOT EXISTS team_assignments (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  role TEXT CHECK(role IN ('primary','supporting')) DEFAULT 'primary',
  assigned_at TEXT DEFAULT CURRENT_TIMESTAMP,
  assigned_by TEXT,
  FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  FOREIGN KEY (client_id) REFERENCES clients(client_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_team_assignments_team ON team_assignments(team_id);
CREATE INDEX IF NOT EXISTS idx_team_assignments_client ON team_assignments(client_id);

-- Seed: 3 teams (Google Ads, SEO, Content) with members and client assignments
-- Only insert if empty
INSERT INTO teams (id, name, description, status)
SELECT 'team_google_ads', 'Google Ads Division', 'Tim yang handle iklan Google Ads (Search, Display, YouTube).', 'active'
WHERE NOT EXISTS (SELECT 1 FROM teams WHERE id='team_google_ads');

INSERT INTO teams (id, name, description, status)
SELECT 'team_seo', 'SEO Division', 'Tim yang handle SEO on-page, off-page, dan content optimization.', 'active'
WHERE NOT EXISTS (SELECT 1 FROM teams WHERE id='team_seo');

INSERT INTO teams (id, name, description, status)
SELECT 'team_content', 'Content Division', 'Tim yang handle produksi konten (artikel, landing page, copywriting).', 'active'
WHERE NOT EXISTS (SELECT 1 FROM teams WHERE id='team_content');

-- Team members (real-name style Indonesian names for realism)
-- Google Ads team
INSERT INTO team_members (id, team_id, member_name, member_email, role)
SELECT 'tm_gga_andi', 'team_google_ads', 'Andi Pratama', 'andi@agencyos.id', 'lead'
WHERE NOT EXISTS (SELECT 1 FROM team_members WHERE id='tm_gga_andi');

INSERT INTO team_members (id, team_id, member_name, member_email, role)
SELECT 'tm_gga_sari', 'team_google_ads', 'Sari Wulandari', 'sari@agencyos.id', 'member'
WHERE NOT EXISTS (SELECT 1 FROM team_members WHERE id='tm_gga_sari');

INSERT INTO team_members (id, team_id, member_name, member_email, role)
SELECT 'tm_gga_budi', 'team_google_ads', 'Budi Santoso', 'budi@agencyos.id', 'member'
WHERE NOT EXISTS (SELECT 1 FROM team_members WHERE id='tm_gga_budi');

-- SEO team
INSERT INTO team_members (id, team_id, member_name, member_email, role)
SELECT 'tm_seo_dewi', 'team_seo', 'Dewi Lestari', 'dewi@agencyos.id', 'lead'
WHERE NOT EXISTS (SELECT 1 FROM team_members WHERE id='tm_seo_dewi');

INSERT INTO team_members (id, team_id, member_name, member_email, role)
SELECT 'tm_seo_riko', 'team_seo', 'Riko Hartono', 'riko@agencyos.id', 'member'
WHERE NOT EXISTS (SELECT 1 FROM team_members WHERE id='tm_seo_riko');

-- Content team
INSERT INTO team_members (id, team_id, member_name, member_email, role)
SELECT 'tm_ctn_maya', 'team_content', 'Maya Anggraini', 'maya@agencyos.id', 'lead'
WHERE NOT EXISTS (SELECT 1 FROM team_members WHERE id='tm_ctn_maya');

INSERT INTO team_members (id, team_id, member_name, member_email, role)
SELECT 'tm_ctn_bayu', 'team_content', 'Bayu Setiawan', 'bayu@agencyos.id', 'member'
WHERE NOT EXISTS (SELECT 1 FROM team_members WHERE id='tm_ctn_bayu');

INSERT INTO team_members (id, team_id, member_name, member_email, role)
SELECT 'tm_ctn_nia', 'team_content', 'Nia Ramadhani', 'nia@agencyos.id', 'member'
WHERE NOT EXISTS (SELECT 1 FROM team_members WHERE id='tm_ctn_nia');

-- Team assignments: which team handles which client
-- Google Ads → menantu_resort, PT Lisaboy
INSERT INTO team_assignments (id, team_id, client_id, role, assigned_by)
SELECT 'ta_gga_menantu', 'team_google_ads', 'menantu_resort', 'primary', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM team_assignments WHERE id='ta_gga_menantu');

INSERT INTO team_assignments (id, team_id, client_id, role, assigned_by)
SELECT 'ta_gga_lisaboy', 'team_google_ads', 'client_1776762113649', 'primary', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM team_assignments WHERE id='ta_gga_lisaboy');

-- SEO → Best Property Listing, ForYourTrip
INSERT INTO team_assignments (id, team_id, client_id, role, assigned_by)
SELECT 'ta_seo_listing', 'team_seo', 'client_1774638038094', 'primary', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM team_assignments WHERE id='ta_seo_listing');

INSERT INTO team_assignments (id, team_id, client_id, role, assigned_by)
SELECT 'ta_seo_foryourtrip', 'team_seo', 'client_1774674254550', 'primary', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM team_assignments WHERE id='ta_seo_foryourtrip');

-- Content → For You Tour, QA Smoke (supporting role for some Google Ads clients)
INSERT INTO team_assignments (id, team_id, client_id, role, assigned_by)
SELECT 'ta_ctn_foryoutour', 'team_content', 'client_1775882428042', 'primary', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM team_assignments WHERE id='ta_ctn_foryoutour');

INSERT INTO team_assignments (id, team_id, client_id, role, assigned_by)
SELECT 'ta_ctn_qasmoke', 'team_content', 'client_1777823399225', 'primary', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM team_assignments WHERE id='ta_ctn_qasmoke');

-- Cross-team supporting assignments (Google Ads → Content support on Menantu)
INSERT INTO team_assignments (id, team_id, client_id, role, assigned_by)
SELECT 'ta_ctn_menantu_supp', 'team_content', 'menantu_resort', 'supporting', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM team_assignments WHERE id='ta_ctn_menantu_supp');

INSERT INTO team_assignments (id, team_id, client_id, role, assigned_by)
SELECT 'ta_seo_lisaboy_supp', 'team_seo', 'client_1776762113649', 'supporting', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM team_assignments WHERE id='ta_seo_lisaboy_supp');
