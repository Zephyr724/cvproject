"use client";

import { ContactShadows, Environment, OrbitControls } from "@react-three/drei";
import {
  Suspense,
  useCallback,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
} from "react";
import { BlenderCamera } from "./BlenderCamera";
import { CoffeeShopModel } from "./CoffeeShopModel";
import { ModelLights } from "./ModelLights";
import { DayBackground } from "./DayBackground";
import { DayGround } from "./DayGround";
import { ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import type { ModelProfileContext } from "../_lib/modelActions";
import type { Experience } from "@/app/admin/experience/types";
import type { Project } from "@/app/projects/_components/types";
import { Vector3, type Object3D } from "three";

export type ModelControlsRef = ComponentRef<typeof OrbitControls>;

interface ModelSceneProps {
  controlsRef: RefObject<ModelControlsRef | null>;
  profile: ModelProfileContext;
  experiences: Experience[];
  projects: Project[];
}

export type Phase = "idle" | "moving" | "focused";

export function ModelScene({
  controlsRef,
  profile,
  experiences,
  projects,
}: ModelSceneProps) {
  const MOVE_SPEED = 5;
  const ARRIVAL_DISTANCE = 0.01;

  // `state.get` reads the latest canvas state when an interaction ends, avoiding
  // the need to re-render this component every time the camera moves.
  const getThreeState = useThree((state) => state.get);

  const { camera } = useThree();
  const controls = controlsRef;
  const [phase, setPhase] = useState<Phase>("idle");
  const [active, setActive] = useState(false);

  const phaseRef = useRef<Phase>("idle");
  const phaseAfterMoveRef = useRef<"idle" | "focused">("focused");
  const cameraDestinationRef = useRef(new Vector3());
  const lookAtDestinationRef = useRef(new Vector3());
  const lookAtPointRef = useRef(new Vector3());

  // Store both destinations. The frame callback moves the camera and its
  // look-at point toward them; this function does not move either one yet.
  const startCameraMove = useCallback(
    (
      cameraDestination: Vector3,
      lookAtDestination: Vector3,
      phaseAfterMove: "idle" | "focused",
    ) => {
      cameraDestinationRef.current = cameraDestination;
      lookAtDestinationRef.current = lookAtDestination;
      phaseAfterMoveRef.current = phaseAfterMove;
      phaseRef.current = "moving";
      setPhase("moving");

      // Prevent pointer controls from changing the camera during the move.
      if (controls.current) controls.current.enabled = false;
    },
    [],
  );

  function focusClickObject(event: ThreeEvent<MouseEvent>) {
    let root: Object3D | null = event.object;

    // Walk from the clicked mesh to its interactive object root.
    while (root && !root.name.endsWith("_root")) {
      root = root.parent;
    }

    if (root && controlsRef.current) {
      // The Blender focus marker supplies the point to look at and the side
      // from which the camera should approach this interactive object.
      const focusMarker = root.children.find((child) =>
        child.name.endsWith("_focus"),
      );

      if (focusMarker) {
        // Keep the focus point unchanged. Clone it before moving 1.4 world
        // units along the marker's forward direction to find the camera's
        // destination; addScaledVector would otherwise mutate focusPoint.
        const focusPoint = focusMarker.getWorldPosition(new Vector3());
        const frontDirection = focusMarker.getWorldDirection(new Vector3());
        const cameraDestination = focusPoint
          .clone()
          .addScaledVector(frontDirection, 1.4);

        if (phaseRef.current === "idle") {
          // Start the look-at animation from the point currently used by
          // OrbitControls. The first click only begins the camera move.
          lookAtPointRef.current.copy(controlsRef.current.target);
          startCameraMove(cameraDestination, focusPoint, "focused");
        }
      }
    }
  }

  useFrame((_, delta) => {
    if (phaseRef.current !== "moving") return;

    const cameraDestination = cameraDestinationRef.current;
    const lookAtDestination = lookAtDestinationRef.current;

    // delta is the time since the previous frame, in seconds. alpha is the
    // fraction of the remaining distance to cover in this frame, adjusted
    // for elapsed time so the motion is less dependent on frame rate.
    const alpha = 1 - Math.exp(-MOVE_SPEED * delta);
    camera.position.lerp(cameraDestination, alpha);
    lookAtPointRef.current.lerp(lookAtDestination, alpha);
    // Only lookAt changes the camera's orientation. The ref above stores the
    // intermediate point to look at; changing that vector alone does not turn it.
    camera.lookAt(lookAtPointRef.current);

    const cameraArrived =
      camera.position.distanceTo(cameraDestination) < ARRIVAL_DISTANCE;
    const lookAtArrived =
      lookAtPointRef.current.distanceTo(lookAtDestination) < ARRIVAL_DISTANCE;
    if (!cameraArrived || !lookAtArrived) return;

    // Lerp approaches its destination without reaching it exactly. Once both
    // distances are small enough, snap the stored values to their final points.
    camera.position.copy(cameraDestination);
    lookAtPointRef.current.copy(lookAtDestination);
    camera.lookAt(lookAtPointRef.current);
    controls.current!.target.copy(lookAtDestination);

    phaseRef.current = phaseAfterMoveRef.current;
    setPhase(phaseAfterMoveRef.current);

    // Keep pointer controls disabled at the focused view. Enable them only
    // after a move back to the idle view.
    if (phaseAfterMoveRef.current === "idle") {
      controls.current!.enabled = true;
      controls.current!.update();
    }
  });

  return (
    <>
      {/* Fallback color while the panorama loads. */}
      <color attach="background" args={["#f5f1ed"]} />

      <BlenderCamera />
      <ModelLights />

      {/* Suspense waits for the HDR environment and GLB assets to finish loading. */}
      {/* TODO: Replace the null fallback with a visible 3D scene loading state. */}
      <Suspense fallback={null}>
        {/* DayBackground fills the distance; DayGround is the physical surface.
            A future day/night state can switch their images together. */}
        <DayBackground />
        <DayGround />
        {/*
          The HDR supplies light and reflections without replacing the visible
          daylight panorama.
        */}
        <Environment
          files="/hdr/artist_workshop_1k.hdr"
          background={false}
          environmentIntensity={2}
        />
        <CoffeeShopModel
          profile={profile}
          experiences={experiences}
          projects={projects}
          focusClickObject={focusClickObject}
          phase={phase}
        />
      </Suspense>

      {/*
        ContactShadows adds a soft grounding shadow without requiring a visible floor.
        The tiny Y offset helps prevent flickering where the shadow meets the model.
      */}
      <ContactShadows
        position={[0, 0.005, 0]}
        scale={6}
        opacity={0.65}
        blur={3}
        far={4}
        resolution={512}
        color="#160604"
      />

      <OrbitControls
        // Keep the controls instance available to ModelCanvas's Reset Camera button.
        ref={controlsRef}
        // This is the point the camera looks at and orbits around, not the
        // camera's own position. Its Y value raises or lowers the center of the
        // initial view. Compare it with nextCamera.position in BlenderCamera:
        // moving both upward keeps a similar viewing angle, while changing
        // only one changes how steeply the camera looks up or down.
        target={[0, 0.9, 0]}
        // Polar angle measures vertical orbit from the +Y direction in radians.
        // PI / 2 is level with the target, so this prevents orbiting below the
        // target and looking up at the underside of the coffee shop. This
        // limits rotation only; panning and zooming are separate controls.
        maxPolarAngle={Math.PI / 2}
        minDistance={1}
        maxDistance={5.5}
        onEnd={() => {
          // Reading the camera only after interaction ends avoids logging every frame.
          const camera = getThreeState().camera;

          console.log("Camera position:", camera.position.toArray());
        }}
      />
    </>
  );
}
