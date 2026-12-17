/**
 * Lights the country under the pointer on the globe. The globe turns by
 * itself, so the country is looked up once a frame, not once per mouse
 * event. On a touch screen a tap picks the country and it stays lit.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent, RefObject } from "react";
import * as THREE from "three";
import { toLatLng, type Basemap } from "./basemap";
import { placeLabel } from "./CountryLabel";
import { prefersReducedMotion } from "./intro";

const FADE_IN_MS = 140;
const FADE_OUT_MS = 70;
/** Further than this between press and release is a drag, not a tap. */
const TAP_SLOP_PX = 8;

interface GlobeHandle {
  camera(): THREE.Camera;
  renderer(): { domElement: HTMLCanvasElement };
  getGlobeRadius(): number;
}

export function useCountryHover(
  globe: RefObject<GlobeHandle | null>,
  basemap: RefObject<Basemap | null>,
  enabled: boolean,
) {
  /** The country the label names, or -1. */
  const [country, setCountry] = useState(-1);
  /** A tap chose the country, so the label parks above the legend. */
  const [docked, setDocked] = useState(false);
  const labelRef = useRef<HTMLDivElement>(null);

  const pointer = useRef({
    x: 0,
    y: 0,
    /** Over the globe's canvas with a mouse or pen. */
    over: false,
    dragging: false,
    moved: false,
    /** The country a tap chose; null while a mouse is in charge. */
    pinned: null as number | null,
    downX: 0,
    downY: 0,
  });

  const picker = useMemo(
    () => ({
      ray: new THREE.Raycaster(),
      ndc: new THREE.Vector2(),
      hit: new THREE.Vector3(),
      sphere: new THREE.Sphere(),
    }),
    [],
  );

  /** The country at a point in the window, or -1. */
  const pick = useCallback(
    (clientX: number, clientY: number): number => {
      const g = globe.current;
      const bm = basemap.current;
      if (!g || !bm) return -1;
      const r = g.renderer().domElement.getBoundingClientRect();
      if (!r.width || !r.height) return -1;
      picker.ndc.set(
        ((clientX - r.left) / r.width) * 2 - 1,
        -((clientY - r.top) / r.height) * 2 + 1,
      );
      picker.ray.setFromCamera(picker.ndc, g.camera());
      picker.sphere.radius = g.getGlobeRadius();
      if (!picker.ray.ray.intersectSphere(picker.sphere, picker.hit)) return -1;
      const { lat, lng } = toLatLng(picker.hit);
      return bm.countryAt(lat, lng);
    },
    [globe, basemap, picker],
  );

  useEffect(() => {
    if (!enabled) return;
    const instant = prefersReducedMotion();
    let raf = 0;
    let lit = -1;
    let strength = 0;
    let labelled = -1;
    let last = performance.now();

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const bm = basemap.current;
      if (!bm) return;
      const p = pointer.current;
      const dt = now - last;
      last = now;

      const target = p.pinned ?? (p.over && !p.dragging ? pick(p.x, p.y) : -1);

      // Fade the old country out before the new one comes in.
      if (lit !== target && lit >= 0 && strength > 0) {
        strength = instant ? 0 : Math.max(0, strength - dt / FADE_OUT_MS);
      } else {
        lit = target;
        strength = lit < 0 ? 0 : instant ? 1 : Math.min(1, strength + dt / FADE_IN_MS);
      }
      bm.setHover(lit, strength);

      if (target !== labelled) {
        labelled = target;
        setCountry(target);
      }
      if (p.moved && p.pinned === null) {
        p.moved = false;
        const parent = labelRef.current?.offsetParent?.getBoundingClientRect();
        if (parent) placeLabel(labelRef.current, p.x - parent.left, p.y - parent.top);
      }
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      basemap.current?.setHover(-1, 0);
      setCountry(-1);
    };
  }, [enabled, basemap, pick]);

  const handlers = useMemo(
    () => ({
      onPointerDown(e: PointerEvent) {
        pointer.current.downX = e.clientX;
        pointer.current.downY = e.clientY;
      },
      onPointerMove(e: PointerEvent) {
        if (e.pointerType === "touch") return;
        const p = pointer.current;
        if (p.pinned !== null) {
          p.pinned = null;
          setDocked(false);
        }
        p.x = e.clientX;
        p.y = e.clientY;
        p.moved = true;
        p.dragging = e.buttons !== 0;
        // The buttons and the legend sit over the globe but are not it.
        p.over = e.target instanceof HTMLCanvasElement;
      },
      onPointerUp(e: PointerEvent) {
        const p = pointer.current;
        p.dragging = false;
        if (e.pointerType !== "touch") return;
        if (Math.hypot(e.clientX - p.downX, e.clientY - p.downY) > TAP_SLOP_PX) return;
        if (!(e.target instanceof HTMLCanvasElement)) return;
        p.pinned = pick(e.clientX, e.clientY);
        // placeLabel set this by hand, so React will not clear it.
        if (labelRef.current) labelRef.current.style.transform = "";
        setDocked(true);
      },
      onPointerLeave() {
        pointer.current.over = false;
      },
    }),
    [pick],
  );

  return { country, docked, labelRef, handlers };
}
