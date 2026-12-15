/**
 * Avatar renderer: builds each avatar from real 3D shapes (three.js), lights it like glossy
 * plastic, renders it once to a small PNG and caches the result. One shared WebGL context renders
 * every avatar on the page, so a lobby full of players costs one context, not one per avatar.
 *
 * Everything is rounded on purpose: strokes are tubes with ball ends, corners are filleted or
 * beveled. Face parts are projected onto the body's front surface, so they follow its curve.
 *
 * Loaded lazily (dynamic import) so three.js stays out of the main bundle.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Avatar } from '@aux-royale/shared';

type V2 = [number, number];

const SIZE = 256;

/* ----------------------------------------------------------------------------------------------
 * Materials
 * -------------------------------------------------------------------------------------------- */

const plastic = (
  color: THREE.ColorRepresentation,
  extra: THREE.MeshPhysicalMaterialParameters = {},
) =>
  new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.32,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    ...extra,
  });

const MAT = {
  ink: plastic('#161616', { roughness: 0.25 }),
  white: plastic('#ffffff', { roughness: 0.3 }),
  pink: plastic('#ff6f9a'),
  tongue: plastic('#ff5c86', { roughness: 0.4 }),
  black: plastic('#1c1c1f', { roughness: 0.22 }),
  ivory: plastic('#f4efe4', { roughness: 0.35 }),
  sparkle: plastic('#fff3b0', { emissive: '#5a4a00', roughness: 0.25 }),
  gold: new THREE.MeshPhysicalMaterial({
    color: '#f4bc3a',
    metalness: 1,
    roughness: 0.22,
    clearcoat: 0.6,
  }),
  lens: new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0.05,
    transparent: true,
    opacity: 0.22,
    clearcoat: 1,
  }),
  blush: new THREE.MeshPhysicalMaterial({
    color: '#ff6f9a',
    roughness: 0.6,
    transparent: true,
    opacity: 0.55,
  }),
};

const bodyMats = new Map<string, THREE.Material>();
const bodyMat = (hex: string) => {
  let m = bodyMats.get(hex);
  if (!m) {
    m = plastic(hex, { roughness: 0.42 });
    bodyMats.set(hex, m);
  }
  return m;
};

/* ----------------------------------------------------------------------------------------------
 * Geometry helpers
 * -------------------------------------------------------------------------------------------- */

/**
 * Round the corners of a polyline with circular fillets. `radii[i]` rounds corner i (0 = sharp);
 * the first and last points are kept. With `closed`, every point is a corner.
 */
function fillet(points: V2[], radii: number[], closed = false, steps = 10): V2[] {
  const out: V2[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const b = points[i]!;
    const r = radii[i] ?? 0;
    const hasNeighbors = closed || (i > 0 && i < n - 1);
    if (!hasNeighbors || r <= 0) {
      out.push(b);
      continue;
    }
    const a = points[(i - 1 + n) % n]!;
    const c = points[(i + 1) % n]!;
    const u = norm2([a[0] - b[0], a[1] - b[1]]);
    const w = norm2([c[0] - b[0], c[1] - b[1]]);
    const theta = Math.acos(Math.max(-1, Math.min(1, u[0] * w[0] + u[1] * w[1])));
    const t = r / Math.tan(theta / 2);
    const p1: V2 = [b[0] + u[0] * t, b[1] + u[1] * t];
    const bis = norm2([u[0] + w[0], u[1] + w[1]]);
    const d = r / Math.sin(theta / 2);
    const ctr: V2 = [b[0] + bis[0] * d, b[1] + bis[1] * d];
    const a1 = Math.atan2(p1[1] - ctr[1], p1[0] - ctr[0]);
    const p2: V2 = [b[0] + w[0] * t, b[1] + w[1] * t];
    let da = Math.atan2(p2[1] - ctr[1], p2[0] - ctr[0]) - a1;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    for (let s = 0; s <= steps; s++) {
      const ang = a1 + (da * s) / steps;
      out.push([ctr[0] + Math.cos(ang) * r, ctr[1] + Math.sin(ang) * r]);
    }
  }
  return out;
}

function norm2(v: V2): V2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}

