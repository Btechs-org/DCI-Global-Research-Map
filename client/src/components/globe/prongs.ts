/**
 * Entity markers as vertical prongs, colour-coded by activity: a thin rod
 * standing off the globe with a sphere on top and a faint ring at its foot.
 *
 * The layer also owns the arrival sequence. Each prong carries a flight plan
 * (where it launches from, where it belongs, how late it leaves) and
 * `place(progress)` drives the whole set from one 0..1 number.
 */
import * as THREE from "three";
import { activityColor } from "@/lib/activity-colors";

/** Geometry as a fraction of globe radius, from the signed-off study. */
const ROD_RADIUS = 0.0045;
const CAP_RADIUS = 0.011;
const RING_RADIUS = 0.016;
export const DEFAULT_PRONG_HEIGHT = 0.06;

/** Fraction of the sequence one prong's own flight takes. */
const FLIGHT = 0.6;

export interface ProngDatum {
  id: string;
  lat: number;
  lng: number;
  /** entity.riskLevel; anything unrecognised reads as Research. */
  riskLevel?: string | null;
  /** Overrides the activity colour. Researchers use one colour of their own. */
  color?: string;
  selected?: boolean;
}

interface Prong {
  group: THREE.Group;
  rod: THREE.Mesh;
  cap: THREE.Mesh;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  materials: THREE.MeshBasicMaterial[];
  endDir: THREE.Vector3;
  startDir: THREE.Vector3;
  delay: number;
  swirl: number;
}

function prongColor(d: ProngDatum): string {
  if (d.selected) return "#ffffff";
  return d.color ?? activityColor(d.riskLevel);
}

const UP = new THREE.Vector3(0, 1, 0);
const YAXIS = new THREE.Vector3(0, 1, 0);

const outCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const inOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** Slight overshoot on landing, which reads as planting rather than arriving. */
const outBack = (t: number) => {
  const c = 1.9;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
};
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Mirrors three-globe's polar2Cartesian, the frame everything else on the globe uses. */
function toVec(lat: number, lng: number, r: number, target: THREE.Vector3): THREE.Vector3 {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((90 - lng) * Math.PI) / 180;
  const s = Math.sin(phi);
  return target.set(r * s * Math.cos(theta), r * Math.cos(phi), r * s * Math.sin(theta));
}

export interface ProngLayer {
  /** Build the three object for one datum — pass to `customThreeObject`. */
  create(d: ProngDatum): THREE.Object3D;
  /** Settle one prong at its coordinates — pass to `customThreeObjectUpdate`. */
  update(obj: THREE.Object3D, d: ProngDatum): void;
  /** Drive the arrival sequence. 1 is fully landed. */
  place(progress: number): void;
  setHeight(h: number): void;
  /** Drop prongs whose data is gone, so a filter change does not leak them. */
  retain(ids: Set<string>): void;
  dispose(): void;
}

