// Player workstream: character controller, cameras, vehicle hookup, HUD, menus and the gig loop.
import * as THREE from 'three/webgpu';
import { PlayerController } from './controller.js';
import { createAvatar } from './avatar.js';
import { createZones } from './zones.js';
import { Gigs } from './gigs.js';
import { Settings } from './settings.js';
import { updateCoopCamera, resetCoopCamera } from './coopCamera.js';
import { defaultInput } from '../../engine/net.js';

const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

function hasCoopSignal(inp) {
  return (
    Math.abs(inp.moveX) > 0.03 || Math.abs(inp.moveY) > 0.03 ||
    Math.abs(inp.steer) > 0.03 || Math.abs(inp.throttle) > 0.03 ||
    inp.brake > 0.03 || inp.drift || inp.boost || inp.sprint ||
    inp.crouch || inp.jump || inp.interact || inp.reset || inp.warp || inp.horn
  );
}

function addSafetyGround(ctx) {
  const { RAPIER, world } = ctx.physics;
  // Large safety floor whose top is at y = 0 (street level). Other systems add the real geometry colliders.
  // Tiled (300 m tiles): a single multi-km cuboid breaks Rapier's character-controller shape casts (precision loss → sinking).
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const T = 150;
  for (let x = -750 + T; x < 750; x += 2 * T) {
    for (let z = -1050 + T; z < 450; z += 2 * T) {
      world.createCollider(RAPIER.ColliderDesc.cuboid(T, 0.5, T).setTranslation(x, -0.5, z).setFriction(0.9), body);
    }
  }
}

function carPosition(car) {
  if (!car) return null;
  return car.position?.isVector3 ? car.position : car.object?.position || car.mesh?.position || car.group?.position || null;
}
function carObject(car) { return car?.object || car?.mesh || car?.group || (car?.isObject3D ? car : null); }

