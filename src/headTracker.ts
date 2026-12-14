import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { FastVisionTracker } from './fastVision';
import type { HeadPose } from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function resolveAssetUrl(relPath: string): string {
  const href = window.location.href.split('#')[0].split('?')[0];
  const dirHref = href.endsWith('/') || href.endsWith('.html') ? href : `${href}/`;
  return new URL(relPath, dirHref).href;
}

export class HeadTracker {
  private fastTracker = new FastVisionTracker();
  private landmarker: FaceLandmarker | null = null;
  private mediaPipeLoading = false;
  private mediaPipeFailed = false;
  private mediaPipeBaselineSynced = false;

  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;

  private lastDetectMs = 0;
  private lastTimestampMs = 0;
  private consecutiveMpErrors = 0;

  // Smoothed MediaPipe raw angles
  private smoothPitch = 0;
  private smoothYaw = 0;
  private smoothRoll = 0;
  private mpInitialized = false;
  private lastDetected = false;
  private lastFaceCenter = { x: 0.5, y: 0.5 };
  private lastFaceScale = 0;
  private lastLandmarks: Array<{ x: number; y: number; z: number }> | undefined;

  // Baseline neutral pose for MediaPipe
  private basePitch = 0;
  private baseYaw = 0;
  private baseRoll = 0;
  private baseNoseY = 0.5;
  private recentHistory: Array<{ p: number; y: number; r: number }> = [];
  /** Only allow late-loading MediaPipe to auto-sync neutral baseline while player is calibrating or resting at center */
  public allowBaselineAutoSync = true;

  // Simulated pose for Demo / No-Camera fallback mode
  public simulationMode = false;
  private simPose = { pitch: 0, yaw: 0, roll: 0 };

  public get engineName(): 'sim' | 'mediapipe' | 'fast' {
    if (this.simulationMode) return 'sim';
    if (this.landmarker && !this.mediaPipeFailed) return 'mediapipe';
    return 'fast';
  }

