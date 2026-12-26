"use client";

import type { FarmConfig } from "@/types";
import type { FarmReport } from "@/lib/farmReport";
import TwinCanvas from "./TwinCanvas";

interface HeroTwinProps {
  config: FarmConfig;
  report: FarmReport;
  still: boolean;
  onReady: () => void;
  onFail: () => void;
}

/** SPIKE: the hero's 3D view. A placeholder scene until the site renderer lands. */
export default function HeroTwin({ still, onReady, onFail }: HeroTwinProps) {
  return (
    <TwinCanvas still={still} transparent onReady={onReady} onFail={onFail} className="absolute inset-0">
      <ambientLight intensity={1.2} />
      <directionalLight position={[20, 30, 10]} intensity={1.5} />
      <mesh position={[0, 1.3, 0]}>
        <boxGeometry args={[6.06, 2.59, 2.44]} />
        <meshStandardMaterial color="#8a939c" />
      </mesh>
      <gridHelper args={[60, 60, "#3a4350", "#262c35"]} />
    </TwinCanvas>
  );
}
