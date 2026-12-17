import { useEffect, useRef, useState, useMemo, useCallback } from "react";
import Globe from "react-globe.gl";
import { createBasemap, createOceanMaterial, BATHYMETRIC, type Basemap } from "@/components/globe/basemap";
import { createProngLayer, type ProngLayer } from "@/components/globe/prongs";
import { runIntro, settleNow, prefersReducedMotion, INTRO_DURATION_MS } from "@/components/globe/intro";
import { useCountryHover } from "@/components/globe/useCountryHover";
import { CountryLabel } from "@/components/globe/CountryLabel";
import { countByCountry, countryKey, describeCount } from "@/components/globe/countries";
import { LoadingCurtain } from "@/components/globe/LoadingCurtain";
import { MapPin, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Entity, Researcher } from "@shared/entity.types";
import { getResearcherCoordinates } from "@/lib/data";

const RESEARCHER_COLOR = "#ffd700";

interface Globe3DProps {
  entities: Entity[];
  filteredEntities: Entity[];
  selectedEntityId: string | null;
  onEntitySelect: (entityId: string | null) => void;
  onSwitchTo2D?: () => void;
  researchers?: Researcher[];
  onShowResearchersChange?: (show: boolean) => void;
  selectedResearcherId?: string | null;
  onResearcherSelect?: (researcherId: string | null) => void;
}

