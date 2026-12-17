import { useMemo, useState } from "react";
import { ArrowLeft, MapPin, ExternalLink, Calendar, Building2, Tag, ChevronLeft, ChevronRight, List } from "lucide-react";
import { Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import type { Entity } from "@shared/entity.types";
import { ACTIVITY_COLOR } from "@/lib/activity-colors";

interface MapEntityBrowserProps {
  entities: Entity[];
  selectedEntityId: string | null;
  onEntitySelect: (entityId: string | null) => void;
}

// Category configuration with colors matching existing risk level styling
const CATEGORIES = (["Adoption", "Development", "Research", "Education"] as const).map(id => ({
  id,
  label: id,
  // Hex, not Tailwind class names, so the panel uses the shared activity
  // palette.
  hex: ACTIVITY_COLOR[id],
  text: { color: ACTIVITY_COLOR[id] },
  chip: {
    color: ACTIVITY_COLOR[id],
    borderColor: `${ACTIVITY_COLOR[id]}80`,
    backgroundColor: `${ACTIVITY_COLOR[id]}1a`,
  },
}));

function getCategoryConfig(riskLevel: string | null) {
  return CATEGORIES.find((c) => c.id === riskLevel) || CATEGORIES[2]; // Default to Research
}

function EntityListItem({
  entity,
  onSelect,
  isSelected,
}: {
  entity: Entity;
  onSelect: () => void;
  isSelected: boolean;
}) {
  const category = getCategoryConfig(entity.riskLevel);

  return (
    <button
      onClick={onSelect}
      className={`w-full text-left px-3 py-2 rounded-md transition-all duration-200 hover:bg-primary/10 group ${
        isSelected ? "bg-primary/20 border-l-2 border-primary" : ""
      }`}
    >
      <div className="flex items-center gap-2">
        <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: category.hex }} />
        <span className="text-sm font-medium text-foreground truncate group-hover:text-primary">
          {entity.name}
        </span>
      </div>
      <p className="text-xs text-muted-foreground mt-0.5 ml-4 truncate">
        {entity.headquarters || entity.country}
      </p>
    </button>
  );
}

