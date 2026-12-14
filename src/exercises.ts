import type { ExerciseSpec, PresetKey, ShipTier } from './types';

export interface PresetConfig {
  label: string;
  desc: string;
  repsPerStage: number;
  restSeconds: number;
  resistSets: number;
  resistRepsPerSet: number;
  resistRestSeconds: number;
  holdSeconds: number;
}

export const PRESETS: Record<PresetKey, PresetConfig> = {
  standard: {
    label: '标准循环（推荐）',
    desc: '1-5关各6次(停5秒)·休息8秒；抱头对抗2组×8次·已移除低头屈曲',
    repsPerStage: 6,
    restSeconds: 8,
    resistSets: 2,
    resistRepsPerSet: 8,
    resistRestSeconds: 12,
    holdSeconds: 5,
  },
  deep: {
    label: '深度护颈',
    desc: '1-5关各8次(停5秒)·休息10秒；抱头对抗3组×10次·组间休15秒',
    repsPerStage: 8,
    restSeconds: 10,
    resistSets: 3,
    resistRepsPerSet: 10,
    resistRestSeconds: 15,
    holdSeconds: 5,
  },
  quick: {
    label: '办公快捷放松',
    desc: '1-5关各3次(停5秒)·休息5秒；抱头对抗1组×4次（约3分钟）',
    repsPerStage: 3,
    restSeconds: 5,
    resistSets: 1,
    resistRepsPerSet: 4,
    resistRestSeconds: 8,
    holdSeconds: 5,
  },
};

/**
 * 临床安全 6 关反低头护颈序列：
 * 按广医五院康复医学科建议，已移除“低头（颈椎屈曲）”关卡，避免加重长期低头人群的颈后负荷与疼痛。
 */
export const EXERCISES: ExerciseSpec[] = [
  {
    id: 'up',
    stageNumber: 1,
    name: '第一关 · 温和仰头',
    weaponName: '天顶离子炮',
    shortName: '温和仰头',
    directionLabel: '↑ 缓慢轻柔仰头',
    instruction: '双眼温和望向斜上方，在无痛范围内保持 5 秒射击',
    detailTip: '先微收下巴再缓慢小幅仰头，舒展颈前肌群，切忌猛仰',
    voiceStart: '第一关，温和仰头。放松双肩，缓慢轻柔抬头望向斜上方，在无痛范围内保持五秒发射离子炮。',
    voiceCue: '缓慢轻柔仰头，无痛范围保持',
    accentColor: '#818cf8',
    monsterColor: '#a855f7',
    monsterName: '天穹僵硬怪',
    targetPos: { x: 0.5, y: 0.24 },
    holdSeconds: 5,
    thresholds: { gentle: 7, normal: 10, deep: 14 },
  },
  {
    id: 'tilt_left',
    stageNumber: 2,
    name: '第二关 · 左侧屈',
    weaponName: '左翼侧倾斩',
    shortName: '左侧屈',
    directionLabel: '↙ 头向左轻歪',
    instruction: '左耳轻靠左肩，右肩下沉，无痛保持 5 秒射击',
    detailTip: '面部保持朝前，双肩放松不耸肩，感受右侧颈部温和拉伸',
    voiceStart: '第二关，左侧屈。保持面部朝前，左耳轻靠左肩，双肩下沉，保持五秒。',
    voiceCue: '左耳轻靠左肩，右肩下沉',
    accentColor: '#34d399',
    monsterColor: '#10b981',
    monsterName: '左翼酸痛虫',
    targetPos: { x: 0.22, y: 0.34 },
    holdSeconds: 5,
    thresholds: { gentle: 10, normal: 14, deep: 19 },
  },
  {
    id: 'tilt_right',
    stageNumber: 3,
    name: '第三关 · 右侧屈',
    weaponName: '右翼侧倾斩',
    shortName: '右侧屈',
    directionLabel: '↘ 头向右轻歪',
    instruction: '右耳轻靠右肩，左肩下沉，无痛保持 5 秒射击',
    detailTip: '面部保持朝前，双肩放松，感受左侧颈部温和拉伸',
    voiceStart: '第三关，右侧屈。右耳轻靠右肩，左肩下沉，保持五秒发射侧翼激光。',
    voiceCue: '右耳轻靠右肩，左肩下沉',
    accentColor: '#2dd4bf',
    monsterColor: '#06b6d4',
    monsterName: '右翼酸痛虫',
    targetPos: { x: 0.78, y: 0.34 },
    holdSeconds: 5,
    thresholds: { gentle: 10, normal: 14, deep: 19 },
  },
  {
    id: 'turn_left',
    stageNumber: 4,
    name: '第四关 · 缓和左旋',
    weaponName: '左舷追踪炮',
    shortName: '缓和左旋',
    directionLabel: '← 水平缓慢左转',
    instruction: '头部沿水平方向缓慢左转至舒适范围，保持 5 秒',
    detailTip: '下巴保持水平，身体不动，温和转头不要强求极限角度',
    voiceStart: '第四关，缓和左旋。头部保持水平，缓慢向左转到舒适范围，保持五秒击退怪兽。',
    voiceCue: '头部水平缓慢向左转',
    accentColor: '#fbbf24',
    monsterColor: '#f59e0b',
    monsterName: '左舷暗影魔',
    targetPos: { x: 0.2, y: 0.44 },
    holdSeconds: 5,
    thresholds: { gentle: 12, normal: 17, deep: 24 },
  },
  {
    id: 'turn_right',
    stageNumber: 5,
    name: '第五关 · 缓和右旋',
    weaponName: '右舷追踪炮',
    shortName: '缓和右旋',
    directionLabel: '→ 水平缓慢右转',
    instruction: '头部沿水平方向缓慢右转至舒适范围，保持 5 秒',
    detailTip: '下巴保持水平，均匀呼吸不屏气，感受颈侧舒展',
    voiceStart: '第五关，缓和右旋。头部保持水平，缓慢向右转到舒适范围，保持五秒。',
    voiceCue: '头部水平缓慢向右转',
    accentColor: '#fb923c',
    monsterColor: '#ea580c',
    monsterName: '右舷暗影魔',
    targetPos: { x: 0.8, y: 0.44 },
    holdSeconds: 5,
    thresholds: { gentle: 12, normal: 17, deep: 24 },
  },
  {
    id: 'resist',
    stageNumber: 6,
    name: '第六关 · 抱头对抗',
    weaponName: '核聚变护盾炮',
    shortName: '抱头对抗',
    directionLabel: '🙌 双手托后脑 · 头轻往后靠',
    instruction: '双手交叉托住后脑勺，头轻柔往后靠与手对抗，端正保持 5 秒',
    detailTip: '头与手轻中度静力对抗（头部居中不动），不憋气，稳住 5 秒即完成蓄力！',
    voiceStart: '最终BOSS关，抱头对抗！双手交叉轻托后脑勺，头部保持端正，轻柔向后靠与手对抗，均匀呼吸稳住五秒！',
    voiceCue: '双手托后脑，头轻往后靠，稳住五秒',
    accentColor: '#f472b6',
    monsterColor: '#ec4899',
    monsterName: '终极颈椎大魔王',
    isBoss: true,
    targetPos: { x: 0.5, y: 0.25 },
    holdSeconds: 5,
    thresholds: { gentle: 18, normal: 15, deep: 12 },
  },
];