/** A lathe from a profile of (radius, y) points; the tip (first point, on the axis) is rounded. */
function lathe(profile: V2[], radii: number[]): THREE.BufferGeometry {
  // Round the tip by mirroring the profile across the axis, filleting, then keeping one side.
  const [tip, next] = [profile[0]!, profile[1]!];
  const mirrored: V2[] = [[-next[0], next[1]], ...profile];
  const rounded = fillet(mirrored, [0, ...radii]).filter((p) => p[0] >= -1e-6);
  const pts = rounded.map(([x, y]) => new THREE.Vector2(Math.max(0, x), y));
  if (pts[0]!.x > 1e-4) pts.unshift(new THREE.Vector2(0, tip[1]));
  // Lathe faces point outward when the profile runs bottom to top.
  return new THREE.LatheGeometry(pts.reverse(), 64);
}

/** A smooth solid of revolution from a function of t in [0, π] (top to bottom). */
function revolve(f: (t: number) => V2, steps = 64): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= steps; i++) {
    const [x, y] = f((i / steps) * Math.PI);
    pts.push(new THREE.Vector2(Math.max(0, x), y));
  }
  return new THREE.LatheGeometry(pts.reverse(), 72);
}

/** A flat shape with rounded corners, extruded and beveled so every edge is soft. */
function puffy(points: V2[], radii: number[], depth: number, bevel: number): THREE.BufferGeometry {
  const outline = fillet(points, radii, true, 8);
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 10,
    curveSegments: 24,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Smooth a geometry's normals across UV seams. */
function smooth(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  const m = mergeVertices(g);
  m.computeVertexNormals();
  return m;
}

function mesh(g: THREE.BufferGeometry, m: THREE.Material) {
  return new THREE.Mesh(g, m);
}

function sphere(r: number, m: THREE.Material, scale: [number, number, number] = [1, 1, 1]) {
  const s = mesh(new THREE.SphereGeometry(r, 40, 28), m);
  s.scale.set(...scale);
  return s;
}

/** A round tube through 3D points, with ball ends. */
function tube(points: THREE.Vector3[], radius: number, m: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3(points);
  g.add(mesh(new THREE.TubeGeometry(curve, 48, radius, 16), m));
  for (const p of [points[0]!, points[points.length - 1]!]) {
    const cap = sphere(radius, m);
    cap.position.copy(p);
    g.add(cap);
  }
  return g;
}

const arc = (cx: number, cy: number, r: number, fromDeg: number, toDeg: number, n = 12): V2[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((fromDeg + ((toDeg - fromDeg) * i) / n) * Math.PI) / 180;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });

/* ----------------------------------------------------------------------------------------------
 * Bodies. Each fits roughly in [-1, 1]; `face` places the face (center y and scale).
 * -------------------------------------------------------------------------------------------- */

interface Body {
  build: (m: THREE.Material) => THREE.Object3D;
  face: { y: number; s: number };
}

const blobGeometry = () => {
  const g = smooth(new THREE.SphereGeometry(1, 96, 64));
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k =
      1 + 0.05 * Math.sin(3 * v.x + 1.3) * Math.cos(2.4 * v.y) + 0.03 * Math.sin(4 * v.y + 2 * v.z);
    v.multiplyScalar(k);
    v.y *= 0.92;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
};

const group = (...children: THREE.Object3D[]) => {
  const g = new THREE.Group();
  children.forEach((c) => g.add(c));
  return g;
};

const at = (o: THREE.Object3D, x: number, y: number, z = 0) => {
  o.position.set(x, y, z);
  return o;
};

const STAR: V2[] = Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 === 0 ? 1.08 : 0.5;
  const a = Math.PI / 2 + (i * Math.PI) / 5;
  return [Math.cos(a) * r, Math.sin(a) * r - 0.06];
});

