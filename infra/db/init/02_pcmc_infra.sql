-- ============================================================
-- PCMC Infrastructure Decision Intelligence Platform
-- Migration: 02_pcmc_infra.sql
-- Runs AFTER 01_init.sql (extensions, environmental schema,
-- scenarios schema, and decisions schema already exist).
-- ============================================================

-- ============================================================
-- SECTION 1: New Schemas
-- (decisions schema already created in 01_init.sql — skip on conflict)
-- ============================================================

CREATE SCHEMA IF NOT EXISTS projects;
CREATE SCHEMA IF NOT EXISTS climate;
CREATE SCHEMA IF NOT EXISTS infrastructure;

-- decisions schema already exists; silently continue
DO $$ BEGIN
    CREATE SCHEMA decisions;
EXCEPTION WHEN duplicate_schema THEN
    RAISE NOTICE 'Schema "decisions" already exists, skipping.';
END $$;


-- ============================================================
-- SECTION 2: projects.requests
-- Every officer's natural-language project request + parsed fields
-- ============================================================

CREATE TABLE IF NOT EXISTS projects.requests (
    id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),

    -- Officer identity
    officer_name          TEXT NOT NULL,
    officer_email         TEXT,

    -- Raw & parsed request
    raw_request           TEXT NOT NULL,                  -- original free-text query
    project_type          TEXT NOT NULL,                  -- road|metro|water_line|park|bridge|drainage
    location_description  TEXT,                           -- e.g. "Nigdi to Akurdi"

    -- Spatial extents (WGS84 / EPSG:4326)
    start_point           GEOMETRY(Point,   4326),
    end_point             GEOMETRY(Point,   4326),
    affected_area         GEOMETRY(Polygon, 4326),

    -- Budget & schedule
    budget_crores         NUMERIC(12, 2),
    deadline_months       INT,

    -- Multi-objective priority weights (must sum to 1.0)
    priority_flood        NUMERIC(4, 2) DEFAULT 0.25,     -- weight for flood resilience
    priority_heat         NUMERIC(4, 2) DEFAULT 0.25,     -- weight for heat island reduction
    priority_traffic      NUMERIC(4, 2) DEFAULT 0.25,     -- weight for traffic improvement
    priority_cost         NUMERIC(4, 2) DEFAULT 0.25,     -- weight for cost efficiency

    -- Green infrastructure preferences
    green_infra_requested BOOLEAN       DEFAULT TRUE,

    -- Freeform constraints / officer notes
    special_constraints   JSONB         DEFAULT '{}',
    location_meta         JSONB         DEFAULT '{}',
    climate_rules         JSONB         DEFAULT '{}',
    summary               TEXT,

    -- Workflow state: pending → analyzing → complete → approved
    status                TEXT          DEFAULT 'pending',

    created_at            TIMESTAMPTZ   DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_requests_project_type
    ON projects.requests (project_type);
CREATE INDEX IF NOT EXISTS idx_requests_status
    ON projects.requests (status);
CREATE INDEX IF NOT EXISTS idx_requests_start_point
    ON projects.requests USING GIST (start_point);
CREATE INDEX IF NOT EXISTS idx_requests_affected_area
    ON projects.requests USING GIST (affected_area);
CREATE INDEX IF NOT EXISTS idx_requests_created_at
    ON projects.requests (created_at DESC);


-- ============================================================
-- SECTION 3: projects.historical
-- Completed PCMC projects used for model training / benchmarking
-- ============================================================

