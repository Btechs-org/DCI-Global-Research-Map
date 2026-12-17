/**
 * The flat map's basemap: the globe's land dots and country outlines drawn
 * through Leaflet, with the country under the pointer lit and named.
 *
 * The canvas is pinned to the map container, not a Leaflet pane: panes are
 * transformed during pan and zoom, which would apply the transform twice.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMap } from "react-leaflet";
import type { LeafletMouseEvent } from "leaflet";
import {
  BATHYMETRIC,
  loadBasemapGeometry,
  type BasemapGeometry,
  type BasemapPalette,
} from "@/components/globe/basemapData";
import { CountryLabel, placeLabel } from "@/components/globe/CountryLabel";
import { countryKey, describeCount, type CountryCount } from "@/components/globe/countries";

interface Props {
  palette?: BasemapPalette;
  /** From countByCountry; shown in the label. */
  counts?: Map<string, CountryCount>;
}

/** A pointer on one of these is not on a country. */
const MAP_FURNITURE = ".leaflet-marker-icon, .leaflet-popup, .leaflet-tooltip, .leaflet-control";

/** Dot radius in CSS pixels at each zoom level; below/above clamps to the ends. */
function dotRadius(zoom: number): number {
  if (zoom <= 2) return 1.1;
  if (zoom <= 3) return 1.5;
  if (zoom <= 4) return 2.0;
  // Capped: past here the gaps grow faster than the dots.
  return 2.4;
}

/** At 70 km spacing the dots read as a lattice once a country fills the frame, so fade them out. */
function dotOpacity(zoom: number): number {
  if (zoom <= 3.5) return 1;
  if (zoom >= 5.5) return 0;
  return 1 - (zoom - 3.5) / 2;
}

