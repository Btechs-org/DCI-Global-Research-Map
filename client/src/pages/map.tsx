import { Header } from "@/components/Header";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, useMemo, useCallback } from "react";
import type { Entity, Researcher } from "@shared/entity.types";
import Globe3D from "@/components/Globe3D";
import Map2D from "@/components/Map2D";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import EntityListSidebar from "@/components/EntityListSidebar";
import EntityDetailModal from "@/components/EntityDetailModal";
import { fetchEntities, fetchResearchers } from "@/lib/data";
import { X, Menu } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";

export default function MapPage() {
  const [isClient, setIsClient] = useState(false);
  const [viewMode, setViewMode] = useState<"2d" | "3d">("3d"); // Default to 3D
  const [showResearchers, setShowResearchers] = useState(false);
  const [selectedResearcherId, setSelectedResearcherId] = useState<string | null>(null);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const isMobile = useIsMobile();
  
  // Animation states for researcher panel
  const [displayResearcher, setDisplayResearcher] = useState<Researcher | null>(null);
  const [isResearcherSlidingOut, setIsResearcherSlidingOut] = useState(false);
  const [isResearcherSlidingIn, setIsResearcherSlidingIn] = useState(false);
  const [showResearcherPanel, setShowResearcherPanel] = useState(false);
  
  // Get entity ID from URL params
  const [selectedEntityId, setSelectedEntityIdState] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      return params.get('entity');
    }
    return null;
  });
  
  const { data: allEntities = [], isLoading, error: entitiesError } = useQuery({
    queryKey: ["entities"],
    queryFn: fetchEntities,
    retry: 1,
  });

  // Readable slug for the selected entity; falls back to the id until the
  // entity list has loaded.
  const selectedEntitySlug =
    allEntities.find((e: any) => e.id === selectedEntityId)?.slug ?? selectedEntityId;

  const { data: researchers = [], isLoading: isLoadingResearchers } = useQuery({
    queryKey: ["researchers"],
    queryFn: fetchResearchers,
    retry: 1,
  });

  // Debug: Log entities data
  useEffect(() => {
    console.log('[MapPage] Entities status:', {
      isLoading,
      count: allEntities.length,
      error: entitiesError,
      sample: allEntities.slice(0, 3).map(e => ({
        id: e?.id,
        name: e?.name,
        category: e?.category,
        lat: e?.latitude,
        lng: e?.longitude,
        riskLevel: e?.riskLevel
      }))
    });
  }, [allEntities.length, isLoading, entitiesError]);

  // Update selected entity and URL
  const setSelectedEntityId = useCallback((entityId: string | null) => {
    setSelectedEntityIdState(entityId);
    
    // Update URL without full navigation
    if (entityId) {
      window.history.pushState({}, '', `/map?entity=${entityId}`);
    } else {
      window.history.pushState({}, '', '/map');
    }
  }, []);

  // Listen for popstate (back/forward navigation)
  useEffect(() => {
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      setSelectedEntityIdState(params.get('entity'));
    };
    
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    // Wait for stylesheets to load before initializing map (prevents layout warning)
    const initMap = () => {
      if (document.readyState === 'complete') {
        setIsClient(true);
      } else {
        window.addEventListener('load', () => setIsClient(true), { once: true });
      }
    };
    
    requestAnimationFrame(initMap);
  }, []);

  // Show entities with valid types
  const filteredEntities = useMemo(() => {
    const validTypes = ['Non-Profit', 'Public', 'Academic', 'Educational'];
    return allEntities.filter(entity => validTypes.includes(entity.type));
  }, [allEntities]);

  // Find selected entity for detail modal - check both filtered and all entities
  // MUST be before early return to follow Rules of Hooks
  const selectedEntity = useMemo(() => {
    if (!selectedEntityId) return null;
    return filteredEntities.find((e) => e.id === selectedEntityId) ||
           allEntities.find((e) => e.id === selectedEntityId) ||
           null;
  }, [selectedEntityId, filteredEntities, allEntities]);

  const selectedResearcher = useMemo(() => {
    if (!selectedResearcherId) return null;
    return researchers.find((r) => r.id === selectedResearcherId) || null;
  }, [selectedResearcherId, researchers]);

  // Handle researcher panel animation when showResearchers or selectedResearcher changes
  useEffect(() => {
    if (showResearchers && selectedResearcher) {
      // Show researcher panel - slide in from right
      if (displayResearcher && displayResearcher.id !== selectedResearcher.id) {
        // Researcher changed - slide out first, then slide in new one
        setIsResearcherSlidingOut(true);
        setIsResearcherSlidingIn(false);
        
        setTimeout(() => {
          setDisplayResearcher(selectedResearcher);
          setIsResearcherSlidingOut(false);
          setIsResearcherSlidingIn(true);
          
          setTimeout(() => {
            setIsResearcherSlidingIn(false);
          }, 700);
        }, 350);
      } else if (!displayResearcher) {
        // First time showing researcher - slide in from right
        setDisplayResearcher(selectedResearcher);
        setShowResearcherPanel(true);
        setIsResearcherSlidingIn(true);
        setIsResearcherSlidingOut(false);
        
        setTimeout(() => {
          setIsResearcherSlidingIn(false);
        }, 700);
      }
    } else {
      // Hide researcher panel - slide out to right
      if (displayResearcher) {
        setIsResearcherSlidingOut(true);
        setIsResearcherSlidingIn(false);
        
        setTimeout(() => {
          setDisplayResearcher(null);
          setShowResearcherPanel(false);
          setIsResearcherSlidingOut(false);
        }, 350);
      }
    }
  }, [showResearchers, selectedResearcher, displayResearcher]);

  if (!isClient) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <div className="text-muted-foreground font-mono text-sm">Loading map...</div>
        </main>
      </div>
    );
  }

  if (viewMode === "3d") {
    return (
      <div className="h-screen bg-background text-foreground flex flex-col font-sans overflow-hidden">
        <Header />
        
        <main className="flex-1 relative overflow-hidden">
          <ErrorBoundary>
            {/* Left Sidebar - Fixed on desktop below header, slide-in drawer on mobile */}
            <div className={`${isMobileSidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'} fixed md:fixed left-0 md:top-16 top-0 bottom-0 md:h-[calc(100vh-4rem)] z-[1900] transition-transform duration-300 ease-in-out`}>
              {/* Overlay for mobile - closes sidebar when clicked */}
              {isMobileSidebarOpen && (
                <div 
                  className="md:hidden fixed inset-0 bg-black/50 z-[1899] transition-opacity duration-300"
                  onClick={() => setIsMobileSidebarOpen(false)}
                />
              )}
              
              <EntityListSidebar
                entities={showResearchers ? [] : filteredEntities}
                researchers={showResearchers ? researchers : []}
                selectedEntityId={showResearchers ? null : selectedEntityId}
                selectedResearcherId={showResearchers ? selectedResearcherId : null}
                onEntitySelect={(id) => {
                  setSelectedEntityId(id);
                  if (isMobile) setIsMobileSidebarOpen(false);
                }}
                onResearcherSelect={(id) => {
                  setSelectedResearcherId(id);
                  if (isMobile) setIsMobileSidebarOpen(false);
                }}
                showResearchers={showResearchers}
                isMobileSidebarOpen={isMobile ? isMobileSidebarOpen : false}
                onToggleMobileSidebar={isMobile ? () => setIsMobileSidebarOpen(!isMobileSidebarOpen) : undefined}
              />
            </div>

            {/* Globe Container - Centered relative to entire viewport */}
            <div className="fixed inset-0 md:inset-0 overflow-hidden flex items-center justify-center pointer-events-none">
              <div className="w-full h-full flex items-center justify-center pointer-events-auto">
                <Globe3D 
                entities={allEntities}
                filteredEntities={filteredEntities}
                selectedEntityId={showResearchers ? null : selectedEntityId}
                onEntitySelect={setSelectedEntityId}
                onSwitchTo2D={() => setViewMode("2d")}
                researchers={researchers}
                onShowResearchersChange={setShowResearchers}
                selectedResearcherId={showResearchers ? selectedResearcherId : null}
                onResearcherSelect={setSelectedResearcherId}
                />
              </div>
            </div>

            {/* Right Detail Modal - Researcher Panel with Animation - Responsive width */}
            {showResearcherPanel && displayResearcher ? (
              <div 
                className={`fixed md:fixed right-0 top-0 md:top-16 h-full md:h-[calc(100vh-4rem)] w-full md:w-[420px] bg-[#0a0e1a]/95 md:bg-[#0a0e1a]/70 backdrop-blur-md border-l border-[#1a1f2e] z-[1800] overflow-y-auto pointer-events-auto ${
                  isResearcherSlidingIn 
                    ? 'animate-[slideInFromRight_0.7s_ease-in-out_forwards]' 
                    : isResearcherSlidingOut 
                      ? 'transition-all duration-700 ease-in-out translate-x-full opacity-0'
                      : 'transition-all duration-700 ease-in-out translate-x-0 opacity-100'
                }`}
              >
                <div className="p-4 md:p-6">
                  <div className="flex items-start justify-between mb-4">
                    <div className="flex-1 pr-4">
                      <h1 className="text-white text-xl md:text-2xl font-bold uppercase mb-1.5">
                        {displayResearcher.name}
                      </h1>
                      {displayResearcher.country && (
                        <p className="text-white/80 text-xs mb-0.5">{displayResearcher.country}</p>
                      )}
                      {displayResearcher.currentAffiliation && (
                        <p className="text-white/60 text-[10px] md:text-xs">{displayResearcher.currentAffiliation}</p>
                      )}
                    </div>
                    <button
                      onClick={() => setSelectedResearcherId(null)}
                      className="text-white/60 hover:text-white transition-colors p-2 -mr-2 -mt-2 flex-shrink-0 touch-target"
                      aria-label="Close"
                    >
                      <X className="h-5 w-5 md:h-4 md:w-4" />
                    </button>
                  </div>
                  <div className="mb-4">
                    {displayResearcher.role && (
                      <p className="text-white/90 text-xs leading-relaxed mb-2">
                        <span className="font-semibold">Role:</span> {displayResearcher.role}
                      </p>
                    )}
                    {displayResearcher.researchFocus && (
                      <p className="text-white/90 text-xs leading-relaxed mb-2">
                        {displayResearcher.researchFocus}
                      </p>
                    )}
                  </div>

                  <div className="space-y-3 mb-4">
                    {displayResearcher.notablePapers && displayResearcher.notablePapers.length > 0 && (
                      <div>
                        <h3 className="text-white text-xs font-semibold uppercase mb-2 tracking-wider">
                          Notable Papers
                        </h3>
                        <ul className="space-y-1.5">
                          {displayResearcher.notablePapers.map((paper, idx) => (
                            <li key={idx} className="text-white/70 text-xs leading-relaxed">
                              •{" "}
                              {paper.url ? (
                                <a href={paper.url} target="_blank" rel="noopener noreferrer nofollow"
                                   className="text-white hover:underline">{paper.title}</a>
                              ) : paper.title}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {displayResearcher.sourceLinks && displayResearcher.sourceLinks.length > 0 && (
                      <div>
                        <h3 className="text-white text-xs font-semibold uppercase mb-2 tracking-wider">
                          Links
                        </h3>
                        <div className="space-y-1.5">
                          {displayResearcher.sourceLinks.map((link, idx) => (
                            <a
                              key={idx}
                              href={link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-cyan-400 hover:text-cyan-300 text-xs block truncate"
                            >
                              {link}
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Matches the entity drawer's affordance, so researchers
                        are reachable from the map rather than a dead end. */}
                    <button
                      onClick={() => {
                        window.location.href =
                          `/researcher/${displayResearcher.slug ?? displayResearcher.id}`;
                      }}
                      className="w-full mt-2 bg-primary text-primary-foreground py-3 px-4 rounded font-semibold text-xs uppercase tracking-wider hover:bg-primary/90 transition-colors"
                    >
                      Detailed Analysis
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              // EntityDetailModal is responsive: full-screen sheet on phones,
              // 420px rail above md. No mobile twin is needed.
              <EntityDetailModal
                entity={selectedEntity}
                onClose={() => setSelectedEntityId(null)}
                onReadMore={() => {
                  if (selectedEntityId) {
                    window.location.href = `/entity/${selectedEntitySlug ?? selectedEntityId}`;
                  }
                }}
              />
            )}
          </ErrorBoundary>
        </main>
      </div>
    );
  }

  // 2D Map view
  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      <Header />
      
      <Map2D
        entities={allEntities}
        filteredEntities={filteredEntities}
        selectedEntityId={selectedEntityId}
        onEntitySelect={setSelectedEntityId}
        onSwitchTo3D={() => setViewMode("3d")}
        isLoading={isLoading}
        researchers={researchers}
      />
    </div>
  );
}
