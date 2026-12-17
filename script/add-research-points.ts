import { db } from "../server/db";
import { entities } from "@shared/schema";
import { eq } from "drizzle-orm";

// Research network locations from MIT DCI Global
const researchLocations = [
  {
    name: "MIT Digital Currency Initiative",
    category: "Research Network",
    country: "United States",
    latitude: 42.3601,
    longitude: -71.0942,
    description: "MIT DCI is creating a global research network to study Bitcoin and stablecoin use, especially in the global south, build technology capacity, and understand how to better design applications and protocols to empower people to financially flourish. Leading the DCI Global network with open source course materials for Cryptocurrency Design and Engineering.",
    type: "Academic",
    headquarters: "Cambridge, MA, United States",
    founded: "2015",
    riskLevel: "Research",
    tags: ["Research", "Education", "Bitcoin", "Stablecoins", "Digital Currency", "MIT", "DCI Global"],
    sourceLinks: ["https://www.dci.mit.edu/posts/new-research-network"],
  },
  {
    name: "University of Brasilia (UnB)",
    category: "Research Network",
    country: "Brazil",
    latitude: -15.7617,
    longitude: -47.8825,
    description: "Partnering with MIT DCI to co-teach Cryptocurrency Design and Engineering course in Fall 2025. Working with Professor Edil Medeiros to update the course and start this global experiment. Part of the DCI Global research network focusing on digital currency education and research in Latin America.",
    type: "Academic",
    headquarters: "Brasilia, Brazil",
    founded: "1962",
    riskLevel: "Education",
    tags: ["Research", "Education", "University", "Brazil", "DCI Global", "Cryptocurrency Design"],
    sourceLinks: ["https://www.dci.mit.edu/posts/new-research-network"],
  },
  {
    name: "Lagos Research Hub",
    category: "Research Network",
    country: "Nigeria",
    latitude: 6.5244,
    longitude: 3.3792,
    description: "Nigeria ranks #2 globally in crypto adoption, receiving approximately $59 billion in cryptocurrency value (July 2023 - June 2024). Stablecoins account for ~40% of all stablecoin inflows in Sub-Saharan Africa - the highest in the region. Major use cases include bill payments, mobile credit top-ups, retail purchases, and cross-border remittances. DeFi adoption is significant with over $30 billion in value received. The December 2023 lift of the central bank's ban on banks serving crypto companies and June 2024 SEC ARIP program have accelerated adoption. Part of the DCI Global research network studying real-world usage of Bitcoin and stablecoins in Africa.",
    type: "Research",
    headquarters: "Lagos, Nigeria",
    riskLevel: "Adoption",
    tags: ["Research", "Africa", "Bitcoin", "Stablecoins", "Digital Currency", "Adoption", "Nigeria", "DeFi", "Remittances", "DCI Global"],
    sourceLinks: [
      "https://www.dci.mit.edu/posts/new-research-network",
      "https://www.chainalysis.com/blog/subsaharan-africa-crypto-adoption-2024/"
    ],
  },
  {
    name: "Manila Research Hub",
    category: "Research Network",
    country: "Philippines",
    latitude: 14.5995,
    longitude: 120.9842,
    description: "The Philippines has experienced significant growth in play-to-earn (P2E) crypto video games and stablecoin adoption. P2E games, which allow players to earn cryptocurrency through gameplay, gained popularity as a source of income, especially during economic challenges. Stablecoins became widely used for transactions and remittances due to their stability and low fees. The Bangko Sentral ng Pilipinas (BSP) introduced guidelines for virtual asset service providers, promoting transparency and security. This reflects the Philippines' proactive approach to integrating digital assets into its financial ecosystem. Part of the DCI Global research network studying real-world usage of Bitcoin and stablecoins in Southeast Asia.",
    type: "Research",
    headquarters: "Manila, Philippines",
    riskLevel: "Adoption",
    tags: ["Research", "Southeast Asia", "Bitcoin", "Stablecoins", "Digital Currency", "Adoption", "Philippines", "Play-to-Earn", "Remittances", "DCI Global"],
    sourceLinks: [
      "https://www.dci.mit.edu/posts/new-research-network",
      "https://www.nytimes.com/2024/03/18/technology/crypto-video-games-philippines.html"
    ],
  },
  {
    name: "Buenos Aires Research Hub",
    category: "Research Network",
    country: "Argentina",
    latitude: -34.6037,
    longitude: -58.3816,
    description: "Argentina has embraced stablecoins as a tool for peso preservation and economic stability. By October 2025, stablecoins accounted for 61.8% of local cryptocurrency transaction volumes, surpassing the global average. Over 100 businesses in Buenos Aires accept USDT and USDC for daily purchases. Sectors including technology, tourism, and agriculture utilize stablecoins for international transactions. Mendoza province permits tax payments in USDT, USDC, and DAI. Driven by high inflation and currency volatility, Argentines use stablecoins to preserve wealth and maintain purchasing power. Part of the DCI Global research network studying real-world usage of Bitcoin and stablecoins in Latin America.",
    type: "Research",
    headquarters: "Buenos Aires, Argentina",
    riskLevel: "Adoption",
    tags: ["Research", "Latin America", "Bitcoin", "Stablecoins", "Remittances", "Adoption", "Argentina", "Economic Stability", "Inflation Hedge", "DCI Global"],
    sourceLinks: [
      "https://www.dci.mit.edu/posts/new-research-network",
      "https://sites.lsa.umich.edu/mje/2025/01/08/peso-preservation-argentinas-embrace-of-stablecoins-for-economic-stability/"
    ],
  },
  {
    name: "Istanbul Research Hub",
    category: "Research Network",
    country: "Turkey",
    latitude: 41.0082,
    longitude: 28.9784,
    description: "Turkey has emerged as a significant player in global stablecoin adoption. Between April 2023 and March 2024, stablecoin purchases in Turkey amounted to $38 billion, representing 4.3% of the country's GDP—the highest proportion globally. Driven by the Turkish lira's volatility and high inflation rates, individuals and businesses use stablecoins to preserve value amidst economic uncertainty. A 2025 survey revealed that 79% of Turkish users are confident in the long-term validity of crypto assets. The government has implemented regulatory measures including transfer limits and mandatory waiting periods. Part of the DCI Global research network studying real-world usage of Bitcoin and stablecoins.",
    type: "Research",
    headquarters: "Istanbul, Turkey",
    riskLevel: "Adoption",
    tags: ["Research", "Middle East", "Bitcoin", "Stablecoins", "Digital Currency", "Adoption", "Turkey", "Inflation Hedge", "Economic Stability", "DCI Global"],
    sourceLinks: [
      "https://www.dci.mit.edu/posts/new-research-network",
      "https://www.economist.com/finance-and-economics/2025/02/23/stablecoins-the-real-crypto-craze"
    ],
  },
  {
    name: "Vinteum",
    category: "Research Network",
    country: "Brazil",
    latitude: -23.5505,
    longitude: -46.6333,
    description: "On-the-ground non-profit organization working with Lucas Ferreira to help kickstart collaboration with Brazilian universities, including the partnership with University of Brasilia. Focused on Bitcoin research and development in Latin America as part of the DCI Global network.",
    type: "Non-Profit",
    headquarters: "São Paulo, Brazil",
    riskLevel: "Development",
    tags: ["Research", "Non-profit", "Bitcoin", "Brazil", "DCI Global", "Development"],
    sourceLinks: ["https://www.dci.mit.edu/posts/new-research-network"],
  },
  {
    name: "Bitcoin Innovation Hub",
    category: "Research Network",
    country: "Uganda",
    latitude: 0.3476,
    longitude: 32.5825,
    description: "On-the-ground non-profit organization working with Pauloes Berhe, partnering with MIT DCI and Makerere University as part of the DCI Global network. Focused on building technology capacity and understanding digital currency adoption in Africa.",
    type: "Non-Profit",
    headquarters: "Kampala, Uganda",
    riskLevel: "Development",
    tags: ["Research", "Africa", "Bitcoin", "Education", "DCI Global", "Development", "Uganda"],
    sourceLinks: ["https://www.dci.mit.edu/posts/new-research-network"],
  },
  {
    name: "Makerere University",
    category: "Research Network",
    country: "Uganda",
    latitude: 0.3380,
    longitude: 32.5711,
    description: "Partnering with MIT DCI and Bitcoin Innovation Hub (working with Pauloes Berhe) as part of the DCI Global research network. Contributing to research on digital currency adoption and financial inclusion in Africa. Their contributions have been important to help practically work with local universities on the ground.",
    type: "Academic",
    headquarters: "Kampala, Uganda",
    founded: "1922",
    riskLevel: "Research",
    tags: ["Research", "University", "Africa", "Education", "DCI Global", "Uganda", "Financial Inclusion"],
    sourceLinks: ["https://www.dci.mit.edu/posts/new-research-network"],
  },
];

async function addResearchPoints() {
  console.log("Adding research network locations to database...");

  try {
    const existing = await db.select().from(entities).where(
      eq(entities.category, "Research Network")
    );

    if (existing.length > 0) {
      console.log(`Found ${existing.length} existing research network locations.`);
      console.log("Skipping insertion. Delete existing entries first if you want to re-add them.");
      process.exit(0);
    }

    const inserted = await db.insert(entities).values(researchLocations).returning();
    console.log(`Successfully added ${inserted.length} research network locations:`);
    inserted.forEach((loc) => {
      console.log(`  - ${loc.name} (${loc.headquarters})`);
    });

    console.log("\nResearch network locations added successfully!");
    console.log("You can now view them on the map at http://localhost:5000/map");
    process.exit(0);
  } catch (error) {
    console.error("Error adding research points:", error);
    process.exit(1);
  }
}

addResearchPoints();

