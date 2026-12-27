"use client";

import { Component, type ReactNode, useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ACESFilmicToneMapping, NoToneMapping, setConsoleFunction } from "three";

// react-three-fiber 9 still builds a THREE.Clock, which three r183+ reports as
// deprecated on every start. Nothing in this code can act on it, so that one
// message is dropped; everything else three says reaches the console unchanged.
setConsoleFunction((type, message, ...params) => {
  if (type === "warn" && typeof message === "string" && message.startsWith("THREE.Clock: This module has been deprecated")) return;
  console[type](message, ...params);
});

interface TwinCanvasProps {
  children: ReactNode;
  /** Draw only when something changes: no flows, no camera moves (reduced motion, screenshots) */
  still?: boolean;
  /** Transparent background, so the page surface shows through (hero) */
  transparent?: boolean;
  /** Film-style tone mapping for the sunlit full-screen scene; off for the flat hero palette */
  filmic?: boolean;
  shadows?: boolean;
  /** Upper bound for the device pixel ratio */
  maxDpr?: number;
  /** Let pointer events reach the scene (orbit, picking). Off in the hero, so the page scrolls normally. */
  interactive?: boolean;
  /** Called once, after the first frame is on screen */
  onReady?: () => void;
  /** WebGL could not start or the context was lost for good */
  onFail?: () => void;
  /** Page elements laid over the canvas (scene labels) */
  overlay?: ReactNode;
  className?: string;
}

/** Catches a failed WebGL start so the caller can fall back to the schematic. */
class CanvasBoundary extends Component<{ onFail?: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail?.();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function FirstFrame({ onReady }: { onReady?: () => void }) {
  const done = useRef(false);
  useFrame(() => {
    if (done.current) return;
    done.current = true;
    onReady?.();
  });
  return null;
}

/**
 * Writes what the last frame cost (draw calls, triangles) and what the renderer
 * holds (textures, geometries) on the canvas element a few times a second, so
 * the load of a scene can be read in the inspector and checked in tests without
 * a debug build. A leak shows as a held count that keeps growing.
 *
 * The cost is counted over everything drawn since the frame before: the scene,
 * its shadow map when that is redrawn, and the sky's light when the sun has
 * moved. Left to itself the renderer keeps only its last draw, which after a
 * step of the sun is one small pass of the sky and says nothing about the frame.
 */
function FrameCost() {
  const gl = useThree((s) => s.gl);
  const frames = useRef(0);
  useEffect(() => {
    gl.info.autoReset = false;
    return () => {
      gl.info.autoReset = true;
    };
  }, [gl]);
  useFrame(() => {
    frames.current += 1;
    if (frames.current % 20 === 2) {
      gl.domElement.dataset.drawCalls = String(gl.info.render.calls);
      gl.domElement.dataset.triangles = String(gl.info.render.triangles);
      gl.domElement.dataset.textures = String(gl.info.memory.textures);
      gl.domElement.dataset.geometries = String(gl.info.memory.geometries);
    }
    gl.info.reset();
  });
  return null;
}

/** A lost context (GPU reset, too many contexts) is reported once; the caller decides what to show instead. */
function ContextWatch({ onFail }: { onFail?: () => void }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const canvas = gl.domElement;
    const lost = (e: Event) => {
      e.preventDefault();
      onFail?.();
    };
    canvas.addEventListener("webglcontextlost", lost);
    return () => canvas.removeEventListener("webglcontextlost", lost);
  }, [gl, onFail]);
  return null;
}

/**
 * The WebGL surface both 3D views share. It stops drawing while it is off screen
 * or the tab is hidden, and holds a single frame when `still` is set.
 */
export default function TwinCanvas({
  children,
  still = false,
  transparent = false,
  filmic = false,
  shadows = false,
  maxDpr = 2,
  interactive = false,
  onReady,
  onFail,
  overlay,
  className,
}: TwinCanvasProps) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let onScreen = true;
    const update = () => setVisible(onScreen && document.visibilityState === "visible");
    const io = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      update();
    });
    io.observe(node);
    document.addEventListener("visibilitychange", update);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  return (
    <div ref={host} className={className} style={{ pointerEvents: interactive ? "auto" : "none" }}>
      <CanvasBoundary onFail={onFail}>
        <Canvas
          frameloop={still ? "demand" : visible ? "always" : "never"}
          dpr={[1, maxDpr]}
          shadows={shadows ? "percentage" : false}
          flat={!filmic}
          gl={{
            antialias: true,
            alpha: transparent,
            powerPreference: "high-performance",
            toneMapping: filmic ? ACESFilmicToneMapping : NoToneMapping,
          }}
          camera={{ fov: 32, near: 0.1, far: 4000, position: [30, 22, 34] }}
          style={{ pointerEvents: interactive ? "auto" : "none" }}
          aria-hidden
        >
          <FirstFrame onReady={onReady} />
          <FrameCost />
          <ContextWatch onFail={onFail} />
          {children}
        </Canvas>
      </CanvasBoundary>
      {overlay}
    </div>
  );
}