  /**
   * Non-blocking background upgrade to MediaPipe 468-landmark tracking.
   * Never blocks gameplay or calibration — if slow/unsupported (e.g. WeChat 5G),
   * FastVisionTracker keeps running smoothly at 0ms startup cost!
   */
  public preloadMediaPipeInBackground(): void {
    if (this.landmarker || this.mediaPipeLoading || this.mediaPipeFailed) return;
    this.mediaPipeLoading = true;

    const wasmUrl = resolveAssetUrl('./mediapipe/wasm');
    const modelUrl = resolveAssetUrl('./mediapipe/face_landmarker.task');

    const loadTask = (async () => {
      const vision = await FilesetResolver.forVisionTasks(wasmUrl);
      const opts = (delegate: 'GPU' | 'CPU') => ({
        baseOptions: { modelAssetPath: modelUrl, delegate },
        runningMode: 'VIDEO' as const,
        numFaces: 1,
        minFaceDetectionConfidence: 0.35,
        minFacePresenceConfidence: 0.35,
        minTrackingConfidence: 0.35,
        outputFacialTransformationMatrixes: true,
      });
      try {
        return await FaceLandmarker.createFromOptions(vision, opts('GPU'));
      } catch {
        return await FaceLandmarker.createFromOptions(vision, opts('CPU'));
      }
    })();

    // Give up quietly if mobile network takes > 20s (FastVisionTracker handles everything meanwhile)
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 20000));
    Promise.race([loadTask, timeout])
      .then((lm) => {
        if (lm) {
          this.landmarker = lm;
          this.mediaPipeBaselineSynced = false;
          this.mpInitialized = false;
        }
      })
      .catch(() => {
        this.mediaPipeFailed = true;
      })
      .finally(() => {
        this.mediaPipeLoading = false;
      });
  }

  public async startCamera(videoEl: HTMLVideoElement): Promise<void> {
    this.video = videoEl;
    this.simulationMode = false;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('当前浏览器不支持摄像头，请使用 Safari / Chrome 打开，或在右上角 ⚙️ 中开启触控模拟体验。');
    }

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

    // Wait briefly until first video frame dimensions are ready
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
      setTimeout(resolve, 1200);
    });

    this.fastTracker.reset();
    this.mpInitialized = false;
    this.mediaPipeBaselineSynced = false;
    this.lastDetected = false;
    this.recentHistory = [];
    this.lastDetectMs = 0;

    // Kick off MediaPipe silently in background without blocking!
    this.preloadMediaPipeInBackground();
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
    if (this.video) {
      this.fastTracker.captureBaseline(this.video);
    }
    if (this.mpInitialized) {
      this.basePitch = this.smoothPitch;
      this.baseYaw = this.smoothYaw;
      this.baseRoll = this.smoothRoll;
      if (this.lastLandmarks?.[1]) {
        this.baseNoseY = this.lastLandmarks[1].y;
      }
      this.mediaPipeBaselineSynced = true;
    } else {
      this.mediaPipeBaselineSynced = false;
    }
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

    if (!this.video || this.video.readyState < 2 || this.video.videoWidth === 0 || this.video.videoHeight === 0) {
      return {
        pitch: 0,
        yaw: 0,
        roll: 0,
        detected: false,
        stability: 0,
        faceCenter: this.lastFaceCenter,
        faceScale: 0,
      };
    }

    const nowMs = performance.now();
    // Run vision at ~28 fps
    if (nowMs - this.lastDetectMs < 35) {
      return {
        pitch: this.landmarker && !this.mediaPipeFailed && this.mediaPipeBaselineSynced
          ? this.smoothPitch - this.basePitch
          : this.smoothPitch,
        yaw: this.landmarker && !this.mediaPipeFailed && this.mediaPipeBaselineSynced
          ? this.smoothYaw - this.baseYaw
          : this.smoothYaw,
        roll: this.landmarker && !this.mediaPipeFailed && this.mediaPipeBaselineSynced
          ? this.smoothRoll - this.baseRoll
          : this.smoothRoll,
        detected: this.lastDetected,
        stability: this.computeStability(),
        faceCenter: this.lastFaceCenter,
        faceScale: this.lastFaceScale,
        landmarks: this.lastLandmarks,
      };
    }
    this.lastDetectMs = nowMs;

    // Try MediaPipe if it finished loading cleanly AND either already synced or safe to sync at neutral
    if (
      this.landmarker &&
      !this.mediaPipeFailed &&
      (this.mediaPipeBaselineSynced || this.allowBaselineAutoSync)
    ) {
      const mpPose = this.detectWithMediaPipe(this.video, nowMs);
      if (mpPose) {
        return mpPose;
      }
    }

    // Primary instant engine: zero-download FastVisionTracker (<1ms/frame)
    const fastPose = this.fastTracker.detect(this.video);
    this.lastDetected = fastPose.detected;
    this.lastFaceCenter = fastPose.faceCenter;
    this.lastFaceScale = fastPose.faceScale;
    this.lastLandmarks = undefined;
    this.smoothPitch = fastPose.pitch;
    this.smoothYaw = fastPose.yaw;
    this.smoothRoll = fastPose.roll;
    return fastPose;
  }

  private detectWithMediaPipe(video: HTMLVideoElement, nowMs: number): HeadPose | null {
    const ts = Math.max(this.lastTimestampMs + 1, Math.round(nowMs));
    this.lastTimestampMs = ts;

    let result;
    try {
      result = this.landmarker!.detectForVideo(video, ts);
      this.consecutiveMpErrors = 0;
    } catch {
      this.consecutiveMpErrors++;
      if (this.consecutiveMpErrors >= 3) {
        // Permanently fall back to FastVisionTracker on this device
        this.mediaPipeFailed = true;
      }
      return null;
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

    const aspect = video.videoWidth / Math.max(1, video.videoHeight);

    const eyeDx = (lEye.x - rEye.x) * aspect;
    const eyeDy = lEye.y - rEye.y;
    const rawRoll = (Math.atan2(eyeDy, Math.max(0.001, eyeDx)) * 180) / Math.PI;

    const midCheekX = (lCheek.x + rCheek.x) * 0.5;
    const halfW = Math.max(0.02, Math.abs(lCheek.x - rCheek.x) * 0.5);
    const yawOffset = clamp((nose.x - midCheekX) / halfW, -1.2, 1.2);
    const geomYaw = (Math.asin(clamp(yawOffset * 0.85, -0.99, 0.99)) * 180) / Math.PI;
    const cheekDz = (lCheek.z - rCheek.z) * aspect;
    const zYaw = (Math.atan2(cheekDz, Math.max(0.03, halfW * 2 * aspect)) * 180) / Math.PI;
    const rawYaw = geomYaw * 0.65 + zYaw * 0.35;

    const faceDy = Math.max(0.04, chin.y - forehead.y);
    const faceDz = (chin.z - forehead.z) * aspect;
    const zPitch = (Math.atan2(faceDz, faceDy) * 180) / Math.PI;
    const noseRatio = (nose.y - forehead.y) / faceDy;
    const ratioPitch = (noseRatio - 0.56) * 125;

    // Also leverage MediaPipe's 3D facial transformation matrix when available for accurate pitch without tilt-up flip!
    let matrixPitch: number | null = null;
    const mat = result.facialTransformationMatrixes?.[0]?.data;
    if (mat && mat.length >= 16) {
      // Column-major / row-major compatible: forward Z-axis Y-component (m[6] or m[9]) gives pitch tilt cleanly
      // In MediaPipe canonical face matrix (row-major 4x4, +Y up, +Z toward camera):
      // Looking UP tilts +Z vector upward -> r12 = mat[6] > 0, r22 = mat[10] > 0; pitch(+down) = -atan2(mat[6], mat[10])
      const r12 = mat[6];
      const r22 = mat[10];
      if (Number.isFinite(r12) && Number.isFinite(r22) && Math.abs(r22) > 0.15) {
        const cand = (-Math.atan2(r12, r22) * 180) / Math.PI;
        if (Number.isFinite(cand) && Math.abs(cand) < 75) {
          matrixPitch = cand;
        }
      }
    }

    const geomPitch = zPitch * 0.55 + ratioPitch * 0.45;
    // Anchor slightly with vertical nose position shift relative to baseline so looking up is always unmistakably negative pitch
    const noseShiftPitch = this.mediaPipeBaselineSynced ? clamp((nose.y - this.baseNoseY) * 135, -35, 35) : 0;
    const rawPitch =
      matrixPitch !== null
        ? matrixPitch * 0.52 + geomPitch * 0.28 + noseShiftPitch * 0.20
        : geomPitch * 0.72 + noseShiftPitch * 0.28;

    const alpha = 0.26;
    if (!this.mpInitialized) {
      this.smoothPitch = rawPitch;
      this.smoothYaw = rawYaw;
      this.smoothRoll = rawRoll;
      this.mpInitialized = true;
      if (!this.mediaPipeBaselineSynced) {
        this.basePitch = rawPitch;
        this.baseYaw = rawYaw;
        this.baseRoll = rawRoll;
        this.baseNoseY = nose.y;
        this.mediaPipeBaselineSynced = true;
      }
    } else {
      this.smoothPitch += (rawPitch - this.smoothPitch) * alpha;
      this.smoothYaw += (rawYaw - this.smoothYaw) * alpha;
      this.smoothRoll += (rawRoll - this.smoothRoll) * alpha;
    }

    this.recentHistory.push({ p: this.smoothPitch, y: this.smoothYaw, r: this.smoothRoll });
    if (this.recentHistory.length > 14) this.recentHistory.shift();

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
    return clamp(1 - (rms - 3.0) / 12.0, 0, 1);
  }
}