CREATE TABLE IF NOT EXISTS projects.historical (
    id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),

    -- Project identity
    project_name            TEXT,
    project_type            TEXT,                          -- road|metro|water_line|park|bridge|drainage
    location_description    TEXT,
    ward_no                 TEXT,

    -- Spatial trace (LineString for linear infra; nullable for areas)
    geometry                GEOMETRY(LineString, 4326),
    length_km               NUMERIC(8,  2),

    -- Physical dimensions
    width_before_m          NUMERIC(5,  2),
    width_after_m           NUMERIC(5,  2),

    -- Financials
    budget_crores           NUMERIC(12, 2),
    actual_cost_crores      NUMERIC(12, 2),
    duration_months         INT,

    -- Green / climate outcomes
    trees_planted           INT           DEFAULT 0,
    canopy_area_m2          NUMERIC(10, 2) DEFAULT 0,
    heat_reduction_c        NUMERIC(5,  2) DEFAULT 0,     -- measured temperature drop (°C)
    traffic_change_pct      NUMERIC(5,  2),               -- negative = improvement
    flood_risk_change_pct   NUMERIC(5,  2),               -- negative = improvement
    carbon_offset_t_per_yr  NUMERIC(8,  2),

    -- Timestamps / notes
    completed_at            DATE,
    notes                   TEXT
);

CREATE INDEX IF NOT EXISTS idx_historical_project_type
    ON projects.historical (project_type);
CREATE INDEX IF NOT EXISTS idx_historical_ward_no
    ON projects.historical (ward_no);
CREATE INDEX IF NOT EXISTS idx_historical_geometry
    ON projects.historical USING GIST (geometry);
CREATE INDEX IF NOT EXISTS idx_historical_completed_at
    ON projects.historical (completed_at DESC);


-- ============================================================
-- SECTION 4: infrastructure.tree_species
-- Catalog of tree species recommended for PCMC green infra
-- ============================================================

CREATE TABLE IF NOT EXISTS infrastructure.tree_species (
    id                          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),

    -- Taxonomy / common names
    species_name                TEXT NOT NULL,             -- scientific name
    local_name                  TEXT,                      -- Marathi / Hindi common name

    -- Economics
    cost_per_sapling_inr        NUMERIC(8,  2),

    -- Physical characteristics at maturity
    mature_canopy_radius_m      NUMERIC(5,  2),            -- canopy radius (m)
    growth_years_to_maturity    INT,

    -- Climate impact
    co2_sequestration_kg_per_yr NUMERIC(8,  2),
    heat_reduction_factor       NUMERIC(5,  4),            -- °C reduction per 100 m² canopy

    -- Maintenance requirements
    water_requirement_lt_per_day NUMERIC(6, 2),

    -- Suitability flags
    suitable_for_roads          BOOLEAN DEFAULT TRUE,
    suitable_for_metro          BOOLEAN DEFAULT TRUE,
    native_to_maharashtra       BOOLEAN DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_tree_species_name
    ON infrastructure.tree_species (species_name);
CREATE INDEX IF NOT EXISTS idx_tree_species_native
    ON infrastructure.tree_species (native_to_maharashtra);


-- ============================================================
-- SECTION 5: climate.rules
-- PCMC climate policy rules per project type
-- ============================================================

CREATE TABLE IF NOT EXISTS climate.rules (
    id                          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),

    -- Rule identity
    rule_name                   TEXT NOT NULL,
    project_type                TEXT NOT NULL,             -- road|metro|water_line|park|bridge|drainage

    -- Green / permeable cover requirements
    min_tree_strip_m            NUMERIC(5,  2) DEFAULT 0,  -- mandatory green strip width (m)
    min_green_cover_pct         NUMERIC(5,  2) DEFAULT 0,  -- % project area that must be green
    max_impervious_pct          NUMERIC(5,  2) DEFAULT 100,-- max % hard/impervious surface
    required_permeable_paving_pct NUMERIC(5, 2) DEFAULT 0, -- % paving that must be permeable

    -- Road-specific
    max_road_width_m            NUMERIC(5,  2),

    -- Carbon & flood constraints
    min_carbon_offset_t_per_km  NUMERIC(8,  2) DEFAULT 0,
    max_flood_risk_increase_pct NUMERIC(5,  2) DEFAULT 5,  -- negative = must reduce

    -- Metadata
    notes                       TEXT,
    effective_from              DATE DEFAULT CURRENT_DATE
);

