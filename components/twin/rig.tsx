"use client";

import { useLayoutEffect, useRef } from "react";
import { useThree } from "@react-three/fiber";
import type { DirectionalLight } from "three";
import type { V3 } from "@/lib/twin/types";

interface KeyLightProps {
  /** Middle of what the light has to cover */
  center: V3;
  /** Radius of what it has to cover, metres */
  radius: number;
  /** Unit vector from the scene towards the light */
  direction: V3;
  intensity: number;
  color?: string;
  shadows?: boolean;
  /** Side of the square shadow map, pixels */
  mapSize?: number;
  /** How far the edge of a shadow is blurred, in shadow-map pixels */
  softness?: number;
}

/**
 * The one directional light of a scene (studio key light, sun or moon), with
 * its shadow volume fitted to the site so the shadow map is not wasted on
 * empty ground.
 */
export function KeyLight({ center, radius, direction, intensity, color = "#ffffff", shadows = false, mapSize = 2048, softness = 1 }: KeyLightProps) {
  const ref = useRef<DirectionalLight>(null);
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => {
    const light = ref.current;
    if (!light) return;
    const reach = radius * 2.5;
    light.position.set(center[0] + direction[0] * reach, center[1] + direction[1] * reach, center[2] + direction[2] * reach);
    light.target.position.set(center[0], center[1], center[2]);
    light.target.updateMatrixWorld();
    const camera = light.shadow.camera;
    camera.left = -radius;
    camera.right = radius;
    camera.top = radius;
    camera.bottom = -radius;
    camera.near = 0.1;
    camera.far = reach + radius * 1.5;
    camera.updateProjectionMatrix();
    invalidate();
  }, [center, radius, direction, invalidate]);
  return (
    <directionalLight ref={ref} intensity={intensity} color={color} castShadow={shadows} shadow-mapSize={[mapSize, mapSize]} shadow-radius={softness} shadow-bias={-0.0004} shadow-normalBias={0.03} />
  );
}
