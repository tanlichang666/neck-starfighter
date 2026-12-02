export class AudioCoach {
  private ctx: AudioContext | null = null;
  private voiceEnabled = true;
  private sfxEnabled = true;
  private zhVoice: SpeechSynthesisVoice | null = null;
  private lastSpoken = '';
  private lastSpokenTime = 0;

  // Continuous beam hum oscillator
  private beamOsc: OscillatorNode | null = null;
  private beamGain: GainNode | null = null;

  constructor() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const loadVoices = () => {
        const voices = window.speechSynthesis.getVoices();
        this.zhVoice =
          voices.find((v) => v.lang.toLowerCase().includes('zh-cn')) ||
          voices.find((v) => v.lang.toLowerCase().startsWith('zh')) ||
          null;
      };
      loadVoices();
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }

  public setOptions(voiceEnabled: boolean, sfxEnabled: boolean) {
    this.voiceEnabled = voiceEnabled;
    this.sfxEnabled = sfxEnabled;
    if (!voiceEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (!sfxEnabled) {
      this.stopBeamHum();
    }
  }

  public unlock() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public speak(text: string, priority = false) {
    if (!this.voiceEnabled) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const now = performance.now();
    if (!priority && text === this.lastSpoken && now - this.lastSpokenTime < 3500) {
      return;
    }
    this.lastSpoken = text;
    this.lastSpokenTime = now;
    try {
      if (priority) {
        window.speechSynthesis.cancel();
      }
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'zh-CN';
      if (this.zhVoice) utter.voice = this.zhVoice;
      utter.rate = 1.05;
      utter.pitch = 1.02;
      utter.volume = 1.0;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore speech errors on restricted browsers
    }
  }

  public cancelSpeech() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'sine',
    volume = 0.14,
    endFreq?: number,
    delay = 0
  ) {
    if (!this.sfxEnabled) return;
    this.unlock();
    if (!this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playTick(step = 0) {
    this.playTone(520 + step * 75, 0.11, 'triangle', 0.12);
  }

  public playLockOn() {
    this.playTone(587.33, 0.09, 'sine', 0.12, 880);
    this.playTone(880, 0.12, 'triangle', 0.1, 1174.66, 0.07);
  }

  public playCalibrated() {
    this.playTone(523.25, 0.14, 'sine', 0.14, undefined, 0);
    this.playTone(659.25, 0.14, 'sine', 0.14, undefined, 0.11);
    this.playTone(783.99, 0.18, 'sine', 0.16, undefined, 0.22);
    this.playTone(1046.5, 0.3, 'triangle', 0.16, undefined, 0.33);
  }

  public updateBeamHum(active: boolean, progress = 0) {
    if (!active || !this.sfxEnabled) {
      this.stopBeamHum();
      return;
    }
    this.unlock();
    if (!this.ctx) return;
    if (!this.beamOsc || !this.beamGain) {
      this.beamOsc = this.ctx.createOscillator();
      this.beamGain = this.ctx.createGain();
      this.beamOsc.type = 'sawtooth';
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 650;
      this.beamOsc.connect(filter);
      filter.connect(this.beamGain);
      this.beamGain.connect(this.ctx.destination);
      this.beamGain.gain.setValueAtTime(0.035, this.ctx.currentTime);
      this.beamOsc.start();
    }
    const targetFreq = 160 + progress * 280;
    this.beamOsc.frequency.setTargetAtTime(targetFreq, this.ctx.currentTime, 0.06);
  }

  public stopBeamHum() {
    if (this.beamOsc) {
      try {
        this.beamOsc.stop();
        this.beamOsc.disconnect();
      } catch {}
      this.beamOsc = null;
    }
    if (this.beamGain) {
      try {
        this.beamGain.disconnect();
      } catch {}
      this.beamGain = null;
    }
  }

  public playExplosion(isBoss = false) {
    this.stopBeamHum();
    if (!this.sfxEnabled) return;
    this.unlock();
    if (!this.ctx) return;
    // Low boom + sparkly reward chime
    this.playTone(isBoss ? 140 : 180, isBoss ? 0.55 : 0.32, 'sawtooth', 0.18, 34);
    this.playTone(660, 0.14, 'triangle', 0.12, 990, 0.08);
    this.playTone(880, 0.22, 'sine', 0.12, 1320, 0.16);
  }

  public playRestChime() {
    this.stopBeamHum();
    this.playTone(392, 0.45, 'sine', 0.1, undefined, 0);
    this.playTone(523.25, 0.55, 'sine', 0.1, undefined, 0.18);
  }

  public playLevelUp() {
    this.stopBeamHum();
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
    notes.forEach((n, i) => {
      this.playTone(n, i === notes.length - 1 ? 0.65 : 0.16, 'triangle', 0.16, undefined, i * 0.1);
    });
  }
}
