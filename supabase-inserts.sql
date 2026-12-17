-- Create entities table (if not exists)
CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  country TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  description TEXT NOT NULL,
  logo TEXT,
  tags JSONB DEFAULT '[]'::jsonb,
  source_links JSONB DEFAULT '[]'::jsonb,
  type TEXT NOT NULL,
  headquarters TEXT NOT NULL,
  founded INTEGER,
  employees TEXT,
  risk_level TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Create indexes for common queries
CREATE INDEX IF NOT EXISTS idx_entities_category ON entities(category);
CREATE INDEX IF NOT EXISTS idx_entities_country ON entities(country);
CREATE INDEX IF NOT EXISTS idx_entities_risk_level ON entities(risk_level);
CREATE INDEX IF NOT EXISTS idx_entities_type ON entities(type);

-- Clear existing data first
DELETE FROM entities;

-- Insert all 17 DCI/MIT-related research network entities

-- 1. MIT Digital Currency Initiative
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  'bc2d4f77-de2b-401e-b9c8-371976b4fa36',
  'MIT Digital Currency Initiative',
  'Research Network',
  'United States',
  42.3601,
  -71.0942,
  'MIT DCI is creating a global research network to study Bitcoin and stablecoin use, especially in the global south, build technology capacity, and understand how to better design applications and protocols to empower people to financially flourish.',
  NULL,
  '["Research","Education","Bitcoin","Digital Currency","MIT"]'::jsonb,
  '["https://www.dci.mit.edu/posts/new-research-network"]'::jsonb,
  'Public',
  'Cambridge, MA, United States',
  2015,
  NULL,
  'Research'
);

-- 2. University of Brasilia (UnB)
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  '23652f4d-b68c-497c-ac7a-548ed902ab5e',
  'University of Brasilia (UnB)',
  'Research Network',
  'Brazil',
  -15.7617,
  -47.8825,
  'Partnering with MIT DCI to co-teach Cryptocurrency Design and Engineering course. Part of the DCI Global research network focusing on digital currency education and research in Latin America.',
  NULL,
  '["Research","Education","University","Brazil","DCI Global"]'::jsonb,
  '["https://www.dci.mit.edu/posts/new-research-network"]'::jsonb,
  'Public',
  'Brasilia, Brazil',
  1962,
  NULL,
  'Education'
);

-- 3. Lagos Research Hub
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  'c8f20cf7-3bf9-4232-b37e-c728ae60014b',
  'Lagos Research Hub',
  'Research Network',
  'Nigeria',
  6.5244,
  3.3792,
  'Rapid adoption of digital currencies is happening in Lagos. Part of the global research network studying real-world usage of Bitcoin and stablecoins in Africa.',
  NULL,
  '["Research","Africa","Bitcoin","Stablecoins","Digital Currency"]'::jsonb,
  '["https://www.dci.mit.edu/posts/new-research-network"]'::jsonb,
  'Public',
  'Lagos, Nigeria',
  NULL,
  NULL,
  'Adoption'
);

-- 4. Manila Research Hub
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  '2071eaf7-4d65-470a-a276-a64d2d84668e',
  'Manila Research Hub',
  'Research Network',
  'Philippines',
  14.5995,
  120.9842,
  'Rapid adoption of digital currencies is happening in Manila. Part of the global research network studying real-world usage of Bitcoin and stablecoins in Southeast Asia.',
  NULL,
  '["Research","Southeast Asia","Bitcoin","Stablecoins","Digital Currency"]'::jsonb,
  '["https://www.dci.mit.edu/posts/new-research-network"]'::jsonb,
  'Public',
  'Manila, Philippines',
  NULL,
  NULL,
  'Adoption'
);

-- 5. Buenos Aires Research Hub
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  '7078c0fb-0e92-46dd-be68-240537222268',
  'Buenos Aires Research Hub',
  'Research Network',
  'Argentina',
  -34.6037,
  -58.3816,
  'Rapid adoption of digital currencies is happening in Buenos Aires. Part of the global research network studying real-world usage of Bitcoin and stablecoins in Latin America, particularly for remittances and inflation protection.',
  NULL,
  '["Research","Latin America","Bitcoin","Stablecoins","Remittances"]'::jsonb,
  '["https://www.dci.mit.edu/posts/new-research-network"]'::jsonb,
  'Public',
  'Buenos Aires, Argentina',
  NULL,
  NULL,
  'Adoption'
);

-- 6. Vinteum
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  'efaaf3be-24d8-47de-a535-b201a3360d1c',
  'Vinteum',
  'Research Network',
  'Brazil',
  -23.5505,
  -46.6333,
  'Non-profit organization working with MIT DCI to help kickstart collaboration with Brazilian universities. Focused on Bitcoin research and development in Latin America.',
  NULL,
  '["Research","Non-profit","Bitcoin","Brazil","DCI Global"]'::jsonb,
  '["https://www.dci.mit.edu/posts/new-research-network"]'::jsonb,
  'Public',
  'São Paulo, Brazil',
  NULL,
  NULL,
  'Development'
);

