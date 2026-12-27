"use client";

import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Float32BufferAttribute,
  type Group,
  type InstancedMesh,
  type LineSegments,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
} from "three";
import { minerSlotPosition } from "@/lib/twin/layout";
import { spreadLabels, type LabelBox } from "@/lib/twin/labels";
import { buildSceneModel, runWidth, type Box, type BoxRole, type Cylinder, type Label, type Rotor, type SceneModel } from "@/lib/twin/scene";
import type { MinerGrid, Placed, Run, SiteLayout, V3 } from "@/lib/twin/types";
import type { Palette } from "./palette";
import Particles from "./Particles";

// ---- Shared geometry, all one unit in size and scaled per instance

const UNIT_BOX = new BoxGeometry(1, 1, 1);
const UNIT_CYLINDER = new CylinderGeometry(1, 1, 1, 14).translate(0, 0.5, 0);
const SHROUD = new TorusGeometry(0.5, 0.03, 6, 36);
const FIGURE_BODY = new CapsuleGeometry(0.16, 1.15, 4, 10);
const FIGURE_HEAD = new SphereGeometry(0.13, 12, 10);
const X_AXIS = new Vector3(1, 0, 0);
const Y_AXIS = new Vector3(0, 1, 0);
const Z_AXIS = new Vector3(0, 0, 1);

/** A five-blade rotor one unit across, facing +z. */
function rotorGeometry(blades = 5): BufferGeometry {
  const positions: number[] = [];
  const hub = 0.11;
  const tip = 0.47;
  for (let blade = 0; blade < blades; blade += 1) {
    const angle = (blade / blades) * Math.PI * 2;
    const at = (radius: number, offset: number) => [Math.cos(angle + offset) * radius, Math.sin(angle + offset) * radius, 0];
    const [a, b, c, d] = [at(hub, -0.4), at(hub, 0.4), at(tip, 0.42), at(tip, -0.06)];
    positions.push(...a, ...b, ...c, ...a, ...c, ...d);
  }
  const sides = 12;
  for (let i = 0; i < sides; i += 1) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    positions.push(0, 0, 0, Math.cos(a0) * hub * 1.3, Math.sin(a0) * hub * 1.3, 0, Math.cos(a1) * hub * 1.3, Math.sin(a1) * hub * 1.3, 0);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}
const ROTOR = rotorGeometry();

// Scratch objects, reused so that writing thousands of instances allocates nothing
const M = new Matrix4();
const Q = new Quaternion();
const Q2 = new Quaternion();
const E = new Euler();
const P = new Vector3();
const S = new Vector3();
const C = new Color();

/** Local-to-world matrix of a box: scale, then pitch about its own x, then yaw. */
function boxMatrix(box: Box, out: Matrix4): Matrix4 {
  E.set(box.pitch ?? 0, box.yaw, 0, "YXZ");
  return out.compose(P.set(box.center[0], box.center[1], box.center[2]), Q.setFromEuler(E), S.set(box.size[0], box.size[1], box.size[2]));
}

// ---- Instanced boxes

interface BoxesProps {
  boxes: Box[];
  /** One colour for all, or one per box */
  colors: string | string[];
  warn: string;
  opacity?: number;
  roughness?: number;
  metalness?: number;
  cast?: boolean;
  receive?: boolean;
  renderOrder?: number;
}

