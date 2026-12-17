/** The globe's basemap layers: land dots and country outlines, unlit. */
import * as THREE from "three";
import { BATHYMETRIC, loadBasemapGeometry, type BasemapPalette } from "./basemapData";
import type { CountryLookup } from "./countries";

export { BATHYMETRIC, type BasemapPalette };

/**
 * Must match three-globe's polar2Cartesian, which places the markers. A
 * different convention still draws a globe, with the land in the ocean.
 */
export function toVec(lat: number, lng: number, r: number, target: THREE.Vector3): THREE.Vector3 {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((90 - lng) * Math.PI) / 180;
  const s = Math.sin(phi);
  return target.set(r * s * Math.cos(theta), r * Math.cos(phi), r * s * Math.sin(theta));
}

/** The inverse of toVec. */
export function toLatLng(v: { x: number; y: number; z: number }): { lat: number; lng: number } {
  const r = Math.hypot(v.x, v.y, v.z);
  const lat = 90 - (Math.acos(Math.max(-1, Math.min(1, v.y / r))) * 180) / Math.PI;
  const lng = 90 - (Math.atan2(v.z, v.x) * 180) / Math.PI;
  return { lat, lng: lng > 180 ? lng - 360 : lng };
}

/** A round sprite; square points read as noise at this density. */
function dotSprite(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.beginPath();
  g.arc(32, 32, 26, 0, Math.PI * 2);
  g.fillStyle = "#fff";
  g.fill();
  const t = new THREE.Texture(c);
  t.needsUpdate = true;
  return t;
}

/* The intro slides each dot from aStart to its place with one uniform.
   The logdepthbuf_* chunks are required: react-globe.gl renders with a
   logarithmic depth buffer, and a shader without them loses every depth
   test against the ocean sphere. */