const BODIES: Body[] = [
  // Orb
  { build: (m) => mesh(new THREE.SphereGeometry(0.95, 96, 64), m), face: { y: 0.02, s: 1 } },
  // Cube
  {
    build: (m) => mesh(new RoundedBoxGeometry(1.7, 1.6, 1.3, 10, 0.42), m),
    face: { y: 0.02, s: 1 },
  },
  // Capsule
  {
    build: (m) => mesh(new THREE.CapsuleGeometry(0.6, 0.85, 24, 64), m),
    face: { y: 0.12, s: 0.85 },
  },
  // Blob
  { build: (m) => mesh(blobGeometry(), m), face: { y: 0.04, s: 1 } },
  // Cone (soft pyramid)
  {
    build: (m) =>
      at(
        mesh(
          lathe(
            [
              [0, 1.0],
              [1.0, -0.85],
              [0, -0.85],
            ],
            [0.38, 0.3],
          ),
          m,
        ),
        0,
        0,
      ),
    face: { y: -0.28, s: 0.82 },
  },
  // Star
  {
    build: (m) =>
      mesh(
        puffy(
          STAR,
          STAR.map((_, i) => (i % 2 === 0 ? 0.2 : 0.12)),
          0.42,
          0.26,
        ),
        m,
      ),
    face: { y: 0.04, s: 0.72 },
  },
  // Pebble
  {
    build: (m) =>
      mesh(
        revolve((t) => {
          const c = Math.cos(t);
          const s = Math.sin(t);
          return [
            0.98 * Math.pow(s, 0.7),
            (c >= 0 ? 0.88 : 0.8) * Math.sign(c) * Math.pow(Math.abs(c), 0.8),
          ];
        }),
        m,
      ),
    face: { y: 0.0, s: 0.95 },
  },
  // Cloud
  {
    build: (m) =>
      group(
        at(sphere(0.5, m), -0.38, 0.12),
        at(sphere(0.6, m), 0.22, 0.25),
        at(sphere(0.42, m), -0.58, -0.32),
        at(sphere(0.45, m), 0.6, -0.3),
        at(sphere(0.55, m), 0, -0.3),
      ),
    face: { y: -0.06, s: 0.92 },
  },
  // Egg
  {
    build: (m) =>
      mesh(
        revolve((t) => [Math.sin(t) * (0.78 - 0.1 * Math.cos(t)), 1.02 * Math.cos(t) - 0.02]),
        m,
      ),
    face: { y: -0.04, s: 0.9 },
  },
  // Clover
  {
    build: (m) =>
      group(
        at(sphere(0.46, m), 0, 0.5),
        at(sphere(0.46, m), -0.5, 0),
        at(sphere(0.46, m), 0.5, 0),
        at(sphere(0.46, m), 0, -0.5),
        at(sphere(0.52, m), 0, 0, 0.08),
      ),
    face: { y: 0.0, s: 0.95 },
  },
];

/* ----------------------------------------------------------------------------------------------
 * Projecting onto the body
 * -------------------------------------------------------------------------------------------- */

class Surface {
  private ray = new THREE.Raycaster();
  constructor(
    private body: THREE.Object3D,
    readonly face: { y: number; s: number },
  ) {
    body.updateMatrixWorld(true);
  }

  private cast(origin: THREE.Vector3, dir: THREE.Vector3) {
    this.ray.set(origin, dir);
    return this.ray.intersectObject(this.body, true)[0];
  }

  /** Face units → the front surface point and its normal. */
  hit(x: number, y: number) {
    const X = x * this.face.s;
    const Y = this.face.y + y * this.face.s;
    const h = this.cast(new THREE.Vector3(X, Y, 5), new THREE.Vector3(0, 0, -1));
    const p = h ? h.point.clone() : new THREE.Vector3(X, Y, 0.6);
    const n = h?.normal
      ? h.normal.clone().transformDirection(h.object.matrixWorld)
      : new THREE.Vector3(0, 0, 1);
    // Keep features facing mostly forward, even on steep sides.
    n.lerp(new THREE.Vector3(0, 0, 1), 0.35).normalize();
    return { p, n };
  }

  /** A face-unit point lifted off the surface. */
  point(x: number, y: number, lift: number) {
    const { p, n } = this.hit(x, y);
    return p.addScaledVector(n, lift);
  }

  /** Place an object on the surface, facing out. */
  place(o: THREE.Object3D, x: number, y: number, lift = 0) {
    const { p, n } = this.hit(x, y);
    o.position.copy(p.addScaledVector(n, lift));
    o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    return o;
  }

