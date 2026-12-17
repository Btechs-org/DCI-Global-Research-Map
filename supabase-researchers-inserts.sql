-- Create researchers table (if not exists)
CREATE TABLE IF NOT EXISTS researchers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  current_affiliation TEXT,
  role TEXT,
  research_focus TEXT,
  notable_papers JSONB DEFAULT '[]'::jsonb,
  source_links JSONB DEFAULT '[]'::jsonb,
  country TEXT,
  entity_id TEXT REFERENCES entities(id),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Create indexes for researchers
CREATE INDEX IF NOT EXISTS idx_researchers_affiliation ON researchers(current_affiliation);
CREATE INDEX IF NOT EXISTS idx_researchers_country ON researchers(country);
CREATE INDEX IF NOT EXISTS idx_researchers_entity_id ON researchers(entity_id);

-- Clear existing data first
DELETE FROM researchers;

-- Insert all 11 researchers with entity_id links

-- 1. Muoi Tran -> Secura Lab
INSERT INTO researchers (
  name, current_affiliation, role, research_focus, notable_papers, source_links, country, entity_id
) VALUES (
  'Muoi Tran',
  'Chalmers University of Technology',
  'Assistant Professor',
  'Network and blockchain security, routing attacks on Bitcoin P2P networks',
  '[
    "A Stealthier Partitioning Attack against Bitcoin P2P Network (EREBUS)",
    "Routing Attacks on Cryptocurrency Mining Pools (EROSION)",
    "Revelio: A Network-Level Privacy Attack in the Lightning Network"
  ]'::jsonb,
  '["https://securalab.org/"]'::jsonb,
  'Sweden',
  'a1b2c3d4-e5f6-7890-abcd-ef1234567890'
);

-- 2. Maria Apostolaki -> Princeton University
INSERT INTO researchers (
  name, current_affiliation, role, research_focus, notable_papers, source_links, country, entity_id
) VALUES (
  'Maria Apostolaki',
  'Princeton University',
  'Assistant Professor',
  'Bitcoin network security, routing attacks, programmable networks',
  '[
    "Hijacking Bitcoin: Routing Attacks on Cryptocurrencies",
    "SABRE: Protecting Bitcoin against Routing Attacks"
  ]'::jsonb,
  '["https://www.cs.princeton.edu"]'::jsonb,
  'United States',
  'd4e5f6a7-b8c9-0123-def4-456789012345'
);

-- 3. Giulia Fanti -> Carnegie Mellon University
INSERT INTO researchers (
  name, current_affiliation, role, research_focus, notable_papers, source_links, country, entity_id
) VALUES (
  'Giulia Fanti',
  'Carnegie Mellon University',
  'Assistant Professor',
  'Security, privacy, and anonymity in Bitcoin and distributed systems',
  '[
    "Dandelion: Redesigning the Bitcoin Network for Anonymity",
    "Anonymity Properties of the Bitcoin P2P Network"
  ]'::jsonb,
  '["https://www.ece.cmu.edu"]'::jsonb,
  'United States',
  'e5f6a7b8-c9d0-1234-ef56-567890123456'
);

-- 4. Sarah Meiklejohn -> University College London (UCL)
INSERT INTO researchers (
  name, current_affiliation, role, research_focus, notable_papers, source_links, country, entity_id
) VALUES (
  'Sarah Meiklejohn',
  'University College London',
  'Professor',
  'Cryptography, blockchain analysis, Bitcoin privacy and deanonymization',
  '[
    "A Fistful of Bitcoins",
    "Privacy-enhancing overlays in Bitcoin"
  ]'::jsonb,
  '["https://www.cs.ucl.ac.uk"]'::jsonb,
  'United Kingdom',
  'f6a7b8c9-d0e1-2345-f678-678901234567'
);

-- 5. Theo von Arx -> Networked Systems Group (ETH Zurich)
INSERT INTO researchers (
  name, current_affiliation, role, research_focus, notable_papers, source_links, country, entity_id
) VALUES (
  'Theo von Arx',
  'ETH Zurich',
  'Researcher',
  'Network security and cryptographic protocols with focus on mining infrastructure (e.g. Stratum V2)',
  '[
    "Routing Attacks on Cryptocurrency Mining Pools (EROSION)",
    "Revelio: A Network-Level Privacy Attack in the Lightning Network"
  ]'::jsonb,
  '["https://nsg.ee.ethz.ch"]'::jsonb,
  'Switzerland',
  'b2c3d4e5-f6a7-8901-bcde-f23456789012'
);

