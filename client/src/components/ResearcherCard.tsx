import { Badge } from "@/components/ui/badge";
import { PaperLink } from "@/components/PaperList";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { MapPin, User, GraduationCap, Globe, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { Link } from "wouter";
import type { Researcher } from "@shared/entity.types";

interface ResearcherCardProps {
  researcher: Researcher;
}

export function ResearcherCard({ researcher }: ResearcherCardProps) {
  // Entity cards are clickable, so researcher cards must be too — otherwise
  // half the grid silently does nothing when clicked.
  return (
    <Link href={`/researcher/${researcher.slug ?? researcher.id}`}>
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      whileHover={{ y: -4 }}
    >
      <Card className="group relative overflow-hidden cursor-pointer bg-card/50 border-border/50 hover:border-primary/50 transition-all duration-300 hover:shadow-[0_0_20px_-10px_rgba(117,0,20,0.3)] backdrop-blur-sm">
        <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-primary/30 group-hover:border-primary transition-colors" />
        <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-primary/30 group-hover:border-primary transition-colors" />
        <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-primary/30 group-hover:border-primary transition-colors" />
        <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-primary/30 group-hover:border-primary transition-colors" />

        <CardHeader className="pb-3">
          <div className="flex justify-between items-start gap-4">
            <div>
              <CardTitle className="font-display text-xl tracking-wide group-hover:text-primary transition-colors">
                {researcher.name}
              </CardTitle>
              <CardDescription className="font-mono text-xs mt-1 text-muted-foreground flex items-center gap-2">
                <span className="px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wider font-bold border text-blue-500 border-blue-500/50 bg-blue-500/10">
                  Researcher
                </span>
                {researcher.role && (
                  <>
                    <span className="text-muted-foreground/50">|</span>
                    <span className="text-primary/80">{researcher.role}</span>
                  </>
                )}
              </CardDescription>
            </div>
            <div className="h-10 w-10 rounded bg-muted/30 flex items-center justify-center text-muted-foreground">
              <User className="h-5 w-5" />
            </div>
          </div>
        </CardHeader>
        
        <CardContent className="space-y-4 pb-3">
          {researcher.researchFocus && (
            <p className="text-sm text-muted-foreground line-clamp-2 leading-relaxed">
              {researcher.researchFocus}
            </p>
          )}
          
          <div className="grid grid-cols-2 gap-y-2 gap-x-4 text-xs font-mono text-muted-foreground">
            {researcher.currentAffiliation && (
              <div className="flex items-center gap-2">
                <GraduationCap className="h-3.5 w-3.5 text-primary/70" />
                <span className="truncate">{researcher.currentAffiliation}</span>
              </div>
            )}
            {researcher.country && (
              <div className="flex items-center gap-2">
                <Globe className="h-3.5 w-3.5 text-primary/70" />
                <span>{researcher.country}</span>
              </div>
            )}
          </div>

          {researcher.notablePapers && researcher.notablePapers.length > 0 && (
            <div className="mt-3 pt-3 border-t border-border/30">
              <div className="flex items-center gap-2 mb-2">
                <FileText className="h-3.5 w-3.5 text-primary/70" />
                <span className="text-xs font-semibold text-muted-foreground">Notable Papers:</span>
              </div>
              <div className="space-y-1">
                {researcher.notablePapers.slice(0, 2).map((paper, idx) => (
                  <p key={idx} className="text-xs line-clamp-1">
                    <span className="text-muted-foreground">• </span>
                    {/* Stops the click reaching the card's own link — without
                        this, following a paper navigates to the profile. */}
                    <span onClick={e => e.stopPropagation()}>
                      <PaperLink paper={paper} className="text-xs" />
                    </span>
                  </p>
                ))}
                {researcher.notablePapers.length > 2 && (
                  <p className="text-xs text-muted-foreground/70">
                    +{researcher.notablePapers.length - 2} more
                  </p>
                )}
              </div>
            </div>
          )}
        </CardContent>

        <CardFooter className="pt-3 border-t border-border/30 flex flex-wrap gap-1.5">
          {researcher.sourceLinks && researcher.sourceLinks.length > 0 ? (
            researcher.sourceLinks.slice(0, 2).map((link, idx) => (
              <Badge 
                key={idx} 
                variant="outline" 
                className="text-[10px] font-mono font-normal text-muted-foreground border-border/50 bg-background/50 hover:bg-primary/10 hover:text-primary hover:border-primary/30 transition-colors cursor-default"
              >
                Link {idx + 1}
              </Badge>
            ))
          ) : (
            <span className="text-xs text-muted-foreground/50">No links</span>
          )}
        </CardFooter>
      </Card>
    </motion.div>
    </Link>
  );
}


