"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Vector3 } from "three";
import { fitView, padFrame } from "@/lib/twin/camera";
import { buildSceneModel } from "@/lib/twin/scene";
import type { SiteLayout, V3 } from "@/lib/twin/types";
import { readTokens, tokenPalette, type Palette } from "./palette";
import { KeyLight } from "./rig";
import SceneLabels from "./SceneLabels";
import { useFinish } from "./shapes/finish";
import SiteShapes from "./shapes/SiteShapes";
import SiteScene from "./SiteScene";
import TwinCanvas from "./TwinCanvas";

/** Where the hero looks from: front and a little to the heat-rejection side, above eye level */
const HERO_ANGLE = { azimuth: 30, elevation: 27 };
const HERO_FOV = 32;
/** From the front left, so shadows fall across the pad where the camera can see them */
const LIGHT_DIRECTION: V3 = [-0.52, 0.76, 0.39];

/** The page's design tokens as a scene palette, re-read whenever the theme changes. */
function usePagePalette(): Palette {
  const [palette, setPalette] = useState(() => tokenPalette(readTokens()));
  useEffect(() => {
    const update = () => setPalette(tokenPalette(readTokens()));
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", update);
    return () => {
      observer.disconnect();
      scheme.removeEventListener("change", update);
    };
  }, []);
  return palette;
}

const POSITION = new Vector3();
const LOOK = new Vector3();

/** A fixed camera that reframes, with a short ease, when the farm changes size. */
function HeroCamera({ layout, still }: { layout: SiteLayout; still: boolean }) {
  const width = useThree((state) => state.size.width);
  const height = useThree((state) => state.size.height);
  const invalidate = useThree((state) => state.invalidate);
  const goal = useMemo(() => fitView(padFrame(layout), width / Math.max(1, height), HERO_FOV, HERO_ANGLE, 1), [layout, width, height]);
  const look = useRef<Vector3 | null>(null);
  useEffect(() => invalidate(), [goal, invalidate]);
  useFrame(({ camera }, delta) => {
    POSITION.set(goal.position[0], goal.position[1], goal.position[2]);
    LOOK.set(goal.target[0], goal.target[1], goal.target[2]);
    if (!look.current || still) {
      look.current = (look.current ?? new Vector3()).copy(LOOK);
      camera.position.copy(POSITION);
    } else {
      const ease = 1 - Math.exp(-Math.min(delta, 0.1) * 5);
      camera.position.lerp(POSITION, ease);
      look.current.lerp(LOOK, ease);
    }
    camera.lookAt(look.current);
  });
  return null;
}

interface HeroTwinProps {
  layout: SiteLayout;
  /** Hold one frame: no moving air, fans or camera (reduced motion) */
  still: boolean;
  onReady: () => void;
  onFail: () => void;
}

/**
 * The homepage hero in 3D: the same farm the schematic shows, to scale, in the
 * page's own colours. The camera is fixed and takes no pointer input, so the
 * page scrolls and reads as before.
 */
export default function HeroTwin({ layout, still, onReady, onFail }: HeroTwinProps) {
  const palette = usePagePalette();
  // The same models as the full-screen farm, in the page's flat colours: nothing shines, and they follow the theme.
  const finish = useFinish("page", palette);
  const model = useMemo(() => buildSceneModel(layout), [layout]);
  const labelHost = useRef<HTMLDivElement>(null);
  const { center, radius } = useMemo(() => {
    const { min, max } = layout.bounds;
    return {
      center: [(min[0] + max[0]) / 2, 0, (min[2] + max[2]) / 2] as V3,
      radius: Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 + 3,
    };
  }, [layout]);
  return (
    <TwinCanvas
      transparent
      shadows
      still={still}
      maxDpr={1.75}
      onReady={onReady}
      onFail={onFail}
      overlay={<SceneLabels ref={labelHost} labels={model.labels} />}
      className="absolute inset-0"
    >
      <HeroCamera layout={layout} still={still} />
      <hemisphereLight args={["#ffffff", palette.pad, 1.9]} />
      <KeyLight center={center} radius={radius} direction={LIGHT_DIRECTION} intensity={2.1} shadows />
      {/* The containers' front wall and roof stay a tinted pane, as the page has no control to open them. */}
      <SiteShapes layout={layout} model={model} finish={finish} cutaway ghost={palette.shellOpacity} still />
      <SiteScene layout={layout} model={model} palette={palette} still={still} labelHost={labelHost} coinRate={0} particleBudget={3200} detail="shapes" />
    </TwinCanvas>
  );
}
