// Bootstrap and main loop. The simulation advances in fixed 1/30 s steps (accumulator),
// independent of frame rate; rendering interpolates between the last two steps. No pause.
import { canOccupy, occupyPreview } from './sim/occupy';
import { realism, bindRealism } from './ui/realism';
import { Tips, setTipsEnabled } from './ui/tips';
import { display, saveDisplay, applyDisplay } from './ui/display';
import { installCursors } from './ui/cursors';
import { ICONS } from './ui/icons';
import { World, SIM_DT } from './sim/world';
import { Renderer } from './render/renderer';
import { RTSCamera } from './render/camera';
import { Input } from './ui/input';
import { HUD } from './ui/hud';
import { Minimap } from './ui/minimap';
import { Menu, savedQuality } from './ui/menu';
import { Sound } from './audio/sound';
import { FIREARMS, ARTILLERY } from './data/weapons';
import type { ScenarioDef } from './scenario/types';

// no browser menu anywhere in the game (owner, 2026-12-08: right-click on banners, cards, panels and menus brought
// it up); text boxes keep theirs
const noMenu = (e: Event) => { const t = e.target as HTMLElement; if (!t.closest?.('input, textarea')) e.preventDefault(); };
document.addEventListener('contextmenu', noMenu);
window.addEventListener('contextmenu', noMenu, { capture: true });
installCursors();

const $ = (id: string) => document.getElementById(id)!;

// one sound system for the whole page: music starts with the first click in the menu (browsers block
// audio until the player interacts) and carries on, quieter, into the battle
const sound = new Sound();
window.addEventListener('pointerdown', () => sound.playMusic(), { once: true });
// the full screen buttons (menu and map buttons); Esc or F11 also leaves. A page shown inside a frame may not be allowed to
const toggleFull = () => {
  if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
  const no = () => document.querySelectorAll<HTMLElement>('.full-btn').forEach(b => {
    b.title = 'The browser does not allow full screen here: press F11';
    if (b.dataset.said) return;
    b.dataset.said = '1'; const was = b.innerHTML; b.textContent = 'F11'; setTimeout(() => { delete b.dataset.said; b.innerHTML = was; }, 3000);
  });
  if (!document.fullscreenEnabled) { no(); return; }
  document.documentElement.requestFullscreen().catch(no);
};
document.querySelectorAll<HTMLElement>('.full-btn').forEach(b => { b.onclick = toggleFull; });
document.addEventListener('fullscreenchange', () => {
  const on = !!document.fullscreenElement;
  $('full-btn').innerHTML = ICONS[on ? 'unfull' : 'full'];
  document.querySelectorAll<HTMLElement>('.full-btn').forEach(b => { b.title = on ? 'Leave full screen (Esc)' : 'Full screen'; });
});
// phones: the first touch takes the page full screen and holds it in landscape (where the browser allows)
if (document.documentElement.classList.contains('phone')) {
  window.addEventListener('pointerdown', () => {
    const de = document.documentElement as HTMLElement & { requestFullscreen?: () => Promise<void> };
    de.requestFullscreen?.().then(() => (window.screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })?.lock?.('landscape')).catch(() => {});
  }, { once: true });
}
(window as any).__sound = sound;
for (const [id, kind] of [['vol-music', 'music'], ['vol-fx', 'effects']] as const) {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (!el) continue;
  el.value = String(Math.round(sound.vol[kind] * 100));
  el.addEventListener('input', () => { sound.start(); sound.setVolume(kind, Number(el.value) / 100); });
}

function showError(err: unknown) {
  console.error(err);
  $('loading').classList.add('hidden');
  $('error').classList.remove('hidden');
  $('error').textContent = 'Failed to start: ' + (err instanceof Error ? err.message : String(err));
}

let booted = false;
function start(sc: ScenarioDef) {
  if (booted) return; // one battle per page; "Quit to menu" reloads
  booted = true;
  for (const id of ['brief', 'start', 'settings']) $(id).classList.add('hidden');
  $('loading').classList.remove('hidden');
  setTimeout(() => { try { boot(sc); } catch (err) { showError(err); } }, 30);
}

