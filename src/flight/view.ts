import type { Engine } from '../engine.ts';
import type { ViewState } from './Rig.ts';

const DEG = 180 / Math.PI;

/** Hand the rider's eye and the broom in front of it to the engine. */
export function applyView(e: Engine, v: ViewState, broom: boolean): void {
  e.position.set(v.x, v.y, v.z);
  e.look(v.heading * DEG, v.pitch * DEG, v.roll * DEG);
  if (Math.abs(e.camera.fov - v.fov) > 1e-3) {
    e.camera.fov = v.fov;
    e.camera.updateProjectionMatrix();
  }
  const g = e.broom.group;
  g.visible = broom;
  g.position.set(v.broom.x, v.broom.y, v.broom.z);
  g.rotation.set(v.broom.pitch, -v.broom.heading, -v.broom.roll, 'YXZ');
}
