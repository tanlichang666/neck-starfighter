import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import type { HeadPose } from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class HeadTracker {
  private landmarker: FaceLandmarker | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private lastVideoTime = -1;

  // Smoothed raw angles
  private smoothPitch = 0;
  private smoothYaw = 0;
  private smoothRoll = 0;
  private initialized = false;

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

  public async loadModel(onStatus?: (msg: string) => void): Promise<void> {
    if (this.landmarker) return;
    onStatus?.('正在加载本地 AI 面部追踪引擎...');
    const baseUrl = new URL('./mediapipe/wasm', window.location.href).href;
    const modelUrl = new URL('./mediapipe/face_landmarker.task', window.location.href).href;

    const vision = await FilesetResolver.forVisionTasks(baseUrl);
    try {
      this.landmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: modelUrl,
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numFaces: 1,
        minFaceDetectionConfidence: 0.45,
        minFacePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
        outputFacialTransformationMatrixes: true,
      });
    } catch {
      // Fallback to CPU delegate on devices without WebGL2/GPU support
      this.landmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: modelUrl,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numFaces: 1,
        minFaceDetectionConfidence: 0.45,
        minFacePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
        outputFacialTransformationMatrixes: true,
      });
    }
    this.isLoaded = true;
  }

  public async startCamera(videoEl: HTMLVideoElement): Promise<void> {
    this.video = videoEl;
    this.simulationMode = false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('当前浏览器不支持摄像头 API，请使用 HTTPS 并在 Safari/Chrome 打开，或切换到模拟触控模式。');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'user' },
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30 },
      },
      audio: false,
    });
    this.stream = stream;
    videoEl.srcObject = stream;
    videoEl.setAttribute('playsinline', 'true');
    videoEl.muted = true;
    await videoEl.play();
    this.initialized = false;
    this.recentHistory = [];
  }

  public stopCamera() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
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

    if (!this.landmarker || !this.video || this.video.readyState < 2) {
      return {
        pitch: this.smoothPitch - this.basePitch,
        yaw: this.smoothYaw - this.baseYaw,
        roll: this.smoothRoll - this.baseRoll,
        detected: false,
        stability: 0,
        faceCenter: { x: 0.5, y: 0.5 },
        faceScale: 0,
      };
    }

    const nowMs = performance.now();
    if (this.video.currentTime === this.lastVideoTime) {
      return {
        pitch: this.smoothPitch - this.basePitch,
        yaw: this.smoothYaw - this.baseYaw,
        roll: this.smoothRoll - this.baseRoll,
        detected: this.initialized,
        stability: this.computeStability(),
        faceCenter: { x: 0.5, y: 0.5 },
        faceScale: 0.35,
      };
    }
    this.lastVideoTime = this.video.currentTime;

    const result = this.landmarker.detectForVideo(this.video, nowMs);
    if (!result.faceLandmarks || result.faceLandmarks.length === 0) {
      return {
        pitch: this.smoothPitch - this.basePitch,
        yaw: this.smoothYaw - this.baseYaw,
        roll: this.smoothRoll - this.baseRoll,
        detected: false,
        stability: 0,
        faceCenter: { x: 0.5, y: 0.5 },
        faceScale: 0,
      };
    }

    const lm = result.faceLandmarks[0];
    // Key anatomical landmarks in raw (unmirrored) front-camera image coordinates:
    // 33: subject's right eye outer (smaller x), 263: subject's left eye outer (larger x)
    // 1: nose tip, 10: forehead top, 152: chin bottom
    // 234: subject's right cheek/tragus (smaller x), 454: subject's left cheek/tragus (larger x)
    const rEye = lm[33];
    const lEye = lm[263];
    const nose = lm[1];
    const forehead = lm[10];
    const chin = lm[152];
    const rCheek = lm[234];
    const lCheek = lm[454];

    const aspect = this.video.videoWidth / Math.max(1, this.video.videoHeight);

    // 1) ROLL (左侧屈 = positive, 右侧屈 = negative)
    // When left ear tilts toward left shoulder, lEye(263) drops (y increases) relative to rEye(33)
    const eyeDx = (lEye.x - rEye.x) * aspect;
    const eyeDy = lEye.y - rEye.y;
    const rawRoll = (Math.atan2(eyeDy, Math.max(0.001, eyeDx)) * 180) / Math.PI;

    // 2) YAW (左旋 = positive, 右旋 = negative)
    // Subject turning head to their left pushes nose toward lCheek(454) (larger x)
    // and moves lCheek farther (+z) while rCheek comes closer (-z)
    const midCheekX = (lCheek.x + rCheek.x) * 0.5;
    const halfW = Math.max(0.02, Math.abs(lCheek.x - rCheek.x) * 0.5);
    const yawOffset = clamp((nose.x - midCheekX) / halfW, -1.2, 1.2);
    const geomYaw = (Math.asin(clamp(yawOffset * 0.85, -0.99, 0.99)) * 180) / Math.PI;
    // Also cross-blend with 3D Z depth of cheeks
    const cheekDz = (lCheek.z - rCheek.z) * aspect;
    const zYaw = (Math.atan2(cheekDz, Math.max(0.03, halfW * 2 * aspect)) * 180) / Math.PI;
    const rawYaw = geomYaw * 0.65 + zYaw * 0.35;

    // 3) PITCH (低头 = positive, 仰头 = negative)
    // Combine 3D forehead->chin tilt with 2D nose vertical projection ratio
    const faceDy = Math.max(0.04, chin.y - forehead.y);
    const faceDz = (chin.z - forehead.z) * aspect;
    const zPitch = (Math.atan2(faceDz, faceDy) * 180) / Math.PI;
    const noseRatio = (nose.y - forehead.y) / faceDy; // ~0.58 neutral; larger when nodding down, smaller when looking up
    const ratioPitch = (noseRatio - 0.56) * 135;
    const rawPitch = zPitch * 0.6 + ratioPitch * 0.4;

    // Smooth with EMA (fast enough to feel crisp, smooth enough to kill jitter)
    const alpha = 0.28;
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
    if (this.recentHistory.length > 22) {
      this.recentHistory.shift();
    }

    const faceCenter = {
      x: 1 - nose.x, // mirrored screen X for user preview
      y: (forehead.y + chin.y) * 0.5,
    };

    return {
      pitch: this.smoothPitch - this.basePitch,
      yaw: this.smoothYaw - this.baseYaw,
      roll: this.smoothRoll - this.baseRoll,
      detected: true,
      stability: this.computeStability(),
      faceCenter,
      faceScale: faceDy,
      landmarks: lm,
    };
  }

  private computeStability(): number {
    if (this.recentHistory.length < 6) return 0.5;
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
    // rms < 1.8 deg => very steady (1.0); rms > 8 deg => unstable (0.0)
    return clamp(1 - (rms - 1.5) / 6.5, 0, 1);
  }
}
