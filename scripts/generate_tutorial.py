import json
import math
import os
import struct
import subprocess
import tempfile
import wave
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(r"C:\Users\Cinnamoroll\.gemini\antigravity\scratch\neck-starfighter")
MEDIA_DIR = ROOT / "public" / "media"
ICONS_DIR = ROOT / "public" / "icons"
MEDIA_DIR.mkdir(parents=True, exist_ok=True)
ICONS_DIR.mkdir(parents=True, exist_ok=True)

W, H = 540, 960
FPS = 24

FONT_BOLD_PATH = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_REG_PATH = r"C:\Windows\Fonts\msyh.ttc"


def get_font(size: int, bold: bool = True):
    path = FONT_BOLD_PATH if bold else FONT_REG_PATH
    try:
        return ImageFont.truetype(path, size)
    except Exception:
        return ImageFont.load_default()


F_TITLE = get_font(30, True)
F_SUB = get_font(20, False)
F_TAG = get_font(18, True)
F_CAPTION = get_font(22, True)
F_SMALL = get_font(16, False)
F_BIG = get_font(40, True)


CHAPTERS = [
    {
        "id": "calibrate",
        "title": "0. 颈享安康 · 摄像头校准",
        "short": "基准校准",
        "badge": "颈享安康 · 准备",
        "accent": (56, 239, 255),
        "caption": "手机前置摄像头正对面部，保持端正不动 3 秒",
        "tip": "建议将手机竖立在视线平齐高度，距离 35~50cm",
        "tts": "欢迎来到颈享安康星际护颈战机！运动前，请将手机前置摄像头正对面部，保持头部端正不动三秒，完成基准校准。",
        "min_dur": 8.0,
    },
    {
        "id": "down",
        "title": "1. 低头 · 俯冲激光",
        "short": "低头",
        "badge": "第 1 关 · 8~10次",
        "accent": (56, 239, 255),
        "caption": "缓慢低头，努力让鼻尖靠近胸骨，保持 5 秒射击",
        "tip": "每次停留 5 秒 → 慢慢回正 → 完成后休息 5~10 秒",
        "tts": "第一关，低头。慢慢低头，努力让鼻尖靠近胸骨，飞船俯冲锁定下方怪兽，保持五秒发射激光击破。做八到十次后稍作休息。",
        "min_dur": 9.5,
    },
    {
        "id": "up",
        "title": "2. 仰头 · 天顶离子炮",
        "short": "仰头",
        "badge": "第 2 关 · 8~10次",
        "accent": (129, 140, 248),
        "caption": "缓慢仰头，努力让后脑勺靠近脊柱，保持 5 秒",
        "tip": "动作舒缓不猛甩，每次 5 秒 → 完成后休息",
        "tts": "第二关，仰头。缓慢抬头，努力让后脑勺靠近脊柱，飞船拉升锁定上方怪兽，持续五秒释放离子炮。同样做八到十次。",
        "min_dur": 9.0,
    },
    {
        "id": "tilt",
        "title": "3-4. 左侧屈与右侧屈",
        "short": "左右侧屈",
        "badge": "第 3·4 关 · 各8~10次",
        "accent": (52, 211, 153),
        "caption": "左耳靠近左肩 / 右耳靠近右肩，肩膀放松不下沉",
        "tip": "飞船随头部侧倾发射侧翼激光，每侧各做 8~10 次",
        "tts": "第三和第四关，左侧屈与右侧屈。分别让左耳靠近左肩、右耳靠近右肩，飞船随之侧倾机翼发射激光，每侧做八到十次。",
        "min_dur": 9.5,
    },
    {
        "id": "turn",
        "title": "5-6. 左旋与右旋",
        "short": "左右旋转",
        "badge": "第 5·6 关 · 各8~10次",
        "accent": (251, 191, 36),
        "caption": "头部沿水平方向分别向左、向右转到极限，保持 5 秒",
        "tip": "下巴保持水平，飞船追踪炮击退左右翼怪兽",
        "tts": "第五和第六关，左旋与右旋。头部沿水平方向分别向左、向右转到极限，飞船旋转追踪炮击退两侧怪兽，每侧八到十次。",
        "min_dur": 9.5,
    },
    {
        "id": "resist",
        "title": "7. 抱头对抗 · BOSS战",
        "short": "抱头对抗",
        "badge": "第 7 关 · 3~4组",
        "accent": (244, 114, 182),
        "caption": "两手交叉放后脑勺最高点，头用力往后靠，肩背绷紧",
        "tip": "身体保持直立，每次停 5 秒，每组 10~20 次，组间休息 10~15 秒",
        "tts": "第七关，抱头对抗！两手交叉放在后脑勺最高点，头用力往后靠，保持身体直立、肩背绷紧，持续五秒蓄力核聚变炮击败大怪兽！做三到四组。",
        "min_dur": 11.5,
    },
    {
        "id": "upgrade",
        "title": "通关升级 · 战机进化",
        "short": "战机升级",
        "badge": "成长系统",
        "accent": (250, 204, 21),
        "caption": "每次通关战机升级 +1，解锁新造型与强力多联炮火",
        "tip": "每天坚持循环练习，放松颈部肌肉，进化银河泰坦战机！",
        "tts": "每次完整通关，你的战机都会升级一级，解锁更强炮火与全新进化形态！颈享安康伴您轻松护颈，现在就开始游戏吧！",
        "min_dur": 8.0,
    },
]


