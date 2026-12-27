"use client";

/**
 * Yard props of the detailed look: guard rails, pallets, a crate. The models
 * are NVIDIA SimReady assets (CC BY 4.0, see data/twinProps.json), served from
 * this site's own files and fetched only once the detailed look is on screen.
 * They are set dressing: if a file does not arrive, the farm is drawn without
 * it and nothing else waits.
 */
import { useEffect, useMemo, useState } from "react";
import { useThree } from "@react-three/fiber";
import type { Group, Mesh } from "three";
import { PROP_MODELS, type PropKind, yardProps } from "@/lib/twin/props";
import type { SiteLayout } from "@/lib/twin/types";

type Models = Partial<Record<PropKind, Group>>;

let loading: Promise<Models> | null = null;

/** The models, fetched once per visit. One that fails to load is left out. */
function loadModels(): Promise<Models> {
  loading ??= import("three/examples/jsm/loaders/GLTFLoader.js")
    .then(async ({ GLTFLoader }) => {
      const loader = new GLTFLoader();
      const models: Models = {};
      await Promise.all(
        PROP_MODELS.map(async (model) => {
          try {
            const { scene } = await loader.loadAsync(model.file);
            scene.traverse((node) => {
              const mesh = node as Mesh;
              if (!mesh.isMesh) return;
              mesh.castShadow = true;
              mesh.receiveShadow = true;
            });
            models[model.id] = scene;
          } catch {
            // Drawn without it.
          }
        }),
      );
      return models;
    })
    .catch(() => {
      // The loader itself did not arrive: try again on the next visit to the view.
      loading = null;
      return {};
    });
  return loading;
}

export default function YardProps({ layout }: { layout: SiteLayout }) {
  const spots = useMemo(() => yardProps(layout), [layout]);
  const [models, setModels] = useState<Models | null>(null);
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  const wanted = spots.length > 0;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void loadModels().then((loaded) => {
      if (live) setModels(loaded);
    });
    return () => {
      live = false;
    };
  }, [wanted]);
  const objects = useMemo(() => {
    if (!models) return [];
    return spots.flatMap((spot) => {
      const model = models[spot.kind];
      // Copies share the model's geometry and surfaces.
      return model ? [{ spot, object: model.clone() }] : [];
    });
  }, [models, spots]);
  // The shadow map is held between changes of the scene: tell it the props have arrived.
  useEffect(() => {
    if (objects.length === 0) return;
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [objects, gl, invalidate]);
  return (
    <>
      {objects.map(({ spot, object }) => (
        <primitive key={spot.key} object={object} position={spot.position} rotation-y={spot.yaw} />
      ))}
    </>
  );
}
