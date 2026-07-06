/// <reference types="vite/client" />

interface ThreeGameDiagnostics {
  frame: number;
  characterCount: number;
  battleActive?: boolean;
  battlePhase?: string | null;
  battleAnswer?: number | null;
  collectionCount?: number;
  characters?: { plan: string; seed: number }[];
  renderer: {
    calls: number;
    triangles: number;
  };
  walkToNearestWild?(): boolean;
}

interface Window {
  __THREE_GAME_DIAGNOSTICS__?: ThreeGameDiagnostics;
}
