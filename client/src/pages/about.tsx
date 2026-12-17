import { Header } from "@/components/Header";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Microscope, RefreshCw, Shield, Database, Globe, LayoutGrid, Code, GraduationCap, ExternalLink, Network } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function About() {
  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />
      
      <main className="flex-1 container mx-auto px-4 py-12 space-y-12">
        <div className="relative overflow-hidden rounded-xl border border-border/50 bg-card/30 p-8 md:p-12">
          <div className="absolute inset-0 bg-grid-white/[0.02] bg-[length:32px_32px]" />
          <div className="absolute inset-0 bg-gradient-to-r from-background via-transparent to-background" />
          
          <div className="relative z-10 max-w-3xl">
            <h1 className="text-4xl md:text-5xl font-display font-bold tracking-tight mb-6 text-foreground">
              About the <span className="text-primary">DCI Global</span> Research Network
            </h1>
            <p className="text-lg text-muted-foreground leading-relaxed">
              A collaborative research network mapping digital currency research institutions, universities, 
              and non-profits working on Bitcoin, stablecoins, and financial sovereignty worldwide. 
              We believe in understanding how digital currencies are being used globally and how to design 
              them to empower people to financially flourish.
            </p>
          </div>
        </div>

        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display flex items-center gap-2">
              <Microscope className="h-5 w-5 text-primary" />
              Our Mission
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-muted-foreground leading-relaxed">
              Digital Currency Initiative Global Research Map is dedicated to mapping the global digital currency 
              research ecosystem. Our goal is to provide accessible, accurate information about universities, 
              research institutions, and non-profits working on Bitcoin, stablecoins, and financial inclusion, 
              helping researchers, educators, and practitioners understand the landscape of digital currency 
              research and adoption.
            </p>
            <p className="text-muted-foreground leading-relaxed">
              We track universities, research institutions, non-profits, and organizations that are conducting 
              research, building technology capacity, or working on digital currency education and adoption, 
              with a focus on understanding real-world usage and designing better tools for financial sovereignty.
            </p>
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          <Card className="bg-card/50 border-border/50">
            <CardHeader>
              <Database className="h-8 w-8 text-primary mb-2" />
              <CardTitle className="font-display">Comprehensive Database</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Detailed information about research institutions, their focus areas, 
                and global research activities.
              </p>
            </CardContent>
          </Card>

          <Card className="bg-card/50 border-border/50">
            <CardHeader>
              <Globe className="h-8 w-8 text-primary mb-2" />
              <CardTitle className="font-display">Global Mapping</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Interactive world map showing the geographic distribution of digital currency 
                research institutions and their global reach.
              </p>
            </CardContent>
          </Card>

          <Card className="bg-card/50 border-border/50">
            <CardHeader>
              <Shield className="h-8 w-8 text-primary mb-2" />
              <CardTitle className="font-display">Open Source</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Built with transparency in mind. All data and code are open source and 
                available for research.
              </p>
            </CardContent>
          </Card>

          <Card className="bg-card/50 border-border/50">
            <CardHeader>
              <LayoutGrid className="h-8 w-8 text-primary mb-2" />
              <CardTitle className="font-display">Research Focus Areas</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Categorized research focus areas help identify institutions working on Education, 
                Research, Development, and Adoption of digital currencies to empower people to financially flourish.
              </p>
            </CardContent>
          </Card>

          <Card className="bg-card/50 border-border/50">
            <CardHeader>
              <Code className="h-8 w-8 text-primary mb-2" />
              <CardTitle className="font-display">API Access</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Programmatic access to our database for researchers and developers 
                building their own tools.
              </p>
            </CardContent>
          </Card>

          <Card className="bg-card/50 border-border/50">
            <CardHeader>
              <RefreshCw className="h-8 w-8 text-primary mb-2" />
              <CardTitle className="font-display">Continuous Updates</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Regular updates as new research institutions join the network and new 
                research projects are launched.
              </p>
            </CardContent>
          </Card>
        </div>

        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="font-display">Methodology &amp; Contributing</CardTitle>
            <CardDescription>How entries are collected and verified — and how to add one</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <h3 className="font-semibold mb-2">Data Sources</h3>
              <p className="text-sm text-muted-foreground">
                Our database is compiled from publicly available sources including:
              </p>
              <ul className="list-disc list-inside text-sm text-muted-foreground mt-2 space-y-1 ml-4">
                <li>University websites and research publications</li>
                <li>Non-profit organization websites and public filings</li>
                <li>Academic research papers and conference proceedings</li>
                <li>Open source course materials and educational resources</li>
                <li>Public announcements and research network partnerships</li>
              </ul>
            </div>
            <div>
              <h3 className="font-semibold mb-2">Verification</h3>
              <p className="text-sm text-muted-foreground">
                Every entry is cross-referenced against its sources before it is published. Verification
                confirms that a body of work exists and is attributable to the entity listed — it is not
                a judgement of the quality of that work, and the map does not rank or score research.
              </p>
            </div>
            <div>
              <h3 className="font-semibold mb-2">Contributing</h3>
              <p className="text-sm text-muted-foreground">
                The map is community-driven, and submissions are actively sought. Anyone can add an
                institution or a researcher — including themselves — and every submission is reviewed
                before it appears.
              </p>
              <ul className="list-disc list-inside text-sm text-muted-foreground mt-2 space-y-1 ml-4">
                <li>Submitting new research institutions or updating existing entries</li>
                <li>Nominating researchers whose work is not yet represented</li>
                <li>Sharing information about research projects and partnerships</li>
                <li>Contributing code improvements and open source materials</li>
                <li>Connecting with other researchers and educators in the network</li>
              </ul>
              <div className="pt-3">
                <a href="/submit" className="text-sm text-primary hover:underline">
                  Submit an institution or researcher
                </a>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-card/50 border-border/50 border-primary/20">
          <CardHeader>
            <CardTitle className="font-display flex items-center gap-2">
              <Network className="h-5 w-5 text-primary" />
              Research & Partnerships
            </CardTitle>
            <CardDescription>Collaborative research networks and initiatives</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div>
              <h3 className="font-semibold mb-3 flex items-center gap-2">
                <GraduationCap className="h-4 w-4 text-primary" />
                The DCI Global Research Network
              </h3>
              <p className="text-sm text-muted-foreground leading-relaxed mb-3">
                DCI Global is a collaborative network of universities, non-profits and independent researchers
                working on digital currency education and research, with a focus on understanding how these
                technologies are actually used, how to explain their risks, and how to improve them to solve
                real problems for real people.
              </p>
              <p className="text-sm text-muted-foreground leading-relaxed mb-3">
                The DCI Global Research Map is a core part of that network, which was launched by the
                MIT Digital Currency Initiative, the research group at the MIT Media Lab studying how digital
                currencies work and how they should be designed. MIT DCI is one participant in the network
                alongside the other institutions and researchers who take part in it. The map is built and
                maintained by <a href="https://btechs.io" target="_blank" rel="noopener noreferrer"
                className="text-primary hover:underline">Btechs</a>.
              </p>

              <div className="bg-primary/5 border border-primary/20 rounded-lg p-4 mb-4">
                <h4 className="font-semibold text-sm mb-2">Key Research Questions</h4>
                <ul className="text-xs text-muted-foreground space-y-2 ml-4">
                  <li className="list-disc">
                    <strong>Design & Usability:</strong> How can we design wallets and applications to be safer and easier to use?
                  </li>
                  <li className="list-disc">
                    <strong>Real-World Impact:</strong> Where do users encounter issues, and how can we address them across the full stack?
                  </li>
                  <li className="list-disc">
                    <strong>Adoption Barriers:</strong> What factors dissuade use—latency, complexity, trust, or fees?
                  </li>
                  <li className="list-disc">
                    <strong>Risks & Mitigation:</strong> How can design choices help mitigate risks like scams, volatility, exclusion, or concentration of power?
                  </li>
                  <li className="list-disc">
                    <strong>User Sovereignty:</strong> What technical design choices can "bake in" user sovereignty and prevent infringement on user rights?
                  </li>
                </ul>
              </div>

              <div className="space-y-3">
                <div>
                  <h4 className="font-semibold text-sm mb-2">Global Focus</h4>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Rapid adoption of digital technologies is happening in places like Lagos, Manila, and Buenos Aires. 
                    Understanding the real-world importance of properties like privacy and self-custody requires collaboration 
                    with people who intimately understand the problems with their financial systems because 
                    they live and work in them every day.
                  </p>
                </div>

                <div>
                  <h4 className="font-semibold text-sm mb-2">What the network does</h4>
                  <ul className="text-xs text-muted-foreground space-y-1 ml-4 list-disc">
                    <li>Open source course materials for Cryptocurrency Design and Engineering</li>
                    <li>Joint research projects with universities worldwide</li>
                    <li>Focus on Bitcoin and stablecoins with demonstrated real-world usage</li>
                    <li>Building technology capacity globally</li>
                  </ul>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <a 
                    href="https://www.dci.mit.edu/posts/new-research-network" 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="text-xs text-primary hover:underline flex items-center gap-1"
                  >
                    Read the full announcement
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            </div>

            <div className="border-t border-border/50 pt-4">
              <h4 className="font-semibold text-sm mb-2">How to Get Involved</h4>
              <p className="text-xs text-muted-foreground mb-3">
                If you're interested in collaborative research on digital currency, financial inclusion, or financial sovereignty:
              </p>
              <ul className="text-xs text-muted-foreground space-y-1 ml-4 list-disc">
                <li>Computer science lecturers interested in teaching related courses</li>
                <li>Students and researchers in related disciplines</li>
                <li>On-the-ground non-profit organizations working on privacy and digital rights</li>
                <li>Experts in financial inclusion and global collaboration</li>
                <li>Technologists working on inclusion from other perspectives</li>
              </ul>
              <div className="flex items-center gap-2 pt-3">
                <a
                  href="https://www.dci.mit.edu/global"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-primary hover:underline flex items-center gap-1"
                >
                  More about DCI Global
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-card/50 border-border/50 border-destructive/20">
          <CardHeader>
            <CardTitle className="font-display text-destructive">Disclaimer</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              The information provided on Digital Currency Initiative Global Research Map is for research and educational purposes only. 
              While we strive for accuracy, we cannot guarantee the completeness or correctness of all data. 
              Users should verify information independently before making any decisions based on this database.
            </p>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

