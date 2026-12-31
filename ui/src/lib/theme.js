// Applies the chosen theme to <html data-theme>, following the system while on 'auto'.
import { theme } from './store.js';

export function startTheme(root = document.documentElement) {
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)');
  let choice = 'auto';
  const apply = () => {
    root.dataset.theme = choice === 'auto' ? (dark?.matches ? 'dark' : 'light') : choice;
  };
  const unsubscribe = theme.subscribe((value) => {
    choice = value;
    apply();
  });
  dark?.addEventListener?.('change', apply);
  return () => {
    unsubscribe();
    dark?.removeEventListener?.('change', apply);
  };
}
