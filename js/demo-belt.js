// „Ohne Gurt ausprobieren": der simulierte Gurt in Echtzeit, an derselben Stelle wie die echte H10.
import { parseAccFrame } from './pmd.js';
import { SimulatedBelt, follower } from './simulator.js';

export class DemoBelt {
  constructor(getSession, { onFrame, onState }) {
    this.astray = false;
    const offset = () => (this.astray ? 3 : 0.3 + 0.3 * (Math.random() - 0.5));
    const belt = new SimulatedBelt(follower(getSession, { offset }), {
      start: performance.now() / 1000, seed: Date.now(),
    });
    onState('connecting', null);
    this.timer = setInterval(() => {
      const now = performance.now() / 1000;
      while (belt.t < now) {
        const packet = belt.nextPacket();
        onState('streaming', null);
        onFrame(parseAccFrame(packet), Math.max(belt.t, now));
      }
    }, 60);
  }

  stop() { clearInterval(this.timer); }
}