-- 7. Bitcoin Innovation Hub
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  'ed2aece2-ae7e-4a5f-aed9-17e2a0460f8d',
  'Bitcoin Innovation Hub',
  'Research Network',
  'Uganda',
  0.3476,
  32.5825,
  'Working with Makerere University in Uganda as part of the DCI Global network. Focused on building technology capacity and understanding digital currency adoption in Africa.',
  NULL,
  '["Research","Africa","Bitcoin","Education","DCI Global"]'::jsonb,
  '["https://www.dci.mit.edu/posts/new-research-network"]'::jsonb,
  'Public',
  'Kampala, Uganda',
  NULL,
  NULL,
  'Development'
);

-- 8. Makerere University
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  '63d01459-e151-408e-bb30-71bf9c578564',
  'Makerere University',
  'Research Network',
  'Uganda',
  0.338,
  32.5711,
  'Partnering with MIT DCI and Bitcoin Innovation Hub as part of the DCI Global research network. Contributing to research on digital currency adoption and financial inclusion in Africa.',
  NULL,
  '["Research","University","Africa","Education","DCI Global"]'::jsonb,
  '["https://www.dci.mit.edu/posts/new-research-network"]'::jsonb,
  'Public',
  'Kampala, Uganda',
  1922,
  NULL,
  'Research'
);

-- 9. Istanbul Research Hub
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  '63c165ef45341edcdccd6fcfd3f2dc39',
  'Istanbul Research Hub',
  'Research Network',
  'Turkey',
  41.0082,
  28.9784,
  'Turkey has emerged as a significant player in global stablecoin adoption. Between April 2023 and March 2024, stablecoin purchases in Turkey amounted to $38 billion, representing 4.3% of the country''s GDP—the highest proportion globally. Driven by the Turkish lira''s volatility and high inflation rates, individuals and businesses use stablecoins to preserve value amidst economic uncertainty. A 2025 survey revealed that 79% of Turkish users are confident in the long-term validity of crypto assets. The government has implemented regulatory measures including transfer limits and mandatory waiting periods. Part of the DCI Global research network studying real-world usage of Bitcoin and stablecoins.',
  NULL,
  '["Research","Middle East","Bitcoin","Stablecoins","Digital Currency","Adoption","Turkey","Inflation Hedge","Economic Stability","DCI Global"]'::jsonb,
  '["https://www.dci.mit.edu/posts/new-research-network","https://www.economist.com/finance-and-economics/2025/02/23/stablecoins-the-real-crypto-craze"]'::jsonb,
  'Research',
  'Istanbul, Turkey',
  NULL,
  NULL,
  'Adoption'
);

-- 10. Secura Lab
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  'Secura Lab',
  'Research Network',
  'Sweden',
  57.6892,
  11.9739,
  'Research lab focusing on Internet routing, blockchain peer-to-peer networks, and network infrastructure security. Led by Muoi Tran, Secura Lab conducts research on Bitcoin P2P network security, routing attacks (EREBUS, EROSION), and Lightning Network privacy attacks (Revelio). Jointly operated by Chalmers University of Technology and University of Gothenburg.',
  NULL,
  '["Research","Network Security","Bitcoin P2P","Routing Attacks","Lightning Network","Sweden"]'::jsonb,
  '["https://securalab.org/","https://www.cse.chalmers.se/research/group/security/secura/"]'::jsonb,
  'Academic',
  'Gothenburg, Sweden',
  NULL,
  NULL,
  'Research'
);

-- 11. Networked Systems Group (ETH Zurich)
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  'b2c3d4e5-f6a7-8901-bcde-f23456789012',
  'Networked Systems Group (ETH Zurich)',
  'Research Network',
  'Switzerland',
  47.3769,
  8.5417,
  'Research group at ETH Zurich focusing on Internet routing, programmable networks, verification, and network security. Led by Laurent Vanbever, the group has contributed to Bitcoin-related research including routing attacks, deanonymization, and network security. Notable contributions include SABRE (routing attack protection) and Revelio (Lightning Network privacy attack).',
  NULL,
  '["Research","Network Security","Bitcoin","Routing","Lightning Network","Switzerland"]'::jsonb,
  '["https://nsg.ee.ethz.ch"]'::jsonb,
  'Academic',
  'Zurich, Switzerland',
  NULL,
  NULL,
  'Research'
);