function boot(sc: ScenarioDef) {
  const world = new World(sc);
  world.realism = realism();
  const canvas = $('gl') as HTMLCanvasElement;
  const renderer = new Renderer(canvas, world);
  renderer.setQuality(savedQuality());
  const cam = new RTSCamera(world.terrain);
  // open over the player's own units, looking toward the enemy, raised until the view clears the hills
  const mine = world.units.filter(u => u.side === world.playerSide);
  const foes = world.units.filter(u => u.side !== world.playerSide);
  const cxm = mine.reduce((a, u) => a + u.cx, 0) / mine.length, czm = mine.reduce((a, u) => a + u.cz, 0) / mine.length;
  const cxe = foes.reduce((a, u) => a + u.cx, 0) / foes.length, cze = foes.reduce((a, u) => a + u.cz, 0) / foes.length;
  const yawToEnemy = Math.atan2(cxe - cxm, cze - czm);
  cam.setTarget(cxm, czm, true);
  cam.gyaw = cam.yaw = yawToEnemy + Math.PI; // eye behind our lines
  cam.gdist = cam.dist = 420;
  let pitch = cam.autoPitch(420);
  const t = world.terrain, ty = t.heightAt(cxm, czm);
  for (; pitch < 1.35; pitch += 0.05) {
    const ex = cxm + Math.sin(cam.yaw) * Math.cos(pitch) * 420, ez = czm + Math.cos(cam.yaw) * Math.cos(pitch) * 420, ey = ty + Math.sin(pitch) * 420;
    if (t.heightAt(ex, ez) + 5 < ey && t.los(ex, ey, ez, cxm, ty + 2, czm) > 0.5) break;
  }
  cam.gpitch = cam.pitch = pitch; cam.manualPitch = true;
  const input = new Input(canvas, world, cam);
  const hud = new HUD(world, cam, input, () => { world.beginBattle(); input.onChange(); sound.bugle(0.6); });
  const minimap = new Minimap($('minimap') as HTMLCanvasElement, world, cam, input);
  sound.enterBattle(world.playerSide);
  input.onHelp = () => $('help').classList.toggle('hidden');
  $('help-btn').onclick = () => $('help').classList.toggle('hidden');
  $('help').onclick = () => $('help').classList.add('hidden');
  // utility strip and touch bar: icons from the registry (data-ic)
  document.querySelectorAll<HTMLElement>('[data-ic]').forEach(b => { b.innerHTML = ICONS[b.dataset.ic!] ?? ''; });
  const soundIcon = () => { $('sound-btn').innerHTML = sound.muted ? ICONS.muted : ICONS.sound; $('sound-btn').classList.toggle('off', sound.muted); };
  soundIcon();
  $('sound-btn').onclick = () => { sound.toggle(); soundIcon(); };
  $('speed-btn').onclick = () => { speed = speed >= 3 ? 1 : speed + 1; $('speed-btn').textContent = `${speed}×`; };
  const quit = $('quit-btn');
  quit.onclick = () => {
    if (quit.dataset.armed) {
      if (location.search) location.search = ''; else location.reload();
      return;
    }
    quit.dataset.armed = '1'; quit.textContent = 'Quit?'; quit.classList.add('warn');
    setTimeout(() => { delete quit.dataset.armed; quit.innerHTML = ICONS.quit; quit.classList.remove('warn'); }, 3000);
  };
  // the minimap can be folded away (hidden by default on touch screens, where room is short)
  const mapOn = (on: boolean) => { $('mapwrap').classList.toggle('mapoff', !on); $('map-btn').classList.toggle('on', on); try { localStorage.setItem('waterloo.minimap', on ? '1' : '0'); } catch { /* ignore */ } };
  { let saved: string | null = null; try { saved = localStorage.getItem('waterloo.minimap'); } catch { /* ignore */ }
    mapOn(saved ? saved === '1' : !document.documentElement.classList.contains('touch')); }
  $('map-btn').onclick = () => mapOn($('mapwrap').classList.contains('mapoff'));
  const linesOn = (on: boolean) => { hud.fireLines = display.fireLines = on; $('lines-btn').classList.toggle('on', on); };
  linesOn(display.fireLines);
  $('lines-btn').onclick = () => { linesOn(!hud.fireLines); saveDisplay(); };
  $('loading').classList.add('hidden');
  $('ui').classList.remove('hidden');
  input.onChange();

  const tips = new Tips();
  // the Display menu (◫): what the battle screen shows
  applyDisplay();
  const dp = $('display');
  const fillDisplay = () => dp.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-d]').forEach(el => {
    const k = el.dataset.d!;
    const v = k === 'minimap' ? !$('mapwrap').classList.contains('mapoff') : k === 'tips' ? tips.enabled : (display as any)[k];
    if (el instanceof HTMLInputElement) el.checked = !!v; else el.value = String(v);
  });
  $('disp-btn').onclick = () => { fillDisplay(); dp.classList.toggle('hidden'); $('disp-btn').classList.toggle('on', !dp.classList.contains('hidden')); };
  dp.addEventListener('change', e => {
    const el = e.target as HTMLInputElement | HTMLSelectElement, k = el.dataset.d; if (!k) return;
    const v = el instanceof HTMLInputElement ? el.checked : el.value;
    if (k === 'minimap') mapOn(!!v);
    else if (k === 'tips') { tips.enabled = !!v; setTipsEnabled(!!v); }
    else if (k === 'fireLines') linesOn(!!v);
    else (display as any)[k] = v;
    saveDisplay();
  });
  dp.addEventListener('mousedown', e => e.stopPropagation());
  let speed = 1, slowT = 0, slowWarned = false;
  let acc = 0, last = performance.now(), frames = 0, fpsT = 0, fps = 0, mmT = 0;
  let simMs = 0, renderMs = 0;
  let mx = 0, my = 0;
  canvas.addEventListener('mousemove', e => { mx = e.offsetX; my = e.offsetY; });

  const frame = (now: number) => {
    // (the first frame's stamp can be earlier than `last` after a slow load: a negative step would fling the camera off)
    const dt = Math.max(0, Math.min(0.25, (now - last) / 1000));
    last = now;
    acc += dt * speed;
    const t0 = performance.now();
    let steps = 0;
    while (acc >= SIM_DT && steps < 10) { world.step(); acc -= SIM_DT; steps++; }
    if (steps === 10) acc = 0;
    const t1 = performance.now();
    input.update(dt);
    cam.update(dt, canvas.clientWidth, canvas.clientHeight);
    for (const e of world.events) renderer.effects.handle(e);
    // sounds are placed left or right as the view faces (the first row of the view matrix is the screen's right)
    const ear = { x: cam.ex, y: cam.ey, z: cam.ez, rx: cam.view[0], rz: cam.view[8] };
    sound.handle(world.events, cam.tx, cam.tz, cam.dist, ear, cam.ty, world.playerSide);
    sound.movement(world.units, world.playerSide, cam.tx, cam.tz, cam.dist, ear, cam.ty, world.phase === 'battle');
    world.events.length = 0;
    // occupy preview (pointer on the Occupy button): where each selected company's men would stand
    const spots = hud.overCmd === 'occupy' ? input.mine.filter(u => canOccupy(u)).slice(0, 6).flatMap(u => occupyPreview(world, u)) : input.hoverSpots ?? undefined;
    renderer.render(cam, acc / SIM_DT, { selected: input.selected, hovered: input.hovered, targeted: null, preview: input.preview, previewValid: input.previewValid, fireLines: hud.fireLines, sight: display.sight ? input.sightPoint() : null, spots, aimSpot: input.aimSpot(), pings: input.pings,
      ranges: display.ranges && input.selected.size > 0 && (hud.overBar || input.bombardMode || (!!input.hovered && input.hovered.side !== world.playerSide) || (!!hud.hoverUnit && hud.hoverUnit.side !== world.playerSide)) }, dt);
    hud.update(dt, mx, my);
    tips.update(world, input, dt);
    mmT += dt; if (mmT > 0.1) { mmT = 0; minimap.draw(); }
    const t2 = performance.now();
    simMs = simMs * 0.95 + (t1 - t0) * 0.05; renderMs = renderMs * 0.95 + (t2 - t1) * 0.05;
    frames++; fpsT += dt;
    if (fpsT > 0.5) {
      fps = frames / fpsT; frames = 0; fpsT = 0; renderer.adapt(fps);
      // a one-off hint if the machine is struggling
      slowT = fps < 24 ? slowT + 0.5 : 0;
      if (slowT >= 6 && !slowWarned && renderer.quality !== 'low') { slowWarned = true; hud.flash('Running slowly: try a lower Graphics setting in the main menu (☰ to quit)'); }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  (window as any).__game = { world, cam, input, renderer, hud, get fps() { return fps; }, get simMs() { return simMs; }, get renderMs() { return renderMs; } };
}

const menu = new Menu(start);
bindRealism(() => {});

$('notes-body').innerHTML = [...Object.values(FIREARMS), ...Object.values(ARTILLERY)].map(w =>
  `<h4>${w.name}</h4><ul>${w.notes.map(n => `<li><span class="ev ${n.evidence}">${n.evidence}</span> ${n.text}</li>`).join('')}</ul>`).join('');
window.addEventListener('error', e => console.error('Uncaught', e.message));
(window as any).__start = start;
