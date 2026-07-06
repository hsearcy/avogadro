import * as THREE from 'three';

export interface SpellTheme {
  name: string;
  core: THREE.Color;
  trail: THREE.Color;
}

export const SPELLS: SpellTheme[] = [
  { name: 'Fireball', core: new THREE.Color(0xffb347), trail: new THREE.Color(0xff5c3a) },
  { name: 'Ice Blast', core: new THREE.Color(0xdff6ff), trail: new THREE.Color(0x74c0fc) },
  { name: 'Thunder Zap', core: new THREE.Color(0xfff3bf), trail: new THREE.Color(0xffd43b) },
  { name: 'Star Storm', core: new THREE.Color(0xffe3f2), trail: new THREE.Color(0xf783ac) },
];

interface Bolt {
  alive: boolean;
  t: number;
  dur: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  theme: SpellTheme;
  onImpact: (() => void) | null;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  trailTimer: number;
}

const _p = new THREE.Vector3();

function boltMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      core: { value: new THREE.Color(0xffffff) },
      trail: { value: new THREE.Color(0xffffff) },
      pulse: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 core;
      uniform vec3 trail;
      uniform float pulse;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        float facing = abs(dot(normalize(vNormal), normalize(vView)));
        // Hot core fading to the trail color at the rim, throbbing slightly.
        vec3 col = mix(trail, core * (1.6 + pulse * 0.6), smoothstep(0.2, 0.95, facing));
        float alpha = smoothstep(0.05, 0.5, facing);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Projectile spells for the big moves: a glowing bolt arcs from caster to
 * target, shedding trail sparks, then detonates (the impact callback wires
 * the boom/ring/flash/hit-stop). Pooled; two can fly at once, plenty here.
 */
export class SpellFx {
  readonly group = new THREE.Group();
  private readonly bolts: Bolt[] = [];

  constructor(private readonly emitTrail: (pos: THREE.Vector3, color: THREE.Color) => void) {
    for (let i = 0; i < 2; i++) {
      const mat = boltMaterial();
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.22, 18, 12), mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.bolts.push({
        alive: false,
        t: 0,
        dur: 0.55,
        from: new THREE.Vector3(),
        to: new THREE.Vector3(),
        theme: SPELLS[0],
        onImpact: null,
        mesh,
        mat,
        trailTimer: 0,
      });
    }
  }

  cast(from: THREE.Vector3, to: THREE.Vector3, theme: SpellTheme, onImpact: () => void): void {
    const b = this.bolts.find((x) => !x.alive) ?? this.bolts[0];
    b.alive = true;
    b.t = 0;
    b.from.copy(from);
    b.to.copy(to);
    b.theme = theme;
    b.onImpact = onImpact;
    b.mat.uniforms.core.value.copy(theme.core);
    b.mat.uniforms.trail.value.copy(theme.trail);
    b.mesh.visible = true;
  }

  update(dt: number, elapsed: number): void {
    for (const b of this.bolts) {
      if (!b.alive) continue;
      b.t += dt;
      const t = Math.min(1, b.t / b.dur);
      // Quadratic arc with a rising lob.
      _p.lerpVectors(b.from, b.to, t);
      _p.y += Math.sin(t * Math.PI) * 1.1;
      b.mesh.position.copy(_p);
      const throb = 1 + Math.sin(elapsed * 40) * 0.15;
      b.mesh.scale.setScalar((0.8 + t * 0.5) * throb);
      b.mat.uniforms.pulse.value = Math.sin(elapsed * 30) * 0.5 + 0.5;
      b.trailTimer -= dt;
      if (b.trailTimer <= 0) {
        b.trailTimer = 0.03;
        this.emitTrail(_p, b.theme.trail);
      }
      if (t >= 1) {
        b.alive = false;
        b.mesh.visible = false;
        const cb = b.onImpact;
        b.onImpact = null;
        cb?.();
      }
    }
  }

  dispose(): void {
    for (const b of this.bolts) {
      b.mesh.geometry.dispose();
      b.mat.dispose();
    }
  }
}