  /** Height of the body's top at horizontal position x. */
  top(x = 0) {
    const h = this.cast(new THREE.Vector3(x, 5, 0.1), new THREE.Vector3(0, -1, 0));
    return h ? h.point.y : 0.9;
  }

  /** Half the body's width at face-unit height y. */
  half(y: number) {
    const Y = this.face.y + y * this.face.s;
    const h = this.cast(new THREE.Vector3(5, Y, 0), new THREE.Vector3(-1, 0, 0));
    return h ? h.point.x : 0.9;
  }

  /** A stroke along the surface through face-unit points. */
  stroke(pts: V2[], radius: number, m: THREE.Material, lift = 0.02) {
    return tube(
      pts.map(([x, y]) => this.point(x, y, lift + radius * 0.4)),
      radius * this.face.s,
      m,
    );
  }

  get scale() {
    return this.face.s;
  }
}

/* ----------------------------------------------------------------------------------------------
 * Face parts (face units: eyes at (±0.32, 0.14), mouth around y = -0.26)
 * -------------------------------------------------------------------------------------------- */

const EX = 0.34;
const EY = 0.14;

type Part = (s: Surface) => THREE.Object3D[];

const dot = (s: Surface, x: number, y: number, r = 0.135): THREE.Object3D[] => {
  const k = s.scale;
  const pupil = s.place(sphere(r * k, MAT.ink, [1, 1.12, 0.55]), x, y);
  const glint = s.place(
    sphere(r * 0.3 * k, MAT.white, [1, 1, 0.6]),
    x - r * 0.35,
    y + r * 0.4,
    r * 0.5 * k,
  );
  return [pupil, glint];
};

const bigEye = (
  s: Surface,
  x: number,
  y: number,
  r = 0.22,
  pupil = 0.115,
  look: V2 = [0.03, -0.03],
) => {
  const k = s.scale;
  return [
    s.place(sphere(r * k, MAT.white, [1, 1.08, 0.5]), x, y),
    ...dot(s, x + look[0], y + look[1], pupil).map((o) => {
      o.position.add(new THREE.Vector3(0, 0, r * 0.42 * k));
      return o;
    }),
  ];
};

const sparkleShape: V2[] = Array.from({ length: 8 }, (_, i) => {
  const r = i % 2 === 0 ? 1 : 0.38;
  const a = Math.PI / 2 + (i * Math.PI) / 4;
  return [Math.cos(a) * r, Math.sin(a) * r];
});

const EYES: Part[] = [
  // Dots
  (s) => [...dot(s, -EX, EY), ...dot(s, EX, EY)],
  // Big
  (s) => [...bigEye(s, -EX, EY), ...bigEye(s, EX, EY)],
  // Happy
  (s) => [
    s.stroke(arc(-EX, EY - 0.06, 0.13, 160, 20), 0.052, MAT.ink),
    s.stroke(arc(EX, EY - 0.06, 0.13, 160, 20), 0.052, MAT.ink),
  ],
  // Sleepy
  (s) => [
    s.stroke(arc(-EX, EY + 0.06, 0.13, 200, 340), 0.052, MAT.ink),
    s.stroke(arc(EX, EY + 0.06, 0.13, 200, 340), 0.052, MAT.ink),
  ],
  // Wink
  (s) => [...dot(s, -EX, EY), s.stroke(arc(EX, EY - 0.06, 0.13, 160, 20), 0.052, MAT.ink)],
  // Shocked
  (s) => [...bigEye(s, -EX, EY, 0.2, 0.055, [0, 0]), ...bigEye(s, EX, EY, 0.2, 0.055, [0, 0])],
  // Fierce
  (s) => [
    ...dot(s, -EX, EY - 0.02),
    ...dot(s, EX, EY - 0.02),
    s.stroke(
      [
        [-0.48, 0.36],
        [-0.32, 0.31],
        [-0.18, 0.25],
      ],
      0.045,
      MAT.ink,
    ),
    s.stroke(
      [
        [0.48, 0.36],
        [0.32, 0.31],
        [0.18, 0.25],
      ],
      0.045,
      MAT.ink,
    ),
  ],
  // Cyclops
  (s) => bigEye(s, 0, EY, 0.3, 0.15),
  // Sparkle
  (s) =>
    [-EX, EX].map((x) => {
      const g = mesh(
        puffy(
          sparkleShape,
          sparkleShape.map((_, i) => (i % 2 === 0 ? 0.18 : 0.1)),
          0.15,
          0.12,
        ),
        MAT.sparkle,
      );
      g.scale.setScalar(0.21 * s.scale);
      return s.place(g, x, EY, 0.03);
    }),
];

