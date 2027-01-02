/* The number of your first day in the Daybook: the theme draws it (its slot `day`), and its words are what they were. docs/THEMES.md says what it is given. */
import { state } from '../state.js';
import { coming, currentTheme, slot } from '../themes.js';

/** num: the number as text, in a <b>, --tall high. */
export function drawNumber(num, now, u) {
  const b = num.querySelector('b'), tall = parseFloat(getComputedStyle(num).getPropertyValue('--tall')) * u, key = [state.theme, state.light, tall].join(' ');
  if (num._key === key || !tall) return;
  const wait = coming('day');
  if (wait) {
    const theme = state.theme;
    wait.then(() => { if (num.isConnected && state.theme === theme) drawNumber(num, now, u); }, () => {});
    return;
  }
  num._key = key; num.querySelectorAll(':scope > :not(b)').forEach(x => x.remove()); num.style.width = num.style.height = '';
  num.classList.toggle('is-drawn', !!currentTheme().slots?.day && slot('day', num, { number: num.textContent, weekday: now.getDay(), month: now.getMonth(), seed: now.getDate() * 7 + now.getMonth(), tall, unit: u }, el => el.replaceChildren(b)));
}
