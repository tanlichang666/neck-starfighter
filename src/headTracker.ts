import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import type { HeadPose } from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function resolveAssetUrl(relPath: string): string {
  // Always resolve relative to directory (handles URLs with or without trailing slash)
  const href = window.location.href.split('#')[0].split('?')[0];
  const dirHref = href.endsWith('/') || href.endsWith('.html') ? href : `${href}/`;
  return new URL(relPath, dirHref).href;
}

export class HeadTracker {
  private landmarker: FaceLandmarker | null = null;
  private visionFileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;

  private lastDetectMs = 0;
  private lastTimestampMs = 0;
  private usingCpuFallback = false;
  private consecutiveErrors = 0;
  private recovering = false;

  // Smoothed raw angles
  private smoothPitch = 0;
  private smoothYaw = 0;
  private smoothRoll = 0;
  private initialized = false;
  private lastDetected = false;
  private lastFaceCenter = { x: 0.5, y: 0.5 };
  private lastFaceScale = 0;
  private lastLandmarks: Array<{ x: number; y: number; z: number }> | undefined;

  // Baseline neutral pose (set during 3-second calibration)
  private basePitch = 0;
  private baseYaw = 0;
  private baseRoll = 0;

  // History for stability check
  private recentHistory: Array<{ p: number; y: number; r: number }> = [];

  // Simulated pose for Demo / No-Camera fallback mode
  public simulationMode = false;
  private simPose = { pitch: 0, yaw: 0, roll: 0 };

  public isLoaded = false;
  public lastError = '';

  public async loadModel(onStatus?: (msg: string) => void): Promise<void> {
    if (this.landmarker) return;
    onStatus?.('正在加载 AI 面部识别引擎...');
    const wasmUrl = resolveAssetUrl('./mediapipe/wasm');
    const modelUrl = resolveAssetUrl('./mediapipe/face_landmarker.task');

    this.visionFileset = await FilesetResolver.forVisionTasks(wasmUrl);
    await this.createLandmarker(modelUrl, 'GPU');
    this.isLoaded = true;
  }

  private async createLandmarker(modelUrl: string, preferredDelegate: 'GPU' | 'CPU') {
    if (!this.visionFileset) return;
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {}
      this.landmarker = null;
    }

    const opts = (delegate: 'GPU' | 'CPU') => ({
      baseOptions: {
        modelAssetPath: modelUrl,
        delegate,
      },
      runningMode: 'VIDEO' as const,
      numFaces: 1,
      minFaceDetectionConfidence: 0.35,
      minFacePresenceConfidence: 0.35,
      minTrackingConfidence: 0.35,
      outputFacialTransformationMatrixes: false,
    });

