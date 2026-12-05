import { h } from './dom';

// Keep the preference when navigating between the preview and the retrospective.
let paused = false;

export function waterMotion(host: HTMLElement) {
  const button = h('button', { class: 'water-toggle', type: 'button' });
  let inView = true;
  function sync() {
    host.classList.toggle('still-water', paused || !inView || document.hidden);
    const label = paused ? '잔물결 재생' : '잔물결 멈춤';
    button.setAttribute('aria-label', label);
    button.title = label;
    button.textContent = paused ? '▶' : 'Ⅱ';
  }
  button.addEventListener('click', () => { paused = !paused; sync(); });
  const observer = new IntersectionObserver(([entry]) => {
    inView = entry!.isIntersecting;
    sync();
  });
  observer.observe(host);
  document.addEventListener('visibilitychange', sync);
  sync();
  return {
    button,
    dispose() {
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
    },
  };
}
