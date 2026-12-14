import './style.css';
import { AudioCoach } from './audio';
import { EXERCISES, PRESETS, SHIP_TIERS, getShipTier } from './exercises';
import { GameCanvas } from './gameCanvas';
import { HeadTracker } from './headTracker';
import { loadProgress, saveProgress } from './storage';
import type {
  ExerciseSpec,
  GamePhase,
  HeadPose,
  PlayerProgress,
  PresetKey,
  SensitivityKey,
  TutorialChapter,
} from './types';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

class NeckStarfighterApp {
  private progress: PlayerProgress = loadProgress();
  private audio = new AudioCoach();
  private tracker = new HeadTracker();
  private canvas: GameCanvas;

  private phase: GamePhase = 'menu';
  private paused = false;

  // Mission state
  private stageIdx = 0;
  private repCount = 0;
  private currentSet = 1;
  private score = 0;
  private sessionReps = 0;
  private holdTimer = 0;
  private lastTickSecond = -1;
  private isLocked = false;
  private monsterAlive = true;
  private returnCenterTimer = 0;

  // Calibration state
  private calHoldSeconds = 0;
  private calRequired = 3.0;
  private lastCalSecond = -1;

  // Rest state
  private restTimer = 0;
  private restNextAction: (() => void) | null = null;

  // Simulation touch-hold state
  private simHolding = false;

  // PWA install prompt
  private deferredInstallPrompt: (Event & { prompt?: () => Promise<void> }) | null = null;

  // Video chapters
  private chapters: TutorialChapter[] = [];

  // Loop timing
  private lastFrameTime = performance.now();
  private elapsedTime = 0;

  // Face overlay canvas
  private faceOverlayCanvas = $<HTMLCanvasElement>('face-overlay');
  private faceOverlayCtx: CanvasRenderingContext2D;

  constructor() {
    this.canvas = new GameCanvas($<HTMLCanvasElement>('game-canvas'));
    this.faceOverlayCtx = this.faceOverlayCanvas.getContext('2d')!;
    this.audio.setOptions(this.progress.voiceEnabled, this.progress.sfxEnabled);

    this.bindEvents();
    this.loadTutorialChapters();
    this.refreshMenuUI();
    this.registerServiceWorker();

    window.addEventListener('resize', () => this.canvas.resize());
    requestAnimationFrame((t) => this.loop(t));
  }

  private get preset() {
    return PRESETS[this.progress.preset];
  }

  private get currentExercise(): ExerciseSpec {
    return EXERCISES[this.stageIdx] || EXERCISES[0];
  }

  private get targetRepsForCurrentStage(): number {
    return this.currentExercise.id === 'resist'
      ? this.preset.resistRepsPerSet
      : this.preset.repsPerStage;
  }

