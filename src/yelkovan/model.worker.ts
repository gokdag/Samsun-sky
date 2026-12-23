/// <reference lib="webworker" />
/** Builds the shapes away from the main thread, so that the flight does not stutter. */
import { hand } from '../flight/hands.ts';
import { figure, type Shape } from './model.ts';

export interface Shapes {
  near: Shape;
  far: Shape;
  /** The rider's right hand letting go of the broom, from half closed to open. */
  hands: ReturnType<typeof hand>[];
}

const shapes: Shapes = { near: figure(), far: figure(true), hands: [0.62, 0.3, 0].map((curl) => hand(curl)) };
const buffers = [shapes.near, shapes.far, ...shapes.hands].flatMap((s) => Object.values(s).map((a) => (a as Float32Array).buffer as ArrayBuffer));
(self as unknown as DedicatedWorkerGlobalScope).postMessage(shapes, buffers);
