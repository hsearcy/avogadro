import * as THREE from 'three';

const toTarget = new THREE.Vector3();
const poleDir = new THREE.Vector3();
const axis = new THREE.Vector3();
const bendDir = new THREE.Vector3();

/**
 * Analytic two-bone IK: given hip and foot positions, place the knee.
 * `pole` is a hint direction (character-forward for knees, backward for
 * elbows / bug legs bend outward). Writes the joint position into `outMid`.
 */
export function solveTwoBone(
  root: THREE.Vector3,
  target: THREE.Vector3,
  len1: number,
  len2: number,
  pole: THREE.Vector3,
  outMid: THREE.Vector3,
): void {
  toTarget.subVectors(target, root);
  const d = Math.max(1e-5, Math.min(toTarget.length(), (len1 + len2) * 0.999));
  toTarget.normalize();

  // Law of cosines: distance from root along the target line to the knee foot.
  const a = (d * d + len1 * len1 - len2 * len2) / (2 * d);
  const h = Math.sqrt(Math.max(0, len1 * len1 - a * a));

  // Bend direction: pole projected perpendicular to the root→target line.
  poleDir.copy(pole);
  axis.copy(toTarget).multiplyScalar(poleDir.dot(toTarget));
  bendDir.subVectors(poleDir, axis);
  if (bendDir.lengthSq() < 1e-8) {
    // Pole is parallel to the limb — pick any perpendicular.
    bendDir.set(toTarget.y, -toTarget.x, 0);
    if (bendDir.lengthSq() < 1e-8) bendDir.set(0, 0, 1);
  }
  bendDir.normalize();

  outMid.copy(root).addScaledVector(toTarget, a).addScaledVector(bendDir, h);
}
