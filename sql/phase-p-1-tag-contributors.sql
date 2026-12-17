-- Phase P.1: tag institutions and researchers so the Entities page filters
-- count them. Imports create records with a place and nothing else.
--
-- Fills a record only where it has no tag of that kind, so hand-set tags
-- are untouched and re-running adds nothing. categories_confirmed stays
-- false: these tags are derived, not reviewed.
--
--   contributor type  from the institution's category label
--   region            Greece and Cyprus, which had none
--   activity          Research, for a researcher with a paper and an
--                     institution with a researcher on the map
--   category, topic   from the titles of papers shown on the map (an
--                     institution's are its researchers'). A tag needs a
--                     quarter of a researcher's papers or a fifth of an
--                     institution's; the top 3 categories and 5 topics are
--                     kept (4 and 6 for institutions).
--
-- A record with no paper on the map gets no category or topic.
--
-- Run after every import. script/import-to-map.ts does; by hand:
--   npm run tag:contributors
--
-- First applied 2026-12-15: 89 types, 2 regions, 198 activities, 432
-- categories on 167 records, 416 topics on 169 records.
--
-- Reversal of that first run. Records created in November 2026 had no
-- tags before it, except the University of Wyoming's categories and topics:
--
--   UPDATE public.entities SET contributor_type_id = NULL
--    WHERE created_at >= '2026-11-01' AND created_at < '2026-12-01';
--   DELETE FROM public.entity_activities WHERE entity_id IN (SELECT id FROM public.entities
--    WHERE created_at >= '2026-11-01' AND created_at < '2026-12-01');
--   DELETE FROM public.researcher_activities WHERE researcher_id IN (SELECT id FROM public.researchers
--    WHERE created_at >= '2026-11-01' AND created_at < '2026-12-01');
--   DELETE FROM public.entity_categories WHERE entity_id IN (SELECT id FROM public.entities
--    WHERE created_at >= '2026-11-01' AND created_at < '2026-12-01' AND id <> 'entity-1794257954763-504ac90')
--       OR entity_id IN ('entity-1784301806218-8ltbn7k','entity-1786648309109-52d480e','entity-1786648309109-810a4b6',
--                        'entity-1786648309109-89c00ae','entity-1786648309109-cfc784e');
--   DELETE FROM public.entity_topics WHERE entity_id IN (SELECT id FROM public.entities
--    WHERE created_at >= '2026-11-01' AND created_at < '2026-12-01' AND id <> 'entity-1794257954763-504ac90')
--       OR entity_id IN ('entity-1784301806218-8ltbn7k','entity-1786648309109-52d480e','entity-1786648309109-810a4b6',
--                        'entity-1786648309109-89c00ae','entity-1786648309109-ae51192','entity-1786648309109-cfc784e');
--   DELETE FROM public.researcher_categories WHERE researcher_id IN (SELECT id FROM public.researchers
--    WHERE created_at >= '2026-11-01' AND created_at < '2026-12-01')
--       OR researcher_id IN ('3bef64b3-fcdb-49c2-893c-46468eebd4d8','632fc7c7-3424-4a98-93b4-5dd884eec3df',
--                            '7b1f7bcf-335a-4e3a-9983-ee44481c4b81','9648f0a1-864d-4ce4-9ff9-ae7d2ef98465',
--                            'a8c53437-7e9c-4b08-bb9f-53fea22e9df6','f0c17c03-eb36-4dcf-8a64-8a2056b3a7c1');
--   DELETE FROM public.researcher_topics WHERE researcher_id IN (SELECT id FROM public.researchers
--    WHERE created_at >= '2026-11-01' AND created_at < '2026-12-01')
--       OR researcher_id IN ('3bef64b3-fcdb-49c2-893c-46468eebd4d8','632fc7c7-3424-4a98-93b4-5dd884eec3df',
--                            '7b1f7bcf-335a-4e3a-9983-ee44481c4b81','9648f0a1-864d-4ce4-9ff9-ae7d2ef98465',
--                            'a8c53437-7e9c-4b08-bb9f-53fea22e9df6','d41a2121-969c-48ec-a51c-2f98dfc68ca4',
--                            'f0c17c03-eb36-4dcf-8a64-8a2056b3a7c1');
--   DELETE FROM public.place_regions WHERE place_id IN
--    (SELECT id FROM public.places WHERE kind = 'country' AND name IN ('Greece', 'Cyprus'));
--
-- No BEGIN or COMMIT: sent as one batch this is one transaction, and the
-- import runs it inside its own.