CREATE INDEX IF NOT EXISTS idx_climate_rules_project_type
    ON climate.rules (project_type);


-- ============================================================
-- SECTION 6: decisions.project_candidates
-- Pareto-optimal design candidates produced by the optimiser
-- ============================================================

CREATE TABLE IF NOT EXISTS decisions.project_candidates (
    id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),

    -- Link back to the originating request
    request_id              UUID REFERENCES projects.requests(id) ON DELETE CASCADE,

    -- Ranking within this request (1 = best overall)
    candidate_rank          INT,

    -- Human-readable design narrative
    design_title            TEXT,
    design_summary          TEXT,

    -- Physical design parameters
    road_width_increase_m   NUMERIC(5,  2) DEFAULT 0,
    tree_strip_width_m      NUMERIC(5,  2) DEFAULT 0,
    tree_species_id         UUID REFERENCES infrastructure.tree_species(id),
    tree_species_name       TEXT,
    trees_count             INT            DEFAULT 0,
    permeable_paving_pct    NUMERIC(5,  2) DEFAULT 0,

    -- Cost projection
    estimated_cost_crores   NUMERIC(12, 2),
    cost_headroom_crores    NUMERIC(12, 2),               -- budget − estimated cost

    -- Predicted outcomes
    flood_risk_change_pct   NUMERIC(5,  2),
    heat_reduction_c        NUMERIC(5,  2),
    traffic_change_pct      NUMERIC(5,  2),
    carbon_offset_t_per_yr  NUMERIC(8,  2),
    implementation_months   INT,

    -- Composite scores (0–1)
    resilience_score        NUMERIC(5,  3),
    environment_score       NUMERIC(5,  3),
    cost_score              NUMERIC(5,  3),
    overall_score           NUMERIC(5,  3),

    -- Nugen AI plain-English explanation for the officer
    nugen_ai_brief          TEXT,

    -- Workflow flags
    is_recommended          BOOLEAN        DEFAULT FALSE,
    created_at              TIMESTAMPTZ    DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_candidates_request_id
    ON decisions.project_candidates (request_id);
CREATE INDEX IF NOT EXISTS idx_candidates_rank
    ON decisions.project_candidates (request_id, candidate_rank);
CREATE INDEX IF NOT EXISTS idx_candidates_overall_score
    ON decisions.project_candidates (overall_score DESC);
CREATE INDEX IF NOT EXISTS idx_candidates_recommended
    ON decisions.project_candidates (is_recommended) WHERE is_recommended = TRUE;


-- ============================================================
-- SECTION 7: decisions.chosen
-- Final approved design selected by an officer
-- ============================================================

CREATE TABLE IF NOT EXISTS decisions.chosen (
    id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),

    -- Links
    request_id          UUID REFERENCES projects.requests(id)              ON DELETE CASCADE,
    candidate_id        UUID REFERENCES decisions.project_candidates(id),

    -- Approval metadata
    officer_name        TEXT,
    approval_notes      TEXT,
    approved_at         TIMESTAMPTZ DEFAULT now(),

    -- As-built document tracking
    as_built_uploaded   BOOLEAN DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_chosen_request_id
    ON decisions.chosen (request_id);
CREATE INDEX IF NOT EXISTS idx_chosen_candidate_id
    ON decisions.chosen (candidate_id);
CREATE INDEX IF NOT EXISTS idx_chosen_approved_at
    ON decisions.chosen (approved_at DESC);


-- ============================================================
-- SECTION 8: decisions.feedback
-- Post-construction actual measurements vs. predictions
-- ============================================================

