import { Badge } from "@/components/ui/badge";
import { InterestButton } from "@/components/InterestButton";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { MapPin, Building2, Calendar, Users, AlertTriangle, ShieldAlert, Globe } from "lucide-react";
import { cn } from "@/lib/utils";
import { Link } from "wouter";
import { motion } from "framer-motion";
import type { Entity } from "@shared/entity.types";

interface EntityCardProps {
  entity: Entity;
  /** Supplied by the list, which batches counts for every card at once. */
  interestCount?: number;
  interestVoted?: boolean;
}

export function EntityCard({ entity, interestCount, interestVoted }: EntityCardProps) {
  const getRiskColor = (level: string | null | undefined) => {
    switch (level) {
      case "Adoption": return "text-destructive border-destructive/50 bg-destructive/10";
      case "Development": return "text-orange-500 border-orange-500/50 bg-orange-500/10";
      case "Research": return "text-yellow-500 border-yellow-500/50 bg-yellow-500/10";
      case "Education": return "text-blue-500 border-blue-500/50 bg-blue-500/10";
      default: return "text-primary border-primary/50 bg-primary/10";
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      whileHover={{ y: -4 }}
    >
      <Link href={`/entity/${entity.slug ?? entity.id}`}>
        <Card className="group relative overflow-hidden bg-card/50 border-border/50 hover:border-primary/50 transition-all duration-300 hover:shadow-[0_0_20px_-10px_rgba(117,0,20,0.3)] backdrop-blur-sm cursor-pointer">
      <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-primary/30 group-hover:border-primary transition-colors" />
      <div className="absolute top-0 right-0 w-2 h-2 border-t border-r border-primary/30 group-hover:border-primary transition-colors" />
      <div className="absolute bottom-0 left-0 w-2 h-2 border-b border-l border-primary/30 group-hover:border-primary transition-colors" />
      <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-primary/30 group-hover:border-primary transition-colors" />

      <CardHeader className="pb-3">
        <div className="flex justify-between items-start gap-4">
          <div>
            <CardTitle className="font-display text-xl tracking-wide group-hover:text-primary transition-colors">
              {entity.name}
            </CardTitle>
            <CardDescription className="font-mono text-xs mt-1 text-muted-foreground flex items-center gap-2">
              <span className={cn("px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wider font-bold border", getRiskColor(entity.riskLevel))}>
                {entity.riskLevel} Focus
              </span>
              <span className="text-muted-foreground/50">|</span>
              <span className="text-primary/80">{entity.type}</span>
            </CardDescription>
          </div>
          <div className="h-10 w-10 rounded bg-muted/30 flex items-center justify-center text-muted-foreground">
            <Building2 className="h-5 w-5" />
          </div>
        </div>
      </CardHeader>
      
      <CardContent className="space-y-4 pb-3">
        <p className="text-sm text-muted-foreground line-clamp-2 leading-relaxed">
          {entity.description}
        </p>
        
        <div className="grid grid-cols-2 gap-y-2 gap-x-4 text-xs font-mono text-muted-foreground">
          {entity.headquarters && (
            <div className="flex items-center gap-2">
              <MapPin className="h-3.5 w-3.5 text-primary/70" />
              <span className="truncate">{entity.headquarters}</span>
            </div>
          )}
          {entity.founded && (
            <div className="flex items-center gap-2">
              <Calendar className="h-3.5 w-3.5 text-primary/70" />
              <span>Est. {entity.founded}</span>
            </div>
          )}
          {entity.employees && (
            <div className="flex items-center gap-2">
              <Users className="h-3.5 w-3.5 text-primary/70" />
              <span>{entity.employees}</span>
            </div>
          )}
          {entity.country && (
            <div className="flex items-center gap-2">
              <Globe className="h-3.5 w-3.5 text-primary/70" />
              <span>{entity.country}</span>
            </div>
          )}
        </div>
      </CardContent>

      <CardFooter className="pt-3 border-t border-border/30 flex flex-wrap items-center gap-1.5">
        {/* The whole card is a link, so this control swallows its own click —
            without that, registering interest would also navigate away. */}
        <InterestButton
          kind="entity"
          id={entity.id}
          count={interestCount}
          voted={interestVoted}
          size="sm"
          stopPropagation
          className="mr-1"
        />
        {entity.tags && entity.tags.length > 0 ? (
          entity.tags.map(tag => (
            <Badge 
              key={tag} 
              variant="outline" 
              className="text-[10px] font-mono font-normal text-muted-foreground border-border/50 bg-background/50 hover:bg-primary/10 hover:text-primary hover:border-primary/30 transition-colors cursor-default"
            >
              {tag}
            </Badge>
          ))
        ) : (
          <span className="text-xs text-muted-foreground/50">No tags</span>
        )}
      </CardFooter>
        </Card>
      </Link>
    </motion.div>
  );
}