-- What each public paper is about, judged on its title. Phrases that read
-- as something else ("data mining") are struck first.
create temp table _w on commit drop as
select w.id,
       regexp_replace(lower(regexp_replace(w.title, '\s+', ' ', 'g')), 'data mining|via mining|from mining|scaling laws|carbon dating', '', 'g') as t,
       lower(coalesce(w.abstract, '')) as a,
       (select ra.category from research_staging.relevance_audit ra where ra.work_id = w.id order by ra.assessed_at desc nulls last limit 1) as audit_cat
  from public.works w where w.visibility = 'public';

create temp table _wc on commit drop as
select distinct w.id as work_id, r.tag from _w w join (values
 ('cryptography', 'privacy|anonym|unlinkab|mixing|mixer|mixcoin|coinjoin|shared send|signature|zero-knowledge|zk-snark|encrypt|cryptograph|quantum|multiparty comput|secur|attack|double.?spend|eclipse|malleab|selfish|stubborn|withholding|hijack|sybil|denial-of|\ybdos\y|griefing|vulnerab|brib|ransomware|wallet|covert|\ytor\y|bloom filter|proofs? of (solvency|space)|partitioning|pinning|confidential|misbehavior|majority|sandwich|redactable|threat|defen[cs]e|dishonest|resilien|tampering|wormhole|probing|hiding|commitment|randomness|threshold|public key|tracing|address (grouping|clustering)|provenance|\ydust\y'),
 ('computer-science', 'protocol|consensus|scalab|scaling|shard|blockchain|peer-to-peer|\yp2p\y|network|\ynodes?\y|propagat|topolog|mempool|utxo|throughput|performance|payment.channel|lightning|off-chain|off-blockchain|smart contract|\yclients?\y|\yforks?\y|proof.of.(work|stake)|\ypow\y|atomic|htlc|interoperab|simulat|neural|learning|algorithm|formal|verif|implementation|data structure|\ydag\y|ledger|caching|kernel|script|trusted execution|visual|dataset|time series|graph|sok:|system|consistency|brc20|ordinals|transactions|\yblocks\y|\(rl\)|retricoin|ouroboros'),
 ('payments', 'payment|lightning|remittanc|stablecoin|cbdc|central bank digital|settl|off-chain|off-blockchain|htlc|\ypcn|digital (currency|money)|\ytether\y|usdc|exchange|capital transfer|pay with|2nd-layer|layer 2|virtual channel|sleepy channels|multi-hop|atomic swap|escrow|paying for'),
 ('economics', 'econom|monetary|money(?! ?launder| flow)|inflation|incentiv|game.theor|equilibrium|\yfees?\y|block reward|halving|\ymmt\y|sovereign|mean field game|dilemma|rational|oligopoly|pricing security|power splitting games|revenue optim'),
 ('finance', 'cryptocurrency markets?|cryptoasset pricing|market manipulation|market share|returns|trading|price development|volatil(?!e block)|invest|asset allocation|portfolio|yield|treasury|depeg|\ypeg\y|contagion|bank run|lending|custody|survival analysis|\ydefi\y|liquid staking|dry powder|financial stability|stablecoin (run|issuance)|tail-risk|personal finance|financial future|financial and technological risks|asic pricing|pricing asics|\ymev\y|credit'),
 ('energy-mining', 'mining|\yminers?\y|hashrate|\yasics?\y|energy|electric|carbon|ecological|\yheat|\ygrids?\y|demand-response|proof.of.work|\ypow\y|difficulty|\yesg\y|flexible load|pool hopping|smart pool'),
 ('law-policy', 'regulat|legislat|\ylaws?\y|legal|polic(y|ies)|launder|illicit|illegal|\ycrime|criminogenic|forensic|straftaten|consumer protection|genius act|compliance|\ytax(es|ation)?\y|ransomware'),
 ('adoption-inclusion', 'adoption|inclusion|awareness|use cases|remittanc|resist bitcoin|bitcoin use\y|pay with bitcoins|literacy|unbanked|developing countr|public health'),
 ('social-behavioral', 'beliefs|motivations?|perceived|user experiences|resistance behavior|behavioral process|mixed methods|\yqca\y|awareness|who considers|usability'),
 ('education-workforce', 'education|curricul|teaching|crash course|comprehensive introduction|programming demonstration|tutorial')
) r(tag, re) on w.t ~ r.re;