const DOT_VERT = `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 aStart;
attribute float aCountry;
uniform float uT;
uniform float uSize;
uniform float uScale;
uniform float uHover;
uniform float uHot;
varying float vHot;
void main() {
  vec3 p = mix(aStart, position, uT);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vHot = abs(aCountry - uHover) < 0.5 ? uHot : 0.0;
  gl_PointSize = uSize * (1.0 + 0.3 * vHot) * (uScale / -mv.z);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;

const DOT_FRAG = `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D uMap;
uniform vec3 uColor;
uniform vec3 uHotColor;
uniform float uOpacity;
varying float vHot;
void main() {
  vec4 s = texture2D(uMap, gl_PointCoord);
  if (s.a < 0.4) discard;
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(mix(uColor, uHotColor, vHot), uOpacity);
}`;

export interface Basemap {
  /** Add to the globe's scene; remove on teardown. */
  group: THREE.Group;
  /** 0 = land scattered in a shell above the surface, 1 = settled. */
  setSettle(t: number): void;
  setDotOpacity(v: number): void;
  setBorderOpacity(v: number): void;
  setPalette(p: BasemapPalette): void;
  /** Display names, indexed as countryAt and setHover expect. */
  countries: string[];
  /** Country index at a point, or -1 over open water. */
  countryAt: CountryLookup;
  /** Lights one country's dots and outline; -1 for none, strength 0..1. */
  setHover(country: number, strength: number): void;
  /** Call on resize so point size tracks the drawing buffer. */
  setViewportHeight(px: number): void;
  dispose(): void;
}

/** Sized by the radius it is given: react-globe.gl uses 100, not 1. */
export async function createBasemap(
  radius: number,
  palette: BasemapPalette = BATHYMETRIC,
): Promise<Basemap> {
  const file = await loadBasemapGeometry();

  const group = new THREE.Group();
  group.name = "dci-basemap";

  const flat = file.dots;
  const n = flat.length / 2;
  const pos = new Float32Array(n * 3);
  const start = new Float32Array(n * 3);
  const v = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    toVec(flat[i * 2], flat[i * 2 + 1], radius * 1.001, v);
    pos[i * 3] = v.x;
    pos[i * 3 + 1] = v.y;
    pos[i * 3 + 2] = v.z;
    const lift = 1.25 + Math.random() * 1.15;
    start[i * 3] = v.x * lift;
    start[i * 3 + 1] = v.y * lift;
    start[i * 3 + 2] = v.z * lift;
  }

  const dotGeo = new THREE.BufferGeometry();
  dotGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  dotGeo.setAttribute("aStart", new THREE.BufferAttribute(start, 3));
  dotGeo.setAttribute("aCountry", new THREE.BufferAttribute(file.dotCountry, 1));

  const sprite = dotSprite();
  const dotMat = new THREE.ShaderMaterial({
    uniforms: {
      uT: { value: 1 },
      uOpacity: { value: 1 },
      uSize: { value: radius * 0.018 },
      uScale: { value: 300 },
      uColor: { value: new THREE.Color(palette.dot) },
      uHotColor: { value: new THREE.Color(palette.dotHot) },
      uHover: { value: -1 },
      uHot: { value: 0 },
      uMap: { value: sprite },
    },
    vertexShader: DOT_VERT,
    fragmentShader: DOT_FRAG,
    transparent: true,
  });
  const dots = new THREE.Points(dotGeo, dotMat);
  dots.renderOrder = 2;
  group.add(dots);

  const segs: number[] = [];
  // Per country: [offset, length] pairs into segs.
  const spans: number[][] = file.countries.map(() => []);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let k = 0; k < file.borders.length; k++) {
    const f = file.borders[k];
    const from = segs.length;
    const count = f.length / 2;
    for (let i = 0; i < count - 1; i++) {
      toVec(f[i * 2], f[i * 2 + 1], radius * 1.004, a);
      toVec(f[(i + 1) * 2], f[(i + 1) * 2 + 1], radius * 1.004, b);
      segs.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
    spans[file.borderCountry[k]].push(from, segs.length - from);
  }
  const borderPos = new Float32Array(segs);
  const borderGeo = new THREE.BufferGeometry();
  borderGeo.setAttribute("position", new THREE.BufferAttribute(borderPos, 3));
  const borderMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(palette.border),
    transparent: true,
    opacity: 0.85,
  });
  const borders = new THREE.LineSegments(borderGeo, borderMat);
  borders.renderOrder = 3;
  group.add(borders);

  // A brighter copy of one country's outline, refilled when the country changes.
  const longest = spans.reduce((m, s) => {
    let n = 0;
    for (let i = 1; i < s.length; i += 2) n += s[i];
    return Math.max(m, n);
  }, 0);
  const hotPos = new THREE.BufferAttribute(new Float32Array(Math.max(longest, 3)), 3);
  const hotGeo = new THREE.BufferGeometry();
  hotGeo.setAttribute("position", hotPos);
  hotGeo.setDrawRange(0, 0);
  const hotMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(palette.borderHot),
    transparent: true,
    opacity: 0,
  });
  const hotBorders = new THREE.LineSegments(hotGeo, hotMat);
  hotBorders.renderOrder = 4;
  // Its bounding sphere would be stale after every refill.
  hotBorders.frustumCulled = false;
  group.add(hotBorders);
  let hotCountry = -1;

  return {
    group,
    setSettle(t) {
      dotMat.uniforms.uT.value = Math.max(0, Math.min(1, t));
    },
    setDotOpacity(value) {
      dotMat.uniforms.uOpacity.value = Math.max(0, Math.min(1, value));
    },
    setBorderOpacity(value) {
      borderMat.opacity = Math.max(0, Math.min(1, value)) * 0.85;
    },
    setPalette(p) {
      dotMat.uniforms.uColor.value.set(p.dot);
      dotMat.uniforms.uHotColor.value.set(p.dotHot);
      borderMat.color.set(p.border);
      hotMat.color.set(p.borderHot);
    },
    countries: file.countries,
    countryAt: file.countryAt,
    setHover(country, strength) {
      const s = country < 0 ? 0 : Math.max(0, Math.min(1, strength));
      dotMat.uniforms.uHover.value = country;
      dotMat.uniforms.uHot.value = s;
      hotMat.opacity = s;
      if (country === hotCountry) return;
      hotCountry = country;
      let n = 0;
      const span = spans[country] ?? [];
      for (let i = 0; i < span.length; i += 2) {
        hotPos.array.set(borderPos.subarray(span[i], span[i] + span[i + 1]), n);
        n += span[i + 1];
      }
      hotPos.needsUpdate = true;
      hotGeo.setDrawRange(0, n / 3);
    },
    setViewportHeight(px) {
      dotMat.uniforms.uScale.value = px * 0.5;
    },
    dispose() {
      dotGeo.dispose();
      dotMat.dispose();
      borderGeo.dispose();
      borderMat.dispose();
      hotGeo.dispose();
      hotMat.dispose();
      sprite.dispose();
      group.clear();
    },
  };
}

/** Unlit, so the far side of the globe is not lost to a day/night line. */
export function createOceanMaterial(palette: BasemapPalette = BATHYMETRIC): THREE.Material {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(palette.water) });
}
