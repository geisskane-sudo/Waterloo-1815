// Battlefield audio. Recorded sounds where we have them (rifle and matchlock shots, volleys, cannon, shell bursts, bugle calls, war cries, ambient
// gunfire, the distant din of battle, close combat, marching feet, a moving crowd, horses walking and
// galloping, a British drum, gun teams, drill orders, music and a British march, in assets/audio), synthesised ones for the rest (shrapnel crack, wind).
// Effects fall off and are muffled with distance from the camera. Music plays from the menu on;
// the ambient gunfire swells with the amount of firing near the camera.
import type { GameEvent } from '../sim/world';

const VOL_KEY = 'waterloo.volume';
const ASSET = 'assets/audio/';
/** the single-file offline build packs the sounds into the page and lists them here as blob URLs */
const assetUrl = (name: string): string => (globalThis as { __KHYBER_AUDIO?: Record<string, string> }).__KHYBER_AUDIO?.[name] ?? ASSET + name;

export interface Volumes { effects: number; music: number; }

/** where the ear is and which way is right on the screen (level, unit length); sounds are placed left or right by it */
export interface Ear { x: number; y: number; z: number; rx: number; rz: number; }
/** the furthest a sound goes to one side: never wholly in one ear, which is tiring on headphones */
const PAN_MAX = 0.8;
/**
 * Left (-) or right (+) of a point on the field: the sine of its angle off the middle of the view, so a sound sits
 * where it is on the screen, and one off the edge or behind the camera still comes from its proper side.
 */
export function panAt(ear: Ear, x: number, z: number, groundY: number): number {
  const dx = x - ear.x, dz = z - ear.z, right = dx * ear.rx + dz * ear.rz;
  // the least distance keeps a sound passing close under the eye from flicking from ear to ear
  return Math.max(-PAN_MAX, Math.min(PAN_MAX, right / Math.max(12, Math.hypot(dx, dz, ear.y - groundY))));
}

export class Sound {
  ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;
  private master: GainNode | null = null;
  private sfx: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private ambGain: GainNode | null = null;
  private cannon: AudioBuffer[] = [];
  private rifle: AudioBuffer[] = [];
  private volley: AudioBuffer[] = [];
  private bugles: AudioBuffer[] = []; private bugleT = -99;
  private jezail: AudioBuffer[] = [];
  private musket: AudioBuffer[] = [];
  /** steel on steel: slices of a long recording of sword fighting, near the camera */
  private swords: AudioBuffer | null = null; private swordT = 0;
  /** British officers' words of command (the full 'ready, present, fire' and the last word alone) */
  private cmdFull: AudioBuffer | null = null; private cmdFire: AudioBuffer | null = null; private cmdT = -99;
  private cheer: AudioBuffer | null = null; private cheerT = -99;
  /** a great roar for Afghan regulars charging */
  private roar: AudioBuffer | null = null;
  private horses: AudioBuffer[] = []; private horseT = 0;
  /** a long ragged volley; a slice of it serves for the less drilled Afghan volleys */
  private ragged: AudioBuffer | null = null;
  private shells: AudioBuffer[] = [];
  /** shouted drill orders: a slice when a seen British company near the camera steps off (owner's recording) */
  private drill: AudioBuffer | null = null; private drillT = -99;
  private moving = new WeakMap<object, boolean>();
  /** the British march, played in battle instead of the main theme when the player is British */
  private marchEl: HTMLAudioElement | null = null;
  private warcry: AudioBuffer | null = null; private warcryT = -99;
  /** recent firing anywhere on the field, for the distant din of battle */
  private din = 0;
  /** looping beds: 0 marching, 1 crowd, 2 horses walking, 3 horses galloping, 4 close combat, 5 distant battle, 6 Afghan chant, 7 Afghan drums, 8 British drum, 9 gun teams */
  private beds: { el: HTMLAudioElement | null; gain: GainNode; pan: StereoPannerNode | null }[] = [];
  private ambPan: StereoPannerNode | null = null;
  /** which side the recent nearby firing was on, weighted by loudness */
  private heatSide = 0;
  private musicEl: HTMLAudioElement | null = null;
  private ambEl: HTMLAudioElement | null = null;
  private budget = 0;
  /** recent firing near the camera, for the ambient gunfire bed */
  private heat = 0; private heatT = 0;
  private inBattle = false;
  muted = false;
  vol: Volumes = { effects: 0.8, music: 0.5 };