-- 12. Decentralized Systems and Network Services Research Group (KASTEL)
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  'c3d4e5f6-a7b8-9012-cdef-345678901234',
  'Decentralized Systems and Network Services Research Group (KASTEL)',
  'Research Network',
  'Germany',
  49.0094,
  8.4044,
  'Research group at Karlsruhe Institute of Technology (KIT) led by Prof. Hannes Hartenstein. Focuses on long-term monitoring of the Bitcoin P2P network, peer statistics, and information propagation. Notable for Bitcoin network measurement research including peer degree distribution analysis and network size estimation.',
  NULL,
  '["Research","Bitcoin P2P","Network Measurement","Decentralization","Germany"]'::jsonb,
  '["https://www.dsn.kastel.kit.edu/","https://www.dsn.kastel.kit.edu/bitcoin/"]'::jsonb,
  'Academic',
  'Karlsruhe, Germany',
  NULL,
  NULL,
  'Research'
);

-- 13. Princeton University
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  'd4e5f6a7-b8c9-0123-def4-456789012345',
  'Princeton University',
  'Research Network',
  'United States',
  40.3573,
  -74.6672,
  'Princeton University, home to Maria Apostolaki (Assistant Professor of Electrical and Computer Engineering). Research focuses on data center networks, programmable switches (P4), and networking aspects of Bitcoin and blockchain systems. Notable contributions include ''Hijacking Bitcoin: Routing Attacks on Cryptocurrencies'' and ''SABRE: Protecting Bitcoin against Routing Attacks''.',
  NULL,
  '["Research","University","Bitcoin","Network Security","Routing Attacks","USA"]'::jsonb,
  '[]'::jsonb,
  'Academic',
  'Princeton, New Jersey, USA',
  1746,
  NULL,
  'Research'
);

-- 14. Carnegie Mellon University
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  'e5f6a7b8-c9d0-1234-ef56-567890123456',
  'Carnegie Mellon University',
  'Research Network',
  'United States',
  40.4426,
  -79.9456,
  'Carnegie Mellon University, home to Giulia Fanti (Assistant Professor of Electrical and Computer Engineering). Research focuses on security, privacy, and efficiency of distributed systems, with notable contributions to Bitcoin network privacy including Dandelion protocol redesign and anonymity analysis of the Bitcoin P2P network.',
  NULL,
  '["Research","University","Bitcoin","Privacy","Network Security","USA"]'::jsonb,
  '[]'::jsonb,
  'Academic',
  'Pittsburgh, Pennsylvania, USA',
  1900,
  NULL,
  'Research'
);

-- 15. University College London (UCL)
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  'f6a7b8c9-d0e1-2345-f678-678901234567',
  'University College London (UCL)',
  'Research Network',
  'United Kingdom',
  51.5246,
  -0.1340,
  'University College London, home to Sarah Meiklejohn (Professor in Cryptography and Security). Research focuses on cryptography, privacy, blockchain analysis, deanonymization, and digital currency protocols. Notable contributions include ''A Fistful of Bitcoins: Characterizing Payments Among Men with No Names'' and privacy-enhancing overlays in Bitcoin.',
  NULL,
  '["Research","University","Bitcoin","Cryptography","Privacy","Blockchain Analysis","UK"]'::jsonb,
  '[]'::jsonb,
  'Academic',
  'London, United Kingdom',
  1826,
  NULL,
  'Research'
);

-- 16. University of North Carolina at Charlotte (UNC Charlotte)
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  'a7b8c9d0-e1f2-3456-789a-789012345678',
  'University of North Carolina at Charlotte (UNC Charlotte)',
  'Research Network',
  'United States',
  35.3071,
  -80.7351,
  'UNC Charlotte, home to Christian Kümmerle (Assistant Professor) and Sindura Saraswathi (PhD student). Research focuses on Lightning Network pathfinding, routing algorithms, and empirical measurements of LN performance. Notable contribution: ''An Exposition of Pathfinding Strategies Within Lightning Network Clients'' - comprehensive analysis of routing algorithms across major LN implementations.',
  NULL,
  '["Research","University","Lightning Network","Pathfinding","Routing","USA"]'::jsonb,
  '[]'::jsonb,
  'Academic',
  'Charlotte, North Carolina, USA',
  1946,
  NULL,
  'Research'
);

-- 17. Delft University of Technology (TU Delft)
INSERT INTO entities (
  id, name, category, country, latitude, longitude,
  description, logo, tags, source_links,
  type, headquarters, founded, employees, risk_level
) VALUES (
  'b8c9d0e1-f2a3-4567-89ab-890123456789',
  'Delft University of Technology (TU Delft)',
  'Research Network',
  'Netherlands',
  52.0067,
  4.3706,
  'TU Delft, home to Stefanie Roos (Associate Professor). Research focuses on privacy, anonymity, and routing in decentralized systems, with emphasis on cryptocurrencies and the Lightning Network. Notable contributions include ''Settling Payments Fast and Private: Efficient Decentralized Routing for Path-Based Transactions'' and SpeedyMurmurs routing algorithm.',
  NULL,
  '["Research","University","Lightning Network","Privacy","Routing","Netherlands"]'::jsonb,
  '[]'::jsonb,
  'Academic',
  'Delft, Netherlands',
  1842,
  NULL,
  'Research'
);

-- Verify inserts
SELECT COUNT(*) AS total_entities FROM entities;