function EntityDetailView({
  entity,
  onBack,
}: {
  entity: Entity;
  onBack: () => void;
}) {
  const category = getCategoryConfig(entity.riskLevel);

  return (
    <div className="flex flex-col h-full animate-in slide-in-from-right-4 duration-300">
      <button
        onClick={onBack}
        className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors mb-4 group"
      >
        <ArrowLeft className="h-4 w-4 group-hover:-translate-x-1 transition-transform" />
        Back to categories
      </button>

      <div className="mb-4">
        <div className="flex items-start justify-between gap-2 mb-2">
          <h2 className="text-lg font-display font-semibold text-foreground leading-tight">
            {entity.name}
          </h2>
          <Badge
            variant="outline"
            className="shrink-0"
            style={category.chip}
          >
            {entity.riskLevel || "Research"}
          </Badge>
        </div>

        <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <MapPin className="h-3.5 w-3.5" />
          <span>{entity.headquarters || entity.country}</span>
        </div>
      </div>

      <ScrollArea className="flex-1 -mx-4 px-4">
        <div className="mb-4">
          <p className="text-sm text-muted-foreground leading-relaxed">
            {entity.description}
          </p>
        </div>

        {entity.tags && entity.tags.length > 0 && (
          <div className="mb-4">
            <div className="flex items-center gap-1.5 text-xs font-mono text-muted-foreground mb-2">
              <Tag className="h-3 w-3" />
              TAGS
            </div>
            <div className="flex flex-wrap gap-1.5">
              {entity.tags.map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 rounded-sm text-xs"
                  style={{ color: "#9fc4e4", backgroundColor: "#6fb0e01a", borderWidth: 1, borderStyle: "solid", borderColor: "#6fb0e040" }}
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2 mb-4">
          {entity.type && (
            <div className="flex items-center gap-2 text-sm">
              <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="text-muted-foreground">Type:</span>
              <span className="text-foreground">{entity.type}</span>
            </div>
          )}
          {entity.founded && (
            <div className="flex items-center gap-2 text-sm">
              <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="text-muted-foreground">Founded:</span>
              <span className="text-foreground">{entity.founded}</span>
            </div>
          )}
        </div>

        {entity.sourceLinks && entity.sourceLinks.length > 0 && (
          <div className="mb-4">
            <div className="flex items-center gap-1.5 text-xs font-mono text-muted-foreground mb-2">
              <ExternalLink className="h-3 w-3" />
              SOURCES
            </div>
            <div className="space-y-1">
              {entity.sourceLinks.map((link, idx) => (
                <a
                  key={idx}
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block text-xs text-cyan-500 hover:text-cyan-400 hover:underline truncate"
                >
                  {link}
                </a>
              ))}
            </div>
          </div>
        )}
      </ScrollArea>

      <div className="pt-4 border-t border-border/50 mt-auto">
        <Link href={`/entity/${entity.slug ?? entity.id}`}>
          <Button variant="outline" className="w-full text-sm">
            View Full Profile
            <ExternalLink className="h-3.5 w-3.5 ml-2" />
          </Button>
        </Link>
      </div>
    </div>
  );
}

export default function MapEntityBrowser({
  entities,
  selectedEntityId,
  onEntitySelect,
}: MapEntityBrowserProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);

  const groupedEntities = useMemo(() => {
    const groups: Record<string, Entity[]> = {
      Adoption: [],
      Development: [],
      Research: [],
      Education: [],
    };

    entities.forEach((entity) => {
      const category = entity.riskLevel || "Research";
      if (groups[category]) {
        groups[category].push(entity);
      } else {
        groups.Research.push(entity);
      }
    });

    return groups;
  }, [entities]);

  const selectedEntity = useMemo(() => {
    if (!selectedEntityId) return null;
    return entities.find((e) => e.id === selectedEntityId) || null;
  }, [entities, selectedEntityId]);

  // Collapsed state - show minimal toggle button
  if (isCollapsed && !selectedEntity) {
    return (
      <Button
        variant="outline"
        size="sm"
        onClick={() => setIsCollapsed(false)}
        className="bg-[#0a0e1a]/80 backdrop-blur-md border-[#1a1f2e] !text-[#e8eef6] [&_.text-foreground]:!text-[#e8eef6] [&_.text-muted-foreground]:!text-[#8aa0b8] [&_.border-border\/50]:!border-[#1a1f2e] pointer-events-auto shadow-lg"
      >
        <List className="h-4 w-4 mr-2" />
        <span className="font-mono text-xs">{entities.length} Entities</span>
        <ChevronRight className="h-4 w-4 ml-2" />
      </Button>
    );
  }

  // If an entity is selected, show the detail view
  if (selectedEntity) {
    return (
      <Card className="bg-[#0a0e1a]/80 backdrop-blur-md border-[#1a1f2e] !text-[#e8eef6] [&_.text-foreground]:!text-[#e8eef6] [&_.text-muted-foreground]:!text-[#8aa0b8] [&_.border-border\/50]:!border-[#1a1f2e] w-80 max-w-[calc(100vw-3rem)] h-[calc(100vh-8rem)] pointer-events-auto overflow-hidden shadow-xl transition-all duration-300 animate-in slide-in-from-left-4">
        <CardContent className="p-4 h-full flex flex-col">
          <EntityDetailView
            entity={selectedEntity}
            onBack={() => onEntitySelect(null)}
          />
        </CardContent>
      </Card>
    );
  }

  // Otherwise, show the category browser
  return (
    <Card className="bg-[#0a0e1a]/80 backdrop-blur-md border-[#1a1f2e] !text-[#e8eef6] [&_.text-foreground]:!text-[#e8eef6] [&_.text-muted-foreground]:!text-[#8aa0b8] [&_.border-border\/50]:!border-[#1a1f2e] w-72 max-w-[calc(100vw-3rem)] pointer-events-auto shadow-xl transition-all duration-300 animate-in slide-in-from-left-4">
      <CardHeader className="py-4 pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm font-mono flex items-center gap-2">
            <div className="w-2 h-2 rounded-full bg-primary animate-pulse" />
            RESEARCH NETWORK
          </CardTitle>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 shrink-0"
            onClick={() => setIsCollapsed(true)}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {entities.length} entities across {Object.values(groupedEntities).filter(g => g.length > 0).length} categories
        </p>
      </CardHeader>
      <CardContent className="p-2 pt-0">
        <ScrollArea className="h-[calc(100vh-14rem)] max-h-[60vh]">
          <Accordion type="multiple" defaultValue={["Adoption", "Research"]} className="w-full">
            {CATEGORIES.map((category) => {
              const categoryEntities = groupedEntities[category.id] || [];
              if (categoryEntities.length === 0) return null;

              return (
                <AccordionItem
                  key={category.id}
                  value={category.id}
                  className="border-b border-border/30"
                >
                  <AccordionTrigger className="py-3 hover:no-underline">
                    <div className="flex items-center gap-2">
                      <div className="w-2.5 h-2.5 rounded-full transition-transform duration-200" style={{ backgroundColor: category.hex }} />
                      <span className="text-sm font-medium" style={category.text}>
                        {category.label}
                      </span>
                      <Badge
                        variant="outline"
                        className="ml-auto text-xs"
                        style={category.chip}
                      >
                        {categoryEntities.length}
                      </Badge>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="pb-2">
                    <div className="space-y-1">
                      {categoryEntities.map((entity) => (
                        <EntityListItem
                          key={entity.id}
                          entity={entity}
                          isSelected={entity.id === selectedEntityId}
                          onSelect={() => onEntitySelect(entity.id)}
                        />
                      ))}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              );
            })}
          </Accordion>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}