def synthesize_tts(text: str, out_wav: Path):
    escaped = text.replace("'", "''")
    ps = f"""
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {{ $s.SelectVoice('Microsoft Huihui Desktop') }} catch {{}}
$s.Rate = 1
$s.Volume = 100
$s.SetOutputToWaveFile('{str(out_wav)}')
$s.Speak('{escaped}')
$s.Dispose()
"""
    subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=True)


def read_wav_mono_22050(wav_path: Path):
    with wave.open(str(wav_path), "rb") as wf:
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        sr = wf.getframerate()
        n = wf.getnframes()
        raw = wf.readframes(n)
    fmt = f"<{n * ch}{'h' if sw == 2 else 'B'}"
    vals = struct.unpack(fmt, raw)
    if ch == 2:
        mono = [(vals[i] + vals[i + 1]) // 2 for i in range(0, len(vals), 2)]
    else:
        mono = list(vals)
    return mono, sr


def build_audio_track(tmp_dir: Path):
    segments = []
    target_sr = 22050
    for idx, ch in enumerate(CHAPTERS):
        wpath = tmp_dir / f"tts_{idx}.wav"
        synthesize_tts(ch["tts"], wpath)
        samples, sr = read_wav_mono_22050(wpath)
        if sr != target_sr:
            # Simple linear resample
            ratio = sr / target_sr
            new_len = int(len(samples) / ratio)
            resampled = []
            for i in range(new_len):
                pos = i * ratio
                i0 = int(pos)
                i1 = min(i0 + 1, len(samples) - 1)
                frac = pos - i0
                resampled.append(int(samples[i0] * (1 - frac) + samples[i1] * frac))
            samples = resampled
        tts_dur = len(samples) / target_sr
        dur = max(ch["min_dur"], tts_dur + 1.0)
        segments.append((samples, dur))

    # Build timeline & mix gentle ambient sci-fi pad + chapter chime
    total_dur = sum(d for _, d in segments)
    total_samples = int(total_dur * target_sr)
    mix = [0.0] * total_samples

    # Soft space ambient chord pad (C3, G3, D4, E4 gentle sine)
    chord = [130.81, 196.0, 293.66, 329.63]
    for i in range(total_samples):
        t = i / target_sr
        env = min(1.0, t / 1.5) * min(1.0, (total_dur - t) / 1.5)
        lfo = 0.75 + 0.25 * math.sin(2 * math.pi * 0.18 * t)
        val = sum(math.sin(2 * math.pi * f * t) for f in chord) * 0.025 * env * lfo
        mix[i] += val

    chapters_meta = []
    cursor = 0.0
    for idx, (samples, dur) in enumerate(segments):
        start_idx = int((cursor + 0.35) * target_sr)
        # Soft futuristic chime at chapter start
        chime_start = int(cursor * target_sr)
        chime_len = int(0.45 * target_sr)
        for j in range(chime_len):
            if chime_start + j < total_samples:
                tj = j / target_sr
                cenv = math.exp(-tj * 9.0)
                mix[chime_start + j] += (
                    math.sin(2 * math.pi * 660 * tj) * 0.09
                    + math.sin(2 * math.pi * 990 * tj) * 0.06
                ) * cenv

        # Overlay TTS voice loudly and clearly
        for j, s in enumerate(samples):
            if start_idx + j < total_samples:
                mix[start_idx + j] += (s / 32768.0) * 0.92

        chapters_meta.append(
            {
                "id": CHAPTERS[idx]["id"],
                "title": CHAPTERS[idx]["title"],
                "short": CHAPTERS[idx]["short"],
                "start": round(cursor, 2),
                "duration": round(dur, 2),
            }
        )
        cursor += dur

    out_wav = tmp_dir / "track.wav"
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(target_sr)
        packed = bytearray()
        for v in mix:
            clamped = max(-0.98, min(0.98, v))
            packed.extend(struct.pack("<h", int(clamped * 32767)))
        wf.writeframes(bytes(packed))

    return out_wav, chapters_meta, total_dur


# Pre-generate starfield deterministic coordinates
STARS = [
    ((i * 197 + 31) % W, (i * 353 + 79) % H, 1 + (i % 3), 0.4 + (i % 5) * 0.15)
    for i in range(70)
]


def draw_rounded_box(draw: ImageDraw.ImageDraw, box, radius, fill, outline=None, width=2):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def draw_starship(draw: ImageDraw.ImageDraw, cx, cy, scale=1.0, tilt_deg=0.0, pitch_y=0.0, level=1, accent=(56, 239, 255)):
    rad = math.radians(tilt_deg)
    cos_a, sin_a = math.cos(rad), math.sin(rad)

    def rot(px, py):
        rx = px * cos_a - py * sin_a
        ry = px * sin_a + py * cos_a
        return (cx + rx * scale, cy + pitch_y + ry * scale)

    # Engine flame
    flame_h = 26 + 8 * math.sin(cx + cy)
    flame = [rot(-10, 26), rot(10, 26), rot(0, 26 + flame_h)]
    draw.polygon(flame, fill=(255, 160, 40))
    flame_in = [rot(-5, 26), rot(5, 26), rot(0, 26 + flame_h * 0.65)]
    draw.polygon(flame_in, fill=(255, 245, 180))

    # Outer wings (grow with level!)
    wing_span = 36 + min(level, 6) * 5
    wings = [
        rot(0, -34),
        rot(wing_span, 18),
        rot(wing_span - 8, 28),
        rot(12, 18),
        rot(-12, 18),
        rot(-wing_span + 8, 28),
        rot(-wing_span, 18),
    ]
    wing_col = accent if level >= 2 else (56, 189, 248)
    draw.polygon(wings, fill=(24, 48, 86), outline=wing_col, width=2)

    # Main fuselage
    body = [rot(0, -44), rot(16, 12), rot(10, 28), rot(-10, 28), rot(-16, 12)]
    draw.polygon(body, fill=(226, 238, 255), outline=accent, width=2)

    # Cockpit
    cockpit = [rot(0, -24), rot(7, -4), rot(0, 8), rot(-7, -4)]
    draw.polygon(cockpit, fill=accent)

    # Upgraded wing pods for Lv 3+
    if level >= 3:
        for side in (-1, 1):
            p1 = rot(side * (wing_span - 6), -2)
            p2 = rot(side * (wing_span - 6), 16)
            draw.line([p1, p2], fill=(250, 204, 21), width=4)
    # Orbital drones for Lv 5+
    if level >= 5:
        for side in (-1, 1):
            dx, dy = rot(side * (wing_span + 16), -8)
            draw.ellipse([dx - 6, dy - 6, dx + 6, dy + 6], fill=(250, 204, 21), outline=(255, 255, 255), width=2)


def draw_monster(draw: ImageDraw.ImageDraw, mx, my, radius=32, color=(244, 63, 94), hp_ratio=1.0, hit=False, boss=False):
    r = radius * (1.45 if boss else 1.0)
    fill = (255, 240, 245) if hit else color
    # Spikes / tentacles
    for k in range(8):
        ang = k * math.pi / 4
        x1 = mx + math.cos(ang) * (r * 0.85)
        y1 = my + math.sin(ang) * (r * 0.85)
        x2 = mx + math.cos(ang) * (r * 1.28)
        y2 = my + math.sin(ang) * (r * 1.28)
        draw.line([(x1, y1), (x2, y2)], fill=color, width=5 if boss else 3)
    draw.ellipse([mx - r, my - r, mx + r, my + r], fill=fill, outline=(255, 255, 255), width=2)
    # Angry eyes
    er = r * 0.22
    for side in (-1, 1):
        ex = mx + side * r * 0.34
        ey = my - r * 0.1
        draw.ellipse([ex - er, ey - er, ex + er, ey + er], fill=(15, 23, 42))
        draw.ellipse([ex - er * 0.4, ey - er * 0.4, ex + er * 0.4, ey + er * 0.4], fill=(255, 230, 60))
    # Mouth
    draw.arc([mx - r * 0.4, my + r * 0.1, mx + r * 0.4, my + r * 0.55], 180, 360, fill=(15, 23, 42), width=3)
    # HP bar
    bw = r * 2.2
    bx = mx - bw / 2
    by = my - r - 18
    draw.rounded_rectangle([bx, by, bx + bw, by + 8], radius=4, fill=(30, 41, 59))
    if hp_ratio > 0:
        draw.rounded_rectangle([bx, by, bx + bw * max(0.0, hp_ratio), by + 8], radius=4, fill=(251, 113, 133))


def draw_person_side(draw: ImageDraw.ImageDraw, cx, cy, pitch_deg=0.0, hands_behind=False, accent=(56, 239, 255)):
    # Torso / shoulders (side profile facing left)
    draw.rounded_rectangle([cx - 28, cy + 36, cx + 36, cy + 122], radius=24, fill=(38, 52, 82), outline=(100, 130, 175), width=2)
    # Spine guide line if hands_behind
    if hands_behind:
        draw.line([(cx + 12, cy + 32), (cx + 12, cy + 118)], fill=(52, 211, 153), width=4)

    # Neck pivot
    nx, ny = cx + 2, cy + 38
    rad = math.radians(pitch_deg)
    # Positive pitch_deg = nod down (chin down toward chest left); negative = tilt up
    hx = nx - math.sin(rad) * 44
    hy = ny - math.cos(rad) * 44

    # Neck column
    draw.line([(nx, ny + 8), (hx, hy + 12)], fill=(235, 198, 172), width=22)

    # Head ellipse rotated approximated by shifted features
    hr = 34
    draw.ellipse([hx - hr, hy - hr, hx + hr, hy + hr], fill=(242, 206, 180), outline=(255, 235, 220), width=2)
    # Hair cap
    draw.pieslice([hx - hr - 2, hy - hr - 2, hx + hr + 2, hy + hr + 2], 230 + pitch_deg * 0.7, 50 + pitch_deg * 0.7, fill=(30, 41, 59))
    # Nose pointing left-ish rotated by pitch
    nose_ang = math.radians(180 - pitch_deg)
    nx1 = hx + math.cos(nose_ang) * (hr + 8)
    ny1 = hy + math.sin(nose_ang) * (hr + 8)
    draw.ellipse([nx1 - 5, ny1 - 5, nx1 + 5, ny1 + 5], fill=(238, 190, 160))
    # Eye
    eye_ang = math.radians(198 - pitch_deg)
    ex = hx + math.cos(eye_ang) * (hr * 0.55)
    ey = hy + math.sin(eye_ang) * (hr * 0.55)
    draw.ellipse([ex - 3.5, ey - 3.5, ex + 3.5, ey + 3.5], fill=(25, 35, 55))

    if hands_behind:
        # Arm bent up with interlaced hands behind highest back of head
        elbow = (cx + 64, cy + 40)
        hand = (hx + hr - 2, hy - 6)
        shoulder = (cx + 12, cy + 54)
        draw.line([shoulder, elbow, hand], fill=(96, 165, 250), width=14, joint="curve")
        draw.ellipse([hand[0] - 11, hand[1] - 11, hand[0] + 11, hand[1] + 11], fill=(242, 206, 180), outline=accent, width=3)
        # Force arrows showing head pressing back & hands resisting forward
        draw.line([(hx + 18, hy - 4), (hx + 58, hy - 4)], fill=(250, 204, 21), width=4)
        draw.polygon([(hx + 66, hy - 4), (hx + 52, hy - 12), (hx + 52, hy + 4)], fill=(250, 204, 21))
        draw.text((hx + 28, hy - 34), "用力往后靠", font=F_SMALL, fill=(250, 204, 21))


def draw_person_front(draw: ImageDraw.ImageDraw, cx, cy, roll_deg=0.0, yaw_ratio=0.0, accent=(56, 239, 255)):
    # Shoulders stay level!
    draw.rounded_rectangle([cx - 64, cy + 44, cx + 64, cy + 120], radius=28, fill=(38, 52, 82), outline=(100, 130, 175), width=2)
    # Neck
    nx, ny = cx, cy + 44
    rad = math.radians(roll_deg)
    hx = nx + math.sin(rad) * 46
    hy = ny - math.cos(rad) * 46
    draw.line([(nx, ny + 6), (hx, hy + 16)], fill=(235, 198, 172), width=20)

    # Head
    hrx, hry = 34, 40
    draw.ellipse([hx - hrx, hy - hry, hx + hrx, hy + hry], fill=(242, 206, 180), outline=(255, 235, 220), width=2)
    # Hair top
    draw.chord([hx - hrx - 1, hy - hry - 2, hx + hrx + 1, hy - 2], 180, 360, fill=(30, 41, 59))
    # Ears
    for side in (-1, 1):
        ex = hx + side * hrx * math.cos(rad)
        ey = hy + side * hrx * math.sin(rad)
        draw.ellipse([ex - 5, ey - 8, ex + 5, ey + 8], fill=(235, 194, 166))
    # Face features shift horizontally for yaw, rotate for roll
    shift_x = yaw_ratio * 20
    for side in (-1, 1):
        px = side * 12 + shift_x
        py = -4
        rx = px * math.cos(rad) - py * math.sin(rad)
        ry = px * math.sin(rad) + py * math.cos(rad)
        draw.ellipse([hx + rx - 3.5, hy + ry - 3.5, hx + rx + 3.5, hy + ry + 3.5], fill=(25, 35, 55))
    # Nose
    px, py = shift_x * 1.15, 7
    rx = px * math.cos(rad) - py * math.sin(rad)
    ry = px * math.sin(rad) + py * math.cos(rad)
    draw.line([(hx + rx, hy + ry - 5), (hx + rx, hy + ry + 5)], fill=(195, 145, 120), width=3)
    # Smile
    px, py = shift_x * 0.9, 18
    rx = px * math.cos(rad) - py * math.sin(rad)
    ry = px * math.sin(rad) + py * math.cos(rad)
    draw.arc([hx + rx - 10, hy + ry - 5, hx + rx + 10, hy + ry + 6], 10, 170, fill=(180, 100, 95), width=2)


def draw_hold_ring(draw: ImageDraw.ImageDraw, cx, cy, r, progress, accent, label):
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(12, 20, 38), outline=(50, 68, 102), width=5)
    if progress > 0:
        draw.arc([cx - r, cy - r, cx + r, cy + r], -90, -90 + 360 * min(1.0, progress), fill=accent, width=6)
    bbox = draw.textbbox((0, 0), label, font=F_TAG)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    draw.text((cx - tw / 2, cy - th / 2 - 2), label, font=F_TAG, fill=(255, 255, 255))