CREATE TABLE IF NOT EXISTS decisions.feedback (
    id                          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),

    -- Link to the approved design
    chosen_id                   UUID REFERENCES decisions.chosen(id),

    -- Measured actuals
    actual_cost_crores          NUMERIC(12, 2),
    actual_duration_months      INT,
    actual_heat_reduction_c     NUMERIC(5,  2),
    actual_traffic_change_pct   NUMERIC(5,  2),
    trees_actually_planted      INT,

    -- Officer satisfaction
    officer_rating              INT CHECK (officer_rating BETWEEN 1 AND 5),
    feedback_notes              TEXT,

    recorded_at                 TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_feedback_chosen_id
    ON decisions.feedback (chosen_id);
CREATE INDEX IF NOT EXISTS idx_feedback_recorded_at
    ON decisions.feedback (recorded_at DESC);


-- ============================================================
-- SECTION 9: Seed Data — infrastructure.tree_species
-- 8 species well-suited to Pimpri-Chinchwad urban environment
-- ============================================================

INSERT INTO infrastructure.tree_species (
    species_name, local_name,
    cost_per_sapling_inr, mature_canopy_radius_m, growth_years_to_maturity,
    co2_sequestration_kg_per_yr, heat_reduction_factor,
    water_requirement_lt_per_day,
    suitable_for_roads, suitable_for_metro, native_to_maharashtra
) VALUES
    -- 1. Rain Tree — largest canopy, ideal for wide roads
    ('Samanea saman',      'Rain Tree / Vilayati Chinch',
     500,  8, 10, 22, 0.0045, 15, TRUE,  TRUE,  FALSE),

    -- 2. Neem — drought-tolerant, medicinal, ubiquitous in Maharashtra
    ('Azadirachta indica', 'Neem / Kadunimb',
     200,  5,  7, 18, 0.0038,  8, TRUE,  TRUE,  TRUE),

    -- 3. Peepal — sacred fig, high oxygen output
    ('Ficus religiosa',    'Peepal / Pipal',
     300,  6,  8, 20, 0.0042, 10, TRUE,  FALSE, TRUE),

    -- 4. Mango — fruiting tree, good shade, culturally significant
    ('Mangifera indica',   'Mango / Amba',
     400,  7,  8, 19, 0.0040, 12, TRUE,  FALSE, TRUE),

    -- 5. Gulmohar — fast-growing ornamental, good for medians
    ('Delonix regia',      'Gulmohar',
     350,  6,  6, 15, 0.0035, 10, TRUE,  TRUE,  FALSE),

    -- 6. Bamboo — fastest carbon sequestration, suitable for drainage buffers
    ('Bambusa vulgaris',   'Bamboo / Baans',
     150,  2,  3, 35, 0.0025,  5, FALSE, FALSE, FALSE),

    -- 7. Ashoka — compact canopy, ideal for narrow strips
    ('Saraca asoca',       'Ashoka / Ashoka',
     450,  4,  7, 16, 0.0032,  9, TRUE,  TRUE,  TRUE),

    -- 8. Banyan — largest mature canopy, heritage / park specimen
    ('Ficus benghalensis', 'Banyan / Vad',
     600, 15, 15, 28, 0.0055, 20, FALSE, FALSE, TRUE)

ON CONFLICT DO NOTHING;


-- ============================================================
-- SECTION 10: Seed Data — climate.rules
-- Policy rules per PCMC project type
-- ============================================================

