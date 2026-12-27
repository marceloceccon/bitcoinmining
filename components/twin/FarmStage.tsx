"use client";

import { type ComponentRef, useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { CameraControls, Sky, Stars } from "@react-three/drei";
import { ACESFilmicToneMapping, NoToneMapping } from "three";
import { presetView, type CameraPreset, type ViewInset } from "@/lib/twin/camera";
import { buildSceneModel } from "@/lib/twin/scene";
import type { SiteLayout, V3 } from "@/lib/twin/types";
import { atmosphere, skylight } from "./atmosphere";
import { DAYLIGHT_PALETTE, THERMAL_NEUTRAL, modePalette, type ViewMode } from "./palette";
import { HeldShadows, OpenGround, RealSite, SkyLight } from "./real/RealParts";
import { KeyLight } from "./rig";
import SceneLabels from "./SceneLabels";
import SiteScene from "./SiteScene";
import TwinCanvas from "./TwinCanvas";

const FOV = 32;

export interface CameraCommand {
  preset: CameraPreset;
  /** Changes on every request, so asking for the same position twice still moves the camera */
  nonce: number;
}

interface RigProps {
  layout: SiteLayout;
  view: CameraCommand;
  orbit: boolean;
  still: boolean;
  inset: ViewInset;
  onGrab: () => void;
}

/** Orbit, pan and zoom, plus the named camera positions. */
function CameraRig({ layout, view, orbit, still, inset, onGrab }: RigProps) {
  const controls = useRef<ComponentRef<typeof CameraControls>>(null);
  const get = useThree((state) => state.get);
  const latest = useRef(layout);
  const placed = useRef(false);
  const span = Math.hypot(layout.fence.size[0], layout.fence.size[2]);
  // The camera reframes when a position is asked for or the site changes size, not on every edit.
  const footprint = `${Math.round(layout.fence.size[0])}x${Math.round(layout.fence.size[2])}`;
  useEffect(() => {
    latest.current = layout;
  }, [layout]);
  useEffect(() => {
    const camera = controls.current;
    if (!camera) return;
    const { size, invalidate } = get();
    const { position, target } = presetView(latest.current, view.preset, size.width / Math.max(1, size.height), FOV, { sides: inset.sides, bottom: inset.bottom });
    void camera.setLookAt(position[0], position[1], position[2], target[0], target[1], target[2], placed.current && !still);
    placed.current = true;
    // A move without a transition raises no event, so when frames are drawn on demand this one has to be asked for.
    invalidate();
  }, [view.preset, view.nonce, footprint, still, inset.sides, inset.bottom, get]);
  useEffect(() => {
    const camera = controls.current;
    if (!camera) return;
    camera.addEventListener("controlstart", onGrab);
    return () => camera.removeEventListener("controlstart", onGrab);
  }, [onGrab]);
  useFrame((_, delta) => {
    if (orbit && !still) void controls.current?.rotate(Math.min(delta, 0.1) * 0.05, 0, false);
  });
  return <CameraControls ref={controls} makeDefault minDistance={1} maxDistance={Math.max(150, span * 4)} maxPolarAngle={Math.PI / 2 - 0.03} smoothTime={0.55} />;
}

/** Tone mapping and exposure follow the view: film-like under the sky, none for the thermal ramp, whose colours must match the legend. */
function Tone({ filmic, exposure }: { filmic: boolean; exposure: number }) {
  const get = useThree((state) => state.get);
  useEffect(() => {
    const { gl, invalidate } = get();
    gl.toneMapping = filmic ? ACESFilmicToneMapping : NoToneMapping;
    gl.toneMappingExposure = exposure;
    invalidate();
  }, [get, filmic, exposure]);
  return null;
}

export interface FarmStageProps {
  layout: SiteLayout;
  mode: ViewMode;
  /** Unit vector towards the sun, in the site's frame (its front faces the equator) */
  sun: V3;
  /** Height of the sun over the horizon, degrees */
  elevation: number;
  /** Hold everything that moves on its own: fans, air, pulses, camera moves (reduced motion) */
  still: boolean;
  /** Lighter drawing for phones and software rendering: no shadows, fewer particles, lower resolution */
  low: boolean;
  /**
   * How the site view is drawn: `real` lights it from the sky and draws
   * containers, miners and ground in detail; `flat` is the plain-coloured
   * drawing the homepage also uses. The thermal, airflow and power views are
   * always flat, so their colours keep their meaning.
   */
  look: "flat" | "real";
  /** Open the containers' front wall and roof (detailed look) */
  cutaway: boolean;
  labels: boolean;
  highlight: readonly string[];
  coinRate: number;
  view: CameraCommand;
  /** Screen area the page's panels cover */
  inset: ViewInset;
  orbit: boolean;
  onGrab: () => void;
  onReady: () => void;
  onFail: () => void;
}

/**
 * The full-screen farm: the same scene as the homepage hero under a real sky,
 * with the sun where it stands for the site's latitude, the date and the hour.
 */
export default function FarmStage({ layout, mode, sun, elevation, still, low, look, cutaway, labels, highlight, coinRate, view, inset, orbit, onGrab, onReady, onFail }: FarmStageProps) {
  const thermal = mode === "thermal";
  const real = look === "real" && mode === "site";
  const model = useMemo(() => buildSceneModel(layout), [layout]);
  const labelHost = useRef<HTMLDivElement>(null);
  const palette = useMemo(() => modePalette(mode, DAYLIGHT_PALETTE, layout.flows), [mode, layout.flows]);
  const air = useMemo(() => atmosphere(elevation), [elevation]);
  // In quarter-degree steps: the sky's light is redrawn only when it has visibly changed.
  const skyStep = Math.round(elevation * 4) / 4;
  const sky = useMemo(() => skylight(skyStep), [skyStep]);
  const { center, radius } = useMemo(() => {
    const { fence } = layout;
    return { center: [fence.center[0], 0, fence.center[2]] as V3, radius: Math.hypot(fence.size[0], fence.size[2]) / 2 + 6 };
  }, [layout]);
  const [sx, sy, sz] = sun;
  // The key light is the sun while it is up, and a high moon from the other side of the sky once it has set.
  const light = useMemo<V3>(() => {
    if (sy > -0.03) return [sx, Math.max(sy, 0.04), sz];
    const length = Math.hypot(sx, 0.55, sz) || 1;
    return [-sx / length, 0.55 / length, -sz / length];
  }, [sx, sy, sz]);
  const lamps = useMemo<V3[]>(() => {
    const spots: V3[] = [];
    const first = layout.housing[0];
    if (first) spots.push([first.center[0], first.size[1] + 1.6, first.center[2] + first.size[2] / 2 + 1.5]);
    if (layout.switchboard) spots.push([layout.switchboard.center[0], 3.2, layout.switchboard.center[2] + 1.2]);
    return spots;
  }, [layout]);
  const span = radius * 2;
  // A new object whenever something that casts or receives a shadow has changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shadowStamp = useMemo(() => ({}), [light, layout, cutaway, still, low]);

  return (
    <TwinCanvas
      filmic
      shadows={!low && !thermal}
      still={still}
      interactive
      maxDpr={low ? 1.25 : 2}
      onReady={onReady}
      onFail={onFail}
      overlay={labels ? <SceneLabels ref={labelHost} labels={model.labels} /> : null}
      className="absolute inset-0"
    >
      <Tone filmic={!thermal} exposure={thermal ? 1 : real ? sky.exposure : air.exposure} />
      <CameraRig layout={layout} view={view} orbit={orbit} still={still} inset={inset} onGrab={onGrab} />
      {thermal ? (
        <>
          <color attach="background" args={["#07060d"]} />
          {/* Even light and no highlights: a surface shows the colour of its temperature, with undersides a shade darker for form */}
          <hemisphereLight args={["#ffffff", "#d0d0d0", Math.PI]} />
        </>
      ) : (
        <>
          <Sky distance={3000} sunPosition={[sx, sy, sz]} turbidity={6} rayleigh={1.6} mieCoefficient={0.006} mieDirectionalG={0.85} />
          {air.day < 0.5 && <Stars radius={900} depth={120} count={low ? 1200 : 3000} factor={14} saturation={0} fade speed={still ? 0 : 0.5} />}
          <fog attach="fog" args={[air.fog, span * 2 + 120, 2400]} />
          {real ? (
            <>
              <SkyLight sky={sky} sun={sun} />
              <HeldShadows stamp={shadowStamp} />
              <KeyLight center={center} radius={radius} direction={light} intensity={sy > -0.03 ? sky.sunIntensity : sky.moonIntensity} color={sy > -0.03 ? air.sunColor : "#a9bcff"} shadows={!low} mapSize={4096} softness={2.5} />
            </>
          ) : (
            <>
              <hemisphereLight args={[air.skyColor, air.groundColor, air.skyIntensity]} />
              <KeyLight center={center} radius={radius} direction={light} intensity={sy > -0.03 ? air.sunIntensity : air.moonIntensity} color={sy > -0.03 ? air.sunColor : "#a9bcff"} shadows={!low} />
            </>
          )}
          {!low && lamps.map((spot, index) => <pointLight key={index} position={[spot[0], spot[1], spot[2]]} intensity={(1 - air.day) * 70} distance={22} decay={2} color="#ffd7a1" />)}
        </>
      )}
      {/* Open ground around the pad, out to the horizon */}
      {real ? (
        <OpenGround center={center} level={-0.13} />
      ) : (
        <mesh rotation-x={-Math.PI / 2} position={[center[0], -0.13, center[2]]} receiveShadow>
          <circleGeometry args={[2600, 48]} />
          <meshStandardMaterial color={thermal ? THERMAL_NEUTRAL.dark : "#7d7964"} roughness={1} metalness={0} />
        </mesh>
      )}
      {real && <RealSite layout={layout} model={model} cutaway={cutaway} still={still} />}
      <SiteScene
        layout={layout}
        model={model}
        palette={palette}
        still={still}
        labelHost={labels ? labelHost : undefined}
        highlight={highlight}
        coinRate={coinRate}
        particleBudget={low ? 2200 : real ? 3200 : 7000}
        glow={!thermal && !real}
        detail={real ? "real" : "flat"}
      />
    </TwinCanvas>
  );
}
