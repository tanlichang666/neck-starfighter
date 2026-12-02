import { getShipTier } from './exercises';
import type { ExerciseSpec, GamePhase, HeadPose } from './types';

interface Star {
  x: number;
  y: number;
  r: number;
  speed: number;
  alpha: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

interface FloatingText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface RenderState {
  phase: GamePhase;
  exercise: ExerciseSpec;
  pose: HeadPose;
  shipLevel: number;
  holdProgress: number; // 0..1
  angleProgress: number; // 0..1 how close to target angle
  isLocked: boolean;
  monsterAlive: boolean;
  monsterHp: number; // 0..1
  warpSpeed: boolean;
  time: number;
}

export class GameCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private width = 360;
  private height = 640;
  private dpr = 1;

  private stars: Star[] = [];
  private particles: Particle[] = [];
  private texts: FloatingText[] = [];

  private shipX = 0.5;
  private shipY = 0.72;
  private shipAngle = 0;
  private shakeTime = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.initStars();
    this.resize();
  }

  private initStars() {
    this.stars = [];
    for (let i = 0; i < 95; i++) {
      this.stars.push({
        x: Math.random(),
        y: Math.random(),
        r: 0.8 + Math.random() * 1.9,
        speed: 0.04 + Math.random() * 0.16,
        alpha: 0.35 + Math.random() * 0.65,
      });
    }
  }

  public resize() {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    this.width = Math.max(300, rect ? rect.width : window.innerWidth);
    this.height = Math.max(400, rect ? rect.height : window.innerHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  public spawnExplosion(normX: number, normY: number, color: string, label: string, isBoss = false) {
    const cx = normX * this.width;
    const cy = normY * this.height;
    const count = isBoss ? 64 : 34;
    const colors = [color, '#facc15', '#ffffff', '#38efff'];
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = (isBoss ? 140 : 85) + Math.random() * (isBoss ? 220 : 150);
      this.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0,
        maxLife: 0.6 + Math.random() * 0.55,
        color: colors[i % colors.length],
        size: (isBoss ? 4.5 : 3) + Math.random() * 4,
      });
    }
    this.texts.push({
      x: cx,
      y: cy - 12,
      text: label,
      color: '#facc15',
      life: 0,
      maxLife: 1.25,
    });
    this.shakeTime = isBoss ? 0.42 : 0.22;
  }

  public render(state: RenderState, dt: number) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    // Micro screen-shake on explosion
    ctx.save();
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      const mag = this.shakeTime * 18;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    // 1. Deep cosmos nebula background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#050816');
    bgGrad.addColorStop(0.5, '#0b122b');
    bgGrad.addColorStop(1, '#070b1c');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle colored nebula glow matching current stage
    const neb = ctx.createRadialGradient(w * 0.5, h * 0.32, 10, w * 0.5, h * 0.32, w * 0.72);
    neb.addColorStop(0, `${state.exercise.accentColor}22`);
    neb.addColorStop(1, 'transparent');
    ctx.fillStyle = neb;
    ctx.fillRect(0, 0, w, h);

    // 2. Parallax starfield
    const speedMult = state.warpSpeed ? 5.2 : state.isLocked ? 1.8 : 1.0;
    for (const s of this.stars) {
      s.y = (s.y + s.speed * speedMult * dt) % 1;
      const sx = s.x * w;
      const sy = s.y * h;
      ctx.fillStyle = `rgba(220, 238, 255, ${s.alpha})`;
      if (state.warpSpeed) {
        ctx.fillRect(sx, sy, s.r, s.r * 11);
      } else {
        ctx.beginPath();
        ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Compute dynamic ship position
    const tier = getShipTier(state.shipLevel);

    if (state.phase === 'menu') {
      // Showcase your upgraded starfighter hovering majestically in the center of space!
      const menuX = w * 0.5 + Math.sin(state.time * 1.4) * 14;
      const menuY = h * 0.48 + Math.cos(state.time * 2.0) * 10;
      const bank = Math.cos(state.time * 1.4) * 0.14;

      // Glowing showcase orbital rings
      ctx.save();
      ctx.translate(menuX, menuY);
      ctx.strokeStyle = `${tier.primaryColor}33`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 74 + Math.sin(state.time * 2.5) * 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([8, 12]);
      ctx.rotate(state.time * 0.5);
      ctx.strokeStyle = `${tier.primaryColor}55`;
      ctx.beginPath();
      ctx.arc(0, 0, 96, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.translate(menuX, menuY);
      ctx.scale(1.38, 1.38);
      ctx.translate(-menuX, -menuY);
      this.drawStarship(ctx, menuX, menuY, bank, tier, false, state.time);
      ctx.restore();

      ctx.restore();
      return;
    }

    // Gameplay dynamic ship position driven by live head pose
    const baseShipY = state.exercise.id === 'down' ? 0.40 : 0.67;
    let targetShipX = 0.5 - (state.pose.yaw * 0.008 + state.pose.roll * 0.0085);
    let targetShipY = baseShipY + state.pose.pitch * 0.0065;
    targetShipX = Math.max(0.16, Math.min(0.84, targetShipX));
    targetShipY = Math.max(0.28, Math.min(0.80, targetShipY));

    const lerp = Math.min(1, dt * 8.5);
    this.shipX += (targetShipX - this.shipX) * lerp;
    this.shipY += (targetShipY - this.shipY) * lerp;

    const sx = this.shipX * w;
    const sy = this.shipY * h;

    // Monster position (gentle hover)
    const mx = state.exercise.targetPos.x * w + Math.sin(state.time * 2.1) * 8;
    const my = state.exercise.targetPos.y * h + Math.cos(state.time * 2.6) * 7;

    // Orient ship toward monster when locked, else bank smoothly with head
    let desiredAngle = -(state.pose.roll * 0.9 + state.pose.yaw * 0.45) * (Math.PI / 180);
    if (state.phase === 'playing' && state.monsterAlive && state.isLocked) {
      desiredAngle = Math.atan2(my - sy, mx - sx) + Math.PI / 2;
    } else if (state.phase === 'playing' && state.exercise.id === 'down') {
      desiredAngle = Math.PI * 0.5 * Math.min(1, Math.max(0, state.pose.pitch / 18)) * 2;
    }
    this.shipAngle += (desiredAngle - this.shipAngle) * Math.min(1, dt * 9);

    // 4. Draw directional guidance beam/arrow when playing & not yet locked
    if (state.phase === 'playing' && state.monsterAlive && !state.isLocked) {
      this.drawGuidanceArrow(ctx, sx, sy, mx, my, state.exercise.accentColor, state.time, state.angleProgress);
    }

    // 5. Draw active laser beams when locked!
    if (state.phase === 'playing' && state.monsterAlive && state.isLocked) {
      this.drawLaserBeams(ctx, sx, sy, mx, my, tier, state.holdProgress, state.time, state.exercise.isBoss);
      // Hit spark particles
      if (Math.random() < 0.65) {
        const ang = Math.random() * Math.PI * 2;
        this.particles.push({
          x: mx + (Math.random() - 0.5) * 26,
          y: my + (Math.random() - 0.5) * 26,
          vx: Math.cos(ang) * (50 + Math.random() * 80),
          vy: Math.sin(ang) * (50 + Math.random() * 80),
          life: 0,
          maxLife: 0.28 + Math.random() * 0.2,
          color: tier.beamColor,
          size: 2.5 + Math.random() * 2.5,
        });
      }
    }

    // 6. Draw Monster & Target Lock Reticle + 5s Hold Progress Ring
    if ((state.phase === 'playing' || state.phase === 'return_center') && state.monsterAlive) {
      this.drawMonster(
        ctx,
        mx,
        my,
        state.exercise,
        state.monsterHp,
        state.isLocked,
        state.time
      );
      this.drawLockReticle(
        ctx,
        mx,
        my,
        state.exercise.isBoss ? 66 : 48,
        state.exercise.accentColor,
        state.isLocked,
        state.holdProgress,
        state.exercise.holdSeconds,
        state.time
      );
    }

    // 7. Draw Stage 7 Isometric Aura around ship when locked on 抱头对抗
    if (state.phase === 'playing' && state.exercise.id === 'resist') {
      ctx.save();
      const pulse = 52 + Math.sin(state.time * 8) * 6 + state.holdProgress * 18;
      ctx.beginPath();
      ctx.arc(sx, sy, pulse, 0, Math.PI * 2);
      ctx.strokeStyle = state.isLocked ? '#facc15' : '#f472b666';
      ctx.lineWidth = state.isLocked ? 4 : 2;
      ctx.stroke();
      ctx.restore();
    }

    // 8. Draw Starfighter (evolves with shipLevel!)
    this.drawStarship(ctx, sx, sy, this.shipAngle, tier, state.isLocked, state.time);

    // 9. Update & Draw Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.96;
      p.vy *= 0.96;
      const alpha = 1 - p.life / p.maxLife;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 10. Floating combat texts
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.life += dt;
      if (t.life >= t.maxLife) {
        this.texts.splice(i, 1);
        continue;
      }
      t.y -= 42 * dt;
      const alpha = Math.min(1, (1 - t.life / t.maxLife) * 1.4);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = 'bold 22px "Microsoft YaHei", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = t.color;
      ctx.shadowColor = t.color;
      ctx.shadowBlur = 12;
      ctx.fillText(t.text, t.x, t.y);
      ctx.restore();
    }

    ctx.restore();
  }

  private drawGuidanceArrow(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    mx: number,
    my: number,
    color: string,
    time: number,
    angleProgress: number
  ) {
    ctx.save();
    ctx.strokeStyle = `${color}66`;
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 8]);
    ctx.lineDashOffset = -time * 40;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(mx, my);
    ctx.stroke();

    // Progress dot traveling along guide line
    const px = sx + (mx - sx) * Math.min(0.85, Math.max(0.15, angleProgress));
    const py = sy + (my - sy) * Math.min(0.85, Math.max(0.15, angleProgress));
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawLaserBeams(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    mx: number,
    my: number,
    tier: ReturnType<typeof getShipTier>,
    holdProgress: number,
    time: number,
    isBoss?: boolean
  ) {
    ctx.save();
    const beamColor = tier.level >= 6
      ? `hsl(${(time * 180) % 360}, 95%, 65%)`
      : isBoss
        ? '#facc15'
        : tier.beamColor;

    const pulse = Math.sin(time * 32) * 2.5;
    const baseWidth = (isBoss ? 14 : 9) + tier.cannons * 1.6 + holdProgress * 5 + pulse;

    // Outer glow beam
    ctx.lineCap = 'round';
    ctx.strokeStyle = beamColor;
    ctx.shadowColor = beamColor;
    ctx.shadowBlur = 24;
    ctx.globalAlpha = 0.78;
    ctx.lineWidth = baseWidth;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(mx, my);
    ctx.stroke();

    // Inner white-hot core
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(3, baseWidth * 0.36);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(mx, my);
    ctx.stroke();

    // Extra side beams for upgraded tiers (Lv.2+)
    if (tier.cannons >= 2) {
      const ang = Math.atan2(my - sy, mx - sx) + Math.PI / 2;
      const spread = 18;
      for (const side of [-1, 1]) {
        const ox = Math.cos(ang) * spread * side;
        const oy = Math.sin(ang) * spread * side;
        ctx.strokeStyle = tier.primaryColor;
        ctx.lineWidth = 3.2;
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        ctx.moveTo(sx + ox, sy + oy);
        ctx.lineTo(mx, my);
        ctx.stroke();
      }
    }

    // Orbital drones firing extra lasers (Lv.4+)
    if (tier.drones > 0) {
      for (let i = 0; i < tier.drones; i++) {
        const da = time * 2.6 + (i * Math.PI * 2) / tier.drones;
        const dx = sx + Math.cos(da) * 52;
        const dy = sy + Math.sin(da) * 32;
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(dx, dy);
        ctx.lineTo(mx, my);
        ctx.stroke();
      }
    }

    // Impact glow ring on monster
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(mx, my, 10 + Math.abs(pulse) * 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawMonster(
    ctx: CanvasRenderingContext2D,
    mx: number,
    my: number,
    ex: ExerciseSpec,
    hp: number,
    isHit: boolean,
    time: number
  ) {
    ctx.save();
    const r = ex.isBoss ? 48 : 32;
    const jitterX = isHit ? (Math.random() - 0.5) * 5 : 0;
    const jitterY = isHit ? (Math.random() - 0.5) * 5 : 0;
    ctx.translate(mx + jitterX, my + jitterY);

    // Animated tentacles / spines
    const spikes = ex.isBoss ? 12 : 8;
    for (let i = 0; i < spikes; i++) {
      const ang = (i * Math.PI * 2) / spikes + time * (ex.isBoss ? 0.9 : 1.4);
      const len = r * (1.28 + 0.14 * Math.sin(time * 5 + i));
      ctx.strokeStyle = ex.monsterColor;
      ctx.lineWidth = ex.isBoss ? 6 : 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * r * 0.7, Math.sin(ang) * r * 0.7);
      ctx.lineTo(Math.cos(ang) * len, Math.sin(ang) * len);
      ctx.stroke();
    }

    // Body orb
    const grad = ctx.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.15, 0, 0, r);
    grad.addColorStop(0, isHit ? '#ffffff' : '#fda4af');
    grad.addColorStop(0.55, isHit ? '#ffe4e6' : ex.monsterColor);
    grad.addColorStop(1, '#31102f');
    ctx.fillStyle = grad;
    ctx.shadowColor = ex.monsterColor;
    ctx.shadowBlur = isHit ? 28 : 16;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Boss crown
    if (ex.isBoss) {
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.moveTo(-22, -r + 4);
      ctx.lineTo(-14, -r - 18);
      ctx.lineTo(0, -r - 4);
      ctx.lineTo(14, -r - 18);
      ctx.lineTo(22, -r + 4);
      ctx.closePath();
      ctx.fill();
    }

    // Eyes
    ctx.shadowBlur = 0;
    const er = r * 0.22;
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(side * r * 0.34, -r * 0.1, er, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isHit ? '#38efff' : '#fde047';
      ctx.beginPath();
      ctx.arc(side * r * 0.34, -r * 0.1, er * (isHit ? 0.55 : 0.42), 0, Math.PI * 2);
      ctx.fill();
    }

    // Mouth
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    if (isHit) {
      ctx.arc(0, r * 0.3, r * 0.2, 0, Math.PI * 2);
    } else {
      ctx.arc(0, r * 0.38, r * 0.32, Math.PI * 1.15, Math.PI * 1.85);
    }
    ctx.stroke();

    // HP Bar above monster
    const bw = r * 2.4;
    const bh = 8;
    const by = -r - (ex.isBoss ? 32 : 20);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.beginPath();
    ctx.roundRect(-bw / 2, by, bw, bh, 4);
    ctx.fill();
    ctx.fillStyle = ex.isBoss ? '#facc15' : '#fb7185';
    ctx.beginPath();
    ctx.roundRect(-bw / 2, by, bw * Math.max(0, Math.min(1, hp)), bh, 4);
    ctx.fill();

    ctx.restore();
  }

  private drawLockReticle(
    ctx: CanvasRenderingContext2D,
    mx: number,
    my: number,
    radius: number,
    color: string,
    isLocked: boolean,
    holdProgress: number,
    holdSeconds: number,
    time: number
  ) {
    ctx.save();
    ctx.translate(mx, my);

    // Rotating dashed targeting ring
    ctx.save();
    ctx.rotate(time * (isLocked ? 2.4 : 0.7));
    ctx.strokeStyle = isLocked ? '#facc15' : `${color}aa`;
    ctx.lineWidth = isLocked ? 3 : 2;
    ctx.setLineDash([12, 10]);
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Solid 5-second radial hold progress arc
    if (holdProgress > 0.005) {
      ctx.strokeStyle = '#34d399';
      ctx.shadowColor = '#34d399';
      ctx.shadowBlur = 14;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, radius + 9, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, holdProgress));
      ctx.stroke();

      // Remaining seconds badge below monster
      const rem = Math.max(0, holdSeconds * (1 - holdProgress));
      ctx.shadowBlur = 0;
      ctx.font = 'bold 20px "Microsoft YaHei", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`保持 ${rem.toFixed(1)}s`, 0, radius + 34);
    }
    ctx.restore();
  }

  private drawStarship(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    angle: number,
    tier: ReturnType<typeof getShipTier>,
    isFiring: boolean,
    time: number
  ) {
    ctx.save();
    ctx.translate(sx, sy);

    // Lv.4+ Energy Shield Aura
    if (tier.level >= 4) {
      ctx.save();
      ctx.strokeStyle = `${tier.primaryColor}55`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, 44 + Math.sin(time * 5) * 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Lv.4+ Orbiting Wingman Drones
    if (tier.drones > 0) {
      for (let i = 0; i < tier.drones; i++) {
        const da = time * 2.6 + (i * Math.PI * 2) / tier.drones;
        const dx = Math.cos(da) * 52;
        const dy = Math.sin(da) * 32;
        ctx.fillStyle = '#facc15';
        ctx.shadowColor = '#facc15';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(dx, dy, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(dx, dy, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.shadowBlur = 0;
    }

    ctx.rotate(angle);

    // Thruster flames
    const flameLen = (isFiring ? 34 : 20) + Math.sin(time * 40) * 6;
    const drawFlame = (ox: number, oy: number, wFlame: number, hFlame: number) => {
      ctx.fillStyle = '#fb923c';
      ctx.beginPath();
      ctx.moveTo(ox - wFlame, oy);
      ctx.lineTo(ox + wFlame, oy);
      ctx.lineTo(ox, oy + hFlame);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.moveTo(ox - wFlame * 0.5, oy);
      ctx.lineTo(ox + wFlame * 0.5, oy);
      ctx.lineTo(ox, oy + hFlame * 0.65);
      ctx.closePath();
      ctx.fill();
    };
    drawFlame(0, 22, 8, flameLen);
    if (tier.level >= 2) {
      drawFlame(-16, 20, 4.5, flameLen * 0.72);
      drawFlame(16, 20, 4.5, flameLen * 0.72);
    }

    // Swept Wings (grow more epic per ship level!)
    const wingSpan = 30 + Math.min(tier.level, 6) * 4.5;
    ctx.fillStyle = '#172554';
    ctx.strokeStyle = tier.primaryColor;
    ctx.lineWidth = 2.2;
    ctx.shadowColor = tier.primaryColor;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(0, -28);
    ctx.lineTo(wingSpan, 14);
    ctx.lineTo(wingSpan - 8, 24);
    ctx.lineTo(12, 16);
    ctx.lineTo(-12, 16);
    ctx.lineTo(-wingSpan + 8, 24);
    ctx.lineTo(-wingSpan, 14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Forward swept blades for Lv.3+
    if (tier.level >= 3) {
      ctx.fillStyle = tier.secondaryColor;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * 16, -8);
        ctx.lineTo(side * (wingSpan - 4), -16);
        ctx.lineTo(side * (wingSpan - 8), 8);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Main Fuselage
    const bodyGrad = ctx.createLinearGradient(0, -38, 0, 24);
    bodyGrad.addColorStop(0, '#ffffff');
    bodyGrad.addColorStop(0.5, '#cbd5e1');
    bodyGrad.addColorStop(1, '#475569');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.moveTo(0, -38);
    ctx.lineTo(14, 10);
    ctx.lineTo(9, 24);
    ctx.lineTo(-9, 24);
    ctx.lineTo(-14, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Glowing Cockpit Canopy
    ctx.fillStyle = tier.primaryColor;
    ctx.beginPath();
    ctx.moveTo(0, -20);
    ctx.lineTo(6.5, -2);
    ctx.lineTo(0, 8);
    ctx.lineTo(-6.5, -2);
    ctx.closePath();
    ctx.fill();

    // Lv.5+ Wingtip Golden Cannons
    if (tier.level >= 5) {
      ctx.fillStyle = '#facc15';
      for (const side of [-1, 1]) {
        ctx.fillRect(side * (wingSpan - 4) - 2, -10, 4, 22);
      }
    }

    ctx.restore();
  }
}