function Boxes({ boxes, colors, warn, opacity = 1, roughness = 0.78, metalness = 0.12, cast = true, receive = true, renderOrder = 0 }: BoxesProps) {
  const ref = useRef<InstancedMesh>(null);
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    boxes.forEach((box, index) => {
      mesh.setMatrixAt(index, boxMatrix(box, M));
      mesh.setColorAt(index, C.set(box.warn ? warn : typeof colors === "string" ? colors : colors[index]));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [boxes, colors, warn, invalidate]);
  if (boxes.length === 0) return null;
  const solid = opacity >= 1;
  return (
    <instancedMesh key={boxes.length} ref={ref} args={[UNIT_BOX, undefined, boxes.length]} castShadow={cast && solid} receiveShadow={receive} renderOrder={renderOrder}>
      <meshStandardMaterial roughness={roughness} metalness={metalness} transparent={!solid} opacity={opacity} depthWrite={solid} />
    </instancedMesh>
  );
}

// ---- Miners

/** The end of a miner as a small picture: two stacked fan grilles, or two coolant ports. */
function endTexture(liquid: boolean, face: string, accent: string): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = face;
    ctx.fillRect(0, 0, 64, 96);
    ctx.strokeStyle = accent;
    ctx.fillStyle = accent;
    if (liquid) {
      ctx.lineWidth = 3;
      ctx.strokeRect(6, 8, 52, 80);
      for (const y of [34, 62]) {
        ctx.beginPath();
        ctx.arc(32, y, 8, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      for (const y of [25, 71]) {
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(32, y, 19, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 2;
        for (let spoke = 0; spoke < 4; spoke += 1) {
          const angle = (spoke / 4) * Math.PI * 2 + 0.4;
          ctx.beginPath();
          ctx.moveTo(32, y);
          ctx.lineTo(32 + Math.cos(angle) * 19, y + Math.sin(angle) * 19);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(32, y, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

interface MinersProps {
  grids: MinerGrid[];
  body: string;
  /** Colour of the two ends; omit for a plain block (miners that do not fit) */
  face?: string;
  liquid?: boolean;
  /** No sheen: the surface shows its colour and nothing else (thermal view) */
  matte?: boolean;
}

function Miners({ grids, body, face, liquid = false, matte = false }: MinersProps) {
  const ref = useRef<InstancedMesh>(null);
  const invalidate = useThree((state) => state.invalidate);
  const count = grids.reduce((total, grid) => total + grid.count, 0);
  const texture = useMemo(() => (face ? endTexture(liquid, face, body) : null), [face, liquid, body]);
  const materials = useMemo(() => {
    const side = new MeshStandardMaterial({ color: body, roughness: matte ? 1 : 0.55, metalness: matte ? 0 : 0.4 });
    const end = new MeshStandardMaterial({ color: texture ? "#ffffff" : body, map: texture, roughness: matte ? 1 : 0.7, metalness: matte ? 0 : 0.1 });
    // Box faces in order: +x, -x, +y, -y, +z (exhaust), -z (intake)
    return [side, side, side, side, end, end];
  }, [body, texture, matte]);
  useEffect(() => () => texture?.dispose(), [texture]);
  useEffect(
    () => () => {
      materials[0].dispose();
      materials[4].dispose();
    },
    [materials],
  );
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    let index = 0;
    for (const grid of grids) {
      Q.setFromAxisAngle(Y_AXIS, grid.yaw);
      S.set(grid.dims.width, grid.dims.height, grid.dims.length);
      for (let slot = 0; slot < grid.count; slot += 1) {
        const [x, y, z] = minerSlotPosition(grid, slot);
        mesh.setMatrixAt(index, M.compose(P.set(x, y, z), Q, S));
        index += 1;
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [grids, invalidate]);
  if (count === 0) return null;
  return <instancedMesh key={count} ref={ref} args={[UNIT_BOX, undefined, count]} material={materials} castShadow receiveShadow />;
}

// ---- Fans

interface RotorsProps {
  rotors: Rotor[];
  color: string;
  shroud: string;
  warn: string;
  still: boolean;
}

function Rotors({ rotors, color, shroud, warn, still }: RotorsProps) {
  const blades = useRef<InstancedMesh>(null);
  const rings = useRef<InstancedMesh>(null);
  const invalidate = useThree((state) => state.invalidate);
  const time = useRef(0);
  const facing = useMemo(
    () => rotors.map((rotor) => (rotor.flat ? new Quaternion().setFromAxisAngle(X_AXIS, -Math.PI / 2) : new Quaternion().setFromAxisAngle(Y_AXIS, rotor.yaw))),
    [rotors],
  );
  const spin = useCallback(
    (seconds: number) => {
      const mesh = blades.current;
      if (!mesh) return;
      rotors.forEach((rotor, index) => {
        Q.copy(facing[index]).multiply(Q2.setFromAxisAngle(Z_AXIS, (index * 0.37 + seconds * rotor.revPerSec) * Math.PI * 2));
        mesh.setMatrixAt(index, M.compose(P.set(rotor.center[0], rotor.center[1], rotor.center[2]), Q, S.setScalar(rotor.diameter)));
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
    [rotors, facing],
  );
  useLayoutEffect(() => {
    const ring = rings.current;
    const blade = blades.current;
    if (!ring || !blade) return;
    rotors.forEach((rotor, index) => {
      ring.setMatrixAt(index, M.compose(P.set(rotor.center[0], rotor.center[1], rotor.center[2]), facing[index], S.setScalar(rotor.diameter)));
      ring.setColorAt(index, C.set(rotor.warn ? warn : shroud));
      blade.setColorAt(index, C.set(rotor.warn ? warn : color));
    });
    ring.instanceMatrix.needsUpdate = true;
    if (ring.instanceColor) ring.instanceColor.needsUpdate = true;
    if (blade.instanceColor) blade.instanceColor.needsUpdate = true;
    spin(time.current);
    ring.computeBoundingSphere();
    blade.computeBoundingSphere();
    invalidate();
  }, [rotors, facing, color, shroud, warn, spin, invalidate]);
  useFrame((_, delta) => {
    if (still) return;
    time.current += Math.min(delta, 0.1);
    spin(time.current);
  });
  if (rotors.length === 0) return null;
  return (
    <>
      <instancedMesh key={`blades-${rotors.length}`} ref={blades} args={[ROTOR, undefined, rotors.length]}>
        <meshStandardMaterial roughness={0.5} metalness={0.3} side={DoubleSide} />
      </instancedMesh>
      <instancedMesh key={`rings-${rotors.length}`} ref={rings} args={[SHROUD, undefined, rotors.length]} castShadow>
        <meshStandardMaterial roughness={0.6} metalness={0.3} />
      </instancedMesh>
    </>
  );
}

// ---- Poles and pole-mount transformer cans

function Cylinders({ items, color }: { items: Cylinder[]; color: string }) {
  const ref = useRef<InstancedMesh>(null);
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    Q.identity();
    items.forEach((item, index) => mesh.setMatrixAt(index, M.compose(P.set(item.base[0], item.base[1], item.base[2]), Q, S.set(item.radius, item.height, item.radius))));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [items, invalidate]);
  if (items.length === 0) return null;
  return (
    <instancedMesh key={items.length} ref={ref} args={[UNIT_CYLINDER, undefined, items.length]} castShadow receiveShadow>
      <meshStandardMaterial color={color} roughness={0.85} metalness={0.05} />
    </instancedMesh>
  );
}

// ---- Lines

const CORNERS = [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1], [-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]];
const EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

type Shape = Pick<Placed, "center" | "size" | "yaw">;

/** The twelve edges of each box, as line segments. */
function edgePositions(items: Shape[], grow: number): number[] {
  const positions: number[] = [];
  for (const item of items) {
    const cos = Math.cos(item.yaw);
    const sin = Math.sin(item.yaw);
    const corners = CORNERS.map(([x, y, z]) => {
      const lx = x * (item.size[0] / 2 + grow);
      const ly = y * (item.size[1] / 2 + grow);
      const lz = z * (item.size[2] / 2 + grow);
      return [item.center[0] + lx * cos + lz * sin, item.center[1] + ly, item.center[2] - lx * sin + lz * cos];
    });
    for (const [a, b] of EDGES) positions.push(...corners[a], ...corners[b]);
  }
  return positions;
}

/** Polylines as line segments. */
function pathPositions(paths: V3[][]): number[] {
  const positions: number[] = [];
  for (const path of paths) {
    for (let i = 1; i < path.length; i += 1) positions.push(...path[i - 1], ...path[i]);
  }
  return positions;
}

interface SegmentsProps {
  positions: number[];
  color: string;
  opacity?: number;
  dashed?: boolean;
  renderOrder?: number;
}

function Segments({ positions, color, opacity = 1, dashed = false, renderOrder = 1 }: SegmentsProps) {
  const ref = useRef<LineSegments>(null);
  const invalidate = useThree((state) => state.invalidate);
  const geometry = useMemo(() => {
    const next = new BufferGeometry();
    next.setAttribute("position", new Float32BufferAttribute(positions, 3));
    return next;
  }, [positions]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useLayoutEffect(() => {
    if (dashed) ref.current?.computeLineDistances();
    invalidate();
  }, [geometry, dashed, color, opacity, invalidate]);
  if (positions.length === 0) return null;
  return (
    <lineSegments ref={ref} geometry={geometry} renderOrder={renderOrder}>
      {dashed ? (
        <lineDashedMaterial color={color} dashSize={0.5} gapSize={0.35} transparent opacity={opacity} />
      ) : (
        <lineBasicMaterial color={color} transparent={opacity < 1} opacity={opacity} />
      )}
    </lineSegments>
  );
}

// ---- Cables and pipes

/** A run's straight stretches as boxes: thin square bars laid along the route. */
function runBoxes(runs: Run[], width: number): Box[] {
  const boxes: Box[] = [];
  for (const run of runs) {
    for (let i = 1; i < run.points.length; i += 1) {
      const from = run.points[i - 1];
      const to = run.points[i];
      const d: V3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
      const length = Math.hypot(d[0], d[1], d[2]);
      if (length < 0.02) continue;
      boxes.push({
        center: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2],
        size: [width, width, length + width],
        yaw: Math.atan2(d[0], d[2]),
        pitch: -Math.asin(Math.max(-1, Math.min(1, d[1] / length))),
      });
    }
  }
  return boxes;
}

// ---- Labels

/**
 * Moves the page elements of SceneLabels to where their 3D points land on
 * screen, every drawn frame: each label, slid clear of the others, and the
 * leader line from it to the thing it names.
 */
function LabelTracker({ labels, host, still }: { labels: Label[]; host: RefObject<HTMLDivElement | null>; still: boolean }) {
  const origin = useRef<Group>(null);
  const shifts = useRef<number[]>([]);
  const boxes = useRef<LabelBox[]>([]);
  useFrame(({ camera, size }) => {
    const root = host.current;
    const group = origin.current;
    // SceneLabels holds the leader lines first, then one element per label
    const leaders = root?.firstElementChild?.children;
    if (!root || !group || !leaders || root.children.length !== labels.length + 1) return;
    const screen = (point: V3) => {
      group.localToWorld(P.set(point[0], point[1], point[2])).project(camera);
      return { x: (P.x * 0.5 + 0.5) * size.width, y: (-P.y * 0.5 + 0.5) * size.height, visible: P.z > -1 && P.z < 1 };
    };
    // Read every size before writing any position: one layout pass at most
    boxes.current = labels.map((label, index) => {
      const chip = root.children[index + 1] as HTMLElement;
      return { ...screen(label.position), width: chip.offsetWidth, height: chip.offsetHeight };
    });
    const wanted = spreadLabels(boxes.current);
    labels.forEach((label, index) => {
      const chip = root.children[index + 1] as HTMLElement;
      const line = leaders[index] as SVGLineElement;
      const box = boxes.current[index];
      // Ease to the new place while the picture moves; a held frame gets it at once
      const from = shifts.current[index];
      const shift = still || from === undefined || Math.abs(wanted[index] - from) < 0.5 ? wanted[index] : from + (wanted[index] - from) * 0.18;
      shifts.current[index] = shift;
      chip.style.visibility = box.visible ? "visible" : "hidden";
      if (box.visible) chip.style.transform = `translate3d(${box.x.toFixed(1)}px, ${(box.y + shift).toFixed(1)}px, 0) translate(-50%, -50%)`;
      const end = label.anchor && box.visible ? screen(label.anchor) : null;
      line.style.visibility = end?.visible ? "visible" : "hidden";
      if (end?.visible) {
        line.setAttribute("x1", end.x.toFixed(1));
        line.setAttribute("y1", end.y.toFixed(1));
        line.setAttribute("x2", box.x.toFixed(1));
        line.setAttribute("y2", (box.y + shift).toFixed(1));
      }
    });
    shifts.current.length = labels.length;
  });
  return <group ref={origin} />;
}

// ---- The scene

/** In the detailed look moving air is drawn this many times longer than wide: a streak along the flow, not a dot */
const AIR_STREAK = 3.4;

const OPAQUE_ROLES: BoxRole[] = ["floor", "shelf", "slat", "fanFrame", "cooler", "coolerCoil", "transformer", "fin", "cabinet", "concrete", "steel", "fencePost"];

function roleColor(role: BoxRole, palette: Palette): string {
  return role === "fencePost" ? palette.fence : (palette[role] as string);
}

/** Everything in the layout that can be pointed at by a finding, by key. */
function placedByKey(layout: SiteLayout): Map<string, Shape> {
  const map = new Map<string, Shape>();
  const all: Placed[] = [...layout.housing, ...layout.fans, ...layout.dryCoolers, ...layout.transformers, ...layout.panels, ...layout.gridPoles];
  for (const item of [layout.switchboard, layout.building, layout.exhaustWall, layout.solar]) if (item) all.push(item);
  for (const item of all) map.set(item.key, item);
  return map;
}

export interface SiteSceneProps {
  layout: SiteLayout;
  /** The layout's scene model, when the caller has already built it (to share its labels with SceneLabels) */
  model?: SceneModel;
  palette: Palette;
  /** Hold one frame: fans and flows are drawn but do not move */
  still?: boolean;
  /** The SceneLabels element to keep in step with the camera; without it the scene has no labels */
  labelHost?: RefObject<HTMLDivElement | null>;
  /** Keys of the objects a finding points at */
  highlight?: readonly string[];
  /** Share of the coin particles shown, 0 to 1 (the forecast clock lowers it at a halving) */
  coinRate?: number;
  particleBudget?: number;
  /** Flows give off light (full-screen view) instead of being drawn as flat dots (homepage) */
  glow?: boolean;
  /**
   * `flat` draws every object as a plain box. With `shapes` the objects are
   * left to SiteShapes, which draws them as models, and this scene keeps what
   * is the same in every look: the pad, flows, labels, outlines and whatever
   * carries a warning. `real` leaves out the pad and the fence's rails as
   * well: the full-screen farm's detailed look brings its own ground.
   */
  detail?: "flat" | "shapes" | "real";
}

/**
 * The farm, drawn from a site layout. It owns no camera, light or sky, so the
 * homepage hero and the full-screen farm can each bring their own.
 */
export default function SiteScene({ layout, model: given, palette, still = false, labelHost, highlight, coinRate = 1, particleBudget = 2600, glow = false, detail = "flat" }: SiteSceneProps) {
  const model = useMemo(() => given ?? buildSceneModel(layout), [given, layout]);
  const real = detail === "real";
  const shaped = detail !== "flat";
  // A self-lit palette (thermal view) is drawn matte, so a surface shows the colour its temperature maps to.
  const matte = palette.glow > 0.5;
  const { fence, solar } = layout;
  const span = Math.hypot(fence.size[0], fence.size[2]);
  const widths = useMemo(() => runWidth(layout), [layout]);

  const opaque = useMemo(() => {
    const boxes: Box[] = [];
    const roles: BoxRole[] = [];
    for (const role of OPAQUE_ROLES) {
      for (const box of model.boxes[role]) {
        // Drawn as models, the objects keep only their warnings here: a fan its wall has no room for.
        if (shaped && !box.warn) continue;
        boxes.push(box);
        roles.push(role);
      }
    }
    return { boxes, roles };
  }, [model, shaped]);
  const opaqueColors = useMemo(() => opaque.roles.map((role) => roleColor(role, palette)), [opaque, palette]);

  const grids = useMemo(() => {
    const all = layout.housing.flatMap((unit) => unit.grids);
    return {
      air: all.filter((grid) => !grid.overflow && grid.cooling === "air"),
      liquid: all.filter((grid) => !grid.overflow && grid.cooling === "liquid"),
      overflow: all.filter((grid) => grid.overflow),
    };
  }, [layout]);

  const runs = useMemo(() => {
    // The incoming line is drawn as three sagging conductors instead.
    const drawn = layout.runs.filter((run) => run.key !== "grid-line");
    const boxes: Box[] = [];
    const kinds: ("wire" | "power" | "supply" | "ret")[] = [];
    const add = (kind: Run["kind"], width: number, color: (typeof kinds)[number]) => {
      for (const box of runBoxes(drawn.filter((run) => run.kind === kind), width)) {
        boxes.push(box);
        kinds.push(color);
      }
    };
    add("grid", widths.grid, "wire");
    add("power", widths.power, "power");
    add("supply", widths.pipe, "supply");
    add("return", widths.pipe, "ret");
    return { boxes, kinds };
  }, [layout, widths]);
  const runColors = useMemo(() => runs.kinds.map((kind) => palette[kind]), [runs, palette]);

  const rotors = useMemo(() => (shaped ? model.rotors.filter((rotor) => rotor.warn) : model.rotors), [model, shaped]);

  const lines = useMemo(() => {
    // A model shows its own edges.
    const solid = shaped ? [] : model.outlines.filter((outline) => !outline.dashed && !outline.warn);
    const flagged = model.outlines.filter((outline) => !outline.dashed && outline.warn);
    const dashed = model.outlines.filter((outline) => outline.dashed);
    const [fx, , fz] = fence.center;
    const [fw, fh, fd] = fence.size;
    const corner = (sx: number, sz: number, y: number): V3 => [fx + (sx * fw) / 2, y, fz + (sz * fd) / 2];
    const ring = (y: number): V3[] => [corner(-1, -1, y), corner(1, -1, y), corner(1, 1, y), corner(-1, 1, y), corner(-1, -1, y)];
    // A 5 m grid on the pad gives the eye a ruler.
    const grid: V3[][] = [];
    const step = span > 400 ? 50 : span > 150 ? 10 : 5;
    for (let x = Math.ceil((fx - fw / 2) / step) * step; x <= fx + fw / 2; x += step) grid.push([[x, 0.012, fz - fd / 2], [x, 0.012, fz + fd / 2]]);
    for (let z = Math.ceil((fz - fd / 2) / step) * step; z <= fz + fd / 2; z += step) grid.push([[fx - fw / 2, 0.012, z], [fx + fw / 2, 0.012, z]]);
    return {
      solid: edgePositions(solid, 0),
      flagged: edgePositions(flagged, 0.02),
      dashed: edgePositions(dashed, 0),
      wires: pathPositions(model.wires),
      rails: pathPositions([ring(fh), ring(fh * 0.5)]),
      grid: pathPositions(grid),
    };
  }, [model, fence, span, shaped]);

  const marked = useMemo(() => {
    if (!highlight || highlight.length === 0) return { boxes: [] as Box[], edges: [] as number[] };
    const byKey = placedByKey(layout);
    const shapes = highlight.flatMap((key) => {
      const shape = byKey.get(key);
      return shape ? [shape] : [];
    });
    return {
      boxes: shapes.map((shape) => ({ center: shape.center, size: [shape.size[0] + 0.3, shape.size[1] + 0.3, shape.size[2] + 0.3] as V3, yaw: shape.yaw })),
      edges: edgePositions(shapes, 0.15),
    };
  }, [highlight, layout]);

  const figure = layout.scaleFigure.center;

  return (
    <group>
      {/* The pad the site stands on, and the ground under the solar field */}
      {!real && (
        <mesh position={[fence.center[0], -0.06, fence.center[2]]} receiveShadow>
          <boxGeometry args={[fence.size[0], 0.12, fence.size[2]]} />
          <meshStandardMaterial color={palette.pad} roughness={0.95} metalness={0} />
        </mesh>
      )}
      {solar && !real && (
        <mesh position={[solar.center[0], -0.04, solar.center[2]]} receiveShadow>
          <boxGeometry args={[solar.size[0] + 3, 0.08, solar.size[2] + 3]} />
          <meshStandardMaterial color={palette.pad} roughness={0.95} metalness={0} />
        </mesh>
      )}
      {!real && <Segments positions={lines.grid} color={palette.padLine} opacity={0.45} />}
      {!real && <Segments positions={lines.rails} color={palette.fence} opacity={0.7} />}

      <Boxes boxes={opaque.boxes} colors={opaqueColors} warn={palette.warn} metalness={matte ? 0 : 0.12} />
      {!shaped && (
        <>
          <Boxes boxes={model.boxes.pv} colors={palette.pv} warn={palette.warn} roughness={matte ? 1 : 0.25} metalness={matte ? 0 : 0.5} />
          <Miners grids={grids.air} body={palette.miner} face={palette.minerFace} matte={matte} />
          <Miners grids={grids.liquid} body={palette.minerLiquid} face={palette.minerLiquidFace} liquid matte={matte} />
        </>
      )}
      <Miners grids={grids.overflow} body={palette.warn} matte={matte} />
      <Rotors rotors={rotors} color={palette.rotor} shroud={palette.fanFrame} warn={palette.warn} still={still} />
      {!shaped && (
        <>
          <Cylinders items={model.cylinders.pole} color={palette.pole} />
          <Cylinders items={model.cylinders.can} color={palette.transformer} />
          <Boxes boxes={runs.boxes} colors={runColors} warn={palette.warn} opacity={palette.runOpacity} roughness={0.6} cast={false} />
        </>
      )}

      {/* A 1.75 m figure, for scale */}
      <group position={[figure[0], 0, figure[2]]}>
        <mesh geometry={FIGURE_BODY} position={[0, 0.735, 0]} castShadow>
          <meshStandardMaterial color={palette.figure} roughness={0.8} />
        </mesh>
        <mesh geometry={FIGURE_HEAD} position={[0, 1.62, 0]} castShadow>
          <meshStandardMaterial color={palette.figure} roughness={0.8} />
        </mesh>
      </group>

      <Segments positions={lines.wires} color={palette.wire} />
      <Segments positions={lines.solid} color={palette.edge} opacity={0.9} />
      <Segments positions={lines.flagged} color={palette.warn} />
      <Segments positions={lines.dashed} color={palette.edge} opacity={0.7} dashed />

      {/* Container shells last: see-through, so the shelves and miners inside stay visible */}
      {!shaped && <Boxes boxes={model.boxes.shell} colors={palette.shell} warn={palette.warn} opacity={palette.shellOpacity} roughness={0.5} metalness={0.2} renderOrder={3} />}

      <Boxes boxes={marked.boxes} colors={palette.warn} warn={palette.warn} opacity={0.16} renderOrder={5} receive={false} />
      <Segments positions={marked.edges} color={palette.warn} renderOrder={6} />

      <Particles emitters={model.emitters} palette={palette} budget={particleBudget} still={still} coinRate={coinRate} sizeScale={Math.min(5, Math.max(1, span / 45))} glow={glow} strength={real ? 0.7 : 1} streak={real ? AIR_STREAK : 1} />

      {labelHost && <LabelTracker labels={model.labels} host={labelHost} still={still} />}
    </group>
  );
}