const MY = -0.26;

const MOUTHS: Part[] = [
  // None
  () => [],
  // Smile
  (s) => [s.stroke(arc(0, MY + 0.12, 0.2, 215, 325), 0.052, MAT.ink)],
  // Grin: a wide open mouth with a tongue.
  (s) => [
    s.place(sphere(0.15 * s.scale, MAT.ink, [1.25, 0.72, 0.32]), 0, MY - 0.02, 0.01),
    s.place(sphere(0.085 * s.scale, MAT.tongue, [1.25, 0.6, 0.45]), 0, MY - 0.07, 0.045 * s.scale),
  ],
  // Oh
  (s) => [s.place(sphere(0.085 * s.scale, MAT.ink, [1, 1.25, 0.45]), 0, MY - 0.02)],
  // Flat
  (s) => [
    s.stroke(
      [
        [-0.14, MY],
        [0, MY],
        [0.14, MY],
      ],
      0.052,
      MAT.ink,
    ),
  ],
  // Cat
  (s) => [
    s.stroke(
      [
        ...arc(-0.085, MY + 0.03, 0.085, 180, 360, 8),
        ...arc(0.085, MY + 0.03, 0.085, 180, 360, 8).slice(1),
      ],
      0.035,
      MAT.ink,
    ),
  ],
  // Tongue
  (s) => [
    s.place(sphere(0.075 * s.scale, MAT.tongue, [1, 1.3, 0.55]), 0.08, MY - 0.1, 0.01),
    s.stroke(arc(0, MY + 0.12, 0.2, 215, 325), 0.052, MAT.ink),
  ],
  // Smirk
  (s) => [
    s.stroke(
      [
        [-0.15, MY - 0.02],
        [0.02, MY - 0.03],
        [0.16, MY + 0.06],
      ],
      0.052,
      MAT.ink,
    ),
  ],
];

/* ----------------------------------------------------------------------------------------------
 * Extras
 * -------------------------------------------------------------------------------------------- */

const torus = (R: number, r: number, m: THREE.Material, arcLen = Math.PI * 2) =>
  mesh(new THREE.TorusGeometry(R, r, 20, 64, arcLen), m);

/** A ring that floats in front of an eye (glasses, monocle). */
const ring = (s: Surface, x: number, R: number, r: number, m: THREE.Material) => {
  const p = s.point(x, EY, 0.14);
  const g = group(
    at(torus(R * s.scale, r * s.scale, m), 0, 0),
    at(mesh(new THREE.CircleGeometry(R * s.scale, 48), MAT.lens), 0, 0),
  );
  return at(g, p.x, p.y, p.z);
};

const softCone = (r: number, h: number, m: THREE.Material) =>
  mesh(
    lathe(
      [
        [0, h],
        [r, 0],
        [0, 0],
      ],
      [Math.min(r, h) * 0.35, r * 0.25],
    ),
    m,
  );