    if (preferredDelegate === 'GPU') {
      try {
        this.landmarker = await FaceLandmarker.createFromOptions(this.visionFileset, opts('GPU'));
        this.usingCpuFallback = false;
        return;
      } catch {
        // fall through to CPU
      }
    }
    this.landmarker = await FaceLandmarker.createFromOptions(this.visionFileset, opts('CPU'));
    this.usingCpuFallback = true;
  }

  private async switchToCpuFallback() {
    if (this.usingCpuFallback || this.recovering || !this.visionFileset) return;
    this.recovering = true;
    try {
      const modelUrl = resolveAssetUrl('./mediapipe/face_landmarker.task');
      await this.createLandmarker(modelUrl, 'CPU');
      this.consecutiveErrors = 0;
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e);
    } finally {
      this.recovering = false;
    }
  }

  public async startCamera(videoEl: HTMLVideoElement): Promise<void> {
    this.video = videoEl;
    this.simulationMode = false;
    this.lastError = '';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('当前浏览器不支持摄像头，请用 Safari / Chrome 打开 HTTPS 网址，或在设置中开启模拟体验。');
    }

    // Stop any previous stream cleanly
    this.stopCamera();

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'user' },
        width: { ideal: 480 },
        height: { ideal: 640 },
        frameRate: { ideal: 30 },
      },
      audio: false,
    });
    this.stream = stream;
    videoEl.srcObject = stream;
    videoEl.setAttribute('playsinline', 'true');
    videoEl.setAttribute('webkit-playsinline', 'true');
    videoEl.muted = true;
    await videoEl.play();

    // Wait until actual video dimensions are ready (critical on iOS Safari!)
    await new Promise<void>((resolve) => {
      if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        resolve();
        return;
      }
      const onReady = () => {
        if (videoEl.videoWidth > 0) {
          videoEl.removeEventListener('loadeddata', onReady);
          videoEl.removeEventListener('playing', onReady);
          resolve();
        }
      };
      videoEl.addEventListener('loadeddata', onReady);
      videoEl.addEventListener('playing', onReady);
      setTimeout(resolve, 1500);
    });

    this.initialized = false;
    this.lastDetected = false;
    this.recentHistory = [];
    this.lastDetectMs = 0;
  }

  public attachVideoElement(videoEl: HTMLVideoElement) {
    if (this.stream && videoEl.srcObject !== this.stream) {
      videoEl.srcObject = this.stream;
      videoEl.setAttribute('playsinline', 'true');
      videoEl.setAttribute('webkit-playsinline', 'true');
      videoEl.muted = true;
      videoEl.play().catch(() => {});
    }
    this.video = videoEl;
  }

  public stopCamera() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
    this.lastDetected = false;
  }

  public enableSimulationMode() {
    this.stopCamera();
    this.simulationMode = true;
    this.simPose = { pitch: 0, yaw: 0, roll: 0 };
    this.basePitch = 0;
    this.baseYaw = 0;
    this.baseRoll = 0;
  }

  public setSimPose(pitch: number, yaw: number, roll: number) {
    this.simPose = { pitch, yaw, roll };
  }

  public captureBaseline() {
    if (this.simulationMode) {
      this.basePitch = 0;
      this.baseYaw = 0;
      this.baseRoll = 0;
      return;
    }
    this.basePitch = this.smoothPitch;
    this.baseYaw = this.smoothYaw;
    this.baseRoll = this.smoothRoll;
  }

  public detect(): HeadPose {
    if (this.simulationMode) {
      return {
        pitch: this.simPose.pitch,
        yaw: this.simPose.yaw,
        roll: this.simPose.roll,
        detected: true,
        stability: 0.98,
        faceCenter: { x: 0.5, y: 0.5 },
        faceScale: 0.42,
      };
    }

    if (
      !this.landmarker ||
      !this.video ||
      this.recovering ||
      this.video.readyState < 2 ||
      this.video.videoWidth === 0 ||
      this.video.videoHeight === 0
    ) {
      return {
        pitch: this.smoothPitch - this.basePitch,
        yaw: this.smoothYaw - this.baseYaw,
        roll: this.smoothRoll - this.baseRoll,
        detected: false,
        stability: 0,
        faceCenter: this.lastFaceCenter,
        faceScale: 0,
      };
    }

    const nowMs = performance.now();
    // Run AI detection up to ~28 fps instead of gating on unreliable mobile video.currentTime
    if (nowMs - this.lastDetectMs < 35) {
      return {
        pitch: this.smoothPitch - this.basePitch,
        yaw: this.smoothYaw - this.baseYaw,
        roll: this.smoothRoll - this.baseRoll,
        detected: this.lastDetected,
        stability: this.computeStability(),
        faceCenter: this.lastFaceCenter,
        faceScale: this.lastFaceScale,
        landmarks: this.lastLandmarks,
      };
    }
    this.lastDetectMs = nowMs;

    // Strictly monotonic integer timestamp required by MediaPipe VIDEO mode
    const ts = Math.max(this.lastTimestampMs + 1, Math.round(nowMs));
    this.lastTimestampMs = ts;

    let result;
    try {
      result = this.landmarker.detectForVideo(this.video, ts);
      this.consecutiveErrors = 0;
    } catch (e) {
      this.consecutiveErrors++;
      this.lastError = e instanceof Error ? e.message : String(e);
      if (this.consecutiveErrors >= 3 && !this.usingCpuFallback) {
        this.switchToCpuFallback();
      }
      return {
        pitch: this.smoothPitch - this.basePitch,
        yaw: this.smoothYaw - this.baseYaw,
        roll: this.smoothRoll - this.baseRoll,
        detected: this.lastDetected,
        stability: this.computeStability(),
        faceCenter: this.lastFaceCenter,
        faceScale: this.lastFaceScale,
      };
    }

    if (!result.faceLandmarks || result.faceLandmarks.length === 0) {
      this.lastDetected = false;
      this.lastLandmarks = undefined;
      return {
        pitch: this.smoothPitch - this.basePitch,
        yaw: this.smoothYaw - this.baseYaw,
        roll: this.smoothRoll - this.baseRoll,
        detected: false,
        stability: 0,
        faceCenter: this.lastFaceCenter,
        faceScale: 0,
      };
    }

    const lm = result.faceLandmarks[0];
    this.lastDetected = true;
    this.lastLandmarks = lm;

    const rEye = lm[33];
    const lEye = lm[263];
    const nose = lm[1];
    const forehead = lm[10];
    const chin = lm[152];
    const rCheek = lm[234];
    const lCheek = lm[454];

    const aspect = this.video.videoWidth / Math.max(1, this.video.videoHeight);

    // 1) ROLL (左侧屈 = positive, 右侧屈 = negative)
    const eyeDx = (lEye.x - rEye.x) * aspect;
    const eyeDy = lEye.y - rEye.y;
    const rawRoll = (Math.atan2(eyeDy, Math.max(0.001, eyeDx)) * 180) / Math.PI;

    // 2) YAW (左旋 = positive, 右旋 = negative)
    const midCheekX = (lCheek.x + rCheek.x) * 0.5;
    const halfW = Math.max(0.02, Math.abs(lCheek.x - rCheek.x) * 0.5);
    const yawOffset = clamp((nose.x - midCheekX) / halfW, -1.2, 1.2);
    const geomYaw = (Math.asin(clamp(yawOffset * 0.85, -0.99, 0.99)) * 180) / Math.PI;
    const cheekDz = (lCheek.z - rCheek.z) * aspect;
    const zYaw = (Math.atan2(cheekDz, Math.max(0.03, halfW * 2 * aspect)) * 180) / Math.PI;
    const rawYaw = geomYaw * 0.65 + zYaw * 0.35;

    // 3) PITCH (低头 = positive, 仰头 = negative)
    const faceDy = Math.max(0.04, chin.y - forehead.y);
    const faceDz = (chin.z - forehead.z) * aspect;
    const zPitch = (Math.atan2(faceDz, faceDy) * 180) / Math.PI;
    const noseRatio = (nose.y - forehead.y) / faceDy;
    const ratioPitch = (noseRatio - 0.56) * 125;
    const rawPitch = zPitch * 0.62 + ratioPitch * 0.38;

    // Smooth with EMA
    const alpha = 0.25;
    if (!this.initialized) {
      this.smoothPitch = rawPitch;
      this.smoothYaw = rawYaw;
      this.smoothRoll = rawRoll;
      this.initialized = true;
    } else {
      this.smoothPitch += (rawPitch - this.smoothPitch) * alpha;
      this.smoothYaw += (rawYaw - this.smoothYaw) * alpha;
      this.smoothRoll += (rawRoll - this.smoothRoll) * alpha;
    }

    this.recentHistory.push({ p: this.smoothPitch, y: this.smoothYaw, r: this.smoothRoll });
    if (this.recentHistory.length > 14) {
      this.recentHistory.shift();
    }

    this.lastFaceCenter = {
      x: 1 - nose.x,
      y: (forehead.y + chin.y) * 0.5,
    };
    this.lastFaceScale = faceDy;

    return {
      pitch: this.smoothPitch - this.basePitch,
      yaw: this.smoothYaw - this.baseYaw,
      roll: this.smoothRoll - this.baseRoll,
      detected: true,
      stability: this.computeStability(),
      faceCenter: this.lastFaceCenter,
      faceScale: faceDy,
      landmarks: lm,
    };
  }

  private computeStability(): number {
    // Be forgiving during initial frames & handheld smartphone micro-sway
    if (this.recentHistory.length < 4) return 0.85;
    let sumP = 0, sumY = 0, sumR = 0;
    for (const h of this.recentHistory) {
      sumP += h.p;
      sumY += h.y;
      sumR += h.r;
    }
    const n = this.recentHistory.length;
    const mp = sumP / n, my = sumY / n, mr = sumR / n;
    let variance = 0;
    for (const h of this.recentHistory) {
      variance += (h.p - mp) ** 2 + (h.y - my) ** 2 + (h.r - mr) ** 2;
    }
    const rms = Math.sqrt(variance / n);
    // rms < 5 deg (normal handheld steadiness) => >= 0.75; rms > 14 deg (actively shaking head) => 0
    return clamp(1 - (rms - 3.0) / 12.0, 0, 1);
  }
}
