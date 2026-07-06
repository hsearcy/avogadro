import * as THREE from 'three';

export interface Palette {
  body: THREE.Color;
  belly: THREE.Color;
  accent: THREE.Color;
  cheek: THREE.Color;
}

function p(body: number, belly: number, accent: number, cheek = 0xff9eb5): Palette {
  return {
    body: new THREE.Color(body),
    belly: new THREE.Color(belly),
    accent: new THREE.Color(accent),
    cheek: new THREE.Color(cheek),
  };
}

// Candy-toon palettes: saturated body, lighter belly, punchy accent.
export const PALETTES: Palette[] = [
  p(0xff6b6b, 0xffd9c4, 0xffe066), // strawberry
  p(0x5ec8f2, 0xdff6ff, 0xff8fab), // sky
  p(0x8be08b, 0xf1ffd9, 0xffb347), // lime
  p(0xb794f6, 0xefe3ff, 0x7ef2d0), // grape
  p(0xffa94d, 0xfff1d6, 0xff5c7a), // mango
  p(0xf78fb3, 0xffe4ef, 0x8ecbff), // bubblegum
  p(0x63e6be, 0xe3fff4, 0xffd43b), // mint
  p(0xffd43b, 0xfff8d6, 0x74c0fc), // lemon
  p(0x845ef7, 0xe5dbff, 0xffa8a8), // violet
  p(0xff8787, 0xffe8e8, 0x69db7c), // coral
  p(0x4dabf7, 0xd0ebff, 0xffe066), // ocean
  p(0xe599f7, 0xf8f0fc, 0x96f2d7), // orchid
];

export const INK = new THREE.Color(0x2b2340); // outline / pupil ink
export const EYE_WHITE = new THREE.Color(0xfffdf5);