-- "Bitcoin" also follows the relevance audit's category A.
create temp table _wt on commit drop as
select id as work_id, 'bitcoin' as tag from _w where audit_cat = 'A' or t ~ 'bitcoin|nakamoto|satoshi|lightning network'
union select id, 'stablecoins' from _w where t ~ 'stablecoin|\ytether' or (audit_cat = 'B' and (t || ' ' || a) ~ 'stablecoin|\ytether\y|\yusdc\y|\yusdt\y')
union select id, 'lightning-network' from _w where t ~ 'lightning' or (t ~ 'payment.channel|micropayment channel|htlc|\ypcns?\y|virtual channel|channel hubs?|sleepy channels|multi-hop lock|watchtower|payment network' and (t || ' ' || a) ~ 'lightning|bitcoin')
union select id, 'bitcoin-p2p' from _w where t ~ '\yp2p\y|peer-to-peer|peer announcements|peer degree|unreachable peers|churn|propagation|eclipse|backbone nodes|bitcoin nodes|nodes in the bitcoin network|compact blocks|network.s? topology|infer the topology|topology inference|topology formation|inferring the topology|delivery of blocks|block exchange|kernel client|over tor|dandelion|network layer|partitioning attack|master node|synchronizing nodes|sybil nodes|36 coins|clustering in the bitcoin network|bitcoin network performance|imperfect bitcoin network' and t !~ 'lightning|payment.channel'
union select id, 'network-security' from _w where t ~ 'attack|eclipse|hijack|sybil|partition|denial-of|\ybdos\y|tampering|secur|defen[cs]e|protecting' and t ~ 'network|\yp2p\y|peer-to-peer|routing|\ynodes?\y|channel|lightning|delivery of blocks|\ytor\y'
union select id, 'routing-attacks' from _w where t ~ 'routing attack|hijacking (bitcoin|routes)|\ybgp\y|sabre:|network attacks on cryptocurrencies'
union select id, 'routing' from _w where t ~ 'routing|\yroutes?\y|path-based|path planning|pathfinding'
union select id, 'pathfinding' from _w where t ~ 'pathfinding|path planning|path.finding'
union select id, 'privacy' from _w where t ~ 'privacy|anonym|unlinkab|mixing|mixer|mixcoin|coinjoin|shared send|confidential|\ytor\y|dandelion|hiding the balance|probing|linkab|covert|bloom filter'
union select id, 'network-measurement' from _w where t ~ 'measur|characterization|topolog|estimation of the number|peer announcements|peer degree|infer|detecting bitcoin nodes|find nodes|monitoring|empirical|longitudinal|statistical|data analysis|open bitcoin metrics' and t ~ 'network|\yp2p\y|peer|\ynodes?\y|lightning|infrastructure|channel|metrics'
union select id, 'blockchain-analysis' from _w where t ~ 'clustering|transaction graphs?|users graph|graph models|tracing|traceab|illicit|launder|forensic|fingerprint|address (behavior|grouping)|untangling|on-chain|utxo set|\ydust\y|fistful of bitcoins|money flow|transaction network|low-amount|spatiotemporal|bow tie|provenance|heists|deanonymi[sz]|illegal activity|pool hopping|mining shares|ordinals|transaction fees|mixing services|evolution of mining pools' and t !~ 'clustering in the bitcoin network|statistical and clustering analysis of attributes'
union select id, 'cryptography' from _w where t ~ 'signature|zero-knowledge|zk-snark|encrypt|cryptograph|quantum|multiparty comput|threshold|wallets?\y|bip32|commitments?\y|proofs? of (space|solvency)|randomness|time-lock puzzle|scriptless|zerocoin|confidential transactions'
union select id, 'decentralization' from _w where t ~ 'decentrali[sz]ation|oligopoly|centrali[sz]ation|decentralized pooled mining'
union select id, 'digital-currency' from _w where t ~ 'digital currenc|cbdc|digital money|cryptocurrenc|cryptoasset|kryptow|cryptographic currenc|future of money|digital form'
union select id, 'remittances' from _w where t ~ 'remittanc|cross-border'
union select id, 'inflation-hedge' from _w where t ~ 'inflation|\yhedg|safe haven|store of value'
union select id, 'economic-stability' from _w where t ~ 'financial stability|national economy|monetary sovereignty|financial future|contagion|bank run|\(in\)stability|peg fragility';