export function StippleBasemap({ palette = BATHYMETRIC, counts }: Props) {
  const map = useMap();
  const labelRef = useRef<HTMLDivElement>(null);
  /** The country the label names, or null. */
  const [named, setNamed] = useState<string | null>(null);

  useEffect(() => {
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    Object.assign(canvas.style, {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      zIndex: "0",
      pointerEvents: "none",
      transition: "opacity 120ms linear",
    } satisfies Partial<CSSStyleDeclaration>);
    map.getContainer().prepend(canvas);

    let geometry: BasemapGeometry | null = null;
    let disposed = false;
    /** Index of the lit country, or -1. */
    let hot = -1;
    /** Dot offsets per country, built the first time it is lit. */
    const dotsOf = new Map<number, number[]>();
    const hotDots = (g: BasemapGeometry): number[] => {
      let list = dotsOf.get(hot);
      if (!list) {
        list = [];
        for (let i = 0; i < g.dotCountry.length; i++) if (g.dotCountry[i] === hot) list.push(i * 2);
        dotsOf.set(hot, list);
      }
      return list;
    };

    const draw = () => {
      if (disposed) return;
      const size = map.getSize();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== size.x * dpr || canvas.height !== size.y * dpr) {
        canvas.width = size.x * dpr;
        canvas.height = size.y * dpr;
      }
      const g = canvas.getContext("2d");
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size.x, size.y);
      g.fillStyle = palette.water;
      g.fillRect(0, 0, size.x, size.y);
      if (!geometry) return;

      // Leaflet wraps the world: draw each copy that could be on screen.
      const bounds = map.getBounds();
      const shifts: number[] = [];
      for (let s = -720; s <= 720; s += 360) {
        if (bounds.getWest() <= 180 + s && bounds.getEast() >= -180 + s) shifts.push(s);
      }

      const zoom = map.getZoom();
      const r = dotRadius(zoom);
      const d = r * 2;
      const pad = 8;
      const alpha = dotOpacity(zoom);

      if (alpha > 0) {
        g.globalAlpha = alpha;
        g.fillStyle = palette.dot;
        for (const shift of shifts) {
          for (let i = 0; i < geometry.dots.length; i += 2) {
            const p = map.latLngToContainerPoint([geometry.dots[i], geometry.dots[i + 1] + shift]);
            if (p.x < -pad || p.y < -pad || p.x > size.x + pad || p.y > size.y + pad) continue;
            // Rects, not arcs: circle paths at this count make panning stutter.
            g.fillRect(p.x - r, p.y - r, d, d);
          }
        }
        if (hot >= 0) {
          // Same size as the pass above: any larger and the squares merge into a fill.
          g.fillStyle = palette.dotHot;
          for (const shift of shifts) {
            for (const i of hotDots(geometry)) {
              const p = map.latLngToContainerPoint([geometry.dots[i], geometry.dots[i + 1] + shift]);
              if (p.x < -pad || p.y < -pad || p.x > size.x + pad || p.y > size.y + pad) continue;
              g.fillRect(p.x - r, p.y - r, d, d);
            }
          }
        }
      }

      g.globalAlpha = 1;
      g.strokeStyle = palette.border;
      g.lineWidth = 1;
      g.lineJoin = "round";
      const stroke = (run: Float32Array, shift: number) => {
        g.beginPath();
        let drawing = false;
        for (let i = 0; i < run.length; i += 2) {
          const p = map.latLngToContainerPoint([run[i], run[i + 1] + shift]);
          if (!drawing) { g.moveTo(p.x, p.y); drawing = true; }
          else g.lineTo(p.x, p.y);
        }
        g.stroke();
      };
      for (const shift of shifts) {
        for (const run of geometry.borders) stroke(run, shift);
      }
      if (hot >= 0) {
        g.strokeStyle = palette.borderHot;
        g.lineWidth = 1.6;
        for (const shift of shifts) {
          geometry.borders.forEach((run, k) => {
            if (geometry!.borderCountry[k] === hot) stroke(run, shift);
          });
        }
      }
    };

    // Mouse moves, and taps on a touch screen.
    const onPoint = (e: LeafletMouseEvent) => {
      if (!geometry) return;
      const target = e.originalEvent.target as Element | null;
      const onFurniture = !!target?.closest?.(MAP_FURNITURE);
      const country = geometry.countryAt(e.latlng.lat, e.latlng.lng);
      if (country !== hot) {
        hot = country;
        draw();
      }
      // Under a marker the country stays lit and only its label hides.
      setNamed(country >= 0 && !onFurniture ? geometry.countries[country] : null);
      placeLabel(labelRef.current, e.containerPoint.x, e.containerPoint.y);
    };
    const onLeave = () => {
      if (hot >= 0) { hot = -1; draw(); }
      setNamed(null);
    };

    // Mid-zoom the projection already reports the destination, so anything
    // drawn is misplaced. Fade out until the zoom ends.
    const onZoomStart = () => { canvas.style.opacity = "0.25"; };
    const onZoomEnd = () => { canvas.style.opacity = "1"; draw(); };

    map.on("move", draw);
    map.on("moveend", draw);
    map.on("resize", draw);
    map.on("viewreset", draw);
    map.on("zoomstart", onZoomStart);
    map.on("zoomend", onZoomEnd);
    map.on("mousemove", onPoint);
    map.on("click", onPoint);
    map.on("mouseout", onLeave);

    draw();
    loadBasemapGeometry()
      .then(g => { geometry = g; draw(); })
      .catch(err => console.error("[Map2D] basemap geometry failed to load:", err));

    return () => {
      disposed = true;
      map.off("move", draw);
      map.off("moveend", draw);
      map.off("resize", draw);
      map.off("viewreset", draw);
      map.off("zoomstart", onZoomStart);
      map.off("zoomend", onZoomEnd);
      map.off("mousemove", onPoint);
      map.off("click", onPoint);
      map.off("mouseout", onLeave);
      canvas.remove();
    };
  }, [map, palette]);

  return createPortal(
    <CountryLabel
      ref={labelRef}
      name={named}
      detail={named ? describeCount(counts?.get(countryKey(named))) : undefined}
    />,
    map.getContainer(),
  );
}