-- 6. Hannes Hartenstein -> KASTEL (KIT)
INSERT INTO researchers (
  name, current_affiliation, role, research_focus, notable_papers, source_links, country, entity_id
) VALUES (
  'Hannes Hartenstein',
  'Karlsruhe Institute of Technology (KIT)',
  'Professor, Director of DSN Group at KASTEL',
  'Decentralized systems, network security, and large-scale network measurements',
  '[
    "Supervisor and collaborator on Bitcoin peer-to-peer network monitoring research"
  ]'::jsonb,
  '["https://www.dsn.kastel.kit.edu/"]'::jsonb,
  'Germany',
  'c3d4e5f6-a7b8-9012-cdef-345678901234'
);

-- 7. Matthias Grundmann -> KASTEL (KIT)
INSERT INTO researchers (
  name, current_affiliation, role, research_focus, notable_papers, source_links, country, entity_id
) VALUES (
  'Matthias Grundmann',
  'Karlsruhe Institute of Technology (KIT)',
  'Researcher',
  'Measurement and analysis of the Bitcoin P2P network, network degree distribution, and propagation behavior',
  '[
    "On the Peer Degree Distribution of the Bitcoin P2P Network",
    "What Peer Announcements Tell Us About the Size of the Bitcoin P2P Network",
    "On the Estimation of the Number of Unreachable Peers in the Bitcoin P2P Network by Observation of Peer Announcements"
  ]'::jsonb,
  '["https://www.dsn.kastel.kit.edu/"]'::jsonb,
  'Germany',
  'c3d4e5f6-a7b8-9012-cdef-345678901234'
);

-- 8. Hedwig Amberg -> KASTEL (KIT)
INSERT INTO researchers (
  name, current_affiliation, role, research_focus, notable_papers, source_links, country, entity_id
) VALUES (
  'Hedwig Amberg',
  'Karlsruhe Institute of Technology (KIT)',
  'Researcher',
  'Bitcoin peer-to-peer network measurements and message propagation analysis',
  '[
    "On the Peer Degree Distribution of the Bitcoin P2P Network",
    "What Peer Announcements Tell Us About the Size of the Bitcoin P2P Network",
    "On the Estimation of the Number of Unreachable Peers in the Bitcoin P2P Network by Observation of Peer Announcements"
  ]'::jsonb,
  '["https://www.dsn.kastel.kit.edu/"]'::jsonb,
  'Germany',
  'c3d4e5f6-a7b8-9012-cdef-345678901234'
);

-- 9. Sindura Saraswathi -> UNC Charlotte
INSERT INTO researchers (
  name, current_affiliation, role, research_focus, notable_papers, source_links, country, entity_id
) VALUES (
  'Sindura Saraswathi',
  'University of North Carolina at Charlotte',
  'PhD Student',
  'Lightning Network pathfinding, routing algorithms, and empirical measurements of LN performance',
  '[
    "An Exposition of Pathfinding Strategies Within Lightning Network Clients"
  ]'::jsonb,
  '[]'::jsonb,
  'United States',
  'a7b8c9d0-e1f2-3456-789a-789012345678'
);

-- 10. Christian Kümmerle -> UNC Charlotte
INSERT INTO researchers (
  name, current_affiliation, role, research_focus, notable_papers, source_links, country, entity_id
) VALUES (
  'Christian Kümmerle',
  'University of North Carolina at Charlotte',
  'Assistant Professor',
  'Machine learning, systems security, and Bitcoin/Lightning Network performance and routing optimization',
  '[
    "An Exposition of Pathfinding Strategies Within Lightning Network Clients"
  ]'::jsonb,
  '[]'::jsonb,
  'United States',
  'a7b8c9d0-e1f2-3456-789a-789012345678'
);

-- 11. Stefanie Roos -> TU Delft
INSERT INTO researchers (
  name, current_affiliation, role, research_focus, notable_papers, source_links, country, entity_id
) VALUES (
  'Stefanie Roos',
  'Delft University of Technology (TU Delft)',
  'Associate Professor',
  'Privacy, anonymity, and routing in decentralized systems, with emphasis on cryptocurrencies and the Lightning Network',
  '[
    "Hornet: High-speed Onion Routing at the Network Layer",
    "Settling Payments Fast and Private: Efficient Decentralized Routing for Path-Based Transactions",
    "SpeedyMurmurs: A Privacy-Preserving Routing Algorithm for Decentralized Payment Networks"
  ]'::jsonb,
  '[]'::jsonb,
  'Netherlands',
  'b8c9d0e1-f2a3-4567-89ab-890123456789'
);

-- Verify inserts
SELECT COUNT(*) AS total_researchers FROM researchers;
