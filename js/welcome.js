// First-launch welcome: a "Hey Lewis!" screen, then a short guided tour that spotlights the real buttons one at a
// time with a speech bubble. Shown once (pref `welcomed`), after the start sequence; replay from the menu.

const STEPS = [
  { sel: '.bankpanel', title: 'These are your pads', text: 'Tap any pad to hear it. Drums, bass, keys, FX: each tab has loads of sound types to try.' },
  { sel: '#takeBtn', title: 'Start your loop', text: 'Tap Record Loop, then play a beat on the pads. Your first tap is beat 1.' },
  { sel: '#takeBtn', title: 'Close it on the 1', text: 'Count 1-2-3-4, 1-2-3-4, then tap Close Loop on the next 1. That sets your loop and its speed.' },
  { sel: '#banks', title: 'Stack it up', text: 'Pick another sound, tap Add Layer and play along. Do it again and again to build your beat.' },
  { sel: '[data-bank=dj]', title: 'Be the DJ', text: 'The DJ tab has filters, echoes and scratches. Hold a slider while your loop plays.' },
  { sel: '#menuBtn', title: 'Show it off', text: 'When it sounds good, open the menu and tap Save my beat to send it to your mates.' },
];

export function createWelcome({ $, store, sound, avatar }) {
  let root = null, step = -1, onDone = null;
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  const finish = (how) => {
    store.setPref('welcomed', true);
    if (!root) return;
    const r = root; root = null; step = -1;
    sound(how === 'done' ? 'zoomIn' : 'zoomOut', 0.45);
    r.classList.add('out');
    setTimeout(() => r.remove(), reduce() ? 150 : 320);
    removeEventListener('resize', place);
    if (onDone) onDone();
  };

  function place() {
    if (!root || step < 0) return;
    const s = STEPS[step], el = document.querySelector(s.sel);
    const hole = root.querySelector('.coach-hole'), bub = root.querySelector('.coach-bub');
    if (!el) { next(); return; }
    const r = el.getBoundingClientRect(), pad = 6;
    Object.assign(hole.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
    // bubble above the target if it's in the lower half, otherwise below; kept on screen
    const below = r.top + r.height / 2 < innerHeight / 2;
    bub.classList.toggle('up', !below);
    bub.style.top = below ? (r.bottom + pad + 16) + 'px' : '';
    bub.style.bottom = below ? '' : (innerHeight - r.top + pad + 16) + 'px';
    const arrowX = Math.min(Math.max(r.left + r.width / 2, 34), innerWidth - 34);
    bub.style.setProperty('--ax', arrowX - 12 + 'px');
  }

  function show(i) {
    step = i;
    const s = STEPS[i];
    const bub = root.querySelector('.coach-bub');
    bub.querySelector('.cstep').textContent = `${i + 1} of ${STEPS.length}`;
    bub.querySelector('h3').textContent = s.title;
    bub.querySelector('p').textContent = s.text;
    bub.querySelector('.cnext').textContent = i === STEPS.length - 1 ? "Let's go!" : 'Next';
    bub.querySelectorAll('.cdots i').forEach((d, k) => d.classList.toggle('on', k === i));
    root.classList.add('touring');
    place();
    if (!reduce()) bub.animate([{ opacity: 0, transform: 'translateY(8px) scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,1.2,.4,1)' });
    sound('blip' + Math.min(i, 4), 0.35);
  }
  const next = () => { if (step + 1 < STEPS.length) show(step + 1); else finish('done'); };

  function open(done) {
    if (root) return;
    onDone = done || null;
    // the tour points at the pads, so make sure a sound tab is showing
    if (document.querySelector('#dj:not([hidden])')) document.querySelector('[data-bank=drums]')?.click();
    root = document.createElement('div');
    root.className = 'welcome';
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Welcome to LewLoops');
    root.innerHTML = `
      <div class="wcard">
        <div class="wpic"><span class="wring"></span><span class="wring r2"></span><img src="${avatar}" alt=""></div>
        <div class="weq">${'<i></i>'.repeat(7)}</div>
        <h2>Hey Lewis!</h2>
        <p>Welcome to <b>LewLoops</b>, your own beat machine. Want a quick tour of how to make your first loop?</p>
        <button class="btn pri wgo" type="button">Show me</button>
        <button class="wskip" type="button">I'll figure it out</button>
      </div>
      <div class="coach-hole"></div>
      <div class="coach-bub">
        <div class="ctop"><span class="cstep"></span><button class="cskip" type="button">Skip</button></div>
        <h3></h3><p></p>
        <div class="cfoot"><span class="cdots">${'<i></i>'.repeat(STEPS.length)}</span><button class="btn pri cnext" type="button">Next</button></div>
      </div>`;
    document.body.append(root);
    root.querySelector('.wgo').onclick = () => { root.querySelector('.wcard').classList.add('gone'); setTimeout(() => root && show(0), reduce() ? 0 : 220); };
    root.querySelector('.wskip').onclick = () => finish('skip');
    root.querySelector('.cskip').onclick = () => finish('skip');
    root.querySelector('.cnext').onclick = next;
    addEventListener('resize', place);
    sound('zoomIn', 0.45);
  }

  return {
    open,
    maybeOpen() { if (!store.getPref('welcomed', false)) open(); },
    get open_() { return !!root; },
  };
}
