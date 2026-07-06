import * as THREE from 'three';

/** Big inverted gradient dome — painterly toon sky, zero texture assets. */
export function createSky(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(0x8ed8ff) },
      mid: { value: new THREE.Color(0xcdefff) },
      bottom: { value: new THREE.Color(0xffe9d1) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 top; uniform vec3 mid; uniform vec3 bottom;
      varying vec3 vDir;
      void main() {
        float h = vDir.y;
        vec3 col = mix(bottom, mid, smoothstep(-0.1, 0.12, h));
        col = mix(col, top, smoothstep(0.12, 0.65, h));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 24, 16), mat);
  sky.frustumCulled = false;
  return sky;
}

/** Soft pastel ground disc with a toon ring vignette and polka dots. */
export function createGround(radius = 90): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      inner: { value: new THREE.Color(0xb5e3ae) },
      dotCol: { value: new THREE.Color(0xa2d69f) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vPos;
      void main() {
        // World-anchored pattern: the disc slides under the player but the
        // dots stay put, so the meadow reads as endless.
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vPos = wp.xz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 inner; uniform vec3 dotCol;
      varying vec2 vPos;
      void main() {
        vec3 col = inner;
        // Sparse toon dots all over the meadow.
        vec2 cell = fract(vPos * 0.7) - 0.5;
        float d = smoothstep(0.16, 0.13, length(cell));
        col = mix(col, dotCol, d * 0.6);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(radius, 48), mat);
  ground.rotation.x = -Math.PI / 2;
  return ground;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

/** Instanced soft blob shadows — scale/fade with the owner's height. */
export class ShadowPool {
  readonly mesh: THREE.InstancedMesh;

  constructor(max = 24) {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(38,28,66,0.42)');
    grad.addColorStop(0.7, 'rgba(38,28,66,0.25)');
    grad.addColorStop(1, 'rgba(38,28,66,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, max);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.count = 0;
  }

  /** Call once per frame with every character's position + footprint. */
  set(index: number, pos: THREE.Vector3, footprint: number): void {
    const h = Math.max(0, pos.y);
    const s = footprint * (1 + h * 0.15) * Math.max(0.35, 1 - h * 0.25);
    _p.set(pos.x, 0.012, pos.z);
    this.mesh.setMatrixAt(index, _m.compose(_p, _q, _s.set(s, s, 1)));
  }

  commit(count: number): void {
    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    const mat = this.mesh.material as THREE.MeshBasicMaterial;
    mat.map?.dispose();
    mat.dispose();
  }
}
