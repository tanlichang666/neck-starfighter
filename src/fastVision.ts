import type { HeadPose } from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

interface PatchTemplate {
  cx: number;
  cy: number;
  halfW: number;
  halfH: number;
  data: Uint8Array;
  mean: number;
}

/**
 * Zero-download, <1ms/frame pure-JS front-camera head pose tracker.
 * Works immediately in WeChat, iOS Safari, Android Chrome, and slow mobile networks
 * without waiting for heavy WASM / ML model downloads.
 */
export class FastVisionTracker {
  private readonly W = 96;
  private readonly H = 128;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  private currGray = new Uint8Array(96 * 128);
  private prevGray = new Uint8Array(96 * 128);
  private hasPrev = false;

  // Baseline templates captured during calibration
  private centerTpl: PatchTemplate | null = null;
  private eyeBandTpl: PatchTemplate | null = null;
  private leftEyeTpl: PatchTemplate | null = null;
  private rightEyeTpl: PatchTemplate | null = null;
  private topTpl: PatchTemplate | null = null;
  private botTpl: PatchTemplate | null = null;

  private baseFaceX = 48;
  private baseFaceY = 62;
  private baseSkinCy = 62;
  private calibrated = false;

  // Smoothed outputs
  private smoothPitch = 0;
  private smoothYaw = 0;
  private smoothRoll = 0;
  private lastCenter = { x: 0.5, y: 0.5 };
  private motionHistory: number[] = [];

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.W;
    this.canvas.height = this.H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;
  }

  public reset() {
    this.calibrated = false;
    this.centerTpl = null;
    this.eyeBandTpl = null;
    this.hasPrev = false;
    this.smoothPitch = 0;
    this.smoothYaw = 0;
    this.smoothRoll = 0;
    this.motionHistory = [];
  }

  private extractFrame(video: HTMLVideoElement): {
    faceDetected: boolean;
    skinCx: number;
    skinCy: number;
    skinRatio: number;
    motion: number;
  } {
    const W = this.W;
    const H = this.H;

    // Preserve previous grayscale for frame-difference stability check
    this.prevGray.set(this.currGray);

    // Center-crop video to match 3:4 portrait aspect ratio cleanly
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const targetAspect = W / H;
    const videoAspect = vw / Math.max(1, vh);
    let sx = 0, sy = 0, sw = vw, sh = vh;
    if (videoAspect > targetAspect) {
      sw = vh * targetAspect;
      sx = (vw - sw) * 0.5;
    } else {
      sh = vw / targetAspect;
      sy = (vh - sh) * 0.5;
    }

    this.ctx.drawImage(video, sx, sy, sw, sh, 0, 0, W, H);
    const imgData = this.ctx.getImageData(0, 0, W, H).data;

    let skinCount = 0;
    let sumX = 0;
    let sumY = 0;
    let centerPixels = 0;
    let edgeEnergy = 0;
    let diffSum = 0;
    let diffCount = 0;

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const idx = y * W + x;
        const p = idx * 4;
        const r = imgData[p];
        const g = imgData[p + 1];
        const b = imgData[p + 2];

        // Luma
        const lum = (r * 77 + g * 150 + b * 29) >> 8;
        this.currGray[idx] = lum;

        // Check inside central face oval region
        const nx = (x - W * 0.5) / (W * 0.36);
        const ny = (y - H * 0.48) / (H * 0.36);
        if (nx * nx + ny * ny <= 1.0) {
          centerPixels++;
          if (this.hasPrev) {
            diffSum += Math.abs(lum - this.prevGray[idx]);
            diffCount++;
          }
          if (x > 0) {
            edgeEnergy += Math.abs(lum - this.currGray[idx - 1]);
          }
          // Broad YCbCr skin detector (handles warm/cool indoor lighting & glasses)
          const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          if (lum > 38 && cb >= 72 && cb <= 134 && cr >= 127 && cr <= 180) {
            skinCount++;
            sumX += x;
            sumY += y;
          }
        }
      }
    }

    this.hasPrev = true;
    const skinRatio = skinCount / Math.max(1, centerPixels);
    const avgEdge = edgeEnergy / Math.max(1, centerPixels);
    const motion = diffCount > 0 ? diffSum / diffCount : 0;

    // Face is present if central oval has meaningful skin pixels OR clear facial contrast (for dim/backlit scenes)
    const faceDetected = (skinRatio >= 0.09 && avgEdge >= 2.2) || (skinRatio >= 0.04 && avgEdge >= 4.2);
    const skinCx = skinCount > 20 ? sumX / skinCount : W * 0.5;
    const skinCy = skinCount > 20 ? sumY / skinCount : H * 0.48;

    return { faceDetected, skinCx, skinCy, skinRatio, motion };
  }

  private extractPatch(cx: number, cy: number, halfW: number, halfH: number): PatchTemplate {
    const W = this.W;
    const H = this.H;
    const cxi = clamp(Math.round(cx), halfW + 1, W - halfW - 2);
    const cyi = clamp(Math.round(cy), halfH + 1, H - halfH - 2);
    const pw = halfW * 2 + 1;
    const ph = halfH * 2 + 1;
    const data = new Uint8Array(pw * ph);
    let sum = 0;
    let k = 0;
    for (let dy = -halfH; dy <= halfH; dy++) {
      const rowOff = (cyi + dy) * W;
      for (let dx = -halfW; dx <= halfW; dx++) {
        const v = this.currGray[rowOff + (cxi + dx)];
        data[k++] = v;
        sum += v;
      }
    }
    return { cx: cxi, cy: cyi, halfW, halfH, data, mean: sum / data.length };
  }

  /** Zero-mean SAD patch matching (illumination-invariant) */
  private matchPatch(
    tpl: PatchTemplate,
    guessX: number,
    guessY: number,
    searchX: number,
    searchY: number,
    step = 2
  ): { x: number; y: number; score: number } {
    const W = this.W;
    const H = this.H;
    const hw = tpl.halfW;
    const hh = tpl.halfH;
    const pw = hw * 2 + 1;

    const minX = Math.max(hw + 1, Math.round(guessX - searchX));
    const maxX = Math.min(W - hw - 2, Math.round(guessX + searchX));
    const minY = Math.max(hh + 1, Math.round(guessY - searchY));
    const maxY = Math.min(H - hh - 2, Math.round(guessY + searchY));

    let bestX = clamp(Math.round(guessX), minX, maxX);
    let bestY = clamp(Math.round(guessY), minY, maxY);
    let bestSad = Infinity;

    const evalAt = (cx: number, cy: number, pxStep: number): number => {
      // Compute candidate patch mean first (fast)
      let cSum = 0;
      let count = 0;
      for (let dy = -hh; dy <= hh; dy += pxStep) {
        const rowOff = (cy + dy) * W;
        for (let dx = -hw; dx <= hw; dx += pxStep) {
          cSum += this.currGray[rowOff + cx + dx];
          count++;
        }
      }
      const cMean = cSum / Math.max(1, count);
      const meanDiff = cMean - tpl.mean;

      let sad = 0;
      for (let dy = -hh; dy <= hh; dy += pxStep) {
        const rowOff = (cy + dy) * W;
        const tRow = (dy + hh) * pw;
        for (let dx = -hw; dx <= hw; dx += pxStep) {
          const cv = this.currGray[rowOff + cx + dx];
          const tv = tpl.data[tRow + (dx + hw)];
          sad += Math.abs(cv - tv - meanDiff);
        }
      }
      return sad / Math.max(1, count);
    };

    // Coarse search
    for (let y = minY; y <= maxY; y += step) {
      for (let x = minX; x <= maxX; x += step) {
        const s = evalAt(x, y, 2);
        if (s < bestSad) {
          bestSad = s;
          bestX = x;
          bestY = y;
        }
      }
    }

    // Fine 1-pixel refinement around best match
    const fMinX = Math.max(minX, bestX - step);
    const fMaxX = Math.min(maxX, bestX + step);
    const fMinY = Math.max(minY, bestY - step);
    const fMaxY = Math.min(maxY, bestY + step);
    for (let y = fMinY; y <= fMaxY; y++) {
      for (let x = fMinX; x <= fMaxX; x++) {
        const s = evalAt(x, y, 1);
        if (s < bestSad) {
          bestSad = s;
          bestX = x;
          bestY = y;
        }
      }
    }

    return { x: bestX, y: bestY, score: bestSad };
  }

  public captureBaseline(video: HTMLVideoElement) {
    if (video.readyState < 2 || video.videoWidth === 0) return;
    const info = this.extractFrame(video);
    const cx = clamp(info.skinCx, 28, this.W - 28);
    const cy = clamp(info.skinCy, 34, this.H - 34);
    this.baseFaceX = cx;
    this.baseFaceY = cy;
    this.baseSkinCy = info.skinCy;

    // Extract 6 facial patches including a high-contrast eye-brow band (resists chin/neck downward drift on head tilt-up)
    this.centerTpl = this.extractPatch(cx, cy, 13, 14);
    this.eyeBandTpl = this.extractPatch(cx, cy - 7, 15, 6);
    this.leftEyeTpl = this.extractPatch(cx - 12, cy - 5, 8, 8);
    this.rightEyeTpl = this.extractPatch(cx + 12, cy - 5, 8, 8);
    this.topTpl = this.extractPatch(cx, cy - 17, 10, 7);
    this.botTpl = this.extractPatch(cx, cy + 16, 10, 7);

    this.calibrated = true;
    this.smoothPitch = 0;
    this.smoothYaw = 0;
    this.smoothRoll = 0;
  }

  public detect(video: HTMLVideoElement): HeadPose {
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return {
        pitch: this.smoothPitch,
        yaw: this.smoothYaw,
        roll: this.smoothRoll,
        detected: false,
        stability: 0,
        faceCenter: this.lastCenter,
        faceScale: 0,
      };
    }

    const info = this.extractFrame(video);
    this.motionHistory.push(info.motion);
    if (this.motionHistory.length > 10) this.motionHistory.shift();
    const avgMotion = this.motionHistory.reduce((a, b) => a + b, 0) / this.motionHistory.length;
    // Handheld steady camera typically has avgMotion ~1.5 - 6.0; active head shaking > 15
    const stability = clamp(1 - (avgMotion - 5.0) / 14.0, 0, 1);

    if (!this.calibrated || !this.centerTpl || !this.eyeBandTpl || !this.leftEyeTpl || !this.rightEyeTpl || !this.topTpl || !this.botTpl) {
      this.lastCenter = {
        x: 1 - info.skinCx / this.W,
        y: info.skinCy / this.H,
      };
      return {
        pitch: 0,
        yaw: 0,
        roll: 0,
        detected: info.faceDetected,
        stability,
        faceCenter: this.lastCenter,
        faceScale: Math.min(0.6, Math.sqrt(info.skinRatio)),
      };
    }

    // 1. Track main face center + high-contrast eye-brow band independently so looking UP never drifts downward onto neck/chin
    const mainMatch = this.matchPatch(this.centerTpl, this.baseFaceX, this.baseFaceY, 22, 24, 2);
    const eyeMatch = this.matchPatch(this.eyeBandTpl, this.eyeBandTpl.cx, this.eyeBandTpl.cy, 20, 24, 2);

    const dxMain = mainMatch.x - this.baseFaceX;
    const dxEye = eyeMatch.x - this.eyeBandTpl.cx;
    const dyMain = mainMatch.y - this.baseFaceY;
    const dyEye = eyeMatch.y - this.eyeBandTpl.cy;
    const dySkin = info.faceDetected ? clamp(info.skinCy - this.baseSkinCy, -18, 18) : dyEye;

    // Weight high-contrast eye-brow band heavily for pitch; prevent downward false-positive when eyes clearly move upward
    const eyeWeight = eyeMatch.score <= mainMatch.score + 4 ? 0.68 : 0.48;
    const dx = dxEye * 0.45 + dxMain * 0.55;
    let dy = dyEye * eyeWeight + dyMain * (1 - eyeWeight);
    if (dyEye <= -2.0 && dy > 0) {
      dy = dyEye * 0.8 + dySkin * 0.2;
    } else if (dySkin <= -2.5 && dyEye <= -1.0) {
      dy = Math.min(dy, (dyEye + dySkin) * 0.5);
    }

    // 2. Track left/right eye patches around translated face center for Roll (侧屈)
    const lMatch = this.matchPatch(
      this.leftEyeTpl,
      this.leftEyeTpl.cx + dx,
      this.leftEyeTpl.cy + dy,
      5,
      11,
      2
    );
    const rMatch = this.matchPatch(
      this.rightEyeTpl,
      this.rightEyeTpl.cx + dx,
      this.rightEyeTpl.cy + dy,
      5,
      11,
      2
    );
    const dyLeft = lMatch.y - (this.leftEyeTpl.cy + dy);
    const dyRight = rMatch.y - (this.rightEyeTpl.cy + dy);

    // 3. Track forehead vs chin horizontal shear for Roll reinforcement
    const tMatch = this.matchPatch(
      this.topTpl,
      this.topTpl.cx + dx,
      this.topTpl.cy + dy,
      12,
      5,
      2
    );
    const bMatch = this.matchPatch(
      this.botTpl,
      this.botTpl.cx + dx,
      this.botTpl.cy + dy,
      10,
      5,
      2
    );
    const dxShear = (tMatch.x - this.topTpl.cx) - (bMatch.x - this.botTpl.cx);

    // Convert pixel displacements to ergonomic degree-equivalent signals:
    // +pitch = 低头 (down), -pitch = 仰头 (up)
    const rawPitch = clamp(dy * 2.55, -45, 45);
    // +yaw = 左旋 (turn left -> moves +x in raw sensor), -yaw = 右旋
    const rawYaw = clamp(dx * 2.5, -50, 50);
    // +roll = 左侧屈 (subject's left side = raw right drops -> dyRight > dyLeft & forehead shifts +x)
    const eyeTiltDeg = (Math.atan2(dyRight - dyLeft, 24) * 180) / Math.PI;
    const shearDeg = clamp(dxShear * 2.0, -35, 35);
    const rawRoll = clamp(eyeTiltDeg * 0.68 + shearDeg * 0.55 + dx * 0.4, -45, 45);

    const alpha = 0.28;
    this.smoothPitch += (rawPitch - this.smoothPitch) * alpha;
    this.smoothYaw += (rawYaw - this.smoothYaw) * alpha;
    this.smoothRoll += (rawRoll - this.smoothRoll) * alpha;

    this.lastCenter = {
      x: 1 - mainMatch.x / this.W,
      y: mainMatch.y / this.H,
    };

    // Even if user turns far sideways/down where skin drops briefly, keep detected=true if template match is reasonable
    const matchGood = mainMatch.score < 38;
    return {
      pitch: this.smoothPitch,
      yaw: this.smoothYaw,
      roll: this.smoothRoll,
      detected: info.faceDetected || matchGood,
      stability,
      faceCenter: this.lastCenter,
      faceScale: 0.4,
    };
  }
}
