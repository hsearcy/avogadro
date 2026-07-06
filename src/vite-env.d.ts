/// <reference types="vite/client" />

interface ThreeGameDiagnostics {
  frame: number;
  characterCount: number;
  characters: { plan: string; seed: number }[];
  renderer: {
    calls: number;
    triangles: number;
  };
}

interface Window {
  __THREE_GAME_DIAGNOSTICS__?: ThreeGameDiagnostics;
}
