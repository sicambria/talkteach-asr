import '@testing-library/jest-dom/vitest';
import { beforeEach } from 'vitest';
import {
  advancedMode,
  benchmark,
  currentRun,
  online,
  project,
  sufficiency,
  theme,
} from '../src/lib/store.js';

// jsdom has no <dialog> behaviour or media playback; these stand-ins are enough here.
HTMLDialogElement.prototype.showModal ??= function () {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function () {
  this.open = false;
};

beforeEach(() => {
  localStorage.clear();
  for (const store of [benchmark, currentRun, online, project, sufficiency]) store.set(null);
  advancedMode.set(false);
  theme.set('auto');
});