create temp table _rw on commit drop as
select distinct wa.researcher_id::text as id, wa.work_id from public.work_authors wa join _w on _w.id = wa.work_id;

create temp table _ew on commit drop as
select distinct a.entity_id as id, rw.work_id from public.affiliations a join _rw rw on rw.id = a.researcher_id::text;

-- Computed before any insert, so "has none yet" means before this run.
-- Ties go to the rarer tag.
create temp table _apply on commit drop as
with src as (
  select 'researcher' kind, 'category' dim, rw.id, c.tag, count(*) s from _rw rw join _wc c using (work_id) group by 3,4
  union all select 'researcher', 'topic', rw.id, c.tag, count(*) from _rw rw join _wt c using (work_id) group by 3,4
  union all select 'organization', 'category', ew.id, c.tag, count(*) from _ew ew join _wc c using (work_id) group by 3,4
  union all select 'organization', 'topic', ew.id, c.tag, count(*) from _ew ew join _wt c using (work_id) group by 3,4
), n as (
  select 'researcher' kind, id, count(*) n from _rw group by 2 union all select 'organization', id, count(*) from _ew group by 2
), freq as (
  select 'category' dim, tag, count(*) f from _wc group by 2 union all select 'topic', tag, count(*) from _wt group by 2
), ranked as (
  select src.*, n.n, row_number() over (partition by src.kind, src.dim, src.id order by src.s desc, freq.f asc, src.tag) rk
    from src join n using (kind, id) join freq using (dim, tag)
   where src.s >= greatest(1, ceil((case when src.kind = 'researcher' then 0.25 else 0.2 end) * n.n))
)
select r.kind, r.dim, r.id, r.tag, r.s, r.n, c.created_at
  from ranked r join public.contributors c on c.id = r.id and c.kind = r.kind
 where r.rk <= case when r.kind = 'researcher' and r.dim = 'category' then 3 when r.kind = 'researcher' then 5 when r.dim = 'category' then 4 else 6 end
   and ((r.dim = 'category' and cardinality(c.category_ids) = 0) or (r.dim = 'topic' and cardinality(c.topic_slugs) = 0));

-- Contributor type from the import's label. Three exceptions: nChain is a
-- company, the Wyoming record is the university, IMDEA is an institute.
update public.entities set contributor_type_id = case
    when id = 'openalex-I4210156830' then 'industry'
    when id = 'entity-1794257954763-504ac90' then 'university'
    when category = 'Research Institute' or name = 'Madrid Institute for Advanced Studies' then 'institute'
    else 'university' end
 where contributor_type_id is null and category in ('University', 'Research Institute');

-- Greece joins Italy and Spain; Cyprus is filed under Asia, beside Turkey.
insert into public.place_regions (place_id, region_id)
select c.id, r.id from public.places c
  join public.places r on r.kind = 'region' and r.name = case c.name when 'Greece' then 'Western Europe' when 'Cyprus' then 'Middle East & North Africa' end
 where c.kind = 'country' and c.name in ('Greece', 'Cyprus')
on conflict do nothing;

insert into public.researcher_activities (researcher_id, activity_id, is_primary)
select r.id, 'research', true from public.researchers r
 where not exists (select 1 from public.researcher_activities x where x.researcher_id = r.id)
   and exists (select 1 from public.work_authors wa where wa.researcher_id = r.id);

-- The Wyoming record has no researcher linked; its description says research.
insert into public.entity_activities (entity_id, activity_id, is_primary)
select e.id, 'research', true from public.entities e
 where not exists (select 1 from public.entity_activities x where x.entity_id = e.id)
   and (exists (select 1 from public.affiliations a where a.entity_id = e.id) or e.id = 'entity-1794257954763-504ac90');

insert into public.researcher_categories (researcher_id, category_id)
select id::uuid, tag from _apply where kind = 'researcher' and dim = 'category' on conflict do nothing;

insert into public.researcher_topics (researcher_id, topic_id)
select a.id::uuid, t.id from _apply a join public.topics t on t.slug = a.tag where a.kind = 'researcher' and a.dim = 'topic' on conflict do nothing;

insert into public.entity_categories (entity_id, category_id)
select id, tag from _apply where kind = 'organization' and dim = 'category' on conflict do nothing;

insert into public.entity_topics (entity_id, topic_id)
select a.id, t.id from _apply a join public.topics t on t.slug = a.tag where a.kind = 'organization' and a.dim = 'topic' on conflict do nothing;