export function createProngLayer(radius: number, order = { index: 0 }): ProngLayer {
  const prongs = new Map<string, Prong>();
  const scratch = new THREE.Vector3();
  let height = DEFAULT_PRONG_HEIGHT;
  let depthOn = true;

  function build(d: ProngDatum): Prong {
    const color = new THREE.Color(prongColor(d));
    const group = new THREE.Group();

    const rodMat = new THREE.MeshBasicMaterial({ color });
    const rod = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * ROD_RADIUS, radius * ROD_RADIUS, 1, 6),
      rodMat,
    );
    rod.position.y = 0.5;
    group.add(rod);

    const capMat = new THREE.MeshBasicMaterial({ color });
    const cap = new THREE.Mesh(new THREE.SphereGeometry(radius * CAP_RADIUS, 10, 8), capMat);
    cap.position.y = 1;
    group.add(cap);

    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.4,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.CircleGeometry(radius * RING_RADIUS, 14), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.001 * radius;
    group.add(ring);

    // Drawn after the globe so the markers are visible coming out of the
    // middle while depth testing is off during the burst.
    rod.renderOrder = cap.renderOrder = ring.renderOrder = 10;

    // Launch positions ride a ring tilted off the equator, wrapped twice
    // round so neighbouring markers do not set off together.
    const i = order.index++;
    const a = i * 0.7;
    const startDir = new THREE.Vector3(
      Math.cos(a),
      Math.sin(a * 0.5) * 0.65,
      Math.sin(a),
    ).normalize();

    const endDir = toVec(d.lat, d.lng, 1, new THREE.Vector3()).normalize();

    const p: Prong = {
      group,
      rod,
      cap,
      ring,
      ringMat,
      materials: [rodMat, capMat, ringMat],
      endDir,
      startDir,
      // Tight stagger: one knot of colour at the centre that unravels,
      // not a queue of separate departures.
      delay: 0.14 + ((i % 29) / 29) * 0.14 + Math.random() * 0.03,
      swirl: (i % 2 ? 1 : -1) * (3.2 + Math.random() * 1.8),
    };
    shape(p, height, 1);
    return p;
  }

  /**
   * Height goes on the rod alone. Scaling the group by (1, h, 1) would squash
   * the cap sphere into a disc.
   */
  function shape(p: Prong, h: number, capScale: number) {
    const hh = Math.max(h, 0.0002) * radius;
    p.rod.scale.y = hh;
    p.rod.position.y = hh / 2;
    p.cap.position.y = hh;
    p.cap.scale.setScalar(capScale);
  }

  /**
   * While the markers are inside the globe they have to draw over the ocean, or
   * the burst is hidden. Depth testing comes back on once they have all landed.
   */
  function setDepth(on: boolean) {
    if (depthOn === on) return;
    depthOn = on;
    prongs.forEach(p =>
      p.materials.forEach(m => {
        m.depthTest = on;
        m.needsUpdate = true;
      }),
    );
  }

  function settle(p: Prong) {
    p.group.visible = true;
    p.group.position.copy(p.endDir).multiplyScalar(radius);
    p.group.quaternion.setFromUnitVectors(UP, p.endDir);
    shape(p, height, 1);
    p.ringMat.opacity = 0.4;
  }

  function drop(id: string) {
    const p = prongs.get(id);
    if (!p) return;
    p.group.removeFromParent();
    p.rod.geometry.dispose();
    p.cap.geometry.dispose();
    p.ring.geometry.dispose();
    p.materials.forEach(m => m.dispose());
    prongs.delete(id);
  }

  return {
    /**
     * Always builds a fresh prong. three-globe owns the lifecycle of custom
     * objects: when customThreeObject changes identity it empties and disposes
     * the groups it was given, so a group cached by id would come back empty.
     */
    create(d) {
      drop(d.id);
      const p = build(d);
      prongs.set(d.id, p);
      settle(p);
      return p.group;
    },

    update(_obj, d) {
      const p = prongs.get(d.id);
      if (!p) return;
      const color = new THREE.Color(prongColor(d));
      p.materials.forEach(m => m.color.copy(color));
      toVec(d.lat, d.lng, 1, scratch);
      p.endDir.copy(scratch).normalize();
      settle(p);
    },

    place(progress) {
      if (progress >= 1) {
        prongs.forEach(settle);
        setDepth(true);
        return;
      }
      const dir = new THREE.Vector3();
      let anyInside = false;

      prongs.forEach(p => {
        const t = clamp01((progress - p.delay) / FLIGHT);
        if (t <= 0) {
          // Waiting markers sit at the centre rather than vanishing, so the
          // knot of colour is there from the first frame.
          p.group.visible = progress > 0.08;
          p.group.position.set(0, 0, 0);
          shape(p, 0, 2.4);
          p.ringMat.opacity = 0;
          anyInside = true;
          return;
        }
        p.group.visible = true;

        const e = inOutCubic(t);
        dir.copy(p.startDir).lerp(p.endDir, e).normalize();
        if (t < 1) dir.applyAxisAngle(YAXIS, (1 - e) * p.swirl);

        // Radius leaves the centre of the globe, pauses, then fans out with
        // a slight overshoot as it reaches the surface.
        const out = outBack(clamp01((t - 0.14) / 0.86));
        const rel = 0.02 + 0.98 * out;
        if (rel < 0.985) anyInside = true;

        p.group.position.copy(dir).multiplyScalar(rel * radius);
        p.group.quaternion.setFromUnitVectors(UP, dir);

        // The cap travels oversized and settles to its real size on landing;
        // the rod only grows once the marker is essentially home.
        const grow = clamp01((t - 0.76) / 0.24);
        shape(p, height * outCubic(grow), 1 + 1.4 * (1 - outCubic(clamp01(t / 0.85))));
        p.ringMat.opacity = 0.4 * grow;
      });

      setDepth(!anyInside);
    },

    setHeight(h) {
      height = h;
      prongs.forEach(p => shape(p, height, 1));
    },

    retain(ids) {
      const stale: string[] = [];
      prongs.forEach((_p, id) => { if (!ids.has(id)) stale.push(id); });
      stale.forEach(drop);
    },

    dispose() {
      this.retain(new Set());
    },
  };
}
