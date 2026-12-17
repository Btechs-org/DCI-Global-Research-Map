import { MapContainer, Marker, Popup, Tooltip, ZoomControl, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import { divIcon } from "leaflet";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { MapPin, Globe as GlobeIcon, BarChart3 } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { useEffect, useMemo } from "react";
import type { Entity, Researcher } from "@shared/entity.types";
import MarkerClusterGroup from "react-leaflet-cluster";
import MapEntityBrowser from "@/components/MapEntityBrowser";

import { StippleBasemap } from "@/components/map2d/StippleBasemap";
import { BATHYMETRIC } from "@/components/globe/basemapData";
import { countByCountry } from "@/components/globe/countries";
import { ACTIVITY_COLOR, activityColor } from "@/lib/activity-colors";

/**
 * The flat-map counterpart of a prong: the same activity colour and bright cap,
 * with a soft halo in place of the rod.
 */
function entityIcon(color: string, selected: boolean) {
  const size = selected ? 18 : 13;
  return divIcon({
    className: "",
    html:
      `<span style="display:block;width:${size}px;height:${size}px;border-radius:50%;` +
      `background:${selected ? "#ffffff" : color};` +
      `box-shadow:0 0 0 2px ${color}59, 0 0 10px 2px ${color}80;"></span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -(size / 2 + 4)],
  });
}

/** Clusters in the basemap's own blues, so they sit on the map rather than on top of it. */
/* leaflet.markercluster ships no types here, so the cluster is typed by
   the one method this needs. */
function clusterIcon(cluster: { getChildCount(): number }) {
  const n = cluster.getChildCount();
  const d = n < 10 ? 32 : n < 100 ? 38 : 44;
  return divIcon({
    className: "",
    html:
      `<div style="width:${d}px;height:${d}px;border-radius:50%;display:flex;` +
      `align-items:center;justify-content:center;font:600 12px/1 ui-monospace,monospace;` +
      `color:#eaf2f8;background:${BATHYMETRIC.dot}d9;border:1.5px solid ${BATHYMETRIC.border};` +
      `box-shadow:0 0 12px ${BATHYMETRIC.border}40;">${n}</div>`,
    iconSize: [d, d],
  });
}

interface Map2DProps {
  entities: Entity[];
  filteredEntities: Entity[];
  selectedEntityId: string | null;
  onEntitySelect: (entityId: string | null) => void;
  onSwitchTo3D: () => void;
  isLoading: boolean;
  /** Counted for the hovered country's label; the flat map draws no researchers. */
  researchers?: Researcher[];
}

function MapController({ entities, selectedEntityId }: { entities: Entity[], selectedEntityId: string | null }) {
  const map = useMap();

  useEffect(() => {
    if (selectedEntityId && entities.length > 0) {
      const entity = entities.find(e => e.id === selectedEntityId);
      if (entity) {
        map.setView([entity.latitude, entity.longitude], 5, {
          animate: true,
          duration: 1.5
        });
      }
    }
  }, [selectedEntityId, entities, map]);

  return null;
}

export default function Map2D({
  entities,
  filteredEntities,
  selectedEntityId,
  onEntitySelect,
  onSwitchTo3D,
  isLoading,
  researchers,
}: Map2DProps) {
  const countryCounts = useMemo(
    () => countByCountry(filteredEntities, researchers),
    [filteredEntities, researchers],
  );

  const categoryStats = useMemo(() => {
    const stats = {
      Adoption: 0,
      Development: 0,
      Research: 0,
      Education: 0,
      total: filteredEntities.length,
    };
    
    filteredEntities.forEach(entity => {
      const category = entity.riskLevel || "Research";
      if (category in stats) {
        stats[category as keyof typeof stats]++;
      }
    });
    
    return stats;
  }, [filteredEntities]);

  const uniqueCountries = useMemo(() => {
    const countries = new Set(filteredEntities.map(e => e.country));
    return countries.size;
  }, [filteredEntities]);

  /* Inline rather than Tailwind classes so there is one palette in the app
     and not a fourth one spelled in utility names. */
  const riskStyle = (level: string) => {
    const c = activityColor(level);
    return { color: c, borderColor: `${c}80`, backgroundColor: `${c}1a` };
  };

  return (
    <main className="flex-1 relative">
      <div className="absolute top-6 right-6 z-[1000]">
        <Button
          variant="outline"
          size="sm"
          onClick={onSwitchTo3D}
          className="bg-card/90 backdrop-blur-md border-primary/30 hover:bg-primary/10"
        >
          <GlobeIcon className="h-4 w-4 mr-2" />
          3D Globe
        </Button>
      </div>
      
      <div className="absolute inset-0 z-0">
        <MapContainer 
          center={[20, 0]} 
          zoom={2.5} 
          minZoom={2}
          maxZoom={7}
          scrollWheelZoom={true}
          worldCopyJump
          className="w-full h-full"
          style={{ backgroundColor: BATHYMETRIC.water }}
          zoomControl={false}
        >
          {/* The globe's own land stipple and outlines, projected flat. */}
          <StippleBasemap counts={countryCounts} />
          
          <ZoomControl position="bottomright" />
          <MapController entities={filteredEntities} selectedEntityId={selectedEntityId} />

          {!isLoading && filteredEntities.length > 0 && (
            <MarkerClusterGroup
              chunkedLoading
              spiderfyOnMaxZoom
              showCoverageOnHover
              zoomToBoundsOnClick
              maxClusterRadius={50}
              iconCreateFunction={clusterIcon}
            >
              {filteredEntities.map((entity) => (
                <Marker 
                  key={entity.id} 
                  position={[entity.latitude, entity.longitude]}
                  icon={entityIcon(activityColor(entity.riskLevel), entity.id === selectedEntityId)}
                  eventHandlers={{
                    click: () => onEntitySelect(entity.id)
                  }}
                >
                  <Tooltip 
                    direction="top" 
                    offset={[0, -20]} 
                    opacity={0.95}
                    className="custom-tooltip"
                  >
                    <div className="font-sans">
                      <div className="font-semibold text-sm">{entity.name}</div>
                      <div className="flex items-center gap-2 mt-1">
                        <span
                          className="inline-block w-2 h-2 rounded-full"
                          style={{ backgroundColor: activityColor(entity.riskLevel) }}
                        />
                        <span className="text-xs text-gray-600">{entity.riskLevel || 'Research'}</span>
                        <span className="text-xs text-gray-400">•</span>
                        <span className="text-xs text-gray-500">{entity.country}</span>
                      </div>
                    </div>
                  </Tooltip>
                  
                  <Popup className="bg-transparent border-none p-0 shadow-none">
                    <div className="w-[300px]">
                      <Card className="bg-card/95 backdrop-blur-md border-cyan-500/30 shadow-2xl">
                        <CardHeader className="pb-2">
                          <div className="flex justify-between items-start">
                            <CardTitle className="text-base font-display">{entity.name}</CardTitle>
                            <Badge variant="outline" style={riskStyle(entity.riskLevel || 'Research')}>
                              {entity.riskLevel || 'Research'}
                            </Badge>
                          </div>
                          <CardDescription className="flex items-center gap-1 text-xs">
                            <MapPin className="h-3 w-3" /> {entity.headquarters || entity.country || 'Unknown'}
                          </CardDescription>
                        </CardHeader>
                        <CardContent className="text-xs text-muted-foreground">
                          <p className="mb-2 line-clamp-3">{entity.description}</p>
                          <div className="flex flex-wrap gap-1 mt-2 mb-3">
                            {entity.tags && entity.tags.slice(0, 3).map(tag => (
                              <span key={tag} className="px-1.5 py-0.5 rounded-sm bg-cyan-500/10 text-cyan-500 border border-cyan-500/20 text-[10px]">
                                {tag}
                              </span>
                            ))}
                          </div>
                          <Link href={`/entity/${entity.slug ?? entity.id}`}>
                            <Button size="sm" variant="outline" className="w-full text-xs">
                              View Details
                            </Button>
                          </Link>
                        </CardContent>
                      </Card>
                    </div>
                  </Popup>
                </Marker>
              ))}
            </MarkerClusterGroup>
          )}
        </MapContainer>
      </div>

      <div className="absolute top-6 left-6 z-[1000] pointer-events-none">
        <MapEntityBrowser
          entities={filteredEntities}
          selectedEntityId={selectedEntityId}
          onEntitySelect={onEntitySelect}
        />
      </div>

      <div className="absolute bottom-20 right-6 z-[1000]">
        <Card className="bg-card/90 backdrop-blur-md border-border/50 w-56 shadow-lg">
          <CardHeader className="py-3 pb-2">
            <CardTitle className="text-xs font-mono flex items-center gap-2">
              <BarChart3 className="h-3.5 w-3.5 text-primary" />
              NETWORK STATS
            </CardTitle>
          </CardHeader>
          <CardContent className="pb-3 pt-0">
            <div className="space-y-2">
              <div className="flex justify-between items-center text-sm">
                <span className="text-muted-foreground">Total Entities</span>
                <span className="font-mono font-semibold text-foreground">{categoryStats.total}</span>
              </div>
              
              <div className="flex justify-between items-center text-sm">
                <span className="text-muted-foreground">Countries</span>
                <span className="font-mono font-semibold text-foreground">{uniqueCountries}</span>
              </div>
              
              <div className="h-px bg-border/50 my-2" />
              
              <div className="space-y-1.5">
                <div className="flex justify-between items-center text-xs">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: ACTIVITY_COLOR.Adoption }} />
                    <span className="text-muted-foreground">Adoption</span>
                  </div>
                  <span className="font-mono" style={{ color: ACTIVITY_COLOR.Adoption }}>{categoryStats.Adoption}</span>
                </div>
                
                <div className="flex justify-between items-center text-xs">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: ACTIVITY_COLOR.Development }} />
                    <span className="text-muted-foreground">Development</span>
                  </div>
                  <span className="font-mono" style={{ color: ACTIVITY_COLOR.Development }}>{categoryStats.Development}</span>
                </div>
                
                <div className="flex justify-between items-center text-xs">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: ACTIVITY_COLOR.Research }} />
                    <span className="text-muted-foreground">Research</span>
                  </div>
                  <span className="font-mono" style={{ color: ACTIVITY_COLOR.Research }}>{categoryStats.Research}</span>
                </div>
                
                <div className="flex justify-between items-center text-xs">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: ACTIVITY_COLOR.Education }} />
                    <span className="text-muted-foreground">Education</span>
                  </div>
                  <span className="font-mono" style={{ color: ACTIVITY_COLOR.Education }}>{categoryStats.Education}</span>
                </div>
              </div>
              
              <div className="h-2 rounded-full overflow-hidden bg-muted flex mt-2">
                {categoryStats.Adoption > 0 && (
                  <div 
                    className="h-full"
                    style={{ width: `${(categoryStats.Adoption / categoryStats.total) * 100}%`, backgroundColor: ACTIVITY_COLOR.Adoption }} 
                  />
                )}
                {categoryStats.Development > 0 && (
                  <div 
                    className="h-full"
                    style={{ width: `${(categoryStats.Development / categoryStats.total) * 100}%`, backgroundColor: ACTIVITY_COLOR.Development }} 
                  />
                )}
                {categoryStats.Research > 0 && (
                  <div 
                    className="h-full"
                    style={{ width: `${(categoryStats.Research / categoryStats.total) * 100}%`, backgroundColor: ACTIVITY_COLOR.Research }} 
                  />
                )}
                {categoryStats.Education > 0 && (
                  <div 
                    className="h-full"
                    style={{ width: `${(categoryStats.Education / categoryStats.total) * 100}%`, backgroundColor: ACTIVITY_COLOR.Education }} 
                  />
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