export const SHIP_TIERS: ShipTier[] = [
  {
    level: 1,
    name: '新手侦察机',
    title: 'Mk.I 星际护卫',
    primaryColor: '#38efff',
    secondaryColor: '#0284c7',
    beamColor: '#38efff',
    weaponDesc: '单管高频脉冲激光',
    cannons: 1,
    drones: 0,
  },
  {
    level: 2,
    name: '双翼猎鹰',
    title: 'Mk.II 疾风猎手',
    primaryColor: '#60a5fa',
    secondaryColor: '#2563eb',
    beamColor: '#60a5fa',
    weaponDesc: '双联等离子光束炮',
    cannons: 2,
    drones: 0,
  },
  {
    level: 3,
    name: '苍穹巡洋舰',
    title: 'Mk.III 翡翠先锋',
    primaryColor: '#34d399',
    secondaryColor: '#059669',
    beamColor: '#34d399',
    weaponDesc: '三联广域聚能射线',
    cannons: 3,
    drones: 0,
  },
  {
    level: 4,
    name: '烈焰凤凰',
    title: 'Mk.IV 太阳神翼',
    primaryColor: '#fb923c',
    secondaryColor: '#ea580c',
    beamColor: '#facc15',
    weaponDesc: '烈阳双轨重型磁轨炮 + 能量护盾',
    cannons: 3,
    drones: 1,
  },
  {
    level: 5,
    name: '星云女武神',
    title: 'Mk.V 紫晶战姬',
    primaryColor: '#c084fc',
    secondaryColor: '#7c3aed',
    beamColor: '#e879f9',
    weaponDesc: '四联星云粒子炮 + 双浮游炮护航',
    cannons: 4,
    drones: 2,
  },
  {
    level: 6,
    name: '银河泰坦',
    title: 'Mk.X 终极形态',
    primaryColor: '#facc15',
    secondaryColor: '#f59e0b',
    beamColor: '#fef08a',
    weaponDesc: '虹光超新星主炮 + 四翼浮游炮阵列',
    cannons: 5,
    drones: 4,
  },
];

export function getShipTier(level: number): ShipTier {
  const idx = Math.max(0, Math.min(SHIP_TIERS.length - 1, level - 1));
  const base = SHIP_TIERS[idx];
  if (level <= SHIP_TIERS.length) return base;
  return {
    ...base,
    level,
    title: `Mk.X+${level - SHIP_TIERS.length} 传奇形态`,
  };
}