def draw_wrapped_text(draw: ImageDraw.ImageDraw, text, font, x, y, max_w, fill, center=True):
    lines = []
    cur = ""
    for ch in text:
        test = cur + ch
        bw = draw.textbbox((0, 0), test, font=font)[2]
        if bw > max_w and cur:
            lines.append(cur)
            cur = ch
        else:
            cur = test
    if cur:
        lines.append(cur)
    yy = y
    for line in lines:
        bbox = draw.textbbox((0, 0), line, font=font)
        tw = bbox[2] - bbox[0]
        tx = x + (max_w - tw) / 2 if center else x
        draw.text((tx, yy), line, font=font, fill=fill)
        yy += (bbox[3] - bbox[1]) + 8


def render_frame(ch_idx: int, local_t: float, ch_dur: float, global_t: float) -> bytes:
    ch = CHAPTERS[ch_idx]
    accent = ch["accent"]
    img = Image.new("RGB", (W, H), (8, 13, 28))
    draw = ImageDraw.Draw(img)

    # Starfield background
    for sx, sy, sr, spd in STARS:
        yy = (sy + global_t * 42 * spd) % H
        c = int(120 + 120 * spd)
        draw.ellipse([sx, yy, sx + sr, yy + sr], fill=(c, c, min(255, c + 30)))

    # Top header bar
    draw_rounded_box(draw, [20, 20, W - 20, 118], 18, (15, 23, 46), accent, 2)
    # Badge pill
    draw_rounded_box(draw, [36, 32, 230, 62], 12, (26, 42, 74), accent, 1)
    draw.text((48, 36), ch["badge"], font=F_SMALL, fill=accent)
    draw.text((W - 140, 36), f"教学 {ch_idx + 1}/7", font=F_SMALL, fill=(148, 163, 184))
    draw.text((36, 70), ch["title"], font=F_TITLE, fill=(248, 250, 252))

    # Top Demonstration Card (Anatomy / Posture Demo)
    draw_rounded_box(draw, [20, 134, W - 20, 434], 20, (14, 24, 48), (45, 68, 110), 2)
    draw.text((38, 146), "标准护颈动作示范", font=F_TAG, fill=accent)

    # Bottom Game Simulation Card (Starfighter Response)
    draw_rounded_box(draw, [20, 450, W - 20, 770], 20, (10, 17, 36), (45, 68, 110), 2)
    draw.text((38, 462), "战机实时联动演示", font=F_TAG, fill=(56, 239, 255))

    p = min(1.0, local_t / max(0.1, ch_dur))
    cid = ch["id"]

    if cid == "calibrate":
        # Top: Phone frame + face oval centering
        draw_rounded_box(draw, [185, 176, 355, 412], 24, (20, 32, 60), accent, 3)
        draw_person_front(draw, 270, 286, 0, 0, accent)
        # Alignment oval
        locked = p > 0.35
        col = (52, 211, 153) if locked else accent
        draw.ellipse([215, 198, 325, 324], outline=col, width=4)
        cal_prog = max(0.0, min(1.0, (p - 0.25) / 0.6))
        draw_hold_ring(draw, 444, 292, 46, cal_prog, col, f"{max(0, 3 - int(cal_prog * 3))}s" if cal_prog < 1 else "OK ✓")

        # Bottom: Starfighter calibrating
        draw_starship(draw, 270, 625, 1.25, 0, 0, 1, accent)
        status = "基准校准完成 ✓ 准备出击！" if cal_prog >= 1 else "请正对前置摄像头，保持不动..."
        draw_wrapped_text(draw, status, F_SUB, 40, 710, W - 80, col)

    elif cid in ("down", "up"):
        is_down = cid == "down"
        # Smooth ramp into pose (0-0.25), hold 5s (0.25-0.82), return (0.82-1.0)
        if p < 0.22:
            amt = p / 0.22
            hold_p = 0.0
        elif p < 0.84:
            amt = 1.0
            hold_p = (p - 0.22) / 0.62
        else:
            amt = max(0.0, 1.0 - (p - 0.84) / 0.16)
            hold_p = 1.0

        pitch = (38 * amt) if is_down else (-34 * amt)
        draw_person_side(draw, 210, 265, pitch_deg=pitch, accent=accent)
        # Direction cue
        arrow_txt = "↓ 鼻尖靠近胸骨" if is_down else "↑ 后脑勺靠近脊柱"
        draw.text((310, 200), arrow_txt, font=F_TAG, fill=accent)
        rem = max(0.0, 5.0 * (1.0 - hold_p))
        draw_hold_ring(draw, 415, 315, 48, hold_p, accent, f"{rem:.1f}s" if hold_p < 1 else "击破!")

        # Bottom: Starfighter + Monster
        ship_y = 600 + (45 * amt if is_down else -45 * amt)
        mon_y = 700 if is_down else 525
        ship_x = 180
        mon_x = 380
        firing = hold_p > 0.02 and hold_p < 0.98
        if firing:
            draw.line([(ship_x + 28, ship_y), (mon_x, mon_y)], fill=accent, width=12)
            draw.line([(ship_x + 28, ship_y), (mon_x, mon_y)], fill=(255, 255, 255), width=4)
        draw_starship(draw, ship_x, ship_y, 1.05, tilt_deg=(75 if is_down else 105) if not is_down else 115, level=2, accent=accent)
        if hold_p < 0.96:
            draw_monster(draw, mon_x, mon_y, 32, (244, 63, 94) if is_down else (168, 85, 247), 1.0 - hold_p, hit=firing)
        else:
            # Explosion burst
            for k in range(12):
                a = k * math.pi / 6
                r2 = 15 + (p - 0.82) * 200
                draw.line([(mon_x, mon_y), (mon_x + math.cos(a) * r2, mon_y + math.sin(a) * r2)], fill=(250, 204, 21), width=4)
            draw.text((mon_x - 45, mon_y - 16), "击破 +100", font=F_TAG, fill=(250, 204, 21))

    elif cid in ("tilt", "turn"):
        # First half Left, Second half Right
        is_left = p < 0.5
        sub_p = (p * 2.0) if is_left else ((p - 0.5) * 2.0)
        if sub_p < 0.25:
            amt = sub_p / 0.25
            hold_p = 0.0
        elif sub_p < 0.85:
            amt = 1.0
            hold_p = (sub_p - 0.25) / 0.60
        else:
            amt = max(0.0, 1.0 - (sub_p - 0.85) / 0.15)
            hold_p = 1.0

        sign = -1 if is_left else 1
        if cid == "tilt":
            draw_person_front(draw, 215, 276, roll_deg=sign * 30 * amt, yaw_ratio=0, accent=accent)
            cue = "← 左耳靠近左肩" if is_left else "右耳靠近右肩 →"
        else:
            draw_person_front(draw, 215, 276, roll_deg=0, yaw_ratio=sign * amt, accent=accent)
            cue = "← 水平向左转到极限" if is_left else "水平向右转到极限 →"

        draw.text((308, 198), cue, font=F_TAG, fill=accent)
        draw_hold_ring(draw, 415, 315, 48, hold_p, accent, f"{max(0.0, 5*(1-hold_p)):.1f}s" if hold_p < 1 else "击破!")

        # Bottom: Starfighter banks/tracks left or right
        sx = 270 + sign * 85 * amt
        sy = 685
        mx = 130 if is_left else 410
        my = 545
        firing = 0.02 < hold_p < 0.96
        if firing:
            draw.line([(sx, sy - 30), (mx, my)], fill=accent, width=11)
            draw.line([(sx, sy - 30), (mx, my)], fill=(255, 255, 255), width=4)
        draw_starship(draw, sx, sy, 1.1, tilt_deg=sign * 28 * amt, level=3 if cid == "tilt" else 4, accent=accent)
        if hold_p < 0.95:
            draw_monster(draw, mx, my, 32, (16, 185, 129) if cid == "tilt" else (245, 158, 11), 1.0 - hold_p, hit=firing)
        else:
            draw.text((mx - 42, my - 12), "击破 +100", font=F_TAG, fill=(250, 204, 21))

    elif cid == "resist":
        if p < 0.2:
            hold_p = 0.0
        elif p < 0.86:
            hold_p = (p - 0.2) / 0.66
        else:
            hold_p = 1.0

        draw_person_side(draw, 190, 265, pitch_deg=-3, hands_behind=True, accent=accent)
        draw.text((310, 192), "双手抱后脑勺最高点", font=F_TAG, fill=accent)
        draw.text((310, 222), "身体直立 · 肩背绷紧", font=F_SMALL, fill=(52, 211, 153))
        draw_hold_ring(draw, 418, 325, 48, hold_p, (250, 204, 21), f"{max(0.0, 5*(1-hold_p)):.1f}s" if hold_p < 1 else "破防!")

        # Bottom: Giant Boss + Golden Overdrive Core Beam
        sx, sy = 270, 695
        mx, my = 270, 545
        firing = 0.02 < hold_p < 0.96
        if firing:
            w_beam = int(18 + 10 * math.sin(global_t * 25))
            draw.line([(sx, sy - 34), (mx, my + 20)], fill=(250, 204, 21), width=w_beam)
            draw.line([(sx, sy - 34), (mx, my + 20)], fill=(255, 255, 255), width=8)
        draw_starship(draw, sx, sy, 1.2, 0, 0, level=5, accent=(250, 204, 21))
        if hold_p < 0.95:
            draw_monster(draw, mx, my, 36, (236, 72, 153), 1.0 - hold_p, hit=firing, boss=True)
        else:
            draw.text((mx - 76, my - 16), "BOSS 击破！", font=F_TITLE, fill=(250, 204, 21))

    elif cid == "upgrade":
        # Show Level progression Lv.1 -> Lv.6
        lvl = min(6, 1 + int(p * 6.2))
        names = ["", "Lv.1 新手侦察机", "Lv.2 双翼猎鹰", "Lv.3 苍穹巡洋舰", "Lv.4 烈焰凤凰", "Lv.5 星云女武神", "Lv.6 银河泰坦"]
        colors = [
            (56, 239, 255),
            (56, 239, 255),
            (96, 165, 250),
            (52, 211, 153),
            (251, 146, 60),
            (192, 132, 252),
            (250, 204, 21),
        ]
        col = colors[lvl]
        # Top: Level badges
        draw.text((120, 195), "通关一次 · 战机升一级！", font=F_TITLE, fill=(250, 204, 21))
        for i in range(1, 7):
            bx = 42 + (i - 1) * 78
            by = 265
            active = i <= lvl
            draw_rounded_box(draw, [bx, by, bx + 68, by + 56], 12, (28, 44, 78) if active else (16, 24, 42), colors[i] if active else (55, 65, 81), 2)
            draw.text((bx + 12, by + 16), f"Lv.{i}", font=F_TAG, fill=colors[i] if active else (100, 116, 139))
        draw_wrapped_text(draw, f"当前形态：{names[lvl]}", F_CAPTION, 40, 355, W - 80, col)

        # Bottom: Large showcase starfighter with aura
        cx, cy = 270, 615
        for rr in (110, 82, 54):
            draw.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=col, width=2)
        draw_starship(draw, cx, cy, 1.65, tilt_deg=math.sin(global_t * 3) * 8, level=lvl, accent=col)
        draw_wrapped_text(draw, "点击「开始护颈任务」立即起飞！", F_SUB, 40, 725, W - 80, (248, 250, 252))

    # Bottom Subtitle / Caption Banner
    draw_rounded_box(draw, [20, 786, W - 20, 922], 18, (15, 23, 46), accent, 2)
    draw_wrapped_text(draw, ch["caption"], F_CAPTION, 34, 800, W - 68, (255, 255, 255))
    draw_wrapped_text(draw, ch["tip"], F_SMALL, 34, 874, W - 68, (148, 163, 184))

    # Global progress bar at very bottom
    draw.rectangle([20, 936, W - 20, 944], fill=(30, 41, 59))
    prog_x = 20 + int((W - 40) * min(1.0, (ch_idx + p) / len(CHAPTERS)))
    draw.rectangle([20, 936, prog_x, 944], fill=accent)

    return img.tobytes()