INSERT INTO climate.rules (
    rule_name, project_type,
    min_tree_strip_m, min_green_cover_pct, max_impervious_pct,
    max_road_width_m, required_permeable_paving_pct,
    min_carbon_offset_t_per_km, max_flood_risk_increase_pct,
    notes
) VALUES
    -- Road: mandatory 2 m green strip, ≤12 m carriageway, 20% permeable paving
    ('PCMC Road Green Infra Policy', 'road',
     2, 15, 85,
     12, 20,
     5, 5,
     'All road-widening projects must retain / plant 2 m tree strip on each side. '
     'Max carriageway 12 m; wider roads require PCMC Commissioner approval.'),

    -- Metro: smaller strip allowance due to ROW constraints
    ('PCMC Metro Corridor Green Policy', 'metro',
     1, 10, 90,
     NULL, 10,
     8, 5,
     'Metro ROW must include green buffer minimum 1 m. Station plazas count toward green cover.'),

    -- Water line: minimal surface disruption; focus on flood risk
    ('PCMC Water Line Restoration Policy', 'water_line',
     0,  5, 100,
     NULL, 0,
     0, 2,
     'Trench restoration must re-instate original surface permeability. '
     'No net increase in impervious cover after backfill.'),

    -- Park: predominantly green; hard surface limited to paths & facilities
    ('PCMC Park Development Standard', 'park',
     0, 70, 30,
     NULL, 0,
     0, 5,
     'Minimum 70% active green / soft landscaping. Paved areas must be permeable where feasible.'),

    -- Bridge: minimal footprint; must not worsen flood conveyance
    ('PCMC Bridge Environmental Standard', 'bridge',
     0,  5, 100,
     NULL, 0,
     0, 0,
     'Hydraulic modelling required. Net flood risk increase not permitted. '
     'Green approaches encouraged where ROW allows.'),

    -- Drainage: must actively reduce flood risk; green buffer mandatory
    ('PCMC Drainage & SuDS Policy', 'drainage',
     0, 20, 80,
     NULL, 0,
     0, -5,
     'All drainage upgrades must demonstrate net flood risk REDUCTION of ≥5%. '
     'SuDS / bioswale elements strongly encouraged.')

ON CONFLICT DO NOTHING;


-- ============================================================
-- SECTION 11: Seed Data — projects.historical
-- 10 completed PCMC infrastructure projects (2018–2025)
-- Coordinates are realistic for Nigdi / Akurdi / Pimpri /
-- Chinchwad / Bhosari / Wakad / Hinjawadi localities.
-- ============================================================

