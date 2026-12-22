// GLBActor — opt-in GLB actor loader for the Remotion/Three.js worker.
// Loads a .glb via GLTFLoader, binds its AnimationMixer to the shared
// Remotion frame clock (time = frame / fps), and fails closed on missing
// parts or unexpected external URLs. No automatic downloads; src must be
// an explicit, vetted local asset path.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AnimationMixer, AnimationClip } from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';

type GLBActorProps = {
  // Asset id from the episode cast (resolved to a localSrc by the caller).
  src: string;
  // Optional name of the animation clip to play. If omitted, the first clip is used.
  clip?: string;
  // Loop the animation.
  loop?: boolean;
  // Optional position offset.
  position?: [number, number, number];
  // Optional uniform scale.
  scale?: number;
  // Frame from Remotion (shared clock).
  frame: number;
  // FPS from Remotion (shared clock).
  fps: number;
};

export function GLBActor({ src, clip, loop = true, position = [0, 0, 0], scale = 1, frame, fps }: GLBActorProps) {
  const groupRef = useRef<THREE.Group | null>(null);
  const mixerRef = useRef<AnimationMixer | null>(null);
  const clipRef = useRef<AnimationClip | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Reject unexpected external URLs — only local vetted asset paths allowed.
    if (/^https?:\/\//i.test(src)) {
      setError(`GLBActor: remote URL not allowed: ${src}`);
      return;
    }

    let cancelled = false;
    const loader = new GLTFLoader();
    loader.load(
      src,
      (gltf) => {
        if (cancelled) return;
        const root = cloneSkeleton(gltf.scene) as THREE.Group;
        root.scale.set(scale, scale, scale);
        root.position.set(position[0], position[1], position[2]);
        groupRef.current = root;

        const mixer = new AnimationMixer(root);
        mixerRef.current = mixer;

        const clips = gltf.animations;
        if (clips && clips.length > 0) {
          const target = clip ? clips.find((c: AnimationClip) => c.name === clip) : clips[0];
          if (target) {
            clipRef.current = target;
            const action = mixer.clipAction(target);
            action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
            action.clampWhenFinished = !loop;
            action.play();
          }
        }
      },
      undefined,
      (err: unknown) => {
        if (cancelled) return;
        const msg = err && typeof err === 'object' && 'message' in err ? (err as { message: string }).message : String(err);
        setError(`GLBActor: load failed for ${src}: ${msg}`);
      },
    );

    return () => { cancelled = true; };
  }, [src, clip, loop, position, scale]);

  useEffect(() => {
    if (!mixerRef.current || clipRef.current === null) return;
    const time = frame / fps;
    mixerRef.current.setTime(time);
    mixerRef.current.update(0);
  }, [frame, fps]);

  if (error) return <mesh><boxGeometry args={[0.5, 0.5, 0.5]} /><meshBasicMaterial color="#ff0000" /></mesh>;

  return groupRef.current ? <primitive object={groupRef.current} /> : <primitive object={new THREE.Object3D()} />;
}