def generate_pwa_icons():
    for sz in (192, 512):
        img = Image.new("RGBA", (sz, sz), (8, 13, 28, 255))
        draw = ImageDraw.Draw(img)
        # Circular neon ring
        pad = int(sz * 0.08)
        draw.ellipse([pad, pad, sz - pad, sz - pad], fill=(14, 24, 52, 255), outline=(56, 239, 255, 255), width=max(4, sz // 32))
        draw_starship(draw, sz // 2, int(sz * 0.52), scale=sz / 135.0, level=6, accent=(56, 239, 255))
        img.save(ICONS_DIR / f"icon-{sz}.png")
    print("Generated PWA icons.")


def main():
    generate_pwa_icons()

    # Locate ffmpeg-static binary
    ffmpeg_path = ROOT / "node_modules" / "ffmpeg-static" / "ffmpeg.exe"
    if not ffmpeg_path.exists():
        raise FileNotFoundError(f"ffmpeg-static not found at {ffmpeg_path}")

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        print("Synthesizing Mandarin Chinese voice-over audio...")
        audio_wav, chapters_meta, total_dur = build_audio_track(tmp_dir)
        (MEDIA_DIR / "tutorial-chapters.json").write_text(
            json.dumps({"duration": round(total_dur, 2), "chapters": chapters_meta}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        out_mp4 = MEDIA_DIR / "tutorial.mp4"
        cmd = [
            str(ffmpeg_path),
            "-y",
            "-f", "rawvideo",
            "-vcodec", "rawvideo",
            "-pix_fmt", "rgb24",
            "-s", f"{W}x{H}",
            "-r", str(FPS),
            "-i", "-",
            "-i", str(audio_wav),
            "-c:v", "libx264",
            "-preset", "medium",
            "-crf", "24",
            "-pix_fmt", "yuv420p",
            "-profile:v", "baseline",
            "-level", "3.1",
            "-c:a", "aac",
            "-b:a", "96k",
            "-movflags", "+faststart",
            "-shortest",
            str(out_mp4),
        ]
        print(f"Rendering {total_dur:.1f}s video ({int(total_dur * FPS)} frames) to {out_mp4}...")
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
        global_frame = 0
        for idx, meta in enumerate(chapters_meta):
            n_frames = int(round(meta["duration"] * FPS))
            for f in range(n_frames):
                local_t = f / FPS
                global_t = global_frame / FPS
                raw = render_frame(idx, local_t, meta["duration"], global_t)
                proc.stdin.write(raw)
                global_frame += 1
        proc.stdin.close()
        ret = proc.wait()
        if ret != 0:
            raise RuntimeError(f"ffmpeg exited with code {ret}")
        print(f"SUCCESS! Video size: {out_mp4.stat().st_size / 1024:.1f} KB")


if __name__ == "__main__":
    main()