  private bindEvents() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e as Event & { prompt?: () => Promise<void> };
    });

    // Home screen controls
    $('btn-start-camera').addEventListener('click', () => this.startWithCamera());
    $('btn-open-tutorial').addEventListener('click', () => this.openTutorialModal());
    $('btn-open-hangar').addEventListener('click', () => this.openHangarModal());
    $('btn-top-ship').addEventListener('click', () => this.openHangarModal());
    $('btn-top-install').addEventListener('click', () => this.handleInstallPWA());
    $('btn-open-settings').addEventListener('click', () => $('modal-settings').classList.remove('hidden'));
    $('btn-close-settings').addEventListener('click', () => $('modal-settings').classList.add('hidden'));

    // Settings modal controls
    $('btn-start-sim').addEventListener('click', () => {
      $('modal-settings').classList.add('hidden');
      this.startSimulation();
    });

    $('btn-toggle-voice').addEventListener('click', () => {
      this.progress.voiceEnabled = !this.progress.voiceEnabled;
      saveProgress(this.progress);
      this.audio.setOptions(this.progress.voiceEnabled, this.progress.sfxEnabled);
      this.refreshMenuUI();
    });

    $('preset-group').querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.progress.preset = btn.dataset.preset as PresetKey;
        saveProgress(this.progress);
        this.refreshMenuUI();
      });
    });

    $('sens-group').querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.progress.sensitivity = btn.dataset.sens as SensitivityKey;
        saveProgress(this.progress);
        this.refreshMenuUI();
      });
    });

    // Calibration controls
    $('btn-cal-manual').addEventListener('click', () => this.finishCalibration());
    $('btn-cal-cancel').addEventListener('click', () => this.returnToMenu());

    // In-game HUD controls
    $('btn-hud-video').addEventListener('click', () => this.openTutorialModal());
    $('btn-hud-recal').addEventListener('click', () => this.enterCalibration());
    $('btn-hud-exit').addEventListener('click', () => this.returnToMenu());
    $('btn-stage-picker').addEventListener('click', () => this.openStagePickerModal());
    $('btn-skip-stage').addEventListener('click', () => this.advanceStageOrVictory());

    // Rest skip
    $('btn-skip-rest').addEventListener('click', () => {
      if (this.restNextAction) {
        const fn = this.restNextAction;
        this.restNextAction = null;
        fn();
      }
    });

    // Victory buttons
    $('btn-vic-again').addEventListener('click', () => {
      this.stageIdx = 0;
      this.score = 0;
      this.sessionReps = 0;
      this.startStage(0);
    });
    $('btn-vic-home').addEventListener('click', () => this.returnToMenu());

    // Simulation hold button
    const simBtn = $('btn-sim-hold');
    const setHold = (v: boolean) => {
      this.simHolding = v;
      simBtn.classList.toggle('holding', v);
    };
    simBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.audio.unlock();
      setHold(true);
    });
    window.addEventListener('pointerup', () => setHold(false));
    window.addEventListener('pointercancel', () => setHold(false));

    // Modals close
    $('btn-close-tutorial').addEventListener('click', () => this.closeTutorialModal());
    $('btn-tutorial-start').addEventListener('click', () => {
      this.closeTutorialModal();
      if (this.phase === 'menu') {
        this.startWithCamera();
      }
    });
    $('btn-close-hangar').addEventListener('click', () => $('modal-hangar').classList.add('hidden'));
    $('btn-close-stages').addEventListener('click', () => {
      $('modal-stages').classList.add('hidden');
      this.paused = false;
    });
    $('btn-close-install').addEventListener('click', () => $('modal-install').classList.add('hidden'));
  }

  private async loadTutorialChapters() {
    try {
      const res = await fetch('./media/tutorial-chapters.json');
      if (res.ok) {
        const data = await res.json();
        this.chapters = data.chapters || [];
      }
    } catch {
      this.chapters = [
        { id: 'calibrate', title: '0. 摄像头校准', short: '基准校准', start: 0, duration: 8 },
        { id: 'up', title: '1. 温和仰头', short: '温和仰头', start: 18, duration: 10 },
        { id: 'tilt', title: '2-3. 左右侧屈', short: '左右侧屈', start: 28, duration: 10 },
        { id: 'turn', title: '4-5. 左右旋转', short: '左右旋转', start: 38, duration: 10 },
        { id: 'resist', title: '6. 抱头对抗', short: '抱头对抗', start: 48, duration: 12 },
        { id: 'upgrade', title: '通关升级', short: '战机升级', start: 60, duration: 8 },
      ];
    }
    this.renderChapterPills();
  }

  private renderChapterPills() {
    const container = $('chapter-pills');
    const video = $<HTMLVideoElement>('tutorial-video');
    container.innerHTML = '';
    this.chapters.forEach((ch, idx) => {
      const btn = document.createElement('button');
      btn.className = 'chapter-pill' + (idx === 0 ? ' active' : '');
      btn.textContent = ch.short;
      btn.addEventListener('click', () => {
        video.currentTime = ch.start;
        video.play().catch(() => {});
        container.querySelectorAll('.chapter-pill').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
      container.appendChild(btn);
    });

    video.addEventListener('timeupdate', () => {
      const t = video.currentTime;
      let activeIdx = 0;
      for (let i = 0; i < this.chapters.length; i++) {
        if (t >= this.chapters[i].start - 0.15) activeIdx = i;
      }
      container.querySelectorAll('.chapter-pill').forEach((b, i) => {
        b.classList.toggle('active', i === activeIdx);
      });
    });
  }

  private refreshMenuUI() {
    const tier = getShipTier(this.progress.shipLevel);
    $('menu-ship-lvl').textContent = `Lv.${tier.level}`;
    $('menu-ship-name').textContent = tier.name;
    $('menu-ship-weapon').textContent = `${tier.name} · ${tier.weaponDesc}`;
    $('menu-stats').textContent = `颈享安康护颈计划 · 累计通关 ${this.progress.totalClears} 次 · 累计拉伸 ${this.progress.totalReps} 次`;

    $('preset-group').querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === this.progress.preset);
    });
    $('preset-desc').textContent = this.preset.desc;

    $('sens-group').querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.sens === this.progress.sensitivity);
    });

    $('btn-toggle-voice').textContent = this.progress.voiceEnabled ? '🔊 已开启' : '🔇 已静音';
  }

  private showLoading(msg: string | null) {
    const toast = $('loading-toast');
    if (msg) {
      $('loading-text').textContent = msg;
      toast.classList.remove('hidden');
    } else {
      toast.classList.add('hidden');
    }
  }

  private async startWithCamera() {
    this.audio.unlock();
    try {
      this.showLoading('正在开启手机前置摄像头...');
      $('screen-menu').classList.add('hidden');
      const camBox = $('camera-box');
      camBox.classList.remove('hidden');
      camBox.classList.add('mode-calibrate');

      await this.tracker.startCamera($<HTMLVideoElement>('webcam'));
      this.showLoading(null);

      // Instant startup! Zero wait for heavy model downloads.
      this.stageIdx = 0;
      this.score = 0;
      this.sessionReps = 0;
      $('sim-controls').classList.add('hidden');
      this.enterCalibration();
    } catch (err) {
      this.showLoading(null);
      $('camera-box').classList.add('hidden');
      $('camera-box').classList.remove('mode-calibrate');
      $('screen-menu').classList.remove('hidden');
      const message = err instanceof Error ? err.message : '摄像头启动失败';
      const fallback = confirm(
        `无法开启前置摄像头：${message}\n\n是否切换到「触控模拟体验模式」直接试玩？`
      );
      if (fallback) {
        this.startSimulation();
      }
    }
  }

  private startSimulation() {
    this.audio.unlock();
    this.tracker.enableSimulationMode();
    this.stageIdx = 0;
    this.score = 0;
    this.sessionReps = 0;
    $('sim-controls').classList.remove('hidden');
    this.enterCalibration();
  }

  private enterCalibration() {
    this.phase = 'calibrating';
    this.paused = false;
    this.calHoldSeconds = 0;
    this.lastCalSecond = -1;
    this.audio.stopBeamHum();

    $('screen-menu').classList.add('hidden');
    $('screen-rest').classList.add('hidden');
    $('screen-victory').classList.add('hidden');
    $('game-hud').classList.add('hidden');
    $('game-bottom-bar').classList.add('hidden');
    $('screen-calibrate').classList.remove('hidden');

    const camBox = $('camera-box');
    if (this.tracker.simulationMode) {
      camBox.classList.add('hidden');
      camBox.classList.remove('mode-calibrate', 'face-ok');
    } else {
      camBox.classList.remove('hidden', 'face-ok');
      camBox.classList.add('mode-calibrate');
    }

    $('cal-ring-prog').style.strokeDashoffset = '703.7';
    $('cal-countdown').textContent = '3';
    $('cal-state-text').textContent = this.tracker.simulationMode
      ? '模拟模式就绪，保持 3 秒...'
      : '请将面部放入圆框内，保持不动...';
    $('cal-state-text').classList.remove('ok');

    this.audio.speak('欢迎来到颈享安康！请将手机前置摄像头正对面部，保持头部端正不动三秒。', true);
  }

  private finishCalibration() {
    this.tracker.captureBaseline();
    this.audio.playCalibrated();
    $('screen-calibrate').classList.add('hidden');
    $('camera-box').classList.remove('mode-calibrate', 'face-ok');
    this.startStage(this.stageIdx);
  }

  private startStage(idx: number) {
    this.stageIdx = idx;
    this.repCount = 0;
    this.currentSet = 1;
    this.holdTimer = 0;
    this.lastTickSecond = -1;
    this.isLocked = false;
    this.monsterAlive = true;
    this.phase = 'playing';

    $('screen-menu').classList.add('hidden');
    $('screen-calibrate').classList.add('hidden');
    $('screen-rest').classList.add('hidden');
    $('screen-victory').classList.add('hidden');
    $('game-hud').classList.remove('hidden');
    $('game-bottom-bar').classList.remove('hidden');
    if (!this.tracker.simulationMode) {
      $('camera-box').classList.remove('hidden', 'mode-calibrate');
    }

    this.updateHUD();
    this.audio.speak(this.currentExercise.voiceStart, true);
  }

  private updateHUD() {
    const ex = this.currentExercise;
    const tier = getShipTier(this.progress.shipLevel);
    $('hud-stage-badge').textContent = `第 ${ex.stageNumber}/${EXERCISES.length} 关`;
    $('hud-stage-name').textContent = `${ex.shortName} · ${ex.weaponName}`;
    $('hud-ship-lvl').textContent = `Lv.${tier.level} ${tier.name}`;
    $('hud-score').textContent = `${this.score}分`;

    if (ex.id === 'resist') {
      $('hud-rep-val').textContent = `组${this.currentSet}/${this.preset.resistSets} · ${this.repCount}/${this.preset.resistRepsPerSet}`;
    } else {
      $('hud-rep-val').textContent = `${this.repCount}/${this.preset.repsPerStage} 次`;
    }

    const banner = $('action-banner');
    banner.classList.toggle('locked', this.isLocked);
    if (this.phase === 'return_center') {
      $('banner-dir').textContent = ex.id === 'resist' ? '😮‍💨 放松双臂 2 秒' : '🔄 慢慢回正头部';
      $('banner-instruction').textContent =
        ex.id === 'resist' ? '准备下一次抱头对抗蓄力' : '头部轻柔回到正中，锁定下一只怪兽';
    } else if (this.isLocked) {
      const rem = Math.max(0, ex.holdSeconds - this.holdTimer).toFixed(1);
      $('banner-dir').textContent = `⚡ 已锁定！开火 ${rem}s`;
      $('banner-instruction').textContent = ex.detailTip;
    } else {
      $('banner-dir').textContent = ex.directionLabel;
      $('banner-instruction').textContent = ex.instruction;
    }
  }

  private evaluateExercisePose(ex: ExerciseSpec, pose: HeadPose): { locked: boolean; progress: number } {
    if (!pose.detected) return { locked: false, progress: 0 };
    const thresh = ex.thresholds[this.progress.sensitivity];

    if (ex.id === 'resist') {
      const dev = Math.max(Math.abs(pose.pitch), Math.abs(pose.yaw), Math.abs(pose.roll));
      const centered = dev <= thresh;
      const steady = pose.stability >= 0.3;
      const progress = Math.max(0, Math.min(1, 1 - dev / (thresh * 1.5)));
      return { locked: centered && steady, progress: centered ? Math.max(0.85, progress) : progress * 0.7 };
    }

    let val = 0;
    switch (ex.id) {
      case 'up':
        val = -pose.pitch;
        break;
      case 'tilt_left':
        val = pose.roll;
        break;
      case 'tilt_right':
        val = -pose.roll;
        break;
      case 'turn_left':
        val = pose.yaw;
        break;
      case 'turn_right':
        val = -pose.yaw;
        break;
    }
    const progress = Math.max(0, Math.min(1, val / thresh));
    const enterThresh = this.isLocked ? thresh * 0.75 : thresh;
    return { locked: val >= enterThresh, progress };
  }

  private onRepCompleted() {
    const ex = this.currentExercise;
    this.repCount++;
    this.sessionReps++;
    this.progress.totalReps++;
    this.progress.totalSeconds += ex.holdSeconds;
    const pts = ex.isBoss ? 200 : 100;
    this.score += pts;
    if (this.score > this.progress.highScore) {
      this.progress.highScore = this.score;
    }
    saveProgress(this.progress);
    try {
      window.parent?.postMessage(
        {
          type: 'neck-starfighter-rep',
          deltaSec: ex.holdSeconds + 3,
          sessionReps: this.sessionReps,
        },
        '*'
      );
    } catch {
      // ignore cross-origin restrictions
    }

    this.monsterAlive = false;
    this.isLocked = false;
    this.holdTimer = 0;
    this.lastTickSecond = -1;
    this.audio.playExplosion(ex.isBoss);

    this.canvas.spawnExplosion(
      ex.targetPos.x,
      ex.targetPos.y,
      ex.monsterColor,
      ex.isBoss ? `BOSS 破防 +${pts}` : `击破 +${pts}`,
      ex.isBoss
    );

    const targetReps = this.targetRepsForCurrentStage;
    if (this.repCount >= targetReps) {
      if (ex.id === 'resist' && this.currentSet < this.preset.resistSets) {
        const nextSet = this.currentSet + 1;
        this.enterRest(
          this.preset.resistRestSeconds,
          `第 ${this.currentSet} 组完成！`,
          `放下双手晃动肩背，组间休息 ${this.preset.resistRestSeconds} 秒`,
          `即将开始：第 ${nextSet}/${this.preset.resistSets} 组 抱头对抗`,
          () => {
            this.currentSet = nextSet;
            this.repCount = 0;
            this.monsterAlive = true;
            this.phase = 'playing';
            $('screen-rest').classList.add('hidden');
            this.updateHUD();
            this.audio.speak(`开始第${nextSet}组抱头对抗！双手交叉放后脑勺最高点，稳住五秒。`, true);
          }
        );
      } else {
        this.advanceStageOrVictory();
      }
    } else {
      this.phase = 'return_center';
      this.returnCenterTimer = ex.id === 'resist' ? 2.0 : 1.4;
      this.audio.speak(
        ex.id === 'resist' ? '很好，稍微放松两秒' : '击破！慢慢回正',
        false
      );
      this.updateHUD();
    }
  }

  private advanceStageOrVictory() {
    this.audio.stopBeamHum();
    if (this.stageIdx + 1 < EXERCISES.length) {
      const nextStageIdx = this.stageIdx + 1;
      const nextEx = EXERCISES[nextStageIdx];
      this.enterRest(
        this.preset.restSeconds,
        `${this.currentExercise.name} 完成！`,
        '深呼吸放松肩颈，双肩自然下垂，稍作休息。',
        `下一关：${nextEx.name}（${nextEx.weaponName}）`,
        () => this.startStage(nextStageIdx)
      );
    } else {
      this.triggerVictoryLevelUp();
    }
  }

  private enterRest(
    seconds: number,
    badge: string,
    desc: string,
    nextPreview: string,
    onDone: () => void
  ) {
    this.phase = 'resting';
    this.restTimer = seconds;
    this.restNextAction = onDone;
    this.audio.playRestChime();
    this.audio.speak(`${badge}请稍微休息${seconds}秒，放松一下肩颈。`, true);

    $('rest-badge').textContent = badge;
    $('rest-title').textContent = '星际巡航 · 放松休息';
    $('rest-desc').textContent = desc;
    $('rest-timer').textContent = String(seconds);
    $('rest-next-preview').textContent = nextPreview;
    $('screen-rest').classList.remove('hidden');
  }

  private triggerVictoryLevelUp() {
    this.phase = 'victory';
    this.audio.playLevelUp();

    const oldLevel = this.progress.shipLevel;
    this.progress.shipLevel = oldLevel + 1;
    this.progress.totalClears += 1;
    saveProgress(this.progress);

    const newTier = getShipTier(this.progress.shipLevel);
    $('vic-old-lvl').textContent = `Lv.${oldLevel}`;
    $('vic-new-lvl').textContent = `Lv.${newTier.level}`;
    $('vic-ship-name').textContent = `${newTier.name} · ${newTier.title}`;
    $('vic-ship-weapon').textContent = `解锁形态与火力：${newTier.weaponDesc}`;
    $('vic-score').textContent = String(this.score);
    $('vic-reps').textContent = `${this.sessionReps} 次`;
    $('vic-clears').textContent = `${this.progress.totalClears} 次`;

    $('screen-rest').classList.add('hidden');
    $('game-hud').classList.add('hidden');
    $('game-bottom-bar').classList.add('hidden');
    $('screen-victory').classList.remove('hidden');

    this.audio.speak(
      `恭喜完美通关！颈享安康伴您轻松护颈，战机已升级到${newTier.level}级，${newTier.name}！`,
      true
    );
    this.refreshMenuUI();
  }

  private returnToMenu() {
    this.phase = 'menu';
    this.paused = false;
    this.audio.stopBeamHum();
    this.audio.cancelSpeech();
    this.tracker.stopCamera();

    $('game-hud').classList.add('hidden');
    $('game-bottom-bar').classList.add('hidden');
    $('camera-box').classList.add('hidden');
    $('camera-box').classList.remove('mode-calibrate', 'face-ok');
    $('screen-calibrate').classList.add('hidden');
    $('screen-rest').classList.add('hidden');
    $('screen-victory').classList.add('hidden');
    $('screen-menu').classList.remove('hidden');
    this.refreshMenuUI();
  }

  private openTutorialModal() {
    this.paused = true;
    this.audio.stopBeamHum();
    $('modal-tutorial').classList.remove('hidden');
    const video = $<HTMLVideoElement>('tutorial-video');
    video.play().catch(() => {});
  }

  private closeTutorialModal() {
    const video = $<HTMLVideoElement>('tutorial-video');
    video.pause();
    $('modal-tutorial').classList.add('hidden');
    this.paused = false;
  }

  private openHangarModal() {
    const list = $('hangar-list');
    list.innerHTML = '';
    SHIP_TIERS.forEach((t) => {
      const unlocked = this.progress.shipLevel >= t.level;
      const current =
        this.progress.shipLevel === t.level ||
        (t.level === SHIP_TIERS.length && this.progress.shipLevel >= t.level);
      const item = document.createElement('div');
      item.className = `hangar-item${unlocked ? ' unlocked' : ''}${current ? ' current' : ''}`;
      item.innerHTML = `
        <div>
          <div style="font-weight:800;font-size:15px;color:${unlocked ? t.primaryColor : '#64748b'}">
            Lv.${t.level} ${t.name} <span style="font-size:11px;opacity:.8">${t.title}</span>
          </div>
          <div style="font-size:12px;color:#cbd5e1;margin-top:3px">${t.weaponDesc}</div>
        </div>
        <div style="font-size:12px;font-weight:800;color:${current ? '#facc15' : unlocked ? '#34d399' : '#64748b'}">
          ${current ? '★ 当前装备' : unlocked ? '✓ 已解锁' : `通关${t.level - 1}次解锁`}
        </div>
      `;
      list.appendChild(item);
    });
    $('modal-hangar').classList.remove('hidden');
  }

  private openStagePickerModal() {
    this.paused = true;
    this.audio.stopBeamHum();
    const list = $('stage-picker-list');
    list.innerHTML = '';
    EXERCISES.forEach((ex, idx) => {
      const btn = document.createElement('button');
      btn.className = `stage-pick-item${idx === this.stageIdx ? ' active' : ''}`;
      btn.innerHTML = `
        <div>
          <div style="font-weight:800;font-size:14px;color:${ex.accentColor}">${ex.name} · ${ex.weaponName}</div>
          <div style="font-size:11px;color:#cbd5e1;margin-top:2px">${ex.instruction}</div>
        </div>
        <span style="font-size:12px;color:#94a3b8">${idx === this.stageIdx ? '进行中' : '跳转 ›'}</span>
      `;
      btn.addEventListener('click', () => {
        $('modal-stages').classList.add('hidden');
        this.paused = false;
        this.startStage(idx);
      });
      list.appendChild(btn);
    });
    $('modal-stages').classList.remove('hidden');
  }

  private async handleInstallPWA() {
    if (this.deferredInstallPrompt && this.deferredInstallPrompt.prompt) {
      await this.deferredInstallPrompt.prompt();
      this.deferredInstallPrompt = null;
    } else {
      $('modal-install').classList.remove('hidden');
    }
  }

  private registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  private drawFaceMiniOverlay(pose: HeadPose) {
    const c = this.faceOverlayCanvas;
    if (c.width !== 220) {
      c.width = 220;
      c.height = 220;
    }
    const ctx = this.faceOverlayCtx;
    ctx.clearRect(0, 0, c.width, c.height);

    const status = $('pip-status');
    const angles = $('pip-angles');

    if (!pose.detected) {
      status.textContent = '找脸中';
      status.style.color = '#fb7185';
      return;
    }
    status.textContent = this.isLocked ? '锁定开火' : '已追踪';
    status.style.color = this.isLocked ? '#facc15' : '#34d399';
    const pDeg = Math.round(pose.pitch);
    const rDeg = Math.round(pose.roll);
    const yDeg = Math.round(pose.yaw);
    const pitchLabel = pDeg <= -2 ? `仰${Math.abs(pDeg)}°` : pDeg >= 2 ? `俯${pDeg}°` : '平0°';
    const rollLabel = rDeg >= 2 ? `左歪${rDeg}°` : rDeg <= -2 ? `右歪${Math.abs(rDeg)}°` : '侧0°';
    const yawLabel = yDeg >= 2 ? `左转${yDeg}°` : yDeg <= -2 ? `右转${Math.abs(yDeg)}°` : '旋0°';
    angles.textContent = `${pitchLabel} ${rollLabel} ${yawLabel}`;

    if (pose.landmarks) {
      const keys = [1, 10, 152, 33, 263, 234, 454, 13, 14];
      ctx.fillStyle = this.phase === 'calibrating' ? '#34d399' : this.isLocked ? '#facc15' : '#38efff';
      for (const k of keys) {
        const pt = pose.landmarks[k];
        if (!pt) continue;
        ctx.beginPath();
        ctx.arc(pt.x * c.width, pt.y * c.height, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      const f = pose.landmarks[10];
      const ch = pose.landmarks[152];
      const le = pose.landmarks[263];
      const re = pose.landmarks[33];
      if (f && ch && le && re) {
        ctx.strokeStyle = this.phase === 'calibrating' ? 'rgba(52, 211, 153, 0.85)' : 'rgba(56, 239, 255, 0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(f.x * c.width, f.y * c.height);
        ctx.lineTo(ch.x * c.width, ch.y * c.height);
        ctx.moveTo(re.x * c.width, re.y * c.height);
        ctx.lineTo(le.x * c.width, le.y * c.height);
        ctx.stroke();
      }
    } else {
      // Instant FastVisionTracker HUD reticle (canvas is CSS-mirrored so use 1 - faceCenter.x)
      const cx = (1 - pose.faceCenter.x) * c.width;
      const cy = pose.faceCenter.y * c.height;
      const col = this.phase === 'calibrating' ? '#34d399' : this.isLocked ? '#facc15' : '#38efff';

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((pose.roll * Math.PI) / 180);

      // Glowing face tracking oval & crosshair
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, 38, 48, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Horizon tilt bar
      ctx.beginPath();
      ctx.moveTo(-26, -6);
      ctx.lineTo(26, -6);
      ctx.moveTo(0, -18);
      ctx.lineTo(0, 18);
      ctx.stroke();

      // Center tracking dot
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private updateSimulatedPose() {
    if (!this.tracker.simulationMode) return;
    if (!this.simHolding || this.phase !== 'playing') {
      this.tracker.setSimPose(0, 0, 0);
      return;
    }
    const ex = this.currentExercise;
    const t = ex.thresholds[this.progress.sensitivity] + 8;
    switch (ex.id) {
      case 'up':
        this.tracker.setSimPose(-t, 0, 0);
        break;
      case 'tilt_left':
        this.tracker.setSimPose(0, 0, t);
        break;
      case 'tilt_right':
        this.tracker.setSimPose(0, 0, -t);
        break;
      case 'turn_left':
        this.tracker.setSimPose(0, t, 0);
        break;
      case 'turn_right':
        this.tracker.setSimPose(0, -t, 0);
        break;
      case 'resist':
        this.tracker.setSimPose(0, 0, 0);
        break;
    }
  }

  private loop(now: number) {
    const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;
    this.elapsedTime += dt;

    this.updateSimulatedPose();
    // Only let late-loading MediaPipe auto-sync baseline while player is calibrating or resting in neutral
    this.tracker.allowBaselineAutoSync =
      this.phase === 'calibrating' || this.phase === 'resting' || this.phase === 'return_center';
    let pose: HeadPose;
    try {
      pose = this.tracker.detect();
    } catch {
      pose = {
        pitch: 0,
        yaw: 0,
        roll: 0,
        detected: false,
        stability: 0,
        faceCenter: { x: 0.5, y: 0.5 },
        faceScale: 0,
      };
    }

    if (!this.tracker.simulationMode && this.phase !== 'menu') {
      this.drawFaceMiniOverlay(pose);
    }

    let angleProgress = 0;

    if (!this.paused) {
      if (this.phase === 'calibrating') {
        const ring = $('cal-ring-prog');
        const circumference = 703.7;
        const stateEl = $('cal-state-text');
        const camBox = $('camera-box');

        // Very responsive & handheld-friendly calibration: as long as face is detected and not shaking violently
        const faceGood = pose.detected && (pose.stability > 0.25 || this.tracker.simulationMode);
        camBox.classList.toggle('face-ok', faceGood);
        stateEl.classList.toggle('ok', faceGood);

        if (faceGood) {
          this.calHoldSeconds += dt;
          const remSec = Math.max(1, Math.ceil(this.calRequired - this.calHoldSeconds));
          if (remSec !== this.lastCalSecond) {
            this.lastCalSecond = remSec;
            this.audio.playTick(4 - remSec);
          }
          stateEl.textContent = `✓ 已识别到人脸！保持不动...`;
        } else {
          // Gentle decay instead of instant drop so slight motion doesn't frustrate user
          this.calHoldSeconds = Math.max(0, this.calHoldSeconds - dt * 0.6);
          stateEl.textContent = pose.detected
            ? '请稳住头部不要大幅晃动'
            : '正在寻找面部，请确保光线充足并正对镜头';
        }

        const prog = Math.min(1, this.calHoldSeconds / this.calRequired);
        ring.style.strokeDashoffset = String(circumference * (1 - prog));
        $('cal-countdown').textContent = String(Math.max(1, Math.ceil(this.calRequired - this.calHoldSeconds)));

        if (this.calHoldSeconds >= this.calRequired) {
          this.finishCalibration();
        }
      } else if (this.phase === 'playing') {
        const ex = this.currentExercise;
        const evalRes = this.evaluateExercisePose(ex, pose);
        angleProgress = evalRes.progress;

        const lockedNow =
          this.tracker.simulationMode && ex.id === 'resist' ? this.simHolding : evalRes.locked;

        if (lockedNow) {
          if (!this.isLocked) {
            this.isLocked = true;
            this.audio.playLockOn();
          }
          this.holdTimer += dt;
          const secInt = Math.floor(this.holdTimer);
          if (secInt !== this.lastTickSecond && secInt > 0 && secInt < ex.holdSeconds) {
            this.lastTickSecond = secInt;
            this.audio.playTick(secInt);
          }
          this.audio.updateBeamHum(true, this.holdTimer / ex.holdSeconds);
          if (this.holdTimer >= ex.holdSeconds) {
            this.onRepCompleted();
          }
        } else {
          this.isLocked = false;
          this.holdTimer = Math.max(0, this.holdTimer - dt * 1.5);
          this.audio.updateBeamHum(false);
        }

        $('angle-meter-fill').style.width = `${Math.round((this.isLocked ? 1 : angleProgress) * 100)}%`;
        this.updateHUD();
      } else if (this.phase === 'return_center') {
        const ex = this.currentExercise;
        const nearNeutral =
          ex.id === 'resist' ||
          (Math.abs(pose.pitch) < 10 && Math.abs(pose.yaw) < 13 && Math.abs(pose.roll) < 10);
        if (nearNeutral) {
          this.returnCenterTimer -= dt;
        }
        if (this.returnCenterTimer <= 0) {
          this.monsterAlive = true;
          this.phase = 'playing';
          this.updateHUD();
        }
      } else if (this.phase === 'resting') {
        this.restTimer -= dt;
        $('rest-timer').textContent = String(Math.max(0, Math.ceil(this.restTimer)));
        if (this.restTimer <= 0 && this.restNextAction) {
          const fn = this.restNextAction;
          this.restNextAction = null;
          fn();
        }
      }
    }

    const ex = this.currentExercise;
    const holdProg = Math.min(1, this.holdTimer / ex.holdSeconds);

    this.canvas.render(
      {
        phase: this.phase,
        exercise: ex,
        pose,
        shipLevel: this.progress.shipLevel,
        holdProgress: holdProg,
        angleProgress,
        isLocked: this.isLocked,
        monsterAlive: this.monsterAlive,
        monsterHp: Math.max(0, 1 - holdProg),
        warpSpeed: this.phase === 'resting' || this.phase === 'victory',
        time: this.elapsedTime,
      },
      dt
    );

    requestAnimationFrame((t) => this.loop(t));
  }
}

new NeckStarfighterApp();