export default {
  async init(ctx) {
    this.ctx = ctx;
    addSafetyGround(ctx);
    const sp = ctx.layout.spawn.position;
    this.object = new THREE.Group();
    this.object.name = 'player';
    this.object.position.set(sp[0], 0, sp[2]);
    ctx.scene.add(this.object);
    const api = { object: this.object, mode: 'foot', view: 'fp', state: ctx.isShot ? 'shot' : 'title', position: this.object.position };
    ctx.api.player = api;
    this.api = api;
    if (ctx.isShot) return; // never touch the camera / DOM in screenshot mode
    if (ctx.coop) { await this.initCoop(ctx); return; }

    this.settings = new Settings(ctx.quality);
    ctx.settings = this.settings;
    ctx.quality = this.settings.activeQuality;
    this.ctrl = new PlayerController(ctx, this.settings);
    this.zones = createZones(ctx.layout);

    const [{ HUD }, { Menus }] = await Promise.all([import('../../ui/hud.js'), import('../../ui/menus.js')]);
    this.hud = new HUD(ctx, this.settings);
    this.menus = new Menus(this.hud.root, this.settings, {
      start: () => this.start(),
      resume: () => this.resume(true),
      quitToTitle: () => this.toTitle(),
      state: () => this.state,
      consumeEsc: () => {},
    });
    this.fader = document.createElement('div');
    Object.assign(this.fader.style, { position: 'absolute', inset: '0', background: '#000', opacity: '0', transition: 'opacity .5s', pointerEvents: 'none' });
    this.hud.root.appendChild(this.fader);
    this.dmg = document.createElement('div');
    Object.assign(this.dmg.style, { position: 'absolute', inset: '0', opacity: '0', pointerEvents: 'none', background: 'radial-gradient(ellipse at center, rgba(255,0,30,0) 45%, rgba(255,20,40,.55) 100%)', transition: 'opacity .2s' });
    this.hud.root.appendChild(this.dmg);

    // Avatar: prefer crowd's character factory, else our placeholder
    this.avatar = null;
    try {
      const c = ctx.api.crowd?.createCharacter?.({ sex: 'male', outfit: 'm_techwear', seed: 2077, tint: 0, hairTint: 5 });
      const obj = c && (c.isObject3D ? c : c.object || c.mesh || c.group);
      if (obj) this.avatar = this.wrapCrowdCharacter(c, obj);
    } catch (e) { console.warn('[player] crowd.createCharacter failed, using placeholder', e); }
    if (!this.avatar) this.avatar = createAvatar();
    this.object.add(this.avatar.object);
    this.avatar.object.visible = false;

    this.gigs = new Gigs(ctx, this.hud);
    this.hud.newGig(this.gigs.current, true);

    // state
    this.state = 'title';
    this.hud.root.classList.add('state-title');
    this.titleT = 0;
    this.blend = 0; // title → gameplay camera blend
    this.titleCam = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
    this.zone = null; this.zoneCand = null; this.zoneT = 0;
    this.prompt = null;
    this.hp = 100; this.ram = 8; this.hurtT = 10;
    this.playTime = 0;
    this.car = null; this.carSpeed = 0; this.carPrev = new THREE.Vector3();
    this.hadLock = false; this.pausedAt = 0;
    this._v = new THREE.Vector3(); this._w = new THREE.Vector3();
    ctx.cameraMode = 'title';
    this.ctrl.placed = false;

    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === ctx.renderer.domElement;
      if (locked) this.hadLock = true;
      else if (this.state === 'playing' && this.hadLock) this.pause();
    });
    addEventListener('keydown', (e) => {
      if (e.code !== 'Escape') return;
      if (this.state === 'playing') this.pause();
      else if (this.state === 'paused' && performance.now() - this.pausedAt > 300) this.resume(false);
    });
    addEventListener('keydown', (e) => { if (e.code === 'Tab') e.preventDefault(); });

    window.__player = {
      get state() { return api.state; },
      start: () => this.start(),
      pause: () => this.pause(),
      resume: () => this.resume(false),
      setYaw: (y, p = 0) => { this.ctrl.yaw = y; this.ctrl.pitch = p; },
      teleport: (x, y, z, yaw) => this.ctrl.placeAt(x, y, z, yaw),
      completeGig: () => this.gigs.complete(),
      ctrl: this.ctrl, gigs: this.gigs, hud: this.hud,
    };
  },

  // Adapts a crowd-system skinned character ({ object, play(name, fade), actions, clipInfo, update(dt) }) to our avatar API.
  // Crowd characters face +Z at yaw 0; our convention is -Z, so the mesh is flipped inside a wrapper.
  wrapCrowdCharacter(c, obj, trimColor = null) {
    const root = new THREE.Group(); root.name = 'player-avatar';
    const lean = new THREE.Group(); root.add(lean);
    obj.rotation.y = Math.PI;
    obj.position.y = c.sole || 0;
    lean.add(obj);
    const info = c.clipInfo || {};
    const has = (n) => !!c.actions?.[n];
    let crouchK = 0, leanK = 0, airK = 0;
    // protagonist look: CP-yellow trim glow (dimmed) instead of the random crowd trim colour (or custom co-op tint)
    const tint = trimColor || new THREE.Color(0.32, 0.24, 0.02);
    obj.traverse((o) => { if (o.isMesh && (o.userData.matName || o.material?.name || '').startsWith('trim')) o.userData.tint = tint; });
    let cur = has('idle') ? 'idle' : Object.keys(c.actions || {})[0];
    let cand = cur, candT = 0;
    c.play?.(cur, 0);
    return {
      object: root,
      update(dt, st) {
        const s = st.speed;
        let want = 'idle';
        if (s > 0.35) want = s < 1.6 && has('walk_slow') ? 'walk_slow' : s < 3.2 || !has('walk_fast') ? 'walk' : 'walk_fast';
        if (!has(want)) want = has('walk') ? 'walk' : want;
        // hysteresis: avoid stacking cross-fades (partial weights blend toward the bind/A-pose)
        if (want !== cand) { cand = want; candT = 0; }
        candT += dt;
        if (cand !== cur && (candT > 0.18 || cur === 'idle')) { cur = cand; c.play?.(cur, 0.3); }
        const clip = cur;
        const a = c.actions?.[clip];
        const natural = info[clip]?.speed || 1.4;
        if (a) a.timeScale = clip.startsWith('idle') ? 1 : Math.max(0.6, Math.min(2.6, s / natural));
        crouchK += ((st.crouch ? 1 : 0) - crouchK) * Math.min(1, dt * 10);
        leanK += (Math.min(1, s / 7.8) - leanK) * Math.min(1, dt * 6);
        airK += ((st.grounded ? 0 : 1) - airK) * Math.min(1, dt * 8);
        // sprint lean + crouch squash (approximate — the crowd rig has no crouch/run clips)
        lean.rotation.x = -leanK * 0.22 - crouchK * 0.18;
        lean.position.y = -crouchK * 0.42 + airK * 0.05;
        lean.scale.y = 1 - crouchK * 0.12;
        c.update?.(dt);
      },
    };
  },

  lockPointer() {
    const c = this.ctx.renderer.domElement;
    try { const p = c.requestPointerLock?.(); p?.catch?.(() => {}); } catch { /* not allowed */ }
  },

  start() {
    if (this.state !== 'title') return;
    this.hud.root.classList.add('title-leaving');
    this.state = 'starting';
    this.api.state = 'playing';
    this.lockPointer();
    this.titleCam.pos.copy(this.ctx.camera.position); this.titleCam.quat.copy(this.ctx.camera.quaternion);
    this.blend = 0.0001;
    if (!this.ctrl.placed) { const sp = this.ctx.layout.spawn; this.ctrl.placeAt(sp.position[0], 0.5, sp.position[2], sp.yaw || 0); this.ctrl.placed = true; }
    setTimeout(() => {
      this.hud.root.classList.remove('state-title', 'title-leaving');
      this.state = 'playing';
      this.ctx.cameraMode = 'player';
      this.zone = null; this.zoneT = 0.6;
    }, 1400);
  },

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused'; this.api.state = 'paused'; this.ctx.paused = true;
    this.pausedAt = performance.now();
    this.menus.openPause();
    this.menus.updateStats({ eddies: this.gigs.eddies, gigs: this.gigs.completed, cred: this.gigs.cred, zone: this.zone?.area, gig: this.gigs.state === 'active' ? this.gigs.current.title : 'WAITING FOR CALL', time: this.playTime, journal: this.gigs.journal() });
    this.hud.root.classList.add('state-paused');
    if (document.pointerLockElement) document.exitPointerLock?.();
  },

  resume(fromClick) {
    if (this.state !== 'paused') return;
    this.state = 'playing'; this.api.state = 'playing'; this.ctx.paused = false;
    this.hud.root.classList.remove('state-paused');
    if (fromClick) this.lockPointer();
  },

  toTitle() {
    if (this.car) this.exitCar();
    this.state = 'title'; this.api.state = 'title'; this.ctx.paused = false;
    this.hud.root.classList.remove('state-paused');
    this.hud.root.classList.add('state-title');
    this.ctx.cameraMode = 'title';
    this.titleT = 0;
  },

  fade(cb) {
    this.fader.style.opacity = '1';
    setTimeout(() => { cb(); setTimeout(() => { this.fader.style.opacity = '0'; }, 250); }, 520);
  },

  enterCar(car) {
    const veh = this.ctx.api.vehicles;
    try { veh.enter(car); } catch (e) { console.warn('[player] vehicles.enter failed', e); return; }
    this.car = car;
    this.api.mode = 'car';
    this.ctx.cameraMode = 'car';
    this.ctrl.setEnabled(false);
    this.avatar.object.visible = false;
    const p = carPosition(veh.activeCar || car);
    if (p) this.carPrev.copy(p);
    this.carSpeed = 0;
    this.hud.toast({ kind: 'info', k: 'VEHICLE LINK ESTABLISHED', h: (car.name || car.model || 'VEHICLE').toString().toUpperCase(), body: '<span>[F] EXIT · [W/S] THROTTLE · [A/D] STEER</span>' }, 3000);
  },

  exitCar() {
    const veh = this.ctx.api.vehicles;
    const car = veh?.activeCar || this.car;
    let out = null;
    try { out = veh?.exit?.(); } catch (e) { console.warn('[player] vehicles.exit failed', e); }
    const obj = carObject(car);
    const p = carPosition(car);
    let x = this.ctrl.feet.x, z = this.ctrl.feet.z, y = this.ctrl.feet.y;
    if (out && (out.isVector3 || out.x !== undefined)) { x = out.x; y = out.y ?? y; z = out.z; }
    else if (p) {
      // driver side (local -X), fall back to passenger side / behind if blocked
      const q = obj ? obj.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      const cands = [[-2.0, 0, 0.2], [2.0, 0, 0.2], [0, 0, 3.6], [0, 0, -3.6]];
      let chosen = null;
      for (const c of cands) {
        const off = new THREE.Vector3(...c).applyQuaternion(q);
        const from = { x: p.x, y: p.y + 1.0, z: p.z };
        const len = off.length(); off.normalize();
        const hit = this.ctx.physics.world.castShape(from, { x: 0, y: 0, z: 0, w: 1 }, off, this.ctrl.ball, 0, len, true, undefined, undefined, undefined, undefined, (col) => !this.isCarCollider(col, obj));
        if (!hit) { chosen = new THREE.Vector3(p.x + off.x * len, p.y, p.z + off.z * len); break; }
      }
      if (!chosen) chosen = new THREE.Vector3(p.x, p.y + 2.5, p.z);
      x = chosen.x; y = chosen.y; z = chosen.z;
      if (obj) { const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q); this.ctrl.yaw = Math.atan2(-fwd.x, -fwd.z); }
    }
    this.car = null;
    this.api.mode = 'foot';
    this.ctx.cameraMode = 'player';
    this.ctrl.setEnabled(true);
    this.ctrl.placeAt(x, y + 0.5, z);
  },

  isCarCollider(col, obj) {
    const body = col.parent?.();
    const ud = body?.userData || col.userData;
    if (ud && obj && (ud.object === obj || ud === obj)) return true;
    return false;
  },

  readInput(ctx) {
    const i = ctx.input;
    return {
      fwd: (i.down('KeyW') || i.down('ArrowUp') ? 1 : 0) - (i.down('KeyS') || i.down('ArrowDown') ? 1 : 0),
      right: (i.down('KeyD') || i.down('ArrowRight') ? 1 : 0) - (i.down('KeyA') || i.down('ArrowLeft') ? 1 : 0),
      sprint: i.down('ShiftLeft') || i.down('ShiftRight'),
      crouchHeld: i.down('KeyC') || i.down('ControlLeft'),
      jump: i.justPressed('Space'),
    };
  },

  titleCamera(dt, cam) {
    this.titleT += dt;
    const t = this.titleT;
    const sp = this.ctx.layout.spawn.position;
    const z = sp[2] + 14 - (t * 0.9) % 40;
    cam.position.set(sp[0] - 1.2 + Math.sin(t * 0.13) * 1.2, 3.2 + Math.sin(t * 0.21) * 0.4, z);
    this._v.set(0.6 + Math.sin(t * 0.07) * 3, 7.5, z - 80);
    cam.lookAt(this._v);
    cam.rotateZ(Math.sin(t * 0.17) * 0.012);
    if (Math.abs(cam.fov - 50) > 0.01) { cam.fov = 50; cam.updateProjectionMatrix(); }
  },

  update(dt, t, ctx) {
    if (ctx.isShot || !this.ctrl) return;
    if (ctx.coop) { this.updateCoop(dt, t, ctx); return; }
    const cam = ctx.camera;
    const input = ctx.input;
    const ctrl = this.ctrl;
    const veh = ctx.api.vehicles;

    if (this.state === 'title') { this.titleCamera(dt, cam); this.hud.update(dt, this.hudState(ctx)); return; }

    const playing = this.state === 'playing' || this.state === 'starting';
    if (this.state === 'playing') this.playTime += dt;

    // mouse look (pointer-locked)
    if (playing && this.api.mode === 'foot') ctrl.look(input.mouse.dx, input.mouse.dy);

    // toggles
    if (this.state === 'playing') {
      if (input.justPressed('KeyV') && this.api.mode === 'foot') ctrl.toggleView();
      if (input.justPressed('KeyH')) this.settings.set('hud', !this.settings.get('hud'));
    }

    let events = [];
    if (this.api.mode === 'foot') {
      const inp = playing && this.state === 'playing' ? this.readInput(ctx) : { fwd: 0, right: 0, sprint: false, crouchHeld: false, jump: false };
      // sub-step on long frames for stable collision
      const n = Math.max(1, Math.min(6, Math.ceil(dt * 60 - 0.25)));
      for (let s = 0; s < n; s++) events = events.concat(ctrl.step(dt / n, { ...inp, jump: inp.jump && s === 0 }));
      this.object.position.copy(ctrl.feet);
      ctrl.updateCamera(dt, cam, t);
      // avatar
      const av = this.avatar;
      av.object.visible = ctrl.viewK > 0.35 && ctrl.armLen > 0.85; // hide when the spring arm is squeezed into the head
      if (av.object.visible) {
        if (ctrl.speed > 0.3) this.avYaw = damp(this.avYaw ?? ctrl.yaw, this.angleNear(Math.atan2(-ctrl.vel.x, -ctrl.vel.z), this.avYaw ?? ctrl.yaw), 10, dt);
        else this.avYaw = this.avYaw ?? ctrl.yaw;
        av.object.rotation.y = this.avYaw;
        av.object.position.y = ctrl.camY - ctrl.feet.y;
        av.update(dt, { speed: ctrl.speed, grounded: ctrl.grounded, crouch: ctrl.crouch, sprint: ctrl.sprinting });
      }
      for (const e of events) {
        ctx.events.dispatchEvent(new CustomEvent(`player-${e.type}`, { detail: e }));
        if (e.type === 'land' && e.impact > 13) this.hurt((e.impact - 13) * 7);
      }
    } else {
      // in a car — vehicles system drives, we follow with its chase camera
      const car = veh?.activeCar || this.car;
      const p = carPosition(car);
      if (p) {
        const sp = dt > 0 ? this._w.subVectors(p, this.carPrev).length() / dt : 0;
        this.carSpeed = damp(this.carSpeed, Math.min(typeof car.speed === 'number' ? Math.abs(car.speed) : sp, 120), 8, dt);
        this.carPrev.copy(p);
        this.object.position.copy(p);
        ctrl.feet.copy(p);
      }
      if (typeof veh?.updateChaseCamera === 'function') veh.updateChaseCamera(cam, dt);
      else if (car) this.fallbackChase(dt, cam, car);
      if (Math.abs(cam.fov - ctrl.fov) > 0.01 && typeof veh?.updateChaseCamera !== 'function') { cam.fov = ctrl.fov; cam.updateProjectionMatrix(); }
    }

    // title → gameplay camera blend
    if (this.blend > 0 && this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / 1.6);
      const k = ease(this.blend);
      cam.position.lerpVectors(this.titleCam.pos, cam.position, k);
      cam.quaternion.slerpQuaternions(this.titleCam.quat, cam.quaternion, k);
    }

    // interaction prompts
    this.prompt = null;
    if (this.state === 'playing') {
      const gp = this.gigs.update(dt, t, ctrl.feet, this.api.mode);
      if (this.api.mode === 'car') {
        if (input.justPressed('KeyF')) this.exitCar();
      } else if (gp) {
        this.prompt = { key: gp.key, text: gp.text, sub: 'SERVICE ACCESS' };
        if (input.justPressed('KeyF')) this.fade(() => { ctrl.placeAt(gp.target[0] - 2, gp.target[1] + 3, gp.target[2] + 2); });
      } else if (veh?.nearestCar) {
        let car = null;
        try { car = veh.nearestCar(ctrl.feet); } catch { car = null; }
        const p = carPosition(car);
        const dist = car && p ? p.distanceTo(ctrl.feet) : 99;
        // only offer the car you're actually facing (or brushing against) — avoids prompt spam along parked rows
        const fwd = cam.getWorldDirection(this._v);
        const facing = p ? ((p.x - ctrl.feet.x) * fwd.x + (p.z - ctrl.feet.z) * fwd.z) / Math.max(0.01, Math.hypot(p.x - ctrl.feet.x, p.z - ctrl.feet.z) * Math.hypot(fwd.x, fwd.z)) : -1;
        if (car && p && Math.abs(p.y - ctrl.feet.y) < 2.5 && (dist < 2.6 || (dist < 5 && facing > 0.55))) {
          const name = (car.name || car.model || '').toString().toUpperCase();
          this.prompt = { key: 'F', text: 'ENTER VEHICLE', sub: name || 'VEHICLE' };
          if (input.justPressed('KeyF')) this.enterCar(car);
        }
      }
    } else if (this.state === 'starting') this.gigs.update(dt, t, ctrl.feet, this.api.mode);

    // districts
    const fp = this.object.position;
    const z = this.zones.at(fp.x, fp.y, fp.z);
    if (this.state === 'playing') {
      if (z !== this.zoneCand) { this.zoneCand = z; this.zoneT = 0; }
      this.zoneT += dt;
      if (this.zoneT > 0.7 && this.zone !== z) { this.zone = z; this.hud.showDistrict(z); }
    }

    // health regen + ram
    this.hurtT += dt;
    if (this.hurtT > 4 && this.hp < 100) this.hp = Math.min(100, this.hp + dt * 6);
    this.dmg.style.opacity = String(Math.max(0, 1 - this.hurtT * 1.5) * 0.9 + (this.hp < 35 ? 0.35 + Math.sin(t * 5) * 0.1 : 0));

    this.api.view = ctrl.view;
    this.hud.update(dt, this.hudState(ctx));
  },

  hurt(amount) {
    this.hp = Math.max(5, this.hp - amount);
    this.hurtT = 0;
    this.hud.sweep();
  },

  angleNear(a, ref) { while (a - ref > Math.PI) a -= Math.PI * 2; while (a - ref < -Math.PI) a += Math.PI * 2; return a; },

  fallbackChase(dt, cam, car) {
    const obj = carObject(car); if (!obj) return;
    const q = obj.getWorldQuaternion(new THREE.Quaternion());
    const p = obj.getWorldPosition(new THREE.Vector3());
    const want = new THREE.Vector3(0, 2.4, 6.5).applyQuaternion(q).add(p);
    cam.position.lerp(want, 1 - Math.exp(-6 * dt));
    cam.lookAt(p.x, p.y + 1.2, p.z);
  },

  hudState(ctx) {
    const ctrl = this.ctrl, cam = ctx.camera;
    const g = this.gigs;
    const active = g.state === 'active' && this.state !== 'title';
    let wp = null, target = null, dist = 0;
    if (active) {
      target = g.worldPos(this._w.clone());
      dist = target.distanceTo(this.object.position);
      const v = target.clone().setY(target.y + 2.5).project(cam);
      const W = innerWidth, H = innerHeight;
      let x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H;
      const behind = v.z > 1;
      // off-screen / behind: pin to an ellipse around the screen centre (keeps clear of HUD corners)
      let dx = x - W / 2, dy = y - H / 2;
      if (behind) { dx = -dx; dy = -dy; if (Math.abs(dy) < 1 && Math.abs(dx) < 1) dy = 1; dy = Math.abs(dy) + H; }
      const rx = W * 0.4, ry = H * 0.36;
      const e = Math.hypot(dx / rx, dy / ry);
      const edge = behind || e > 1;
      if (edge) { dx /= e; dy /= e; }
      x = W / 2 + dx; y = H / 2 + dy;
      const near = dist < 6;
      wp = { x, y, edge, visible: !near };
    }
    const car = ctx.api.vehicles?.activeCar || this.car;
    return {
      pos: this.object.position, yaw: this.api.mode === 'car' ? this.cameraYaw(cam) : ctrl.yaw,
      mode: this.api.mode, view: ctrl.view, speed: ctrl.speed, sprinting: ctrl.sprinting && ctrl.speed > 4.5, crouch: ctrl.crouch,
      zone: this.zone || this.zones.at(this.object.position.x, this.object.position.y, this.object.position.z),
      target, targetDist: dist, gig: active ? g.current : null, wp, prompt: this.prompt,
      rain: ctx.weather?.rain, hp: this.hp, ram: this.ram,
      carSpeed: this.carSpeed, carName: car ? (car.name || car.model || 'VEHICLE').toString().toUpperCase() : '', carReverse: !!car?.reverse,
    };
  },

  cameraYaw(cam) {
    const d = cam.getWorldDirection(this._v);
    return Math.atan2(-d.x, -d.z);
  },

  // ============================ 2P SHARED-SCREEN CO-OP ============================
  makeCoopAvatar(ctx, slot) {
    const isP2 = slot === 1;
    const trim = isP2 ? new THREE.Color(0.06, 0.72, 0.85) : new THREE.Color(0.85, 0.72, 0.04);
    try {
      const opts = isP2
        ? { sex: 'female', outfit: 'f_techwear', seed: 2078, tint: 1, hairTint: 5 }
        : { sex: 'male', outfit: 'm_techwear', seed: 2077, tint: 0, hairTint: 5 };
      const c = ctx.api.crowd?.createCharacter?.(opts);
      const obj = c && (c.isObject3D ? c : c.object || c.mesh || c.group);
      if (obj) return this.wrapCrowdCharacter(c, obj, trim);
    } catch (e) { console.warn(`[player] co-op P${slot + 1} crowd avatar failed, using placeholder`, e); }
    const av = createAvatar();
    if (isP2) {
      av.object.traverse((o) => {
        if (!o.isMesh || !o.material?.color) return;
        const c = o.material.color;
        if (c.r > 0.65 && c.g > 0.45 && c.b < 0.25) {
          try { const m = o.material.clone(); m.color.setHex(0x22d3ee); o.material = m; } catch { /* ignore */ }
        }
      });
    }
    return av;
  },

  async initCoop(ctx) {
    this.settings = new Settings(ctx.quality);
    ctx.settings = this.settings;
    ctx.quality = this.settings.activeQuality;
    this.zones = createZones(ctx.layout);

    const [{ HUD }, { Menus }] = await Promise.all([import('../../ui/hud.js'), import('../../ui/menus.js')]);
    this.hud = new HUD(ctx, this.settings);
    this.hud.root.classList.add('nk-coop', 'state-coop-lobby');
    this.menus = new Menus(this.hud.root, this.settings, {
      start: () => this.startCoop(),
      resume: () => this.resumeCoop(),
      quitToTitle: () => { this.resumeCoop(); ctx.net?.setOverlayVisible?.(true); },
      state: () => this.state,
      consumeEsc: () => {},
    });
    this.fader = document.createElement('div');
    Object.assign(this.fader.style, { position: 'absolute', inset: '0', background: '#000', opacity: '0', transition: 'opacity .5s', pointerEvents: 'none' });
    this.hud.root.appendChild(this.fader);
    this.dmg = document.createElement('div');
    Object.assign(this.dmg.style, { position: 'absolute', inset: '0', opacity: '0', pointerEvents: 'none', background: 'radial-gradient(ellipse at center, rgba(255,0,30,0) 45%, rgba(255,20,40,.55) 100%)', transition: 'opacity .2s' });
    this.hud.root.appendChild(this.dmg);

    const sp = ctx.layout.spawn;
    this.focusPos = new THREE.Vector3(sp.position[0], 0, sp.position[2]);
    this.players = [0, 1].map((slot) => {
      const grp = slot === 0 ? this.object : new THREE.Group();
      if (slot === 1) { grp.name = 'player2'; ctx.scene.add(grp); }
      const ox = slot === 0 ? -1.35 : 1.35;
      grp.position.set(sp.position[0] + ox, 0, sp.position[2]);
      const ctrl = new PlayerController(ctx, this.settings);
      ctrl.placeAt(sp.position[0] + ox, 0.5, sp.position[2], sp.yaw || 0);
      ctrl.placed = true;
      const avatar = this.makeCoopAvatar(ctx, slot);
      grp.add(avatar.object);
      avatar.object.visible = true;
      return {
        slot,
        object: grp,
        pos: grp.position,
        ctrl,
        avatar,
        avYaw: sp.yaw || 0,
        hp: 100,
        hurtT: 10,
        hitAt: 0,
        car: null,
        carRole: null,
        carSpeed: 0,
        carPrev: new THREE.Vector3(),
        prevJump: false,
        prevInteract: false,
        prevWarp: false,
        prevHorn: false,
        hornFlash: 0,
      };
    });

    this.ctrl = this.players[0].ctrl;
    this.api.object = this.players[0].object;
    this.api.position = this.focusPos;
    this.api.focusPosition = this.focusPos;
    this.api.positions = [this.players[0].pos, this.players[1].pos];
    this.api.mode = 'foot';
    this.api.view = 'tp';
    this.api.state = 'lobby';
    this.api.coop = true;

    this.gigs = new Gigs(ctx, this.hud);
    this.hud.newGig(this.gigs.current, true);

    this.state = 'lobby';
    this.titleT = 0;
    this.blend = 0;
    this.titleCam = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
    this.zone = null; this.zoneCand = null; this.zoneT = 0;
    this.playTime = 0;
    this.pausedAt = 0;
    this._kbWasActive = [false, false];
    this._v = new THREE.Vector3(); this._w = new THREE.Vector3(); this._proj = new THREE.Vector3();
    this._ignoreSet = new Set();
    ctx.cameraMode = 'coop';

    ctx.net?.onStart?.(() => this.startCoop());
    if (ctx.net?.started) this.startCoop();
    addEventListener('keydown', (e) => {
      if (e.code === 'Tab') e.preventDefault();
      if (e.code !== 'Escape') return;
      if (ctx.net?.overlayVisible && this.state === 'playing') { ctx.net.setOverlayVisible(false); return; }
      if (this.state === 'playing') this.pauseCoop();
      else if (this.state === 'paused' && performance.now() - this.pausedAt > 300) this.resumeCoop();
    });

    const self = this;
    window.__player = {
      get state() { return self.api.state; },
      start: () => this.startCoop(),
      pause: () => this.pauseCoop(),
      resume: () => this.resumeCoop(),
      completeGig: () => this.gigs.complete(),
      players: this.players, gigs: this.gigs, hud: this.hud,
    };
  },

  startCoop() {
    if (this.state === 'playing') return;
    if (this.state === 'paused') { this.resumeCoop(); return; }
    this.titleCam.pos.copy(this.ctx.camera.position);
    this.titleCam.quat.copy(this.ctx.camera.quaternion);
    this.blend = 0.0001;
    this.state = 'playing';
    this.api.state = 'playing';
    this.ctx.paused = false;
    this.hud.root.classList.remove('state-coop-lobby');
    const mid = this.focusPos.copy(this.players[0].pos).add(this.players[1].pos).multiplyScalar(0.5);
    resetCoopCamera(mid, this.ctx.layout.spawn.yaw || 0);
    this.zone = null; this.zoneT = 0.6;
  },

  pauseCoop() {
    if (this.state !== 'playing') return;
    this.state = 'paused'; this.api.state = 'paused'; this.ctx.paused = true;
    this.pausedAt = performance.now();
    this.menus.openPause();
    this.menus.updateStats({ eddies: this.gigs.eddies, gigs: this.gigs.completed, cred: this.gigs.cred, zone: this.zone?.area, gig: this.gigs.state === 'active' ? this.gigs.current.title : 'WAITING FOR CALL', time: this.playTime, journal: this.gigs.journal() });
    this.hud.root.classList.add('state-paused');
  },

  resumeCoop() {
    if (this.state !== 'paused') return;
    this.state = 'playing'; this.api.state = 'playing'; this.ctx.paused = false;
    this.hud.root.classList.remove('state-paused');
  },

  readCoopKeyboard(ctx, slot) {
    const i = ctx.input;
    const isP1 = slot === 0;
    const moveY = (i.down(isP1 ? 'KeyW' : 'KeyI') ? 1 : 0) - (i.down(isP1 ? 'KeyS' : 'KeyK') ? 1 : 0);
    const moveX = (i.down(isP1 ? 'KeyD' : 'KeyL') ? 1 : 0) - (i.down(isP1 ? 'KeyA' : 'KeyJ') ? 1 : 0);
    const jump = i.down(isP1 ? 'Space' : 'KeyO');
    const sprint = i.down(isP1 ? 'ShiftLeft' : 'KeyP') || (isP1 && i.down('ShiftRight'));
    const crouch = i.down(isP1 ? 'KeyC' : 'KeyN') || (isP1 && i.down('ControlLeft'));
    const interact = i.down(isP1 ? 'KeyF' : 'KeyU');
    const warp = i.down(isP1 ? 'KeyG' : 'KeyY');
    const reset = i.down(isP1 ? 'KeyR' : 'KeyM');
    const horn = i.down(isP1 ? 'KeyQ' : 'KeyH');
    return {
      moveX,
      moveY,
      steer: moveX,
      throttle: moveY,
      brake: moveY < 0 ? -moveY : 0,
      drift: jump,
      boost: sprint,
      sprint,
      crouch,
      jump,
      interact,
      reset,
      warp,
      horn,
    };
  },

  syncCoopInputs(ctx) {
    const net = ctx.net;
    for (const slot of [0, 1]) {
      const dst = ctx.coopInputs[slot];
      if (!dst) continue;
      const phoneActive = net?.isPhoneActive?.(slot);
      const kb = this.readCoopKeyboard(ctx, slot);
      const kbActive = hasCoopSignal(kb);
      if (phoneActive) {
        Object.assign(dst, net.phoneInputs[slot]);
        this._kbWasActive[slot] = false;
      } else if (kbActive) {
        Object.assign(dst, kb);
        this._kbWasActive[slot] = true;
      } else if (this._kbWasActive[slot]) {
        Object.assign(dst, net?.phoneInputs?.[slot] || defaultInput());
        this._kbWasActive[slot] = false;
      }
    }
  },

  findEnterableCar(slot, veh) {
    const p = this.players[slot];
    const other = this.players[1 - slot];
    if (other?.car && other.carRole === 'driver') {
      const op = carPosition(other.car);
      if (op && Math.abs(op.y - p.ctrl.feet.y) < 2.8 && op.distanceTo(p.ctrl.feet) < 6.0) return other.car;
    }
    let near = null;
    try { near = veh?.nearestCar?.(p.ctrl.feet, slot); } catch { near = null; }
    const np = carPosition(near);
    if (near && np && Math.abs(np.y - p.ctrl.feet.y) < 2.5 && np.distanceTo(p.ctrl.feet) < 5.2) return near;
    return null;
  },

  enterCarCoop(slot, car) {
    const veh = this.ctx.api.vehicles;
    const p = this.players[slot];
    let res = null;
    try { res = veh.enter(car, slot); } catch (e) { console.warn(`[player] co-op P${slot + 1} enter failed`, e); return; }
    const role = res?.role === 'passenger' ? 'passenger' : 'driver';
    p.car = res?.car || car;
    p.carRole = role;
    p.ctrl.setEnabled(false);
    p.avatar.object.visible = false;
    const cp = carPosition(p.car);
    if (cp) p.carPrev.copy(cp);
    p.carSpeed = 0;
    const name = (p.car.name || p.car.model || 'VEHICLE').toString().toUpperCase();
    this.hud.toast({
      kind: 'info',
      k: `P${slot + 1} ${role === 'passenger' ? 'RIDING SHOTGUN' : 'VEHICLE LINK'}`,
      h: name,
      body: `<span>${role === 'passenger' ? 'BOOST + HORN + EXIT' : 'DRIVE + DRIFT + BOOST'}</span>`,
    }, 2600);
  },

  exitCarCoop(slot) {
    const veh = this.ctx.api.vehicles;
    const p = this.players[slot];
    const car = p.car;
    try { veh?.exit?.(slot); } catch (e) { console.warn(`[player] co-op P${slot + 1} exit failed`, e); }
    const obj = carObject(car);
    const cp = carPosition(car);
    let x = p.ctrl.feet.x, y = p.ctrl.feet.y, z = p.ctrl.feet.z;
    if (cp) {
      const q = obj ? obj.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      const cands = slot === 0
        ? [[-2.0, 0, 0.2], [2.0, 0, 0.2], [0, 0, 3.6], [0, 0, -3.6]]
        : [[2.0, 0, 0.2], [-2.0, 0, 0.2], [0, 0, 3.6], [0, 0, -3.6]];
      let chosen = null;
      for (const c of cands) {
        const off = new THREE.Vector3(...c).applyQuaternion(q);
        const from = { x: cp.x, y: cp.y + 1.0, z: cp.z };
        const len = off.length(); off.normalize();
        const h0 = this.players[0].ctrl.collider?.handle;
        const h1 = this.players[1].ctrl.collider?.handle;
        const hit = this.ctx.physics.world.castShape(from, { x: 0, y: 0, z: 0, w: 1 }, off, p.ctrl.ball, 0, len, true, undefined, undefined, undefined, undefined, (col) => !this.isCarCollider(col, obj) && col.handle !== h0 && col.handle !== h1);
        if (!hit) { chosen = new THREE.Vector3(cp.x + off.x * len, cp.y, cp.z + off.z * len); break; }
      }
      if (!chosen) chosen = new THREE.Vector3(cp.x, cp.y + 2.5, cp.z);
      x = chosen.x; y = chosen.y; z = chosen.z;
      if (obj) {
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
        p.ctrl.yaw = Math.atan2(-fwd.x, -fwd.z);
        p.avYaw = p.ctrl.yaw;
      }
    }
    p.car = null;
    p.carRole = null;
    p.carSpeed = 0;
    p.ctrl.setEnabled(true);
    p.ctrl.placeAt(x, y + 0.5, z);
    p.object.position.copy(p.ctrl.feet);
    p.avatar.object.visible = true;
  },

  warpToPartner(slot) {
    const p = this.players[slot];
    const other = this.players[1 - slot];
    if (p.car) this.exitCarCoop(slot);
    const ox = slot === 0 ? -1.6 : 1.6;
    const base = other.pos;
    p.ctrl.placeAt(base.x + ox, base.y + 1.2, base.z + 0.8, other.avYaw);
    p.object.position.copy(p.ctrl.feet);
    p.avatar.object.visible = true;
    this.hud.toast({ kind: 'info', k: `P${slot + 1} SYNC`, h: 'WARPED TO PARTNER', body: '<span>BACK IN FORMATION</span>' }, 1800);
  },

  updateCoop(dt, t, ctx) {
    const cam = ctx.camera;
    const veh = ctx.api.vehicles;
    const p1 = this.players[0], p2 = this.players[1];

    if (this.state === 'lobby') {
      this.titleT += dt;
      const sp = ctx.layout.spawn.position;
      cam.position.set(sp[0] + Math.sin(this.titleT * 0.16) * 2.2, 3.8 + Math.sin(this.titleT * 0.23) * 0.35, sp[2] + 9.2);
      cam.lookAt(sp[0], 1.35, sp[2] - 8);
      if (Math.abs(cam.fov - 56) > 0.05) { cam.fov = 56; cam.updateProjectionMatrix(); }
      for (const p of this.players) {
        p.object.position.copy(p.ctrl.feet);
        p.avatar.object.visible = true;
        p.avatar.object.rotation.y = p.avYaw;
        p.avatar.update(dt, { speed: 0, grounded: true, crouch: false, sprint: false });
      }
      this.focusPos.copy(p1.pos).add(p2.pos).multiplyScalar(0.5);
      const sep = Math.hypot(p1.pos.x - p2.pos.x, p1.pos.z - p2.pos.z);
      const badges = this.projectCoopBadges(cam);
      this.emitCoopState(ctx, veh, sep);
      this.hud.update(dt, this.coopHudState(ctx, sep, badges));
      return;
    }

    if (this.state === 'playing') {
      this.playTime += dt;
      this.syncCoopInputs(ctx);

      // Compute camera XZ basis so phone joystick / KB pushes move intuitively relative to the screen.
      const fwd = cam.getWorldDirection(this._v);
      let fx = fwd.x, fz = fwd.z;
      const fl = Math.hypot(fx, fz);
      if (fl > 0.001) { fx /= fl; fz /= fl; } else { fx = 0; fz = -1; }
      const rx = -fz, rz = fx;

      for (const p of this.players) {
        const slot = p.slot;
        const inp = ctx.coopInputs[slot];
        const jumpEdge = !!inp.jump && !p.prevJump;
        const interactEdge = !!inp.interact && !p.prevInteract;
        const warpEdge = !!inp.warp && !p.prevWarp;
        const hornEdge = !!inp.horn && !p.prevHorn;
        p.prevJump = !!inp.jump;
        p.prevInteract = !!inp.interact;
        p.prevWarp = !!inp.warp;
        p.prevHorn = !!inp.horn;
        if (hornEdge) p.hornFlash = 0.65;
        if (p.hornFlash > 0) p.hornFlash = Math.max(0, p.hornFlash - dt);

        if (p.car && veh?.carOf) {
          const cs = veh.carOf(slot);
          if (!cs) this.exitCarCoop(slot);
        }

        if (interactEdge) {
          if (p.car) this.exitCarCoop(slot);
          else if (this.gigs.isNearLift(p.ctrl.feet, 'foot')) {
            const m = this.gigs.marker.position;
            p.ctrl.placeAt(m.x + (slot === 0 ? -2 : 2), m.y + 3, m.z + 2);
            p.object.position.copy(p.ctrl.feet);
          } else {
            const near = this.findEnterableCar(slot, veh);
            if (near) this.enterCarCoop(slot, near);
          }
        }

        if (warpEdge) this.warpToPartner(slot);

        if (!p.car) {
          const wx = fx * (inp.moveY || 0) + rx * (inp.moveX || 0);
          const wz = fz * (inp.moveY || 0) + rz * (inp.moveX || 0);
          const mag = Math.min(1, Math.hypot(wx, wz));
          if (mag > 0.05) p.ctrl.yaw = Math.atan2(-wx, -wz);
          const ctrlInp = {
            fwd: mag > 0.05 ? mag : 0,
            right: 0,
            sprint: !!inp.sprint,
            crouchHeld: !!inp.crouch,
            jump: jumpEdge,
          };
          const n = Math.max(1, Math.min(6, Math.ceil(dt * 60 - 0.25)));
          let events = [];
          for (let s = 0; s < n; s++) events = events.concat(p.ctrl.step(dt / n, { ...ctrlInp, jump: jumpEdge && s === 0 }));
          p.object.position.copy(p.ctrl.feet);
          p.avatar.object.visible = true;
          if (p.ctrl.speed > 0.3) p.avYaw = damp(p.avYaw, this.angleNear(Math.atan2(-p.ctrl.vel.x, -p.ctrl.vel.z), p.avYaw), 10, dt);
          p.avatar.object.rotation.y = p.avYaw;
          p.avatar.object.position.y = p.ctrl.camY - p.ctrl.feet.y;
          p.avatar.update(dt, { speed: p.ctrl.speed, grounded: p.ctrl.grounded, crouch: p.ctrl.crouch, sprint: p.ctrl.sprinting });
          for (const e of events) {
            if (e.type === 'land' && e.impact > 13) {
              p.hp = Math.max(5, p.hp - (e.impact - 13) * 7);
              p.hurtT = 0;
              p.hitAt = Date.now();
            }
          }
        } else {
          p.avatar.object.visible = false;
          const cp = carPosition(p.car);
          if (cp) {
            const sp = dt > 0 ? this._w.subVectors(cp, p.carPrev).length() / dt : 0;
            p.carSpeed = damp(p.carSpeed, Math.min(typeof p.car.speed === 'number' ? Math.abs(p.car.speed) : sp, 120), 8, dt);
            p.carPrev.copy(cp);
            p.object.position.copy(cp);
            p.ctrl.feet.copy(cp);
          }
        }

        p.hurtT += dt;
        if (p.hurtT > 4 && p.hp < 100) p.hp = Math.min(100, p.hp + dt * 6);
      }

      this.focusPos.copy(p1.pos).add(p2.pos).multiplyScalar(0.5);
      this.api.mode = p1.car || p2.car ? 'car' : 'foot';
      const maxSpeed = Math.max(p1.car ? p1.carSpeed : p1.ctrl.speed, p2.car ? p2.carSpeed : p2.ctrl.speed);
      const isDriving = !!(p1.car || p2.car);
      this._ignoreSet.clear();
      this._ignoreSet.add(p1.ctrl.collider);
      this._ignoreSet.add(p2.ctrl.collider);
      updateCoopCamera(dt, cam, p1.pos, p2.pos, maxSpeed, isDriving, ctx.physics.world, ctx.physics.RAPIER, this._ignoreSet);

      if (this.blend > 0 && this.blend < 1) {
        this.blend = Math.min(1, this.blend + dt / 1.2);
        const k = ease(this.blend);
        cam.position.lerpVectors(this.titleCam.pos, cam.position, k);
        cam.quaternion.slerpQuaternions(this.titleCam.quat, cam.quaternion, k);
      }

      this.gigs.update(dt, t, [
        { pos: p1.pos, mode: p1.car ? p1.carRole : 'foot' },
        { pos: p2.pos, mode: p2.car ? p2.carRole : 'foot' },
      ]);

      const z = this.zones.at(this.focusPos.x, this.focusPos.y, this.focusPos.z);
      if (z !== this.zoneCand) { this.zoneCand = z; this.zoneT = 0; }
      this.zoneT += dt;
      if (this.zoneT > 0.7 && this.zone !== z) { this.zone = z; this.hud.showDistrict(z); }
    }

    const sep = Math.hypot(p1.pos.x - p2.pos.x, p1.pos.z - p2.pos.z);
    const badges = this.projectCoopBadges(cam);
    this.emitCoopState(ctx, veh, sep);
    this.hud.update(dt, this.coopHudState(ctx, sep, badges));
  },

  projectCoopBadges(cam) {
    const W = innerWidth, H = innerHeight;
    return this.players.map((p) => {
      const yOff = p.car ? 2.15 : (p.ctrl.crouch ? 1.5 : 2.15);
      this._proj.set(p.pos.x, p.pos.y + yOff, p.pos.z).project(cam);
      const visible = this._proj.z >= -1 && this._proj.z <= 1;
      return {
        visible,
        x: (this._proj.x * 0.5 + 0.5) * W,
        y: (-this._proj.y * 0.5 + 0.5) * H,
      };
    });
  },

  getCoopInteractFlags(slot, veh) {
    const p = this.players[slot];
    if (p.car) return { nearCar: false, nearLift: false };
    const nearLift = this.gigs.isNearLift(p.ctrl.feet, 'foot');
    const nearCar = !!this.findEnterableCar(slot, veh);
    return { nearCar, nearLift };
  },

  emitCoopState(ctx, veh, sep) {
    if (!ctx.net) return;
    const g = this.gigs;
    ctx.net.emitState({
      phase: this.state === 'playing' ? 'playing' : 'lobby',
      gig: g.state === 'active' ? { title: g.current.title, text: g.current.text, area: g.current.area } : null,
      zone: this.zone?.area || null,
      partnerDist: Math.round(sep),
      players: [0, 1].map((slot) => {
        const p = this.players[slot];
        const flags = this.getCoopInteractFlags(slot, veh);
        const cs = p.car ? veh?.carOf?.(slot) : null;
        return {
          mode: p.car ? (p.carRole === 'passenger' ? 'passenger' : 'car') : 'foot',
          hp: Math.round(p.hp),
          speed: Math.round((p.car ? p.carSpeed : p.ctrl.speed) * 3.6),
          carName: p.car ? (p.car.name || p.car.model || 'VEHICLE').toString().toUpperCase() : '',
          nearCar: flags.nearCar,
          nearLift: flags.nearLift,
          carReverse: !!(cs?.reverse ?? p.car?.reverse),
          boostActive: !!(p.car && ctx.coopInputs?.[slot]?.boost),
          hitAt: p.hitAt,
        };
      }),
    });
  },

  coopHudState(ctx, sep, badges) {
    const cam = ctx.camera;
    const g = this.gigs;
    const veh = ctx.api.vehicles;
    const active = g.state === 'active' && this.state !== 'lobby';
    let wp = null, target = null, dist = 0;
    if (active) {
      target = g.worldPos(this._w.clone());
      dist = Math.min(target.distanceTo(this.players[0].pos), target.distanceTo(this.players[1].pos));
      const v = target.clone().setY(target.y + 2.5).project(cam);
      const W = innerWidth, H = innerHeight;
      let x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H;
      const behind = v.z > 1;
      let dx = x - W / 2, dy = y - H / 2;
      if (behind) { dx = -dx; dy = -dy; if (Math.abs(dy) < 1 && Math.abs(dx) < 1) dy = 1; dy = Math.abs(dy) + H; }
      const rx = W * 0.4, ry = H * 0.36;
      const e = Math.hypot(dx / rx, dy / ry);
      const edge = behind || e > 1;
      if (edge) { dx /= e; dy /= e; }
      x = W / 2 + dx; y = H / 2 + dy;
      wp = { x, y, edge, visible: dist >= 6 };
    }
    const net = ctx.net;
    const connectedCount = [0, 1].filter((s) => net?.isPhoneConnected?.(s)).length;
    return {
      pos: this.focusPos,
      yaw: this.cameraYaw(cam),
      mode: this.api.mode,
      view: 'tp',
      speed: 0,
      sprinting: false,
      crouch: false,
      zone: this.zone || this.zones.at(this.focusPos.x, this.focusPos.y, this.focusPos.z),
      target,
      targetDist: dist,
      gig: active ? g.current : null,
      wp,
      prompt: null,
      rain: ctx.weather?.rain,
      hp: Math.round((this.players[0].hp + this.players[1].hp) * 0.5),
      ram: 8,
      carSpeed: 0,
      carName: '',
      carReverse: false,
      pois: [
        { x: this.players[0].pos.x, z: this.players[0].pos.z, color: '#fcee0a' },
        { x: this.players[1].pos.x, z: this.players[1].pos.z, color: '#5ef6ff' },
      ],
      coop: {
        roomCode: net?.roomCode || '',
        offline: !!net?.offline,
        connectedCount,
        partnerDist: sep,
        players: [0, 1].map((slot) => {
          const p = this.players[slot];
          const flags = this.getCoopInteractFlags(slot, veh);
          const phone = !!net?.isPhoneConnected?.(slot);
          return {
            mode: p.car ? (p.carRole === 'passenger' ? 'passenger' : 'car') : 'foot',
            hp: p.hp,
            speed: (p.car ? p.carSpeed : p.ctrl.speed) * 3.6,
            carName: p.car ? (p.car.name || p.car.model || 'VEHICLE').toString().toUpperCase() : '',
            nearCar: flags.nearCar,
            nearLift: flags.nearLift,
            phone,
            name: phone ? (net?.players?.[slot]?.name || '') : '',
            badge: badges[slot],
            horn: p.hornFlash > 0,
          };
        }),
      },
    };
  },
};
