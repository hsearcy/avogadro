import * as THREE from 'three';

/**
 * Battle juice: expanding shockwave rings, a fresnel shield bubble, and a
 * fullscreen flash. All pooled, all additive, zero assets — cheap on mobile.
 */

const RING_POOL = 6;

interface Ring {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  life: number;
  maxLife: number;
  maxScale: number;
}

function ringMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      color: { value: new THREE.Color(0xffffff) },
      fade: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform float fade;
      varying vec2 vUv;
      void main() {
        float r = length(vUv - 0.5) * 2.0;
        // Thin bright band near the rim.
        float band = smoothstep(0.55, 0.8, r) * (1.0 - smoothstep(0.9, 1.0, r));
        gl_FragColor = vec4(color, band * fade);
      }
    `,
  });
}

export class ImpactFx {
  readonly group = new THREE.Group();
  private readonly rings: Ring[] = [];
  private readonly shield: THREE.Mesh;
  private readonly shieldMat: THREE.ShaderMaterial;
  private shieldLife = 0;
  private readonly boomMesh: THREE.Mesh;
  private readonly boomMat: THREE.ShaderMaterial;
  private boomLife = 0;
  private readonly flashEl: HTMLDivElement;

  constructor() {
    const geo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < RING_POOL; i++) {
      const mat = ringMaterial();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.rings.push({ mesh, mat, life: 0, maxLife: 0.45, maxScale: 3 });
    }

    this.shieldMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        color: { value: new THREE.Color(0x7ec8ff) },
        fade: { value: 0 },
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
        uniform vec3 color;
        uniform float fade;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          float fres = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 1.6);
          float hex = 0.25 + 0.75 * fres;
          gl_FragColor = vec4(color * 1.6, hex * fade);
        }
      `,
    });
    this.shield = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), this.shieldMat);
    this.shield.visible = false;
    this.shield.frustumCulled = false;
    this.group.add(this.shield);

    this.boomMat = this.shieldMatClone();
    this.boomMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), this.boomMat);
    this.boomMesh.visible = false;
    this.boomMesh.frustumCulled = false;
    this.group.add(this.boomMesh);

    this.flashEl = document.createElement('div');
    this.flashEl.style.cssText =
      'position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity 0.28s ease-out;z-index:5;';
    document.body.appendChild(this.flashEl);
  }

  private shieldMatClone(): THREE.ShaderMaterial {
    const m = this.shieldMat.clone();
    m.uniforms.color.value = new THREE.Color(0xffffff);
    m.uniforms.fade.value = 0;
    return m;
  }

  /** Spell detonation: a hot sphere that balloons and pops. */
  boom(pos: THREE.Vector3, color: THREE.Color): void {
    this.boomLife = 0.4;
    this.boomMat.uniforms.color.value.copy(color);
    this.boomMesh.position.copy(pos);
    this.boomMesh.scale.setScalar(0.3);
    this.boomMesh.visible = true;
  }

  /** Ground shockwave ring in the striker's color. */
  ring(pos: THREE.Vector3, color: THREE.Color, big = false): void {
    const r = this.rings.find((x) => x.life <= 0) ?? this.rings[0];
    r.life = r.maxLife = big ? 0.55 : 0.4;
    r.maxScale = big ? 4.5 : 2.8;
    r.mat.uniforms.color.value.copy(color);
    r.mesh.position.set(pos.x, 0.06, pos.z);
    r.mesh.visible = true;
  }

  /** Pop the shield bubble around a creature. */
  shieldPop(pos: THREE.Vector3, radius: number): void {
    this.shieldLife = 0.55;
    this.shield.position.copy(pos);
    this.shield.scale.setScalar(radius);
    this.shield.visible = true;
  }

  /** Quick fullscreen tint — white for big hits, blue for blocks. */
  flash(cssColor: string, strength = 0.35): void {
    this.flashEl.style.background = cssColor;
    this.flashEl.style.transition = 'none';
    this.flashEl.style.opacity = String(strength);
    requestAnimationFrame(() => {
      this.flashEl.style.transition = 'opacity 0.28s ease-out';
      this.flashEl.style.opacity = '0';
    });
  }

  update(dt: number): void {
    for (const r of this.rings) {
      if (r.life <= 0) {
        r.mesh.visible = false;
        continue;
      }
      r.life -= dt;
      const t = 1 - Math.max(0, r.life) / r.maxLife;
      const s = 0.4 + t * r.maxScale;
      r.mesh.scale.set(s, s, 1);
      r.mat.uniforms.fade.value = (1 - t) * 0.9;
    }
    if (this.boomLife > 0) {
      this.boomLife -= dt;
      const t = 1 - Math.max(0, this.boomLife) / 0.4;
      this.boomMesh.scale.setScalar(0.3 + t * 2.4);
      this.boomMat.uniforms.fade.value = t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88;
      if (this.boomLife <= 0) this.boomMesh.visible = false;
    }
    if (this.shieldLife > 0) {
      this.shieldLife -= dt;
      const t = 1 - Math.max(0, this.shieldLife) / 0.55;
      this.shield.scale.multiplyScalar(1 + dt * 1.2);
      this.shieldMat.uniforms.fade.value = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      if (this.shieldLife <= 0) this.shield.visible = false;
    }
  }

  dispose(): void {
    for (const r of this.rings) r.mat.dispose();
    (this.rings[0]?.mesh.geometry as THREE.BufferGeometry | undefined)?.dispose();
    this.shield.geometry.dispose();
    this.shieldMat.dispose();
    this.boomMesh.geometry.dispose();
    this.boomMat.dispose();
    this.flashEl.remove();
  }
}