INSERT INTO projects.historical (
    project_name, project_type, location_description, ward_no,
    geometry,
    length_km, width_before_m, width_after_m,
    budget_crores, actual_cost_crores, duration_months,
    trees_planted, canopy_area_m2, heat_reduction_c,
    traffic_change_pct, flood_risk_change_pct, carbon_offset_t_per_yr,
    completed_at, notes
) VALUES

    -- ── ROAD PROJECTS ───────────────────────────────────────────────

    -- 1. Nigdi–Akurdi link road widening (NH-48 service road)
    (
        'Nigdi–Akurdi Service Road Widening', 'road',
        'Nigdi to Akurdi via NH-48 service road', 'Ward-1',
        ST_GeomFromText(
            'LINESTRING(73.8018 18.6572, 73.8042 18.6558, 73.8065 18.6541,
                        73.8089 18.6523, 73.8113 18.6507, 73.8139 18.6491)',
            4326),
        1.8, 7, 12,
        18.50, 17.80, 14,
        210, 10584, 0.8,
        -8.5, 2.1, 3.78,
        '2022-03-15',
        'Tree-lined footpath added on both sides. Footpath width 2 m. BRTS lane demarcated.'
    ),

    -- 2. Pimpri–Chinchwad Old Mumbai Road resurfacing + green median
    (
        'Old Mumbai Road Green Median', 'road',
        'Pimpri Chowk to Chinchwad Station Road', 'Ward-6',
        ST_GeomFromText(
            'LINESTRING(73.7998 18.6271, 73.8023 18.6248, 73.8049 18.6224,
                        73.8072 18.6202, 73.8095 18.6180)',
            4326),
        2.1, 10, 10,
        12.00, 11.60, 10,
        180, 9072, 0.6,
        -5.0, 1.5, 3.24,
        '2021-07-30',
        'Existing 10 m width retained; raised median with Gulmohar & Neem planted.'
    ),

    -- 3. Bhosari MIDC Connector Road
    (
        'Bhosari MIDC Industrial Connector', 'road',
        'Bhosari MIDC Gate 3 to Alandi Road', 'Ward-14',
        ST_GeomFromText(
            'LINESTRING(73.8521 18.6412, 73.8553 18.6398, 73.8581 18.6382,
                        73.8609 18.6365, 73.8638 18.6349, 73.8664 18.6334)',
            4326),
        2.4, 9, 14,
        32.00, 34.20, 18,
        320, 16128, 1.1,
        12.0, 3.2, 5.76,
        '2023-11-20',
        'Heavy vehicle corridor; wider than policy max approved by Commissioner. '
        'Extra trees planted as carbon offset mitigation.'
    ),

    -- 4. Wakad–Hinjawadi IT Corridor road
    (
        'Wakad–Hinjawadi IT Park Road', 'road',
        'Wakad Bridge to Hinjawadi Phase I Gate', 'Ward-20',
        ST_GeomFromText(
            'LINESTRING(73.7508 18.5918, 73.7482 18.5938, 73.7456 18.5959,
                        73.7431 18.5979, 73.7405 18.5999)',
            4326),
        1.5, 8, 12,
        22.00, 20.90, 12,
        140, 7056, 0.7,
        -15.0, 1.8, 2.52,
        '2024-02-28',
        'Signal-free junction added at Wakad Bridge. Cycle lane provided.'
    ),

    -- ── DRAINAGE PROJECTS ───────────────────────────────────────────

    -- 5. Akurdi Nala Storm Drain Upgrade
    (
        'Akurdi Nala Flood Mitigation Drain', 'drainage',
        'Akurdi Nala from Railway Station to Pradhikaran', 'Ward-2',
        ST_GeomFromText(
            'LINESTRING(73.7986 18.6484, 73.8008 18.6471, 73.8031 18.6457,
                        73.8054 18.6443, 73.8076 18.6428)',
            4326),
        1.2, NULL, NULL,
        9.00, 8.70, 10,
        90, 4536, 0.3,
        NULL, -18.0, 1.62,
        '2020-09-10',
        'Box drain replaced with RCC lined channel + bioswale edge. '
        'Flood-free for 3 consecutive monsoons post-completion.'
    ),

    -- 6. Chinchwad Pavana Floodplain Drainage Network
    (
        'Chinchwad Pavana Floodplain Drain', 'drainage',
        'Pavana River floodplain, Chinchwad East', 'Ward-8',
        ST_GeomFromText(
            'LINESTRING(73.8155 18.6183, 73.8178 18.6168, 73.8203 18.6153,
                        73.8229 18.6138, 73.8255 18.6122)',
            4326),
        1.4, NULL, NULL,
        14.50, 15.10, 16,
        120, 6048, 0.4,
        NULL, -22.5, 2.16,
        '2022-06-30',
        'Retention pond added at tail end. Bioswale planted with native grasses.'
    ),

    -- ── PARK PROJECTS ────────────────────────────────────────────────

    -- 7. Sector 27 Pradhikaran Pocket Park
    (
        'Sector 27 Pocket Park Development', 'park',
        'PCMC Pradhikaran Sector 27, Nigdi', 'Ward-3',
        ST_GeomFromText(
            'LINESTRING(73.8001 18.6531, 73.8009 18.6524)',   -- centroid approximation
            4326),
        0.3, NULL, NULL,
        5.00, 4.80,  8,
        350, 17640, 1.2,
        NULL, -5.0, 6.30,
        '2019-12-15',
        'Open gym, children play area, 350 trees (Neem, Peepal, Ashoka). '
        'Rainwater harvesting pit installed.'
    ),

    -- 8. Hinjawadi IT Hub Greenway Park
    (
        'Hinjawadi Greenway Linear Park', 'park',
        'Hinjawadi Phase II along Mula River bank', 'Ward-21',
        ST_GeomFromText(
            'LINESTRING(73.7342 18.5991, 73.7368 18.5978, 73.7395 18.5964,
                        73.7421 18.5950)',
            4326),
        0.8, NULL, NULL,
        11.00, 10.50, 12,
        500, 25200, 1.5,
        NULL, -8.0, 9.00,
        '2023-04-22',
        'Linear park along river corridor. Banyan & Rain Tree feature trees. '
        'Walking & cycling track 3 m wide.'
    ),

    -- ── BRIDGE PROJECT ───────────────────────────────────────────────

    -- 9. Dehu Road Canal Foot-cum-Vehicle Bridge
    (
        'Dehu Road Canal Bridge', 'bridge',
        'Dehu Road canal crossing near Sector 12', 'Ward-5',
        ST_GeomFromText(
            'LINESTRING(73.7812 18.6633, 73.7827 18.6621)',
            4326),
        0.08, NULL, 7,
        8.00, 7.60,  9,
        50,  2520, 0.2,
        -3.0, 0.0, 0.90,
        '2021-02-18',
        '2-lane bridge, 7 m carriageway + 1.5 m footpath each side. '
        'Green approaches with Ashoka trees.'
    ),

    -- ── WATER LINE PROJECT ───────────────────────────────────────────

    -- 10. Pimpri Water Supply Trunk Main Replacement
    (
        'Pimpri Trunk Water Main Upgrade', 'water_line',
        'Pimpri Station Road to Morwadi Reservoir', 'Ward-7',
        ST_GeomFromText(
            'LINESTRING(73.8008 18.6241, 73.8032 18.6228, 73.8057 18.6215,
                        73.8083 18.6201, 73.8107 18.6187)',
            4326),
        1.6, NULL, NULL,
        28.00, 26.50, 20,
        80,  4032, 0.2,
        NULL, 0.5, 1.44,
        '2024-08-31',
        '900 mm MS pipe replaced with 1050 mm DI pipe. '
        'Surface fully reinstated with interlocking pavers. '
        'Trees replanted along trench zone post-laying.'
    )

