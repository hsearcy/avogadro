import './styles.css';
import { World } from './game/World';
import { BODY_PLANS, type BodyPlan } from './characters/genome';

const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas');
if (!canvas) throw new Error('Missing #game-canvas element.');

const world = new World(canvas);

const seedLine = document.querySelector<HTMLDivElement>('#seed-line');
world.onRosterChange = (chars) => {
  if (!seedLine) return;
  const last = chars[chars.length - 1];
  seedLine.textContent = last
    ? `${chars.length} creature${chars.length === 1 ? '' : 's'} · last seed ${last.genome.seed.toString(16)}`
    : 'empty meadow';
};

document.querySelector('#spawn-random')?.addEventListener('click', () => world.spawn());
document.querySelector('#clear-all')?.addEventListener('click', () => world.clear());
for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-plan]')) {
  btn.addEventListener('click', () => world.spawn(btn.dataset.plan as BodyPlan));
}

// A welcoming crowd: one of each body plan, plus a bonus random friend.
for (const plan of BODY_PLANS) world.spawn(plan);
world.spawn();

world.start();

if (import.meta.hot) {
  import.meta.hot.dispose(() => world.dispose());
}