export default function Globe3D({ entities, filteredEntities, selectedEntityId, onEntitySelect, onSwitchTo2D, researchers = [], onShowResearchersChange, selectedResearcherId = null, onResearcherSelect }: Globe3DProps) {
  const globeEl = useRef<any>(null);

  const basemapRef = useRef<Basemap | null>(null);
  const prongLayerRef = useRef<ProngLayer | null>(null);
  const [basemapReady, setBasemapReady] = useState(false);
  const [curtainLeaving, setCurtainLeaving] = useState(false);
  const [curtainGone, setCurtainGone] = useState(false);
  const introRanRef = useRef(false);

  // Countries light up only once the intro has landed the dots.
  const [introDone, setIntroDone] = useState(false);
  const [overProng, setOverProng] = useState(false);
  const cancelIntroRef = useRef<(() => void) | null>(null);

  const prongLayer = (): ProngLayer => {
    if (!prongLayerRef.current) {
      const r = globeEl.current?.getGlobeRadius?.() ?? 100;
      prongLayerRef.current = createProngLayer(r);
    }
    return prongLayerRef.current;
  };
  const oceanMaterial = useMemo(() => createOceanMaterial(BATHYMETRIC), []);
  const [isClient, setIsClient] = useState(false);

  const safeFilteredEntities = Array.isArray(filteredEntities) ? filteredEntities : [];
  const safeEntities = Array.isArray(entities) ? entities : [];
  const safeResearchers = Array.isArray(researchers) ? researchers : [];

  const [showResearchers, setShowResearchers] = useState(false);

  useEffect(() => {
    if (onShowResearchersChange) {
      onShowResearchersChange(showResearchers);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showResearchers]);

  const [legendFilter, setLegendFilter] = useState<string | null>(null);

  const legendFilteredEntities = useMemo(() => {
    if (!legendFilter) return safeFilteredEntities;
    return safeFilteredEntities.filter((e) => e.riskLevel === legendFilter);
  }, [safeFilteredEntities, legendFilter]);

  // Bumped when the legend changes. It is the key on <Globe>, so the globe
  // remounts, which is what stops the ring waves at once.
  const [ringKey, setRingKey] = useState(0);

  useEffect(() => {
    setRingKey(prev => prev + 1);

    if (globeEl.current) {
      try {
        const scene = globeEl.current.scene();
        if (scene) {
          const ringsToRemove: any[] = [];
          scene.traverse((obj: any) => {
            if (obj.userData?.isRing || obj.name?.includes('ring') || obj.type === 'RingGeometry' || obj.userData?.type === 'ring') {
              ringsToRemove.push(obj);
            }
          });
          ringsToRemove.forEach((obj) => {
            scene.remove(obj);
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) {
              if (Array.isArray(obj.material)) {
                obj.material.forEach((mat: any) => mat.dispose());
              } else {
                obj.material.dispose();
              }
            }
          });
        }
      } catch (e) {
        // The globe is not ready yet.
      }
    }
  }, [legendFilter]);

  const antennaRings = useMemo(
    () =>
      legendFilter
        ? legendFilteredEntities
            .filter(
              (e) =>
                typeof e.latitude === "number" &&
                typeof e.longitude === "number" &&
                !isNaN(e.latitude) &&
                !isNaN(e.longitude)
            )
            .map((e) => {
              let color = "#f7b801";
              if (e.riskLevel === "Development") color = "#22c55e";
              else if (e.riskLevel === "Research") color = "#38bdf8";
              else if (e.riskLevel === "Education") color = "#6366f1";

              return {
                lat: e.latitude,
                lng: e.longitude,
                color,
                category: e.riskLevel || null,

                maxRadius: 8.0,
                propagationSpeed: 1.2,
              };
            })
        : [],
    [legendFilter, legendFilteredEntities, ringKey]
  );

  useEffect(() => {
    if (selectedEntityId && globeEl.current) {
      const entity = filteredEntities.find((e) => e.id === selectedEntityId) ||
                     entities.find((e) => e.id === selectedEntityId);
      if (entity && typeof entity.latitude === 'number' && typeof entity.longitude === 'number') {
        try {
          globeEl.current.pointOfView(
            {
              lat: entity.latitude,
              lng: entity.longitude,
              altitude: 2.5,
            },
            1000
          );
        } catch (e) {
          // The globe is not ready yet.
        }
      }
    } else if (!selectedEntityId && globeEl.current) {
      try {
        globeEl.current.pointOfView({ lat: 20, lng: 0, altitude: 2.5 }, 1000);
      } catch (e) {
        // The globe is not ready yet.
      }
    }
  }, [selectedEntityId, filteredEntities, entities]);

  useEffect(() => {
    if (globeEl.current && legendFilter === null) {
      try {
        const scene = globeEl.current.scene();
        if (scene) {
          const ringsToRemove: any[] = [];
          scene.traverse((obj: any) => {
            if (obj.userData?.isRing || obj.name?.includes('ring') || obj.type === 'RingGeometry' || obj.userData?.type === 'ring') {
              ringsToRemove.push(obj);
            }
          });
          ringsToRemove.forEach((obj) => {
            scene.remove(obj);
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) {
              if (Array.isArray(obj.material)) {
                obj.material.forEach((mat: any) => mat.dispose());
              } else {
                obj.material.dispose();
      }
    }
  });
        }
      } catch (e) {
        // The globe is not ready yet.
      }
    }
  }, [legendFilter]);

  useEffect(() => {
    const initGlobe = () => {
      if (document.readyState === 'complete') {
        setIsClient(true);
      } else {
        window.addEventListener('load', () => setIsClient(true), { once: true });
      }
    };

    requestAnimationFrame(initGlobe);
  }, []);

  useEffect(() => {
    if (!isClient) return;
    let cancelled = false;
    let attached: Basemap | null = null;

    const attach = () => {
      const globe = globeEl.current;
      if (!globe || typeof globe.scene !== "function") {
        if (!cancelled) requestAnimationFrame(attach);
        return;
      }
      const radius = typeof globe.getGlobeRadius === "function" ? globe.getGlobeRadius() : 100;
      createBasemap(radius, BATHYMETRIC)
        .then(bm => {
          if (cancelled) { bm.dispose(); return; }
          attached = bm;
          basemapRef.current = bm;
          globe.scene().add(bm.group);
          const h = globe.renderer?.()?.getContext?.()?.drawingBufferHeight;
          if (h) bm.setViewportHeight(h);
          // Hidden until the intro runs, so the curtain does not lift on a finished map.
          if (!introRanRef.current) { bm.setSettle(0); bm.setDotOpacity(0); bm.setBorderOpacity(0); }
          setBasemapReady(true);
        })
        .catch(err => console.error("[Globe3D] basemap failed to load:", err));
    };
    requestAnimationFrame(attach);

    return () => {
      cancelled = true;
      if (attached) {
        try { globeEl.current?.scene?.()?.remove(attached.group); } catch { /* scene already gone */ }
        attached.dispose();
      }
      basemapRef.current = null;
    };
  }, [isClient]);

  // A remounted globe has a new scene: move the basemap into it, or a
  // legend click leaves a blank sphere.
  useEffect(() => {
    if (!basemapReady) return;
    // The old globe never reported the pointer leaving its marker.
    setOverProng(false);
    let raf = 0;
    const reattach = () => {
      const bm = basemapRef.current;
      if (!bm) return;
      const globe = globeEl.current;
      if (!globe || typeof globe.scene !== "function") {
        raf = requestAnimationFrame(reattach);
        return;
      }
      const scene = globe.scene();
      if (bm.group.parent !== scene) scene.add(bm.group);
      const h = globe.renderer?.()?.getContext?.()?.drawingBufferHeight;
      if (h) bm.setViewportHeight(h);
    };
    raf = requestAnimationFrame(reattach);
    return () => cancelAnimationFrame(raf);
  }, [ringKey, basemapReady]);

  useEffect(() => {
    if (!globeEl.current || !selectedEntityId) return;

    const selectedEntity = safeEntities.find(e => e.id === selectedEntityId);
    if (selectedEntity) {
      try {
        const controls = globeEl.current.controls();
        if (controls) {
          controls.autoRotate = false;
        }
      } catch (e) {
        // The globe is not ready yet.
      }

      globeEl.current.pointOfView(
        { lat: selectedEntity.latitude, lng: selectedEntity.longitude, altitude: 1.5 },
        1000
      );

      const timeoutId = setTimeout(() => {
        try {
          const controls = globeEl.current?.controls();
          if (controls) {
            controls.autoRotate = true;
            controls.autoRotateSpeed = 0.15;
          }
        } catch (e) {
          // The globe is not ready yet.
        }
      }, 1500);

      return () => {
        clearTimeout(timeoutId);
      };
    }
  }, [selectedEntityId, safeEntities]);

  useEffect(() => {
    if (!globeEl.current || !selectedResearcherId || !showResearchers) return;

    const selectedResearcher = safeResearchers.find(r => r.id === selectedResearcherId);
    if (selectedResearcher) {
      const coords = getResearcherCoordinates(selectedResearcher, safeEntities);
      if (coords) {
        try {
          const controls = globeEl.current.controls();
          if (controls) {
            controls.autoRotate = false;
          }
        } catch (e) {
          // The globe is not ready yet.
        }

        globeEl.current.pointOfView(
          { lat: coords.lat, lng: coords.lng, altitude: 2.0 },
          1000
        );

        const timeoutId = setTimeout(() => {
          try {
            const controls = globeEl.current?.controls();
            if (controls) {
              controls.autoRotate = true;
              controls.autoRotateSpeed = 0.15;
            }
          } catch (e) {
            // The globe is not ready yet.
          }
        }, 1500);

        return () => clearTimeout(timeoutId);
      } else {
        if (process.env.NODE_ENV === 'development') {
          console.warn('[Globe3D] ⚠️ Selected researcher has no coordinates:', selectedResearcher.name);
        }
      }
    }
  }, [selectedResearcherId, safeResearchers, safeEntities, showResearchers]);

  useEffect(() => {
    if (!globeEl.current || !safeEntities.length) return;
    const globe = globeEl.current;

    try {
      const controls = globe.controls();
      if (controls) {
        controls.autoRotate = true;
        controls.autoRotateSpeed = 0.3;
        controls.enableDamping = true;
        controls.dampingFactor = 0.1;
      }
    } catch {
      // The globe is not ready yet.
    }

    try {
      const scene = globe.scene();
      if (scene) scene.background = null;
    } catch {
      // The globe is not ready yet.
    }

    globe.pointOfView({ lat: 20, lng: 0, altitude: 2.5 }, 1000);
  }, [safeEntities]);

  const stars = useMemo(() => {
    return Array.from({ length: 15000 }).map((_, i) => {
      const x = Math.random() * 100;
      const y = Math.random() * 100;

      let size;
      const rand = Math.random();
      if (rand < 0.7) {
        size = Math.random() * 0.5 + 0.3;
      } else if (rand < 0.95) {
        size = Math.random() * 1.2 + 0.8;
      } else {
        size = Math.random() * 2 + 1.5;
      }

      const opacity = Math.random() * 0.6 + 0.4;

      return {
        id: i,
        x,
        y,
        size,
        opacity,
      };
    });
  }, []);

  // Stable identities: three-globe rebuilds the whole marker layer when these change.
  const makeProng = useCallback((d: any) => prongLayer().create(d), []);
  const updateProng = useCallback((obj: any, d: any) => prongLayer().update(obj, d), []);
  const prongLabel = useCallback((d: any) => d?.name || "", []);

  const handleProngHover = useCallback((d: any) => setOverProng(!!d), []);
  const handleProngClick = useCallback((d: any) => {
    if (!d?.id) return;
    if (d.kind === "researcher") onResearcherSelect?.(d.id);
    else onEntitySelect(d.id);
  }, [onEntitySelect, onResearcherSelect]);

  const prongData = useMemo(() => {
    if (showResearchers) {
      return safeResearchers
        .map(r => {
          const coords = getResearcherCoordinates(r, safeEntities);
          if (!coords) return null;
          return {
            id: r.id,
            kind: "researcher" as const,
            lat: coords.lat,
            lng: coords.lng,
            color: RESEARCHER_COLOR,
            selected: r.id === selectedResearcherId,
            name: r.name,
          };
        })
        .filter((d): d is NonNullable<typeof d> => d !== null);
    }
    return (legendFilteredEntities || [])
      .filter(e => e && typeof e.latitude === "number" && typeof e.longitude === "number"
                   && !isNaN(e.latitude) && !isNaN(e.longitude))
      .map(e => ({
        id: e.id,
        kind: "entity" as const,
        lat: e.latitude as number,
        lng: e.longitude as number,
        riskLevel: e.riskLevel,
        selected: e.id === selectedEntityId,
        name: e.name,
      }));
  }, [showResearchers, safeResearchers, safeEntities, legendFilteredEntities,
      selectedEntityId, selectedResearcherId]);

  // globe.gl drops a marker when its datum leaves; the layer's registry must hear it too.
  useEffect(() => {
    prongLayerRef.current?.retain(new Set(prongData.map(d => d.id)));
  }, [prongData]);

  useEffect(() => () => { prongLayerRef.current?.dispose(); prongLayerRef.current = null; }, []);

  // The curtain lifts and the intro starts once the basemap and a marker exist.
  const mapReady = basemapReady && prongData.length > 0;

  const loadProgress = (basemapReady ? 0.7 : 0.18) + (prongData.length > 0 ? 0.3 : 0);
  const loadMessage = !basemapReady
    ? "Assembling the map"
    : prongData.length === 0
      ? "Placing institutions"
      : "Ready";

  const curtainStats = useMemo(() => {
    const countries = new Set(
      safeEntities.map(e => e.country).filter((c): c is string => !!c),
    );
    return [
      { value: safeEntities.length, label: "Institutions" },
      { value: safeResearchers.length, label: "Researchers" },
      { value: countries.size, label: "Countries" },
    ];
  }, [safeEntities, safeResearchers]);

  useEffect(() => {
    if (!mapReady || introRanRef.current) return;
    introRanRef.current = true;
    setCurtainLeaving(true);

    const gone = setTimeout(() => setCurtainGone(true), 600);
    const landed = setTimeout(
      () => setIntroDone(true),
      prefersReducedMotion() ? 0 : INTRO_DURATION_MS,
    );
    cancelIntroRef.current = runIntro(
      { basemap: () => basemapRef.current, prongs: () => prongLayerRef.current },
      INTRO_DURATION_MS,
    );
    return () => {
      clearTimeout(gone);
      clearTimeout(landed);
      cancelIntroRef.current?.();
      cancelIntroRef.current = null;

      // Cancelling settles the map at once, so it has landed either way.
      setIntroDone(true);
    };
  }, [mapReady]);

  // A basemap that attaches after the intro ran goes straight to its landed state.
  useEffect(() => {
    if (introRanRef.current && !cancelIntroRef.current && basemapReady) {
      settleNow({ basemap: () => basemapRef.current, prongs: () => prongLayerRef.current });
    }
  }, [basemapReady]);

  const hover = useCountryHover(globeEl, basemapRef, introDone && basemapReady);

  // Counts follow the legend filter, so they match the markers shown.
  const countryCounts = useMemo(
    () => countByCountry(legendFilteredEntities, safeResearchers),
    [legendFilteredEntities, safeResearchers],
  );
  const hoverName = hover.country >= 0 ? basemapRef.current?.countries[hover.country] ?? null : null;

  // After every hook, as React requires.
  if (!isClient) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-secondary">
        <div className="text-muted-foreground font-mono text-sm">Loading 3D Globe...</div>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 overflow-hidden h-full w-full">
      <div className="absolute inset-0 z-0 bg-secondary" style={{ pointerEvents: 'none' }}>
        {stars.map((star) => (
          <div
            key={star.id}
            className="absolute rounded-full bg-white"
            style={{
              left: `${star.x}%`,
              top: `${star.y}%`,
              width: `${star.size}px`,
              height: `${star.size}px`,
              opacity: star.opacity,
              transform: 'translate(-50%, -50%)',
              boxShadow: star.size > 1.5
                ? `0 0 ${star.size * 1.5}px rgba(255, 255, 255, 0.4)`
                : "none",
            }}
          />
        ))}
      </div>

      <div className="absolute inset-0 z-10" style={{ backgroundColor: 'transparent' }} {...hover.handlers}>
        <CountryLabel
          ref={hover.labelRef}
          name={overProng ? null : hoverName}
          detail={hoverName ? describeCount(countryCounts.get(countryKey(hoverName))) : undefined}
          docked={hover.docked}
        />
        {!curtainGone ? (
          <LoadingCurtain
            stats={curtainStats}
            progress={loadProgress}
            message={loadMessage}
            leaving={curtainLeaving}
          />
        ) : null}
        <Globe
          ref={globeEl}
          globeMaterial={oceanMaterial}
          showAtmosphere={false}
          showGraticules={false}
          rendererConfig={{
            antialias: true,
            alpha: true,
            powerPreference: "high-performance",

            // The basemap's dot shader is written for this (see basemap.ts).
            logarithmicDepthBuffer: true,
          }}

          // A custom layer, so the intro can move each marker.
          customLayerData={prongData}
          customThreeObject={makeProng}
          customThreeObjectUpdate={updateProng}
          customLayerLabel={prongLabel}
          onCustomLayerClick={handleProngClick}
          onCustomLayerHover={handleProngHover}

            ringsData={legendFilter ? antennaRings : []}
            key={`rings-${ringKey}`}
          ringLat="lat"
          ringLng="lng"
          ringMaxRadius={(r: any) => r.maxRadius}
          ringColor={(r: any, t?: number) => {
            const color = r.color || "#ffffff";
            if (legendFilter && r.category && r.category !== legendFilter) {
              return "rgba(0,0,0,0)";
            }
            if (t !== undefined) {
              let opacity = 1.0;

              if (t > 0.1) {
                const fadeStart = 0.1;
                const fadeRange = 1.0 - fadeStart;
                const fadeProgress = (t - fadeStart) / fadeRange;
                opacity = 1.0 - fadeProgress;
              }

              opacity = Math.max(0, Math.min(1, opacity));

              const hex = color.replace('#', '');
              const r_val = parseInt(hex.substr(0, 2), 16);
              const g_val = parseInt(hex.substr(2, 2), 16);
              const b_val = parseInt(hex.substr(4, 2), 16);
              return `rgba(${r_val}, ${g_val}, ${b_val}, ${opacity})`;
            }
            return color;
          }}
          ringPropagationSpeed={(r: any) => r.propagationSpeed || 2.0}
          backgroundColor="rgba(0,0,0,0)"
        />
      </div>

      {onSwitchTo2D && (
        <div className="absolute top-20 md:top-20 left-1/2 -translate-x-1/2 z-[2000] flex flex-row gap-3 pointer-events-auto">
          <Button
            variant="outline"
            size="sm"
            onClick={onSwitchTo2D}
            className="bg-[#02000a]/90 backdrop-blur-md transition-all border-cyan-500/30 text-cyan-400/60 hover:bg-cyan-500/10"
          >
            <MapPin className="h-4 w-4 mr-2" />
            2D Map
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setShowResearchers(true);
              onShowResearchersChange?.(true);
            }}
            className={`bg-[#02000a]/90 backdrop-blur-md transition-all ${
              showResearchers
                ? 'border-yellow-500/60 text-yellow-400 hover:bg-yellow-500/10 shadow-[0_0_8px_rgba(234,179,8,0.6)]'
                : 'border-cyan-500/30 text-cyan-400/60 hover:bg-cyan-500/10'
            }`}
          >
            <Users className="h-4 w-4 mr-2" />
            Researchers
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setShowResearchers(false);
              onShowResearchersChange?.(false);
            }}
            className={`bg-[#02000a]/90 backdrop-blur-md transition-all ${
              !showResearchers
                ? 'border-yellow-500/60 text-yellow-400 hover:bg-yellow-500/10 shadow-[0_0_8px_rgba(234,179,8,0.6)]'
                : 'border-cyan-500/30 text-cyan-400/60 hover:bg-cyan-500/10'
            }`}
          >
            <MapPin className="h-4 w-4 mr-2" />
            Entities
          </Button>
        </div>
      )}

      <div className="absolute bottom-10 left-1/2 -translate-x-1/2 z-[1000] pointer-events-auto select-none">
        <div className="flex items-center gap-8 bg-transparent">
          <button
            type="button"
            onClick={() =>
              setLegendFilter((prev) => (prev === "Adoption" ? null : "Adoption"))
            }
            className="flex items-center gap-2 focus:outline-none"
          >
            <div
              className="w-2.5 h-2.5 transform rotate-45 shadow-sm"
              style={{
                backgroundColor: "#f7b801",
                boxShadow:
                  legendFilter === "Adoption"
                    ? "0 0 8px rgba(247, 184, 1, 1)"
                    : "0 0 4px rgba(247, 184, 1, 0.9)",
              }}
            />
            <span className="text-white text-[10px] font-semibold tracking-[0.18em] uppercase">
              Adoption
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setLegendFilter((prev) => (prev === "Development" ? null : "Development"))
            }
            className="flex items-center gap-2 focus:outline-none"
          >
            <div
              className="w-2.5 h-2.5 transform rotate-45 shadow-sm"
              style={{
                backgroundColor: "#22c55e",
                boxShadow:
                  legendFilter === "Development"
                    ? "0 0 8px rgba(34, 197, 94, 1)"
                    : "0 0 4px rgba(34, 197, 94, 0.9)",
              }}
            />
            <span className="text-white text-[10px] font-semibold tracking-[0.18em] uppercase">
              Development
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setLegendFilter((prev) => (prev === "Research" ? null : "Research"))
            }
            className="flex items-center gap-2 focus:outline-none"
          >
            <div
              className="w-2.5 h-2.5 transform rotate-45 shadow-sm"
              style={{
                backgroundColor: "#38bdf8",
                boxShadow:
                  legendFilter === "Research"
                    ? "0 0 8px rgba(56, 189, 248, 1)"
                    : "0 0 4px rgba(56, 189, 248, 0.9)",
              }}
            />
            <span className="text-white text-[10px] font-semibold tracking-[0.18em] uppercase">
              Research
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              setLegendFilter((prev) => (prev === "Education" ? null : "Education"))
            }
            className="flex items-center gap-2 focus:outline-none"
          >
            <div
              className="w-2.5 h-2.5 transform rotate-45 shadow-sm"
              style={{
                backgroundColor: "#6366f1",
                boxShadow:
                  legendFilter === "Education"
                    ? "0 0 8px rgba(99, 102, 241, 1)"
                    : "0 0 4px rgba(99, 102, 241, 0.9)",
              }}
            />
            <span className="text-white text-[10px] font-semibold tracking-[0.18em] uppercase">
              Education
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