ON CONFLICT DO NOTHING;


-- ============================================================
-- SECTION 12: Helpful Views
-- ============================================================

-- Summary view: requests with their recommended candidate (if any)
CREATE OR REPLACE VIEW decisions.v_request_recommendations AS
SELECT
    r.id                       AS request_id,
    r.officer_name,
    r.project_type,
    r.location_description,
    r.budget_crores,
    r.status,
    r.created_at               AS requested_at,
    pc.id                      AS candidate_id,
    pc.candidate_rank,
    pc.design_summary,
    pc.estimated_cost_crores,
    pc.overall_score,
    pc.nugen_ai_brief,
    pc.is_recommended
FROM projects.requests r
LEFT JOIN decisions.project_candidates pc
       ON pc.request_id = r.id
      AND pc.is_recommended = TRUE;

-- Feedback accuracy view: predicted vs. actual outcomes
CREATE OR REPLACE VIEW decisions.v_prediction_accuracy AS
SELECT
    ch.id                              AS chosen_id,
    r.project_type,
    r.location_description,
    pc.heat_reduction_c                AS predicted_heat_c,
    fb.actual_heat_reduction_c         AS actual_heat_c,
    ROUND(fb.actual_heat_reduction_c
          - pc.heat_reduction_c, 3)   AS heat_delta_c,
    pc.estimated_cost_crores           AS predicted_cost_cr,
    fb.actual_cost_crores              AS actual_cost_cr,
    ROUND(fb.actual_cost_crores
          - pc.estimated_cost_crores, 2) AS cost_delta_cr,
    fb.officer_rating,
    fb.recorded_at
FROM decisions.feedback fb
JOIN decisions.chosen   ch ON ch.id        = fb.chosen_id
JOIN decisions.project_candidates pc ON pc.id = ch.candidate_id
JOIN projects.requests  r  ON r.id         = ch.request_id;


-- ============================================================
-- END OF MIGRATION
-- PCMC Infrastructure Decision Intelligence v2.0 schema complete
-- ============================================================