const EXTRAS: Part[] = [
  // None
  () => [],
  // Glasses
  (s) => {
    const a = ring(s, -EX, 0.2, 0.035, MAT.black);
    const b = ring(s, EX, 0.2, 0.035, MAT.black);
    const k = s.scale;
    const bridge = tube(
      [
        new THREE.Vector3(a.position.x + 0.2 * k, a.position.y, a.position.z),
        new THREE.Vector3(0, a.position.y + 0.04 * k, a.position.z + 0.02),
        new THREE.Vector3(b.position.x - 0.2 * k, b.position.y, b.position.z),
      ],
      0.03 * k,
      MAT.black,
    );
    return [a, b, bridge];
  },
  // Shades
  (s) => {
    const k = s.scale;
    const lens: V2[] = [
      [-1, 0.55],
      [1, 0.55],
      [0.85, -0.45],
      [0, -0.75],
      [-0.85, -0.45],
    ];
    const make = (x: number) => {
      const g = mesh(puffy(lens, [0.3, 0.3, 0.4, 0.5, 0.4], 0.08, 0.08), MAT.black);
      g.scale.set(0.21 * k, 0.21 * k, 0.21 * k);
      const p = s.point(x, EY, 0.1);
      return at(g, p.x, p.y, p.z);
    };
    const a = make(-EX);
    const b = make(EX);
    const bridge = tube(
      [
        new THREE.Vector3(a.position.x + 0.18 * k, a.position.y + 0.08 * k, a.position.z),
        new THREE.Vector3(0, a.position.y + 0.09 * k, a.position.z + 0.02),
        new THREE.Vector3(b.position.x - 0.18 * k, b.position.y + 0.08 * k, b.position.z),
      ],
      0.035 * k,
      MAT.black,
    );
    return [a, b, bridge];
  },
  // Headphones
  (s) => {
    const half = s.half(EY) + 0.06;
    const y = s.face.y + EY * s.scale - 0.05;
    const top = s.top() + 0.1;
    const band = torus(half, 0.055, MAT.black, Math.PI);
    band.scale.y = (top - y) / half;
    band.position.set(0, y, 0);
    const cup = (side: number) => {
      const c = mesh(new THREE.CapsuleGeometry(0.2, 0.08, 12, 32), MAT.black);
      c.rotation.z = Math.PI / 2;
      c.scale.set(1, 1, 0.9);
      c.position.set(side * (half + 0.02), y, 0);
      return c;
    };
    return [band, cup(-1), cup(1)];
  },
  // Crown
  (s) => {
    const g = new THREE.Group();
    const band = mesh(
      new THREE.LatheGeometry(
        fillet(
          [
            [0.34, -0.1],
            [0.42, -0.1],
            [0.42, 0.1],
            [0.34, 0.1],
          ],
          [0.03, 0.03, 0.03, 0.03],
          true,
          4,
        ).map(([x, y]) => new THREE.Vector2(x, y)),
        64,
      ),
      MAT.gold,
    );
    g.add(band);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spike = softCone(0.11, 0.3, MAT.gold);
      spike.position.set(Math.sin(a) * 0.38, 0.06, Math.cos(a) * 0.38);
      spike.rotation.set(Math.cos(a) * 0.12, 0, -Math.sin(a) * 0.12);
      g.add(spike);
      const ball = sphere(0.055, MAT.gold);
      ball.position.set(Math.sin(a) * 0.4, 0.38, Math.cos(a) * 0.4);
      g.add(ball);
    }
    const gem = sphere(0.06, MAT.pink, [1, 1, 0.6]);
    gem.position.set(0, 0, 0.43);
    g.add(gem);
    g.scale.setScalar(1.1);
    g.position.set(0, s.top() + 0.02, 0);
    g.rotation.x = 0.28;
    return [g];
  },
  // Party hat
  (s) => {
    const g = new THREE.Group();
    g.add(softCone(0.32, 0.55, MAT.pink));
    for (const [h, r] of [
      [0.14, 0.25],
      [0.3, 0.155],
    ] as const) {
      const band = torus(r, 0.025, MAT.white);
      band.rotation.x = Math.PI / 2;
      band.position.y = h;
      g.add(band);
    }
    g.add(at(sphere(0.09, MAT.gold), 0, 0.57));
    g.scale.setScalar(1.3);
    g.position.set(0.05, s.top() - 0.08, 0);
    g.rotation.set(0.2, 0, -0.22);
    return [g];
  },
  // Halo
  (s) => {
    const h = torus(0.42, 0.06, MAT.gold);
    h.position.set(0, s.top() + 0.22, 0);
    h.rotation.x = Math.PI / 2 - 0.45;
    return [h];
  },
  // Horns
  (s) =>
    [-1, 1].map((side) => {
      const x = side * 0.42 * s.scale;
      const horn = softCone(0.17, 0.52, MAT.ivory);
      horn.position.set(x, s.top(x) - 0.08, 0.05);
      horn.rotation.set(0.15, 0, -side * 0.35);
      return horn;
    }),
  // Bow
  (s) => {
    const g = new THREE.Group();
    for (const side of [-1, 1]) {
      const lobe = sphere(0.2, MAT.pink, [1, 0.7, 0.5]);
      lobe.position.set(side * 0.17, 0, 0);
      lobe.rotation.z = side * 0.35;
      g.add(lobe);
    }
    g.add(sphere(0.085, MAT.pink));
    const x = 0.42;
    g.position.set(x, s.top(x) + 0.02, 0.1);
    g.rotation.z = -0.35;
    return [g];
  },
  // Blush
  (s) =>
    [-0.52, 0.52].map((x) => s.place(sphere(0.12 * s.scale, MAT.blush, [1, 0.55, 0.2]), x, -0.1)),
  // Mustache
  (s) =>
    [-1, 1].map((side) =>
      s.stroke(
        [
          [0, -0.12],
          [side * 0.12, -0.17],
          [side * 0.25, -0.15],
          [side * 0.33, -0.07],
        ],
        0.055,
        MAT.ink,
      ),
    ),
  // Monocle
  (s) => {
    const r = ring(s, EX, 0.21, 0.03, MAT.gold);
    const k = s.scale;
    const chain = tube(
      [
        new THREE.Vector3(r.position.x + 0.15 * k, r.position.y - 0.15 * k, r.position.z),
        new THREE.Vector3(r.position.x + 0.3 * k, r.position.y - 0.5 * k, r.position.z - 0.05),
        new THREE.Vector3(r.position.x + 0.22 * k, r.position.y - 0.85 * k, r.position.z - 0.1),
      ],
      0.012,
      MAT.gold,
    );
    return [r, chain];
  },
];