  constructor() {
    try { const v = JSON.parse(localStorage.getItem(VOL_KEY) ?? 'null'); if (v && typeof v.effects === 'number' && typeof v.music === 'number') this.vol = v; } catch { /* storage unavailable */ }
  }

  /** create the audio graph; must be called from a user gesture (browsers block audio before one) */
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const c = this.ctx = new AudioContext();
      this.master = c.createGain(); this.master.connect(c.destination);
      this.sfx = c.createGain(); this.sfx.connect(this.master);
      this.musicGain = c.createGain(); this.musicGain.connect(this.master);
      this.ambGain = c.createGain(); this.ambGain.gain.value = 0; this.ambPan = this.place(this.ambGain, 0);
      const len = c.sampleRate * 2;
      this.noise = c.createBuffer(1, len, c.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.applyVolumes();
      this.load('cannon_1.mp3').then(b => { if (b) this.cannon.push(b); });
      for (const f of ['rifle_1.mp3', 'rifle_2.mp3', 'rifle_3.mp3']) this.load(f).then(b => { if (b) this.rifle.push(b); });
      for (const f of ['volley_1.mp3', 'volley_2.mp3', 'volley_3.mp3', 'volley_4.mp3']) this.load(f).then(b => { if (b) this.volley.push(b); });
      this.load('musket_1.mp3').then(b => { if (b) this.musket.push(b); });
      this.load('swords.mp3').then(b => { this.swords = b; });
      this.load('volley_ragged.mp3').then(b => { this.ragged = b; });
      this.load('command_volley.mp3').then(b => { this.cmdFull = b; });
      this.load('command_fire.mp3').then(b => { this.cmdFire = b; });
      this.load('charge_cheer.mp3').then(b => { this.cheer = b; });
      this.load('charge_roar.mp3').then(b => { this.roar = b; });
      for (let i = 1; i <= 5; i++) this.load(`horse_${i}.mp3`).then(b => { if (b) this.horses.push(b); });
      for (const f of ['shell_1.mp3', 'shell_2.mp3']) this.load(f).then(b => { if (b) this.shells.push(b); });
      this.load('drill_orders.mp3').then(b => { this.drill = b; });
      for (const f of ['bugle_1.mp3', 'bugle_2.mp3']) this.load(f).then(b => { if (b) this.bugles.push(b); });
      for (const f of ['march_loop.mp3', 'crowd_loop.mp3', 'horses_loop.mp3', 'gallop_loop.mp3', 'melee_loop.mp3', 'battle_ambience.mp3', 'crowd_loop.mp3', 'drum_loop.mp3', 'british_drum_loop.mp3', 'guncarriage_loop.mp3']) {
        const g = c.createGain(); g.gain.value = 0;
        const pan = this.place(g, 0);
        this.beds.push({ el: this.stream(f, g), gain: g, pan });
      }
      // music and the long ambient loop stream from media elements rather than being decoded whole
      this.musicEl = this.stream('battle_music.mp3', this.musicGain);
      this.ambEl = this.stream('ambient_gunfire.mp3', this.ambGain);
      this.marchEl = this.stream('british_march.mp3', this.musicGain);
    } catch { this.ctx = null; }
  }

  private async load(name: string): Promise<AudioBuffer | null> {
    try { const r = await fetch(assetUrl(name)); return await this.ctx!.decodeAudioData(await r.arrayBuffer()); } catch { return null; }
  }
  private stream(name: string, out: GainNode): HTMLAudioElement | null {
    try {
      const el = new Audio(assetUrl(name)); el.loop = true; el.preload = 'auto';
      this.ctx!.createMediaElementSource(el).connect(out);
      return el;
    } catch { return null; }
  }

  /**
   * Send a sound to the effects, left or right. The panner splits a sound's power between the ears, so one from
   * the middle would drop 3 dB; the make-up gain keeps it as loud as it was before sounds had a side.
   */
  private place(from: AudioNode, pan: number): StereoPannerNode | null {
    const c = this.ctx!;
    if (!c.createStereoPanner) { from.connect(this.sfx!); return null; } // old browsers: from the middle
    const p = c.createStereoPanner(), up = c.createGain();
    p.channelCount = 1; p.channelCountMode = 'explicit'; p.pan.value = pan; up.gain.value = Math.SQRT2;
    from.connect(p); p.connect(up); up.connect(this.sfx!);
    return p;
  }

  /** a bugle call (the battle opening, drilled troops charging); never more than one every 25 s */
  bugle(vol = 0.55, pan = 0) {
    if (!this.ctx || !this.bugles.length || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.bugleT < 25) return;
    this.bugleT = now;
    this.sample(this.bugles[Math.floor(Math.random() * this.bugles.length)], vol, 1, 0, 0, 1, pan);
  }

  /** tribesmen yelling as they rush in: a few seconds from a random point of the recording; at most one every 10 s */
  private warCry(vol: number, att: number, delay: number, pan: number) {
    if (!this.ctx || !this.warcry || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.warcryT < 10) return;
    this.warcryT = now;
    this.slice(this.warcry, vol, att, delay, 5 + Math.random() * 2, 1.5, pan);
  }

  playMusic() { this.start(); this.musicEl?.play().catch(() => { /* not yet allowed */ }); }

  /** the battle has loaded: wind and the gunfire bed start, the music drops back */
  enterBattle(playerSide?: string) {
    this.start();
    if (!this.ctx || this.inBattle) return;
    this.inBattle = true;
    this.wind();
    this.ambEl?.play().catch(() => { /* ignore */ });
    for (const b of this.beds) b.el?.play().catch(() => { /* ignore */ });
    // a British player marches to the band; an Afghan player keeps the main theme
    if (playerSide === 'british' && this.marchEl) { this.musicEl?.pause(); this.marchEl.play().catch(() => { /* ignore */ }); }
    else this.musicEl?.play().catch(() => { /* ignore */ });
    this.applyVolumes();
  }

  setVolume(kind: keyof Volumes, v: number) {
    this.vol[kind] = Math.max(0, Math.min(1, v));
    try { localStorage.setItem(VOL_KEY, JSON.stringify(this.vol)); } catch { /* ignore */ }
    this.applyVolumes();
  }
  toggle() { this.muted = !this.muted; this.applyVolumes(); }
  private applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master!.gain.setTargetAtTime(this.muted ? 0 : 1, t, 0.05);
    this.sfx!.gain.setTargetAtTime(0.55 * this.vol.effects, t, 0.05);
    // music sits under the battle once it starts
    this.musicGain!.gain.setTargetAtTime(this.vol.music * (this.inBattle ? 0.45 : 0.8), t, 0.3);
  }

  private wind() {
    const c = this.ctx!, src = c.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 400;
    const g = c.createGain(); g.gain.value = 0.035;
    src.connect(f); f.connect(g); g.connect(this.sfx!); src.start();
  }

  private burst(vol: number, freq: number, q: number, dur: number, delay = 0, type: BiquadFilterType = 'bandpass', pan = 0) {
    const c = this.ctx!; const t = c.currentTime + delay;
    const src = c.createBufferSource(); src.buffer = this.noise; src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(f); f.connect(g); this.place(g, pan);
    src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.05);
  }
  private thump(vol: number, f0: number, dur: number, delay = 0, pan = 0) {
    const c = this.ctx!; const t = c.currentTime + delay;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * 0.4, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); this.place(g, pan); o.start(t); o.stop(t + dur + 0.05);
  }
  /** a recorded sample, slightly varied in pitch, quieter and duller with distance */
  /** a few seconds from a random point of a long recording, faded in and out */
  private slice(buf: AudioBuffer, vol: number, att: number, delay: number, dur: number, fade: number, pan: number) {
    const c = this.ctx!, t = c.currentTime + delay, off = Math.random() * Math.max(0, buf.duration - dur);
    const src = c.createBufferSource(); src.buffer = buf; src.playbackRate.value = 0.95 + Math.random() * 0.1;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700 + 9000 * att;
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + Math.min(0.25, fade)); g.gain.setValueAtTime(vol, t + dur - fade); g.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(f); f.connect(g); this.place(g, pan); src.start(t, off, dur);
  }

  private sample(buf: AudioBuffer, vol: number, att: number, delay: number, pitchVar = 0.2, rate = 1, pan = 0) {
    const c = this.ctx!; const t = c.currentTime + delay;
    const src = c.createBufferSource(); src.buffer = buf; src.playbackRate.value = rate * (1 - pitchVar / 2 + Math.random() * pitchVar);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700 + 9000 * att;
    const g = c.createGain(); g.gain.value = vol;
    src.connect(f); f.connect(g); this.place(g, pan); src.start(t);
  }

  /**
   * Marching feet, a moving crowd and horses, louder the more men are moving near the camera.
   * Only units the player can see are heard, so sound never gives away a hidden enemy.
   */
  movement(units: readonly { removed: boolean; alive: number; speedNow: number; cx: number; cz: number; isRouting: boolean; inMelee: boolean; side: string; spotted: Record<string, boolean>; def: { category: string; discipline: string } }[], playerSide: string, lx: number, lz: number, camD: number, ear: Ear, groundY: number, battle = true) {
    if (!this.ctx || !this.inBattle || this.beds.length < 10) return;
    const w = [0, 0, 0, 0, 0];
    let chant = 0, drum = 0, bDrum = 0, guns = 0, cav = 0, cavD = 1e9, cavPan = 0, stepOff = 0, stepPan = 0;
    // the side each bed is heard on: the loudness-weighted mean of the units behind it
    const side = new Array<number>(10).fill(0);
    for (const u of units) {
      if (u.removed || u.alive === 0) continue;
      if (u.side !== playerSide && !u.spotted[playerSide]) continue;
      const d = Math.hypot(u.cx - lx, u.cz - lz) + camD * 0.5;
      const att = 1 / (1 + (d / 180) ** 2), pan = panAt(ear, u.cx, u.cz, groundY);
      // feet, horses and a crowd's noise die away quickly with distance (owner: his own army was heard marching
      // from far off); close combat carries a little further
      const near = 1 / (1 + (d / 70) ** 2), clash = 1 / (1 + (d / 110) ** 2);
      // close combat: the clash of steel and shouting where bodies are locked together
      if (u.inMelee) { w[4] += u.alive * clash; side[4] += u.alive * clash * pan; }
      // ghazis chant until they break (owner: only ghazis)
      if (!u.isRouting && !u.inMelee && (u.def as { fervour?: number }).fervour) { chant += u.alive * att; side[6] += u.alive * att * pan; }
      if (u.def.category === 'cavalry' && !u.isRouting) { cav += u.alive * near; if (d < cavD) { cavD = d; cavPan = pan; } }
      // Afghan drums carry: they beat while the infantry is on the move
      // (the player's own drums are heard from nearer: they are behind him, not across the valley)
      if (u.side === 'french' && !u.isRouting && u.def.category === 'infantry' && u.speedNow >= 0.3) { const k = u.alive / (1 + (d / (u.side === playerSide ? 160 : 350)) ** 2); drum += k; side[7] += k * pan; }
      const moving = u.speedNow >= 0.3 && !u.isRouting, was = this.moving.get(u) ?? moving;
      this.moving.set(u, moving);
      const drilled = u.side === 'british' && u.def.category === 'infantry' && u.def.discipline !== 'irregular';
      // the British drum beats the step for drilled infantry on the march, heard less far than the Afghan drums
      if (drilled && moving) { const k = u.alive / (1 + (d / (u.side === playerSide ? 140 : 220)) ** 2); bDrum += k; side[8] += k * pan; }
      // a company stepping off near the camera: the sergeants' orders
      if (battle && drilled && moving && !was && att > 0.5 && att > stepOff) { stepOff = att; stepPan = pan; }
      // horse-drawn guns on the move: wheels, chains and the team
      if (moving && (u.def as { draught?: string }).draught === 'horse') { guns += 6 * near; side[9] += 6 * near * pan; }
      if (u.speedNow < 0.3) continue;
      const horse = u.def.category === 'cavalry' || u.def.category === 'artillery';
      const k = horse ? (u.speedNow > 3.5 ? 3 : 2) : u.def.discipline === 'irregular' || u.isRouting ? 1 : 0;
      const step = u.alive * near * Math.min(1.5, u.speedNow / (horse && k === 3 ? 5 : 1.5));
      w[k] += step; side[k] += step * pan;
    }
    const now = this.ctx.currentTime;
    // (the distant din, bed 5, is all round and stays in the middle)
    [w[0], w[1], w[2], w[3], w[4], 0, chant, drum, bDrum, guns].forEach((x, i) => { if (x > 0) this.beds[i].pan?.pan.setTargetAtTime(side[i] / x, now, 0.3); });
    // per-loop levels: the gallop recording is much louder than the others
    const scale = [1, 1, 3, 0.65, 1]; // horses walking recorded quietly, galloping loudly; both raised (owner)
    w.forEach((x, i) => this.beds[i].gain.gain.setTargetAtTime(Math.min(0.6, x / 120) * scale[i], now, i === 4 ? 0.3 : 0.6));
    // the distant din of battle follows the firing anywhere on the field
    this.beds[5].gain.gain.setTargetAtTime(Math.min(0.9, this.din / 40), now, 1.5);
    this.beds[6].gain.gain.setTargetAtTime(Math.min(0.5, chant / 150), now, 0.8);
    this.beds[7].gain.gain.setTargetAtTime(Math.min(0.35, drum / 400), now, 1.5);
    // the new recordings stay silent while the armies deploy (owner: shouting heard over the band in deployment)
    this.beds[8].gain.gain.setTargetAtTime(battle ? Math.min(0.3, bDrum / 300) : 0, now, 1.5);
    this.beds[9].gain.gain.setTargetAtTime(battle ? Math.min(0.4, guns / 8) : 0, now, 0.8);
    if (this.drill && stepOff && now - this.drillT > 60 && !this.muted) { this.drillT = now; this.slice(this.drill, 0.3 * stepOff, stepOff, 0.2, 3.5 + Math.random() * 2, 0.4, stepPan); }
    // swords clashing over the close-combat din, in short bursts while visible men fight near the camera
    if (this.swords && w[4] > 12 && now > this.swordT && !this.muted) {
      this.swordT = now + 1 + Math.random() * 2;
      this.slice(this.swords, Math.min(0.3, w[4] / 260), 1, 0, 1.5 + Math.random() * 1.5, 0.3, side[4] / w[4]); // quieter (owner)
    }
    // now and then a horse snorts or whinnies near visible cavalry
    if (this.horses.length && cav > 8 && now > this.horseT && !this.muted) {
      this.horseT = now + 3 + Math.random() * 6;
      const att = 1 / (1 + (cavD / 120) ** 2);
      if (att > 0.08) this.sample(this.horses[Math.floor(Math.random() * this.horses.length)], 0.6 * att, att, Math.min(1, cavD / 340), 0.15, 1, cavPan);
    }
  }

  /** process events; listener at (lx,lz) with camera distance camD */
  handle(events: GameEvent[], lx: number, lz: number, camD: number, ear: Ear, groundY: number, playerSide?: string) {
    if (!this.ctx || this.muted) return;
    this.budget = Math.min(this.budget + 1, 14);
    let vSide: string | undefined, shots = 0, volleyN = 0, vd = 0, vPan = 0, sd = 0, heat = 0, heatSide = 0, din = 0;
    const shotEvents: GameEvent[] = [];
    for (const e of events) {
      const d = Math.hypot(e.x - lx, e.z - lz) + camD * 0.5;
      const att = 1 / (1 + (d / 220) ** 2);
      const delay = Math.min(1.5, d / 340), pan = panAt(ear, e.x, e.z, groundY), heat0 = heat;
      din += e.type === 'shot' ? 1 : e.type === 'volley' ? (e.n ?? 1) * 0.3 : e.type === 'cannon' || e.type === 'burst' ? 3 : 0;
      switch (e.type) {
        case 'shot': shots++; shotEvents.push(e); sd += d; heat += att; break;
        case 'volley': volleyN += e.n ?? 1; vd = d; vPan = pan; vSide = e.side; heat += att * (e.n ?? 1) * 0.3; break;
        case 'cannon':
          heat += att * 4;
          if (this.cannon.length) this.sample(this.cannon[Math.floor(Math.random() * this.cannon.length)], 1.1 * att, att, delay, 0.2, 1, pan);
          else { this.burst(0.9 * att, 180, 0.6, 1.6, delay, 'lowpass', pan); this.thump(0.8 * att, 70, 0.9, delay, pan); }
          break;
        case 'burst':
          heat += att * 3;
          if (this.shells.length) {
            // the recorded explosion; shrapnel bursts in the air, so it is lighter and sharper
            const sh = e.shell === 'shrapnel';
            this.sample(this.shells[Math.floor(Math.random() * this.shells.length)], (sh ? 0.55 : 0.95) * att, att, delay, 0.15, sh ? 1.25 : 1, pan);
            if (sh) this.burst(0.3 * att, 1400, 0.8, 0.3, delay, 'bandpass', pan);
          } else { this.burst((e.shell === 'shrapnel' ? 0.5 : 0.8) * att, e.shell === 'shrapnel' ? 900 : 260, 0.7, 1.1, delay, 'lowpass', pan); if (e.shell !== 'shrapnel') this.thump(0.5 * att, 55, 0.6, delay, pan); }
          break;
        case 'command': {
          // an officer's word of command before a British volley, heard only near the camera
          const now = this.ctx.currentTime, buf = e.n === 0 ? this.cmdFull : this.cmdFire;
          if (buf && e.seen && att > 0.3 && now - this.cmdT > 4) { this.cmdT = now + (e.n === 0 ? 5 : 0); this.sample(buf, 0.75 * att, att, delay, 0.06, 1, pan); }
          break;
        }
        case 'impact': this.burst(0.25 * att, 300, 1, 0.4, delay, 'bandpass', pan); break; // round shot striking the ground
        case 'collapse':
          // masonry coming down: a long low rumble of falling brick under the shell's own report
          this.burst(0.7 * att, 160, 1.4, 2.6, delay + 0.15, 'lowpass', pan); this.thump(0.7 * att, 45, 1.2, delay + 0.1, pan);
          break;
        case 'charge':
          if (e.big) this.burst(0.25 * att, 500, 0.5, 1.4, delay, 'bandpass', pan);
          else if (e.n === 1 && e.seen) {
            // drilled troops charge with a cheer (and the player's to the bugle)
            if (playerSide && e.side === playerSide) this.bugle(0.35 + 0.3 * att, pan);
            const now = this.ctx.currentTime;
            const shout = e.side === 'french' && this.roar ? this.roar : this.cheer;
            if (shout && now - this.cheerT > 10) { this.cheerT = now; this.sample(shout, (shout === this.roar ? 0.5 : 0.7) * Math.max(0.3, att), att, delay + 0.4, 0.08, 1, pan); }
          }
          else if (false) this.warCry(0.7 * Math.max(0.35, att), att, delay, pan); // tribesmen and ghazis yell as they rush in
          break;
        case 'melee':
          heat += att; if (this.beds.length < 8) { this.burst(0.18 * att, 2500, 3, 0.5, delay, 'bandpass', pan); this.burst(0.12 * att, 1800, 4, 0.4, delay + 0.2, 'bandpass', pan); } break;
      }
      heatSide += (heat - heat0) * pan;
    }
    // ambient gunfire: follows a decaying measure of nearby firing (a few seconds' memory)
    const now = this.ctx.currentTime, dt = Math.min(0.5, Math.max(0, now - this.heatT)); this.heatT = now;
    this.heat = this.heat * Math.exp(-dt / 4) + heat; this.heatSide = this.heatSide * Math.exp(-dt / 4) + heatSide;
    this.din = this.din * Math.exp(-dt / 8) + din;
    if (this.ambGain && this.inBattle) this.ambGain.gain.setTargetAtTime(Math.min(0.75, this.heat / 25), now, 0.8);
    if (this.heat > 0.01) this.ambPan?.pan.setTargetAtTime(this.heatSide / this.heat, now, 0.8);
    if (volleyN && this.budget > 2) {
      this.budget -= 3;
      const att = 1 / (1 + (vd / 220) ** 2), delay = Math.min(1.5, vd / 340);
      const k = Math.min(1, volleyN / 60);
      if (this.volley.length) {
        // a recorded volley (one of several), doubled a beat apart for a big one
        const pick = () => this.volley[Math.floor(Math.random() * this.volley.length)];
        if (vSide === 'french' && this.ragged) {
          // Afghan regulars' volleys were raggeder than British ones: a few seconds of the rolling recording
          this.slice(this.ragged, 0.8 * att * (0.5 + k), att, delay, 2.2 + Math.random(), 0.3, vPan);
        } else {
          this.sample(pick(), 0.75 * att * (0.5 + k), att, delay, 0.12, 1, vPan);
          if (volleyN > 40) this.sample(pick(), 0.45 * att, att, delay + 0.05 + Math.random() * 0.06, 0.12, 1, vPan);
        }
      } else if (this.rifle.length) {
        // a ragged crash of many rifles within a fraction of a second, over a low rumble
        for (let i = 0; i < 6; i++) this.sample(this.rifle[i % this.rifle.length], 0.32 * att * (0.5 + k), att, delay + Math.random() * 0.09, 0.2, 1, vPan);
      } else for (let i = 0; i < 5; i++) this.burst(0.45 * att * (0.5 + k), 1300 + Math.random() * 600, 0.8, 0.5 + Math.random() * 0.3, delay + i * 0.025, 'bandpass', vPan);
      this.burst(0.35 * att * (0.5 + k), 220, 0.5, 1.0, delay, 'lowpass', vPan);
    }
    if (shots && this.budget > 0) {
      const n = Math.min(3, shots);
      const avg = sd / shots, att = 1 / (1 + (avg / 220) ** 2);
      for (let i = 0; i < n; i++) {
        this.budget--;
        const delay = Math.min(1.5, avg / 340) + Math.random() * 0.08;
        // jezails and matchlocks each have their own report (owner: the second, louder jezail recording)
        // and each comes from the side of a man who fired
        const e = shotEvents[Math.floor(Math.random() * shots)], pan = panAt(ear, e.x, e.z, groundY);
        if (this.jezail.length && e.old && e.shell === 'jezail') this.sample(this.jezail[0], 0.28 * att, att, delay, 0.2, 1, pan);
        else if (this.musket.length && e.old && e.shell !== 'jezail') this.sample(this.musket[0], 0.4 * att, att, delay, 0.25, 1, pan);
        else if (this.rifle.length) this.sample(this.rifle[Math.floor(Math.random() * this.rifle.length)], 0.38 * att, att, delay, 0.2, 1, pan);
        else this.burst(0.3 * att, 1500 + Math.random() * 900, 1.1, 0.25 + Math.random() * 0.15, delay, 'bandpass', pan);
      }
    }
  }
}
