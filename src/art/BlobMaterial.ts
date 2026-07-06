import * as THREE from 'three';
import { INK } from './palette';

export const MAX_BONES = 26;
export const MAX_BLOBS = 24;

/**
 * The seamless-body trick, mobile edition.
 *
 * Geometry is a cheap union of low-poly spheres/capsules (one merged buffer,
 * one draw call), rigidly skinned to bone matrices in the vertex shader. But
 * lighting normals do NOT come from the geometry: they come from the gradient
 * of a smooth-min distance field built from the character's capsule "blobs"
 * (uniform arrays, evaluated per-vertex — no raymarching). Away from joints a
 * vertex's own blob dominates and the field normal matches the geometric
 * normal; near joints the field blends, so toon shading flows across the
 * intersection as if the body were one sculpted mass. Quantized ramp bands and
 * the inverted-hull outline erase what little remains of the seams.
 *
 * Vertex attributes:
 *   boneIndex — which bone matrix skins this vertex
 *   color     — per-part base color (body / belly / accent / ink)
 *   flag      — 0: blob-lit toon | 1: flat unlit (eyes, mouth) | 2: toon with
 *               geometric normal (thin parts like wings that have no blob)
 *
 * Bones and blobs live in WORLD space (mesh stays at identity), which keeps
 * foot-ground math trivial for the procedural animator.
 */

const SKIN_CHUNK = /* glsl */ `
  attribute float boneIndex;
  attribute float flag;
  uniform mat4 bones[${MAX_BONES}];
  uniform vec4 blobsA[${MAX_BLOBS}]; // xyz = segment start (world), w = radius
  uniform vec4 blobsB[${MAX_BLOBS}]; // xyz = segment end
  uniform int blobCount;
  uniform float smoothK;

  vec3 closestOnSegment(vec3 p, vec3 a, vec3 b) {
    vec3 ab = b - a;
    float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
    return a + ab * t;
  }

  // Gradient of the exp-smooth-min field: weighted sum of per-blob directions.
  vec3 fieldNormal(vec3 p) {
    vec3 grad = vec3(0.0);
    for (int i = 0; i < ${MAX_BLOBS}; i++) {
      if (i >= blobCount) break;
      vec3 c = closestOnSegment(p, blobsA[i].xyz, blobsB[i].xyz);
      vec3 d = p - c;
      float len = max(length(d), 1e-5);
      float dist = len - blobsA[i].w;
      grad += (d / len) * exp(-smoothK * dist);
    }
    return normalize(grad);
  }
`;

const BODY_VERTEX = /* glsl */ `
  ${SKIN_CHUNK}
  varying vec3 vNormal;
  varying vec3 vColor;
  varying float vFlag;
  varying vec3 vWorldPos;

  void main() {
    mat4 bone = bones[int(boneIndex + 0.5)];
    vec4 wp = bone * vec4(position, 1.0);
    vec3 geoNormal = normalize(mat3(bone) * normal);
    vNormal = flag < 0.5 ? fieldNormal(wp.xyz) : geoNormal;
    vColor = color;
    vFlag = flag;
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const BODY_FRAGMENT = /* glsl */ `
  #include <common>
  uniform vec3 lightDir;
  uniform vec3 inkColor;
  varying vec3 vNormal;
  varying vec3 vColor;
  varying float vFlag;
  varying vec3 vWorldPos;

  void main() {
    vec3 col;
    if (vFlag > 0.5 && vFlag < 1.5) {
      // Flat parts: eyes, mouth — pure color, no lighting.
      col = vColor;
    } else {
      vec3 n = normalize(vNormal);
      vec3 v = normalize(cameraPosition - vWorldPos);
      float ndl = dot(n, lightDir) * 0.5 + 0.5;

      // Three soft-edged toon bands.
      float band = smoothstep(0.33, 0.38, ndl) * 0.55 + smoothstep(0.62, 0.68, ndl) * 0.45;

      // Hue-shifted shadow: cooler and slightly purple, never just darker.
      vec3 shadowCol = vColor * vec3(0.52, 0.50, 0.78) + vec3(0.02, 0.02, 0.10);
      col = mix(shadowCol, vColor, band);

      // Stepped candy specular.
      float spec = pow(max(dot(reflect(-lightDir, n), v), 0.0), 32.0);
      col += vec3(1.0, 0.98, 0.92) * smoothstep(0.5, 0.56, spec) * 0.35;

      // Warm rim on the lit side, thin cool rim in shadow.
      float fres = pow(1.0 - max(dot(n, v), 0.0), 2.5);
      col += vec3(1.0, 0.85, 0.6) * smoothstep(0.35, 0.75, fres) * (0.15 + 0.35 * band);

      // Grounded ambient occlusion: feet sit into the world.
      col *= mix(0.78, 1.0, smoothstep(0.02, 0.45, vWorldPos.y));
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const OUTLINE_VERTEX = /* glsl */ `
  ${SKIN_CHUNK}
  uniform float outlineWidth;

  void main() {
    mat4 bone = bones[int(boneIndex + 0.5)];
    vec4 wp = bone * vec4(position, 1.0);
    vec3 n = flag < 0.5 ? fieldNormal(wp.xyz) : normalize(mat3(bone) * normal);
    // Flat details (eyes) get a thinner outline so they read as decals.
    float w = outlineWidth * (flag > 0.5 && flag < 1.5 ? 0.35 : 1.0);
    wp.xyz += n * w;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const OUTLINE_FRAGMENT = /* glsl */ `
  uniform vec3 inkColor;
  void main() {
    gl_FragColor = vec4(inkColor, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface BlobUniforms {
  bones: { value: THREE.Matrix4[] };
  blobsA: { value: THREE.Vector4[] };
  blobsB: { value: THREE.Vector4[] };
  blobCount: { value: number };
  smoothK: { value: number };
  lightDir: { value: THREE.Vector3 };
  inkColor: { value: THREE.Color };
  outlineWidth: { value: number };
}

export const SUN_DIR = new THREE.Vector3(0.5, 0.85, 0.35).normalize();

export function createBlobUniforms(scale: number): BlobUniforms {
  return {
    bones: { value: Array.from({ length: MAX_BONES }, () => new THREE.Matrix4()) },
    blobsA: { value: Array.from({ length: MAX_BLOBS }, () => new THREE.Vector4(0, 0, 0, 0.01)) },
    blobsB: { value: Array.from({ length: MAX_BLOBS }, () => new THREE.Vector4()) },
    blobCount: { value: 0 },
    smoothK: { value: 9 / scale },
    lightDir: { value: SUN_DIR.clone() },
    inkColor: { value: INK.clone() },
    outlineWidth: { value: 0.02 * scale },
  };
}

export function createBodyMaterial(uniforms: BlobUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: BODY_VERTEX,
    fragmentShader: BODY_FRAGMENT,
    vertexColors: true,
  });
}

export function createOutlineMaterial(uniforms: BlobUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: OUTLINE_VERTEX,
    fragmentShader: OUTLINE_FRAGMENT,
    side: THREE.BackSide,
  });
}
