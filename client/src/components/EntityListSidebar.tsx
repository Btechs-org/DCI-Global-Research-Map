import { useState, useMemo, useEffect } from "react";
import { ChevronDown, Menu, X } from "lucide-react";
import type { Entity, Researcher } from "@shared/entity.types";

interface EntityListSidebarProps {
  entities: Entity[];
  researchers?: Researcher[];
  selectedEntityId: string | null;
  selectedResearcherId?: string | null;
  onEntitySelect: (entityId: string) => void;
  onResearcherSelect?: (researcherId: string | null) => void;
  showResearchers?: boolean;
  isMobileSidebarOpen?: boolean;
  onToggleMobileSidebar?: () => void;
}

export default function EntityListSidebar({
  entities,
  researchers = [],
  selectedEntityId,
  selectedResearcherId = null,
  onEntitySelect,
  onResearcherSelect,
  showResearchers = false,
  isMobileSidebarOpen = false,
  onToggleMobileSidebar,
}: EntityListSidebarProps) {
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [targetFilter, setTargetFilter] = useState<string>("all");
  const [sortOrder, setSortOrder] = useState<"A-Z" | "Z-A">("A-Z");
  
  // Animation states for sidebar
  const [isAnimating, setIsAnimating] = useState(false);
  const [displayShowResearchers, setDisplayShowResearchers] = useState(showResearchers);
  
  // Handle smooth slide animation when showResearchers changes
  useEffect(() => {
    if (showResearchers !== displayShowResearchers) {
      setIsAnimating(true);
      
      // Wait for fade out to complete (300ms matches CSS transition duration)
      const timeoutId = setTimeout(() => {
        // Switch content while invisible
        setDisplayShowResearchers(showResearchers);
        
        // Use requestAnimationFrame to ensure DOM update before fade in
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            setIsAnimating(false);
          });
        });
      }, 300); // Match CSS transition duration
      
      return () => clearTimeout(timeoutId);
    }
  }, [showResearchers, displayShowResearchers]);

  // Extract unique types and countries for filters (only for entities)
  const types = useMemo(() => {
    const typeSet = new Set<string>();
    entities.forEach((e) => {
      if (e.type) typeSet.add(e.type);
    });
    return Array.from(typeSet).sort();
  }, [entities]);

  const countries = useMemo(() => {
    const countriesSet = new Set<string>();
    entities.forEach((e) => {
      if (e.country) countriesSet.add(e.country);
    });
    return Array.from(countriesSet).sort();
  }, [entities]);

  const filteredAndSortedEntities = useMemo(() => {
    let filtered = entities.filter((e) => {
      const matchesType = typeFilter === "all" || e.type === typeFilter;
      const matchesTarget = targetFilter === "all" || e.country === targetFilter;
      return matchesType && matchesTarget;
    });

    filtered.sort((a, b) => {
      const nameA = a.name.toUpperCase();
      const nameB = b.name.toUpperCase();
      if (sortOrder === "A-Z") {
        return nameA < nameB ? -1 : nameA > nameB ? 1 : 0;
      } else {
        return nameA > nameB ? -1 : nameA < nameB ? 1 : 0;
      }
    });

    return filtered;
  }, [entities, typeFilter, targetFilter, sortOrder]);

  const filteredAndSortedResearchers = useMemo(() => {
    let filtered = researchers.filter((r) => {
      const matchesTarget = targetFilter === "all" || r.country === targetFilter;
      return matchesTarget;
    });

    filtered.sort((a, b) => {
      const nameA = a.name.toUpperCase();
      const nameB = b.name.toUpperCase();
      if (sortOrder === "A-Z") {
        return nameA < nameB ? -1 : nameA > nameB ? 1 : 0;
      } else {
        return nameA > nameB ? -1 : nameA < nameB ? 1 : 0;
      }
    });

    return filtered;
  }, [researchers, targetFilter, sortOrder]);

  return (
    <div 
      className={`h-full w-full md:w-80 bg-[#0a0e1a] border-r border-[#1a1f2e] pointer-events-auto overflow-hidden flex flex-col transition-all duration-300 ease-in-out ${
        isAnimating ? 'opacity-0 translate-x-2' : 'opacity-100 translate-x-0'
      }`}
    >
      <div className="px-6 py-4 border-b border-[#1a1f2e] flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3 flex-1 min-w-0">
          {/* Hamburger menu button - only visible on mobile */}
          {onToggleMobileSidebar && (
            <button
              onClick={onToggleMobileSidebar}
              className="md:hidden text-white/80 hover:text-white transition-colors p-1.5 -ml-1.5 touch-target flex-shrink-0"
              aria-label={isMobileSidebarOpen ? "Close menu" : "Open menu"}
            >
              {isMobileSidebarOpen ? (
                <X className="h-5 w-5" />
              ) : (
                <Menu className="h-5 w-5" />
              )}
            </button>
          )}
          
          <h2 
            className="text-white text-sm font-semibold uppercase tracking-wider overflow-hidden"
          >
            {displayShowResearchers ? "Researchers" : "Entities"}
          </h2>
        </div>
      </div>

      <div 
        className="px-6 py-4 flex gap-3 border-b border-[#1a1f2e] flex-shrink-0 overflow-hidden"
      >
        {!displayShowResearchers && (
          <div className="relative flex-1">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="w-full bg-transparent border border-[#1a1f2e] text-white text-sm px-3 py-2 pr-8 rounded appearance-none cursor-pointer hover:border-[#2a2f3e] transition-colors focus:outline-none focus:border-[#3a3f4e]"
            >
              <option value="all" className="bg-[#141824]">TYPES</option>
              {types.map((type) => (
                <option key={type} value={type} className="bg-[#141824]">
                  {type}
                </option>
              ))}
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 text-white pointer-events-none" />
          </div>
        )}

        <div className={`relative ${displayShowResearchers ? 'w-full' : 'flex-1'}`}>
          <select
            value={targetFilter}
            onChange={(e) => setTargetFilter(e.target.value)}
            className="w-full bg-transparent border border-[#1a1f2e] text-white text-sm px-3 py-2 pr-8 rounded appearance-none cursor-pointer hover:border-[#2a2f3e] transition-colors focus:outline-none focus:border-[#3a3f4e]"
          >
            <option value="all" className="bg-[#141824]">TARGETS</option>
            {countries.map((country) => (
              <option key={country} value={country} className="bg-[#141824]">
                {country}
              </option>
            ))}
          </select>
          <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 text-white pointer-events-none" />
        </div>
      </div>

      <div 
        className="px-6 py-4 flex items-center justify-between border-b border-[#1a1f2e] flex-shrink-0 overflow-hidden"
      >
        <span className="text-[#22c55e] text-sm font-semibold">
          {displayShowResearchers 
            ? `${filteredAndSortedResearchers.length} RESEARCHERS`
            : `${filteredAndSortedEntities.length} ENTITIES`}
        </span>
        <div className="relative">
          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as "A-Z" | "Z-A")}
            className="bg-[#141824] border border-[#1a1f2e] text-white text-sm px-3 py-1 pr-8 rounded appearance-none cursor-pointer hover:border-[#2a2f3e] transition-colors focus:outline-none focus:border-[#3a3f4e]"
          >
            <option value="A-Z">A-Z</option>
            <option value="Z-A">Z-A</option>
          </select>
          <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 text-white pointer-events-none" />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain scrollbar-hide overflow-x-hidden">
        <div 
          className="px-6 py-2 space-y-0"
        >
          {displayShowResearchers ? (
            // Researchers list
            filteredAndSortedResearchers.map((researcher) => (
              <button
                key={researcher.id}
                onClick={() => onResearcherSelect?.(researcher.id)}
                className={`w-full text-left px-3 py-2 rounded transition-colors ${
                  selectedResearcherId === researcher.id
                    ? "bg-[#1a1f2e] text-white"
                    : "text-white/80 hover:bg-[#141824] hover:text-white"
                }`}
              >
                <div className="flex flex-col">
                  <span className="text-sm font-normal">{researcher.name}</span>
                  {researcher.currentAffiliation && (
                    <span className="text-xs text-white/60 mt-0.5">
                      {researcher.currentAffiliation}
                    </span>
                  )}
                </div>
              </button>
            ))
          ) : (
            // Entities list
            filteredAndSortedEntities.map((entity) => (
              <button
                key={entity.id}
                onClick={() => onEntitySelect(entity.id)}
                className={`w-full text-left px-3 py-2 rounded transition-colors ${
                  selectedEntityId === entity.id
                    ? "bg-[#1a1f2e] text-white"
                    : "text-white/80 hover:bg-[#141824] hover:text-white"
                }`}
              >
                <span className="text-sm font-normal">{entity.name}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