/** How many of each part exist; must match AVATAR_PARTS (a test checks). */
export const PART_COUNTS = {
  base: BODIES.length,
  eyes: EYES.length,
  mouth: MOUTHS.length,
  extra: EXTRAS.length,
};

/* ----------------------------------------------------------------------------------------------
 * Rendering
 * -------------------------------------------------------------------------------------------- */

let stage: {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
} | null = null;

function getStage() {
  if (stage) return stage;
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(SIZE, SIZE, false);
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.95;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const key = new THREE.DirectionalLight('#ffffff', 1.6);
  key.position.set(-2, 3, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#ffffff', 0.8);
  rim.position.set(3, 1, -2);
  scene.add(rim);
  const camera = new THREE.PerspectiveCamera(22, 1, 0.1, 50);
  camera.position.set(0, 0.5, 6.6);
  camera.lookAt(0, 0.3, 0);
  stage = { renderer, scene, camera };
  return stage;
}

function disposeTree(o: THREE.Object3D) {
  o.traverse((c) => {
    if (c instanceof THREE.Mesh) c.geometry.dispose();
  });
}

const cache = new Map<string, string>();

/** Render an avatar in a player color (hex) to a PNG data URL. */
export function renderAvatar(avatar: Avatar, hex: string): string {
  const key = `${hex}:${avatar.base}.${avatar.eyes}.${avatar.mouth}.${avatar.extra}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const { renderer, scene, camera } = getStage();
  const def = BODIES[avatar.base] ?? BODIES[0]!;
  const body = def.build(bodyMat(hex));
  const surface = new Surface(body, def.face);
  const root = new THREE.Group();
  root.add(body);
  for (const part of [EYES[avatar.eyes], MOUTHS[avatar.mouth], EXTRAS[avatar.extra]]) {
    part?.(surface).forEach((o) => root.add(o));
  }
  // A slight turn shows the avatars are solid.
  root.rotation.y = -0.18;
  scene.add(root);
  renderer.render(scene, camera);
  const url = renderer.domElement.toDataURL('image/png');
  scene.remove(root);
  disposeTree(root);
  cache.set(key, url);
  return url;
}
