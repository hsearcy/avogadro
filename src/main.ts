import './styles.css';
import { MathWorld } from './game/MathWorld';

const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas');
if (!canvas) throw new Error('Missing #game-canvas element.');

const world = new MathWorld(canvas);
void world.start();

if (import.meta.hot) {
  import.meta.hot.dispose(() => world.dispose());
}
