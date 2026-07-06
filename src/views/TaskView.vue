<script setup lang="ts">
import { ref, onMounted, computed, watch, nextTick, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useDataStore } from '../stores/dataStore';
import { CheckCircle2, RotateCcw, PenTool, LayoutTemplate, ArrowRight, Bluetooth, BluetoothSearching, BluetoothConnected, WifiOff, Timer, Fingerprint, Play, FastForward, Activity } from 'lucide-vue-next';
import { penBle, type PenSensorFrame, type PenConnectionState } from '../services/penBleService';

const router = useRouter();
const store = useDataStore();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const cursorCanvasRef = ref<HTMLCanvasElement | null>(null);
const points = ref<any[]>([]);
let ctx: CanvasRenderingContext2D | null = null;
let cursorCtx: CanvasRenderingContext2D | null = null;

const taskPhase = ref<'ready' | 'writing' | 'pen-collect'>('ready');
const currentTrial = ref(1);

// 每一关全局唯一的时间零点锚点
const currentTaskStartTime = ref(0); 

// ===== 智能笔 BLE =====
const penState = ref<PenConnectionState>(penBle.state);
const penFrames = ref<PenSensorFrame[]>([]);
const penFrameCount = ref(0);
const penDeviceName = ref('');
const latestFrame = ref<PenSensorFrame | null>(null);
const penCollectionActive = ref(false);

const penTaskCountdown = ref(0);
let penTaskTimer: any = null;
const writingCountdown = ref(0);
let writingTaskTimer: any = null;
const penPressPhase = ref<'press' | 'relax'>('press');
let penPressCycleTimer: any = null;

type TaskKind = 'pen-collect' | 'writing' | 'drawing';
type TaskGuide = 'pen-tremor' | 'pen-press' | 'pen-sustained' | 'tap-sync' | 'mergl-circles' | 'mergl-bimanual-circles' | 'fitts-aiming' | 'trail-making' | 'polyline-trace' | 'line-copy-literature' | 'simple-figure-copy' | 'complex-figure-copy' | 'rotation-copy' | 'sdst' | 'llee' | 'loop-scaling' | 'simple-lines' | 'spiral-trace' | 'free-spiral' | 'pentagon-copy' | 'bounded-circle-cw' | 'bounded-circle-ccw';

interface ExperimentTask {
  id: string;
  name: string;
  desc: string;
  type: TaskKind;
  guide: TaskGuide;
  trials: number;
  duration?: number;
  module: string;
  construct: string;
  literature: string;
  primarySensors: string[];
  primaryFeatures: string[];
  required: boolean;
}

interface SdstItem {
  itemId: string;
  row: number;
  col: number;
  symbol: string;
  correctDigit: number;
}

const stimulusVisible = ref(true);
const tapSyncHitCount = ref(0);
const tapSyncFeedback = ref('');
const TAP_SYNC_REQUIRED = 8;
const SDST_SYMBOLS = ['○', '□', '△', '◇', '✕', '＋', '∿', '∩', '∟'];
const SDST_ROWS = 4;
const SDST_COLS = 9;
const sdstItems = ref<SdstItem[]>([]);

const TRAIL_POINTS = [
  { n: 1, x: 0.16, y: 0.28 }, { n: 2, x: 0.38, y: 0.18 }, { n: 3, x: 0.62, y: 0.30 }, { n: 4, x: 0.82, y: 0.20 }, { n: 5, x: 0.74, y: 0.44 },
  { n: 6, x: 0.52, y: 0.42 }, { n: 7, x: 0.30, y: 0.38 }, { n: 8, x: 0.18, y: 0.54 }, { n: 9, x: 0.40, y: 0.62 }, { n: 10, x: 0.62, y: 0.58 },
  { n: 11, x: 0.86, y: 0.64 }, { n: 12, x: 0.70, y: 0.78 }, { n: 13, x: 0.48, y: 0.76 }, { n: 14, x: 0.24, y: 0.76 }, { n: 15, x: 0.10, y: 0.68 },
  { n: 16, x: 0.12, y: 0.40 }, { n: 17, x: 0.28, y: 0.22 }, { n: 18, x: 0.50, y: 0.24 }, { n: 19, x: 0.76, y: 0.32 }, { n: 20, x: 0.90, y: 0.48 },
  { n: 21, x: 0.76, y: 0.70 }, { n: 22, x: 0.56, y: 0.84 }, { n: 23, x: 0.34, y: 0.84 }, { n: 24, x: 0.18, y: 0.86 }, { n: 25, x: 0.08, y: 0.56 },
];

const isDisappearingStimulusGuide = (guide?: TaskGuide) =>
  !!guide && ['line-copy-literature', 'simple-figure-copy', 'complex-figure-copy', 'rotation-copy'].includes(guide);

const canReinspectStimulus = (guide?: TaskGuide) =>
  !!guide && ['complex-figure-copy', 'rotation-copy'].includes(guide);

const isFixedResponseBoxGuide = (guide?: TaskGuide) =>
  !!guide && ['line-copy-literature', 'simple-figure-copy', 'complex-figure-copy', 'rotation-copy'].includes(guide);

const getCopyLayout = (canvas: HTMLCanvasElement) => {
  const width = Math.min(canvas.width * 0.32, 360);
  const height = Math.min(canvas.height * 0.58, 360);
  const gap = Math.max(canvas.width * 0.08, 56);
  const totalWidth = width * 2 + gap;
  const x = Math.max((canvas.width - totalWidth) / 2, 36);
  const y = Math.max(canvas.height * 0.18, 56);

  return {
    stimulusBox: { x, y, width, height },
    responseBox: { x: x + width + gap, y, width, height },
  };
};

const getResponseBox = (canvas: HTMLCanvasElement) => getCopyLayout(canvas).responseBox;

const getTapSyncTarget = (canvas: HTMLCanvasElement) => ({
  x: canvas.width / 2,
  y: canvas.height / 2,
  radius: 42,
});

const getReinspectButton = (canvas: HTMLCanvasElement) => {
  const { stimulusBox } = getCopyLayout(canvas);
  return {
    x: stimulusBox.x + stimulusBox.width / 2,
    y: stimulusBox.y + stimulusBox.height + 42,
    radius: 24,
  };
};

const isInsideBox = (x: number, y: number, box: { x: number; y: number; width: number; height: number }) =>
  x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

const shuffle = <T,>(items: T[]) => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
};

const generateSdstItems = () => {
  const base = Array.from({ length: SDST_ROWS * SDST_COLS }, (_, idx) => idx % SDST_SYMBOLS.length);
  let symbolIndexes = shuffle(base);
  for (let i = 1; i < symbolIndexes.length; i++) {
    if (symbolIndexes[i] === symbolIndexes[i - 1]) {
      const swapIndex = symbolIndexes.findIndex((value, idx) => idx > i && value !== symbolIndexes[i - 1]);
      if (swapIndex !== -1) [symbolIndexes[i], symbolIndexes[swapIndex]] = [symbolIndexes[swapIndex]!, symbolIndexes[i]!];
    }
  }

  sdstItems.value = symbolIndexes.map((symbolIndex, idx) => ({
    itemId: `SDST_${String(idx + 1).padStart(2, '0')}`,
    row: Math.floor(idx / SDST_COLS) + 1,
    col: (idx % SDST_COLS) + 1,
    symbol: SDST_SYMBOLS[symbolIndex] ?? SDST_SYMBOLS[0]!,
    correctDigit: symbolIndex + 1,
  }));
};

const getSdstGeometry = (canvas: HTMLCanvasElement) => {
  const keyY = canvas.height * 0.08;
  const keyCellWidth = Math.min(canvas.width * 0.075, 64);
  const keyGap = Math.max(canvas.width * 0.012, 10);
  const keyTotalWidth = SDST_COLS * keyCellWidth + (SDST_COLS - 1) * keyGap;
  const keyStartX = (canvas.width - keyTotalWidth) / 2 + keyCellWidth / 2;
  const responseCellWidth = Math.min(canvas.width * 0.075, 68);
  const responseGap = Math.max(canvas.width * 0.014, 12);
  const responseTotalWidth = SDST_COLS * responseCellWidth + (SDST_COLS - 1) * responseGap;
  const responseStartX = (canvas.width - responseTotalWidth) / 2 + responseCellWidth / 2;
  const responseStartY = canvas.height * 0.31;
  const responseRowGap = Math.min(canvas.height * 0.13, 94);

  return {
    keyY,
    keyCellWidth,
    keyStartX,
    keyStep: keyCellWidth + keyGap,
    responseCellWidth,
    responseCellHeight: 54,
    responseStartX,
    responseStartY,
    responseStepX: responseCellWidth + responseGap,
    responseStepY: responseRowGap,
  };
};

const getSdstCellAt = (canvas: HTMLCanvasElement, x: number, y: number) => {
  const g = getSdstGeometry(canvas);
  return sdstItems.value.find((item) => {
    const cx = g.responseStartX + (item.col - 1) * g.responseStepX;
    const cy = g.responseStartY + (item.row - 1) * g.responseStepY;
    return x >= cx - g.responseCellWidth / 2 && x <= cx + g.responseCellWidth / 2 &&
      y >= cy - 20 && y <= cy + g.responseCellHeight;
  });
};

// 经典文献复刻版：保留必要设备校准，主体尽量贴近今天上传的老文献任务形态。
const tasks: ExperimentTask[] = [
  { id: 'QC-01', name: '质控同步: 点击同步', desc: '请用笔尖在红点处连续点击 8 次，每次点击短促清晰，用于平板轨迹与智能笔传感器时间对齐。', type: 'drawing', guide: 'tap-sync', trials: 1, module: 'quality-control', construct: 'tablet-pen-time-alignment', literature: 'not a literature task; multimodal synchronization QC', primarySensors: ['tablet-xy', 'IMU-accel', 'PE'], primaryFeatures: ['tap impulse alignment', 'offset estimate'], required: true },
  { id: 'SB-01', name: '传感器基线: 静息握笔 15 秒', desc: '请以自然握笔姿势握住智能笔，手臂自然支撑在桌面或扶手上，笔尖轻触固定区域但不要书写，保持尽量安静 15 秒。用于记录 PE/IMU/PR 静息噪声、姿态漂移和个体基线。', type: 'pen-collect', guide: 'pen-tremor', trials: 1, duration: 15, module: 'sensor-baseline', construct: 'sensor-noise-and-resting-motor-baseline', literature: 'device calibration/QC task; not a diagnostic literature task', primarySensors: ['PE', 'IMU-accel', 'IMU-angle', 'PR'], primaryFeatures: ['resting tremor energy', 'sensor noise floor', 'posture drift', 'baseline grip pressure'], required: true },
  { id: 'SB-02', name: '传感器校准: 最大短按 12 秒', desc: '请按屏幕提示交替用力按压和放松智能笔。每次按压尽量短促、清晰，不需要书写。用于估计个人握压峰值、压阻动态范围和按压-释放响应。', type: 'pen-collect', guide: 'pen-press', trials: 1, duration: 12, module: 'sensor-calibration', construct: 'grip-force-dynamic-range', literature: 'device calibration/QC task; not a diagnostic literature task', primarySensors: ['PR'], primaryFeatures: ['MVC peak', 'press-release slope', 'force recovery', 'PR channel symmetry'], required: true },
  { id: 'SB-03', name: '传感器校准: 持续握压 20 秒', desc: '请将握压维持在白色目标区间内，尽量稳定，不需要书写。目标区间会根据上一项最大短按峰值估计，用于记录持续握压稳定性和疲劳趋势。', type: 'pen-collect', guide: 'pen-sustained', trials: 1, duration: 20, module: 'sensor-calibration', construct: 'sustained-grip-control-and-fatigue', literature: 'device calibration/QC task; not a diagnostic literature task', primarySensors: ['PR', 'IMU-accel'], primaryFeatures: ['target-hold stability', 'force drift', 'fatigue slope', 'micro-movement during grip'], required: true },
  { id: 'RM-01', name: '节律运动: 重叠同心圆 30 秒', desc: '请用惯用手在两条标记线之间尽可能快速、流畅地画重叠同心圆，直径约 12 mm，持续 30 秒。', type: 'drawing', guide: 'mergl-circles', trials: 1, duration: 30, module: 'rhythmic-motor-control', construct: 'rapid-alternating-hand-movements', literature: 'Mergl 2004; Mergl 2007: concentric superimposed circles, diameter 12 mm, between two marked lines, dominant hand, 30 s', primarySensors: ['tablet-xy', 'IMU-accel', 'IMU-angle', 'PE'], primaryFeatures: ['variation coefficient of peak velocity', 'stroke duration variability', 'stroke length variability'], required: true },
  { id: 'RM-02', name: '节律运动: 双任务圆圈 10 秒', desc: '请继续用惯用手在两条线之间尽可能快速、流畅地画重叠圆；同时用另一只手尽可能快地连续按计数器/空格键，持续 10 秒。', type: 'drawing', guide: 'mergl-bimanual-circles', trials: 1, duration: 10, module: 'rhythmic-motor-control', construct: 'bimanual-distraction-effect', literature: 'Mergl 2004; Mergl 2007: same circle task for 10 s with simultaneous counting-device pressing by non-dominant hand', primarySensors: ['tablet-xy', 'IMU-accel', 'IMU-angle', 'PE'], primaryFeatures: ['velocity variability under distraction', 'stroke duration', 'bimanual interference'], required: true },
  { id: 'AM-01', name: '目标瞄准: Fitts 连线', desc: '请从上方圆心起笔，画约 1 cm 的直线到下方圆心。每次试验画 6 条线；目标圆大小按原文在 0.50 cm 与 0.25 cm 间变化。', type: 'drawing', guide: 'fitts-aiming', trials: 4, module: 'aiming-motor-control', construct: 'simple-aiming-motor-speed-accuracy', literature: 'Pier 2004 Task 1: connect two vertically placed circles by a line of about 1 cm; six lines per trial; circle diameter 0.50 cm in trials 1/4 and 0.25 cm in trials 2/3', primarySensors: ['tablet-xy', 'PR', 'IMU-angle'], primaryFeatures: ['movement time', 'moving time', 'pause time', 'overshoot'], required: true },
  { id: 'VS-01', name: '视觉搜索: 1-25 数字连线', desc: '请从数字 1 开始，按顺序连接到 25。请尽量快速、准确地连线，不要跳号。该任务用于评估视觉搜索、加工速度和手眼协调。', type: 'drawing', guide: 'trail-making', trials: 2, module: 'visual-search-sequencing', construct: 'visual-search-processing-speed-and-motor-planning', literature: 'Trail Making Test Part A: connect numbered targets 1-25 in order; widely used to assess visual search, processing speed, attention and psychomotor speed', primarySensors: ['tablet-xy', 'PR', 'IMU-angle'], primaryFeatures: ['completion time', 'inter-target latency', 'path efficiency', 'errors', 'pause time'], required: true },
  { id: 'TR-01', name: '轨道临摹: 折线轨道', desc: '请从红色起点开始，沿浅灰色折线轨道尽量平稳地描摹到终点。该任务限制路径和方向，用于比较轨迹偏离、拐角减速和压力稳定性。', type: 'drawing', guide: 'polyline-trace', trials: 2, module: 'trajectory-tracing', construct: 'constrained-visuomotor-control', literature: 'constrained tracing task; fixed path reduces drawing-strategy variance and supports trajectory deviation, velocity variability and pressure-stability analysis', primarySensors: ['tablet-xy', 'PR', 'IMU-accel', 'IMU-angle'], primaryFeatures: ['path deviation', 'corner slowing', 'velocity variability', 'pressure stability'], required: true },
  { id: 'TR-02', name: '轨道临摹: 阿基米德螺旋', desc: '请从中心红点起笔，沿浅灰色螺旋轨道向外描摹。该任务用于评估连续曲线控制、速度波动、轨迹偏离和震颤相关特征。', type: 'drawing', guide: 'spiral-trace', trials: 2, module: 'trajectory-tracing', construct: 'continuous-curve-tracing-and-tremor-control', literature: 'Archimedean spiral tracing is widely used in digital pen studies of fine motor control and tremor; used here as a constrained sensor benchmark', primarySensors: ['tablet-xy', 'PR', 'PE', 'IMU-accel', 'IMU-angle'], primaryFeatures: ['spiral deviation', 'velocity fluctuation', 'pressure stability', 'tremor-band energy'], required: true },
  { id: 'VC-01', name: '视觉复制: 线段复制', desc: '刺激图会先显示。请尽可能快速且准确地复制线段方向；一旦起笔，刺激会消失。请只在右侧固定作答框内绘制，并尽量使用框内参考尺度。', type: 'drawing', guide: 'line-copy-literature', trials: 6, module: 'visuomotor-copying', construct: 'minimal-cognitive-load-line-copying', literature: 'Pier 2004 Task 2; Sabbe 1996 Task I; Beheydt 2015 LCT: four straight lines, six presentations, copy as fast and accurately as possible; stimulus disappears after drawing starts', primarySensors: ['tablet-xy', 'PR', 'IMU-angle'], primaryFeatures: ['initiation time', 'movement time', 'trajectory orientation'], required: true },
  { id: 'VC-02', name: '视觉复制: 简单图形复制', desc: '刺激图会先显示。请尽可能快速且准确地复制圆、角形、菱形或波形等简单图形；一旦起笔，刺激会消失。请只在右侧固定作答框内绘制，大小尽量贴近框内参考尺度。', type: 'drawing', guide: 'simple-figure-copy', trials: 6, module: 'visuomotor-copying', construct: 'simple-figure-copying-complexity', literature: 'Pier 2004 Task 3; Van Hoof 1993 Task A; Sabbe 1996 Task I: simple figures such as circle/diamond/apex/wave copied repeatedly; stimulus disappears at first pen contact', primarySensors: ['tablet-xy', 'PR', 'IMU-angle'], primaryFeatures: ['initiation time', 'movement time', 'complexity effect'], required: true },
  { id: 'CS-01', name: '认知速度: 符号-数字替换 90 秒', desc: '请根据上方 9 个符号-数字配对，在 90 秒内把下方随机排列的每个符号替换成对应数字。该任务用于区分 matching time 与 writing time。', type: 'writing', guide: 'sdst', trials: 1, duration: 90, module: 'cognitive-processing-speed', construct: 'processing-speed-plus-writing-time', literature: 'Pier 2004 SDST; Beheydt 2015 SDST: substitute symbols by digits for 90 s using a key of nine symbol-digit pairs', primarySensors: ['tablet-xy', 'PR', 'IMU-angle'], primaryFeatures: ['correct substitutions', 'matching time', 'writing time', 'pause time'], required: true },
];

store.setTaskMetadata(tasks);

const currentTaskIndex = ref(0);
const currentTask = computed(() => tasks[currentTaskIndex.value]);
const progress = computed(() => Math.round(((currentTaskIndex.value) / tasks.length) * 100));
const gripMvcPeak = ref(0);
const currentGripValue = computed(() => latestFrame.value ? Math.max(latestFrame.value.pr1, latestFrame.value.pr2, latestFrame.value.pr3) : 0);
const gripTargetLowerPct = computed(() => Math.min(((gripMvcPeak.value > 0 ? gripMvcPeak.value * 0.3 : 1.15) / 3.3) * 100, 90));
const gripTargetUpperPct = computed(() => Math.min(((gripMvcPeak.value > 0 ? gripMvcPeak.value * 0.5 : 1.8) / 3.3) * 100, 96));
const gripTargetWidthPct = computed(() => Math.max(gripTargetUpperPct.value - gripTargetLowerPct.value, 8));

async function connectPen() {
  try { penDeviceName.value = await penBle.connect(); } 
  catch (err: any) { alert('智能笔连接失败: ' + (err.message || '未知错误')); }
}
async function disconnectPen() {
  await penBle.disconnect(); penCollectionActive.value = false; latestFrame.value = null;
}

penBle.onStateChange((s) => { penState.value = s; });

let expectedPenTime = 0;
penBle.onFrame((frame) => {
  const currentTs = frame.timestamp;
  if (penFrames.value.length === 0) {
    expectedPenTime = currentTs; 
  } else {
    expectedPenTime += 10; 
    if (Math.abs(currentTs - expectedPenTime) > 500) expectedPenTime = currentTs;
  }
  frame.timestamp = expectedPenTime;
  penFrames.value.push(frame); penFrameCount.value++; latestFrame.value = frame;
});

async function startPenCollection() {
  penFrames.value = []; penFrameCount.value = 0; latestFrame.value = null; expectedPenTime = 0; 
  try { await penBle.startCollection(); penCollectionActive.value = true; } catch {}
}

async function stopPenCollection() {
  penCollectionActive.value = false; try { await penBle.stopCollection(); } catch {}
}

function snapshotPenData(taskId: string, metadata: any = {}) {
  if (penFrames.value.length > 0) store.savePenData(taskId, [...penFrames.value], currentTaskStartTime.value, metadata);
  penFrames.value = []; penFrameCount.value = 0;
}

function getTaskRunInfo() {
  const task = currentTask.value!;
  const stimulus = getStimulusMetadata(task.guide, currentTrial.value);
  return {
    taskRunId: task.trials > 1 ? `${task.id}_Trial${currentTrial.value}` : task.id,
    baseTaskId: task.id,
    trialIndex: currentTrial.value,
    trialTotal: task.trials,
    ...stimulus,
  };
}

function getStimulusMetadata(guide: TaskGuide, trial: number) {
  const visualStimuli: Partial<Record<TaskGuide, { stimulusSet: string; items: { id: string; label: string }[] }>> = {
    'line-copy-literature': {
      stimulusSet: 'line-copy',
      items: [
        { id: 'L01', label: '水平线' },
        { id: 'L02', label: '垂直线' },
        { id: 'L03', label: '左上-右下斜线' },
        { id: 'L04', label: '左下-右上斜线' },
      ],
    },
    'simple-figure-copy': {
      stimulusSet: 'simple-figure',
      items: [
        { id: 'S01', label: '圆形' },
        { id: 'S02', label: '三角形' },
        { id: 'S03', label: '菱形' },
        { id: 'S04', label: '波形' },
      ],
    },
    'complex-figure-copy': {
      stimulusSet: 'complex-figure',
      items: [
        { id: 'C01', label: '房屋样复杂图形' },
        { id: 'C02', label: '阶梯样复杂图形' },
        { id: 'C03', label: '不规则多边形' },
        { id: 'C04', label: '字母组合图形' },
      ],
    },
    'rotation-copy': {
      stimulusSet: 'rotation-copy',
      items: [
        { id: 'R01', label: '三角形旋转复制' },
        { id: 'R02', label: '不规则多边形旋转复制' },
        { id: 'R03', label: '波形旋转复制' },
        { id: 'R04', label: '房屋样图形旋转复制' },
      ],
    },
  };

  const set = visualStimuli[guide];
  if (!set) {
    return {
      stimulusSet: '',
      stimulusId: '',
      stimulusLabel: '',
      stimulusIndex: '',
      stimulusRepeatIndex: '',
    };
  }

  const index = (trial - 1) % set.items.length;
  const repeatIndex = Math.floor((trial - 1) / set.items.length) + 1;
  const item = set.items[index]!;
  return {
    stimulusSet: set.stimulusSet,
    stimulusId: item.id,
    stimulusLabel: item.label,
    stimulusIndex: index + 1,
    stimulusRepeatIndex: repeatIndex,
  };
}

const initTask = async () => {
  points.value = [];
  writingCountdown.value = 0;
  stimulusVisible.value = true;
  tapSyncHitCount.value = 0;
  tapSyncFeedback.value = '';
  clearInterval(penTaskTimer); clearInterval(penPressCycleTimer); clearInterval(writingTaskTimer);
  if (penCollectionActive.value || penState.value === 'connected') await stopPenCollection();
  taskPhase.value = 'ready';
};

const startTask = async () => {
  const task = currentTask.value!;
  if (task.type === 'pen-collect') {
    taskPhase.value = 'pen-collect'; 
    currentTaskStartTime.value = performance.now(); 
    await startPenCollection(); startPenTaskTimer();
  } else {
    enterWritingPhase();
  }
};

const enterWritingPhase = async () => {
  taskPhase.value = 'writing';
  stimulusVisible.value = true;
  currentTaskStartTime.value = performance.now(); 
  if (currentTask.value?.guide === 'sdst') generateSdstItems();
  if (penState.value === 'connected' && !penCollectionActive.value) await startPenCollection();
  nextTick(() => {
    initCanvas();
    startWritingTaskTimer();
  });
};

const nextTask = async (force = false) => {
  if (!force && taskPhase.value === 'writing' && points.value.length < 5) return alert('请至少记录一些书写轨迹再继续');
  if (currentTask.value && taskPhase.value === 'writing') {
    const run = getTaskRunInfo();
    const metadata = currentTask.value!.guide === 'sdst' ? { ...run, sdstItems: sdstItems.value } : run;
    store.saveDrawing(run.taskRunId, points.value, currentTaskStartTime.value, metadata);
    snapshotPenData(run.taskRunId, metadata);
  }
  points.value = [];
  stimulusVisible.value = true;
  tapSyncHitCount.value = 0;
  tapSyncFeedback.value = '';
  clearInterval(writingTaskTimer);
  if (currentTrial.value < currentTask.value!.trials) { 
    currentTrial.value++; clearCanvas(); 
    currentTaskStartTime.value = performance.now();
    startWritingTaskTimer();
  } 
  else { await stopPenCollection(); moveToNextTask(); }
};

const finishPenTask = async () => {
  if (currentTask.value?.guide === 'pen-press' && penFrames.value.length > 0) {
    gripMvcPeak.value = Math.max(...penFrames.value.map((f) => Math.max(f.pr1, f.pr2, f.pr3)));
  }
  const run = getTaskRunInfo();
  snapshotPenData(run.taskRunId, run); await stopPenCollection(); moveToNextTask();
};

const moveToNextTask = () => {
  if (currentTaskIndex.value < tasks.length - 1) currentTaskIndex.value++;
  else { store.exportAllData(); alert('全部任务完成，数据已记录！'); router.push('/'); }
};

const forceSkip = async () => {
  if (taskPhase.value === 'pen-collect') {
    clearInterval(penTaskTimer); clearInterval(penPressCycleTimer); await finishPenTask(); 
  }
  if (taskPhase.value === 'writing') {
    await nextTask(true);
  }
};

const startPenTaskTimer = () => {
  const task = currentTask.value!;
  penTaskCountdown.value = task.duration || 10;
  penTaskTimer = setInterval(() => {
    penTaskCountdown.value--;
    if (penTaskCountdown.value <= 0) { clearInterval(penTaskTimer); clearInterval(penPressCycleTimer); finishPenTask(); }
  }, 1000);

  if (task.guide === 'pen-press') {
    penPressPhase.value = 'press'; let cycleElapsed = 0;
    penPressCycleTimer = setInterval(() => {
      cycleElapsed += 2;
      if (cycleElapsed >= (task.duration || 12)) clearInterval(penPressCycleTimer);
      else penPressPhase.value = penPressPhase.value === 'press' ? 'relax' : 'press';
    }, 2000);
  }
};

const startWritingTaskTimer = () => {
  clearInterval(writingTaskTimer);
  const duration = currentTask.value?.duration;
  if (!duration || currentTask.value?.guide === 'sdst') {
    if (currentTask.value?.guide !== 'sdst') return;
  }
  writingCountdown.value = duration || 0;
  if (!writingCountdown.value) return;
  writingTaskTimer = setInterval(() => {
    writingCountdown.value--;
    if (writingCountdown.value <= 0) {
      clearInterval(writingTaskTimer);
      nextTask(true);
    }
  }, 1000);
};

onMounted(() => { initTask(); window.addEventListener('resize', initCanvas); });
onUnmounted(async () => {
  clearInterval(penTaskTimer); clearInterval(penPressCycleTimer);
  window.removeEventListener('resize', initCanvas);
  if (penState.value === 'connected') await stopPenCollection();
});
watch(currentTaskIndex, () => { currentTrial.value = 1; initTask(); });

const initCanvas = () => {
  if (taskPhase.value !== 'writing') return;
  const canvas = canvasRef.value; const cursorCanvas = cursorCanvasRef.value;
  if (!canvas || !cursorCanvas) return;
  canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight;
  ctx = canvas.getContext('2d');
  if (ctx) { ctx.lineCap = 'round'; ctx.lineJoin = 'round'; drawTemplateBase(); }
  cursorCanvas.width = cursorCanvas.clientWidth; cursorCanvas.height = cursorCanvas.clientHeight;
  cursorCtx = cursorCanvas.getContext('2d');
};

const drawTemplateBase = () => {
  const drawCtx = ctx;
  if (!drawCtx || !canvasRef.value) return;
  const w = canvasRef.value.width, h = canvasRef.value.height;
  drawCtx.clearRect(0, 0, w, h); drawCtx.save();
  const guide = currentTask.value?.guide;
  const trial = currentTrial.value;
  const showStimulus = stimulusVisible.value || !isDisappearingStimulusGuide(guide);
  const layout = canvasRef.value ? getCopyLayout(canvasRef.value) : {
    stimulusBox: { x: w * 0.12, y: h * 0.18, width: w * 0.32, height: h * 0.54 },
    responseBox: { x: w * 0.56, y: h * 0.18, width: w * 0.32, height: h * 0.54 },
  };
  const box = layout.responseBox;
  
  if (guide === 'mergl-circles' || guide === 'mergl-bimanual-circles') {
    const centerX = w / 2, centerY = h / 2;
    const gap = 34;
    drawCtx.strokeStyle = '#94a3b8'; drawCtx.lineWidth = 3; drawCtx.setLineDash([]);
    drawCtx.beginPath(); drawCtx.moveTo(centerX - 150, centerY - gap); drawCtx.lineTo(centerX + 150, centerY - gap); drawCtx.stroke();
    drawCtx.beginPath(); drawCtx.moveTo(centerX - 150, centerY + gap); drawCtx.lineTo(centerX + 150, centerY + gap); drawCtx.stroke();
    drawCtx.strokeStyle = '#dbeafe'; drawCtx.lineWidth = 2;
    for (let i = 0; i < 8; i++) {
      drawCtx.beginPath();
      drawCtx.ellipse(centerX, centerY, 22 + i * 2, 22 + i * 2, 0, 0, Math.PI * 2);
      drawCtx.stroke();
    }
    drawCtx.fillStyle = '#64748b'; drawCtx.font = '16px sans-serif'; drawCtx.textAlign = 'center';
    drawCtx.fillText('在两条线之间快速、流畅地画重叠圆', centerX, centerY + 78);
    if (guide === 'mergl-bimanual-circles') drawCtx.fillText('另一只手同时快速按计数器 / 空格键', centerX, centerY + 104);
  } else if (guide === 'fitts-aiming') {
    const targetR = (trial === 1 || trial === 4) ? 26 : 14;
    const startX = w / 2, startY = h * 0.2;
    drawCtx.fillStyle = '#64748b'; drawCtx.font = '16px sans-serif'; drawCtx.textAlign = 'center';
    drawCtx.fillText(`第 ${trial}/4 组：从每个上圆圆心连到下圆圆心，共 6 条`, startX, h * 0.1);
    for (let i = 0; i < 6; i++) {
      const x = w * 0.2 + i * (w * 0.12);
      const y1 = startY + (i % 2) * h * 0.08;
      const y2 = y1 + h * 0.22;
      drawCtx.strokeStyle = '#cbd5e1'; drawCtx.lineWidth = 2; drawCtx.setLineDash([]);
      drawCtx.beginPath(); drawCtx.arc(x, y1, targetR, 0, Math.PI * 2); drawCtx.stroke();
      drawCtx.beginPath(); drawCtx.arc(x, y2, targetR, 0, Math.PI * 2); drawCtx.stroke();
      drawCtx.beginPath(); drawCtx.moveTo(x, y1 + targetR); drawCtx.lineTo(x, y2 - targetR); drawCtx.strokeStyle = '#f1f5f9'; drawCtx.setLineDash([5, 5]); drawCtx.stroke();
      drawCtx.fillStyle = '#ef4444'; drawCtx.beginPath(); drawCtx.arc(x, y1, 3, 0, Math.PI * 2); drawCtx.fill();
      drawCtx.fillStyle = '#3b82f6'; drawCtx.beginPath(); drawCtx.arc(x, y2, 3, 0, Math.PI * 2); drawCtx.fill();
    }
  } else if (guide === 'trail-making') {
    const marginX = w * 0.08;
    const marginY = h * 0.12;
    const areaW = w * 0.84;
    const areaH = h * 0.76;
    drawCtx.fillStyle = '#64748b'; drawCtx.font = '16px sans-serif'; drawCtx.textAlign = 'center';
    drawCtx.fillText(`第 ${trial}/2 组：请按 1 → 25 顺序连线`, w / 2, h * 0.08);
    drawCtx.strokeStyle = '#e2e8f0'; drawCtx.lineWidth = 2; drawCtx.setLineDash([5, 7]);
    drawCtx.strokeRect(marginX, marginY, areaW, areaH);
    drawCtx.setLineDash([]);
    TRAIL_POINTS.forEach((point) => {
      const x = marginX + point.x * areaW;
      const y = marginY + point.y * areaH;
      drawCtx.beginPath();
      drawCtx.arc(x, y, 18, 0, Math.PI * 2);
      drawCtx.fillStyle = point.n === 1 ? '#fee2e2' : point.n === 25 ? '#dcfce7' : '#ffffff';
      drawCtx.fill();
      drawCtx.strokeStyle = point.n === 1 ? '#ef4444' : point.n === 25 ? '#16a34a' : '#94a3b8';
      drawCtx.lineWidth = 2.5;
      drawCtx.stroke();
      drawCtx.fillStyle = '#0f172a';
      drawCtx.font = 'bold 15px sans-serif';
      drawCtx.fillText(String(point.n), x, y + 5);
    });
  } else if (guide === 'polyline-trace') {
    const path: Array<[number, number]> = [
      [w * 0.15, h * 0.70],
      [w * 0.28, h * 0.34],
      [w * 0.42, h * 0.58],
      [w * 0.56, h * 0.28],
      [w * 0.70, h * 0.54],
      [w * 0.84, h * 0.34],
    ];
    drawCtx.lineCap = 'round';
    drawCtx.lineJoin = 'round';
    drawCtx.beginPath();
    path.forEach(([x, y], idx) => idx === 0 ? drawCtx.moveTo(x, y) : drawCtx.lineTo(x, y));
    drawCtx.strokeStyle = '#e2e8f0';
    drawCtx.lineWidth = 26;
    drawCtx.stroke();
    drawCtx.beginPath();
    path.forEach(([x, y], idx) => idx === 0 ? drawCtx.moveTo(x, y) : drawCtx.lineTo(x, y));
    drawCtx.strokeStyle = '#94a3b8';
    drawCtx.lineWidth = 2;
    drawCtx.setLineDash([8, 8]);
    drawCtx.stroke();
    drawCtx.setLineDash([]);
    const [sx, sy] = path[0]!;
    const [ex, ey] = path[path.length - 1]!;
    drawCtx.beginPath(); drawCtx.arc(sx, sy, 9, 0, Math.PI * 2); drawCtx.fillStyle = '#ef4444'; drawCtx.fill();
    drawCtx.beginPath(); drawCtx.arc(ex, ey, 9, 0, Math.PI * 2); drawCtx.fillStyle = '#16a34a'; drawCtx.fill();
    drawCtx.fillStyle = '#64748b'; drawCtx.font = '16px sans-serif'; drawCtx.textAlign = 'center';
    drawCtx.fillText('从红点开始，沿浅灰轨道描摹到绿点', w / 2, h * 0.84);
  } else if (guide === 'line-copy-literature' || guide === 'simple-figure-copy' || guide === 'complex-figure-copy' || guide === 'rotation-copy') {
    const stimulusBox = layout.stimulusBox;
    const drawPanel = (panel: { x: number; y: number; width: number; height: number }, color: string, title: string) => {
      drawCtx.fillStyle = '#f8fafc';
      drawCtx.fillRect(panel.x, panel.y, panel.width, panel.height);
      drawCtx.strokeStyle = color; drawCtx.setLineDash([]); drawCtx.lineWidth = 3;
      drawCtx.strokeRect(panel.x, panel.y, panel.width, panel.height);
      drawCtx.strokeStyle = color === '#2563eb' ? '#bfdbfe' : '#e2e8f0';
      drawCtx.lineWidth = 1; drawCtx.setLineDash([4, 8]);
      drawCtx.beginPath(); drawCtx.moveTo(panel.x + panel.width / 2, panel.y); drawCtx.lineTo(panel.x + panel.width / 2, panel.y + panel.height); drawCtx.stroke();
      drawCtx.beginPath(); drawCtx.moveTo(panel.x, panel.y + panel.height / 2); drawCtx.lineTo(panel.x + panel.width, panel.y + panel.height / 2); drawCtx.stroke();
      drawCtx.setLineDash([]);
      drawCtx.fillStyle = color; drawCtx.font = 'bold 15px sans-serif'; drawCtx.textAlign = 'center';
      drawCtx.fillText(title, panel.x + panel.width / 2, panel.y - 16);
    };

    drawPanel(stimulusBox, '#64748b', guide === 'rotation-copy' ? '刺激：顺时针旋转 90° 后复制' : '刺激');
    drawPanel(box, '#2563eb', '固定作答框');

    drawCtx.fillStyle = '#94a3b8'; drawCtx.font = '13px sans-serif'; drawCtx.textAlign = 'center';
    drawCtx.fillText('请只在框内作答，框外笔迹不记录', box.x + box.width / 2, box.y + box.height + 24);

    if (canReinspectStimulus(guide)) {
      const button = canvasRef.value ? getReinspectButton(canvasRef.value) : { x: stimulusBox.x + stimulusBox.width / 2, y: stimulusBox.y + stimulusBox.height + 42, radius: 24 };
      drawCtx.setLineDash([]);
      drawCtx.beginPath(); drawCtx.arc(button.x, button.y, button.radius, 0, Math.PI * 2);
      drawCtx.fillStyle = '#fee2e2'; drawCtx.fill(); drawCtx.strokeStyle = '#ef4444'; drawCtx.lineWidth = 2; drawCtx.stroke();
      drawCtx.fillStyle = '#ef4444'; drawCtx.font = '13px sans-serif'; drawCtx.fillText('查看', button.x, button.y + 5);
    }

    if (showStimulus) {
      const sx = stimulusBox.x + stimulusBox.width / 2;
      const sy = stimulusBox.y + stimulusBox.height / 2;
      const scale = Math.min(stimulusBox.width, stimulusBox.height) / 220;
      drawCtx.setLineDash([]); drawCtx.strokeStyle = '#0f172a'; drawCtx.lineWidth = 4; drawCtx.lineCap = 'round'; drawCtx.lineJoin = 'round';
      drawLiteratureStimulus(drawCtx, guide, trial, sx, sy, scale);
    } else {
      drawCtx.fillStyle = '#cbd5e1'; drawCtx.font = '16px sans-serif'; drawCtx.textAlign = 'center';
      drawCtx.fillText('刺激已隐藏', stimulusBox.x + stimulusBox.width / 2, stimulusBox.y + stimulusBox.height / 2);
    }
  } else if (guide === 'sdst') {
    if (sdstItems.value.length === 0) generateSdstItems();
    const g = getSdstGeometry(canvasRef.value);
    drawCtx.fillStyle = '#334155'; drawCtx.font = '24px sans-serif'; drawCtx.textAlign = 'center';
    SDST_SYMBOLS.forEach((symbol, idx) => {
      const x = g.keyStartX + idx * g.keyStep;
      drawCtx.strokeStyle = '#cbd5e1'; drawCtx.lineWidth = 1.5; drawCtx.strokeRect(x - 28, h * 0.08, 56, 62);
      drawCtx.fillStyle = '#334155'; drawCtx.fillText(symbol, x, g.keyY + 28);
      drawCtx.font = '20px sans-serif'; drawCtx.fillText(String(idx + 1), x, g.keyY + 54); drawCtx.font = '24px sans-serif';
    });
    drawCtx.strokeStyle = '#e2e8f0'; drawCtx.lineWidth = 1.5; drawCtx.setLineDash([]);
    sdstItems.value.forEach((item) => {
      const x = g.responseStartX + (item.col - 1) * g.responseStepX;
      const y = g.responseStartY + (item.row - 1) * g.responseStepY;
      drawCtx.strokeRect(x - g.responseCellWidth / 2, y - 20, g.responseCellWidth, g.responseCellHeight);
      drawCtx.fillStyle = '#64748b'; drawCtx.fillText(item.symbol, x, y);
      drawCtx.beginPath(); drawCtx.moveTo(x - g.responseCellWidth / 2, y + 34); drawCtx.lineTo(x + g.responseCellWidth / 2, y + 34); drawCtx.stroke();
      drawCtx.fillStyle = '#cbd5e1'; drawCtx.font = '11px sans-serif'; drawCtx.fillText(String((item.row - 1) * SDST_COLS + item.col), x, y + 50);
      drawCtx.font = '24px sans-serif';
    });
  } else if (guide === 'llee') {
    const startY = h / 2 - 40;
    for (let i = 0; i < 4; i++) {
      drawCtx.beginPath(); drawCtx.moveTo(50, startY + i * 30); drawCtx.lineTo(w - 50, startY + i * 30);
      drawCtx.strokeStyle = (i === 1 || i === 2) ? '#94a3b8' : '#cbd5e1';
      drawCtx.setLineDash(i === 3 ? [] : [4, 4]); drawCtx.lineWidth = 1.5; drawCtx.stroke();
    }
  } else if (guide === 'tap-sync') {
    const target = canvasRef.value ? getTapSyncTarget(canvasRef.value) : { x: w / 2, y: h / 2, radius: 42 };
    const centerX = target.x, centerY = target.y;
    drawCtx.beginPath(); drawCtx.arc(centerX, centerY, target.radius, 0, Math.PI * 2);
    drawCtx.fillStyle = '#fee2e2'; drawCtx.fill();
    drawCtx.beginPath(); drawCtx.arc(centerX, centerY, target.radius, 0, Math.PI * 2);
    drawCtx.strokeStyle = '#fecaca'; drawCtx.setLineDash([6, 6]); drawCtx.lineWidth = 3; drawCtx.stroke();
    drawCtx.beginPath(); drawCtx.arc(centerX, centerY, 12, 0, Math.PI * 2); drawCtx.fillStyle = '#ef4444'; drawCtx.fill();
    drawCtx.font = 'bold 44px sans-serif'; drawCtx.fillStyle = '#0f172a'; drawCtx.textAlign = 'center';
    drawCtx.fillText(`${tapSyncHitCount.value}/${TAP_SYNC_REQUIRED}`, centerX, centerY - 70);
    drawCtx.font = '18px sans-serif'; drawCtx.fillStyle = '#64748b';
    drawCtx.fillText('请每次抬笔后再短促点击红点', centerX, centerY + 74);
    if (tapSyncFeedback.value) {
      drawCtx.font = '15px sans-serif';
      drawCtx.fillStyle = tapSyncFeedback.value.includes('偏离') ? '#dc2626' : '#16a34a';
      drawCtx.fillText(tapSyncFeedback.value, centerX, centerY + 104);
    }
  } else if (guide === 'loop-scaling') {
    const baseY = h / 2;
    const groups = [
      { x: w * 0.22, amp: 24, label: '小' },
      { x: w * 0.5, amp: 42, label: '中' },
      { x: w * 0.78, amp: 66, label: '大' },
    ];
    groups.forEach((g) => {
      drawCtx.beginPath();
      for (let i = 0; i <= 240; i++) {
        const t = (i / 240) * Math.PI * 6;
        const x = g.x + Math.sin(t) * g.amp * 0.38;
        const y = baseY + Math.sin(t * 0.5) * g.amp;
        i === 0 ? drawCtx.moveTo(x, y) : drawCtx.lineTo(x, y);
      }
      drawCtx.strokeStyle = '#e2e8f0'; drawCtx.lineWidth = 10; drawCtx.lineCap = 'round'; drawCtx.stroke();
      drawCtx.font = 'bold 18px sans-serif'; drawCtx.fillStyle = '#64748b'; drawCtx.textAlign = 'center';
      drawCtx.fillText(`${g.label}幅度`, g.x, baseY + g.amp + 36);
    });
  } else if (guide === 'simple-lines') {
    const rows = [
      { x1: w * 0.2, y1: h * 0.25, x2: w * 0.45, y2: h * 0.25 },
      { x1: w * 0.2, y1: h * 0.42, x2: w * 0.45, y2: h * 0.55 },
      { x1: w * 0.2, y1: h * 0.72, x2: w * 0.45, y2: h * 0.62 },
    ];
    rows.forEach((line) => {
      drawCtx.beginPath(); drawCtx.moveTo(line.x1, line.y1); drawCtx.lineTo(line.x2, line.y2);
      drawCtx.strokeStyle = '#cbd5e1'; drawCtx.lineWidth = 7; drawCtx.lineCap = 'round'; drawCtx.stroke();
      drawCtx.beginPath(); drawCtx.moveTo(w * 0.58, line.y1); drawCtx.lineTo(w * 0.84, line.y1);
      drawCtx.strokeStyle = '#f1f5f9'; drawCtx.lineWidth = 1.5; drawCtx.setLineDash([5, 5]); drawCtx.stroke(); drawCtx.setLineDash([]);
    });
    drawCtx.font = '16px sans-serif'; drawCtx.fillStyle = '#94a3b8'; drawCtx.textAlign = 'center';
    drawCtx.fillText('左侧为参考线，请在右侧复制同样方向的线段', w / 2, h * 0.88);
  } else if (guide === 'spiral-trace') {
    drawCtx.beginPath();
    const centerX = w/2, centerY = h/2, gap = 60, turns = 3.5;
    const b = gap / (2 * Math.PI), maxAngle = turns * 2 * Math.PI;
    for (let i = 0; i <= 800; i++) {
      const angle = (i / 800) * maxAngle, r = b * angle;
      const x = centerX + r * Math.cos(angle), y = centerY + r * Math.sin(angle);
      i === 0 ? drawCtx.moveTo(x, y) : drawCtx.lineTo(x, y);
    }
    drawCtx.strokeStyle = '#e2e8f0'; drawCtx.lineCap = 'round'; drawCtx.lineWidth = 14; drawCtx.stroke();
  } else if (guide === 'free-spiral') {
    const centerX = w/2, centerY = h/2;
    drawCtx.beginPath(); drawCtx.arc(centerX, centerY, 5, 0, Math.PI * 2); drawCtx.fillStyle = '#ef4444'; drawCtx.fill();
    drawCtx.font = '16px sans-serif'; drawCtx.fillStyle = '#94a3b8'; drawCtx.textAlign = 'center';
    drawCtx.fillText('请从红点起笔，向外自由画螺旋线', centerX, centerY + 30);
  } else if (guide === 'bounded-circle-cw' || guide === 'bounded-circle-ccw') {
    const centerX = w/2, centerY = h/2, outerR = Math.min(w, h) * 0.35, innerR = Math.min(w, h) * 0.2;
    drawCtx.beginPath(); drawCtx.arc(centerX, centerY, outerR, 0, Math.PI * 2); drawCtx.strokeStyle = '#cbd5e1'; drawCtx.setLineDash([]); drawCtx.lineWidth = 3; drawCtx.stroke();
    drawCtx.beginPath(); drawCtx.arc(centerX, centerY, innerR, 0, Math.PI * 2); drawCtx.stroke();
    const dirText = guide === 'bounded-circle-cw' ? '【 顺时针 】' : '【 逆时针 】';
    drawCtx.font = 'bold 22px sans-serif'; drawCtx.fillStyle = '#64748b'; drawCtx.textAlign = 'center';
    drawCtx.fillText(`请在此通道内 ${dirText} 连续画 5 圈`, centerX, centerY);
  } else if (guide === 'pentagon-copy') {
    const s = Math.min(w * 0.4, h * 0.5), sx = w/2 - s/2, sy = h/2 - s/2;
    drawCtx.beginPath(); drawCtx.rect(sx, sy, s, s); drawCtx.strokeStyle = '#94a3b8'; drawCtx.setLineDash([5, 5]); drawCtx.lineWidth = 2; drawCtx.stroke();
    drawCtx.font = '16px sans-serif'; drawCtx.fillStyle = '#94a3b8'; drawCtx.textAlign = 'center'; drawCtx.fillText('请在此区域内作画', sx + s/2, sy + s - 20);
  }
  
  drawCtx.restore(); drawCtx.strokeStyle = '#1e293b'; drawCtx.lineWidth = 2.5; drawCtx.setLineDash([]);
};

const drawLiteratureStimulus = (
  drawCtx: CanvasRenderingContext2D,
  guide: TaskGuide,
  trial: number,
  cx: number,
  cy: number,
  scale = 1
) => {
  const lineSet = [
    () => { drawCtx.beginPath(); drawCtx.moveTo(cx - 46 * scale, cy); drawCtx.lineTo(cx + 46 * scale, cy); drawCtx.stroke(); },
    () => { drawCtx.beginPath(); drawCtx.moveTo(cx, cy - 46 * scale); drawCtx.lineTo(cx, cy + 46 * scale); drawCtx.stroke(); },
    () => { drawCtx.beginPath(); drawCtx.moveTo(cx - 38 * scale, cy - 38 * scale); drawCtx.lineTo(cx + 38 * scale, cy + 38 * scale); drawCtx.stroke(); },
    () => { drawCtx.beginPath(); drawCtx.moveTo(cx - 38 * scale, cy + 38 * scale); drawCtx.lineTo(cx + 38 * scale, cy - 38 * scale); drawCtx.stroke(); },
  ];
  const simpleSet = [
    () => { drawCtx.beginPath(); drawCtx.arc(cx, cy, 34 * scale, 0, Math.PI * 2); drawCtx.stroke(); },
    () => { drawCtx.beginPath(); drawCtx.moveTo(cx, cy - 42 * scale); drawCtx.lineTo(cx + 38 * scale, cy + 34 * scale); drawCtx.lineTo(cx - 38 * scale, cy + 34 * scale); drawCtx.closePath(); drawCtx.stroke(); },
    () => { drawCtx.beginPath(); drawCtx.moveTo(cx, cy - 46 * scale); drawCtx.lineTo(cx + 44 * scale, cy); drawCtx.lineTo(cx, cy + 46 * scale); drawCtx.lineTo(cx - 44 * scale, cy); drawCtx.closePath(); drawCtx.stroke(); },
    () => { drawCtx.beginPath(); for (let i = 0; i <= 80; i++) { const x = cx - 48 * scale + i * 1.2 * scale; const y = cy + Math.sin(i / 80 * Math.PI * 3) * 22 * scale; i === 0 ? drawCtx.moveTo(x, y) : drawCtx.lineTo(x, y); } drawCtx.stroke(); },
  ];
  const complexSet = [
    () => { drawCtx.beginPath(); drawCtx.moveTo(cx - 44 * scale, cy + 36 * scale); drawCtx.lineTo(cx - 44 * scale, cy - 22 * scale); drawCtx.lineTo(cx, cy - 48 * scale); drawCtx.lineTo(cx + 44 * scale, cy - 22 * scale); drawCtx.lineTo(cx + 44 * scale, cy + 36 * scale); drawCtx.lineTo(cx - 44 * scale, cy + 36 * scale); drawCtx.moveTo(cx - 20 * scale, cy + 36 * scale); drawCtx.lineTo(cx - 20 * scale, cy); drawCtx.lineTo(cx + 20 * scale, cy); drawCtx.lineTo(cx + 20 * scale, cy + 36 * scale); drawCtx.stroke(); },
    () => { drawCtx.beginPath(); drawCtx.moveTo(cx - 50 * scale, cy - 35 * scale); drawCtx.lineTo(cx + 12 * scale, cy - 35 * scale); drawCtx.lineTo(cx + 12 * scale, cy - 6 * scale); drawCtx.lineTo(cx + 50 * scale, cy - 6 * scale); drawCtx.lineTo(cx + 50 * scale, cy + 34 * scale); drawCtx.lineTo(cx - 18 * scale, cy + 34 * scale); drawCtx.lineTo(cx - 18 * scale, cy + 4 * scale); drawCtx.lineTo(cx - 50 * scale, cy + 4 * scale); drawCtx.closePath(); drawCtx.stroke(); },
    () => { drawCtx.beginPath(); drawCtx.moveTo(cx - 46 * scale, cy - 46 * scale); drawCtx.lineTo(cx + 12 * scale, cy - 46 * scale); drawCtx.lineTo(cx + 46 * scale, cy - 12 * scale); drawCtx.lineTo(cx + 18 * scale, cy + 42 * scale); drawCtx.lineTo(cx - 36 * scale, cy + 28 * scale); drawCtx.lineTo(cx - 14 * scale, cy - 4 * scale); drawCtx.lineTo(cx - 46 * scale, cy - 46 * scale); drawCtx.moveTo(cx - 14 * scale, cy - 4 * scale); drawCtx.lineTo(cx + 46 * scale, cy - 12 * scale); drawCtx.stroke(); },
    () => { drawCtx.font = `${72 * scale}px sans-serif`; drawCtx.textAlign = 'center'; drawCtx.textBaseline = 'middle'; drawCtx.strokeText(['AG', 'TR', 'LX', 'VF'][trial % 4] ?? 'AG', cx, cy); drawCtx.textBaseline = 'alphabetic'; },
  ];

  const drawLine = lineSet[(trial - 1) % lineSet.length] ?? lineSet[0]!;
  const drawSimple = simpleSet[(trial - 1) % simpleSet.length] ?? simpleSet[0]!;
  const drawComplex = complexSet[(trial - 1) % complexSet.length] ?? complexSet[0]!;

  if (guide === 'line-copy-literature') drawLine();
  else if (guide === 'simple-figure-copy') drawSimple();
  else if (guide === 'complex-figure-copy') drawComplex();
  else if (guide === 'rotation-copy') {
    drawCtx.save();
    drawCtx.rotate(0);
    const rotationSet = [
      simpleSet[1]!,
      complexSet[2]!,
      simpleSet[3]!,
      complexSet[0]!,
    ];
    const drawRotatedStimulus = rotationSet[(trial - 1) % rotationSet.length] ?? rotationSet[0]!;
    drawRotatedStimulus();
    drawCtx.restore();
  }
};

const updateVirtualCursor = (x: number, y: number) => {
  if (cursorCtx && cursorCanvasRef.value) {
    cursorCtx.clearRect(0, 0, cursorCanvasRef.value.width, cursorCanvasRef.value.height);
    cursorCtx.beginPath(); cursorCtx.arc(x, y, 2.5, 0, Math.PI * 2); cursorCtx.fillStyle = 'rgba(220, 38, 38, 0.8)'; cursorCtx.fill();
  }
};

let tapSyncPointerDown = false;
let activePointerId: number | null = null;
let lastAcceptedPoint: { x: number; y: number } | null = null;
let hasAcceptedStrokePoint = false;
let strokeLockedUntilRelease = false;

const EDGE_PRESS_GUARD_PX = 24;
const MIN_ACCEPTED_MOVE_PX = 0.35;

const isNearCanvasEdge = (canvas: HTMLCanvasElement, x: number, y: number, margin = EDGE_PRESS_GUARD_PX) =>
  x <= margin || y <= margin || x >= canvas.width - margin || y >= canvas.height - margin;

const resetPointerState = () => {
  activePointerId = null;
  lastAcceptedPoint = null;
  hasAcceptedStrokePoint = false;
  strokeLockedUntilRelease = false;
};

const releasePointerCapture = (e?: PointerEvent) => {
  const canvas = canvasRef.value;
  if (!canvas || activePointerId === null) return;
  if (e && e.pointerId !== activePointerId) return;
  try {
    if (canvas.hasPointerCapture(activePointerId)) canvas.releasePointerCapture(activePointerId);
  } catch {}
};

const getPointerPressure = (rawEvent: PointerEvent) => {
  const isDown = rawEvent.buttons === 1;
  if (rawEvent.pointerType === 'touch') return isDown ? 0.5 : 0;
  if (rawEvent.pointerType === 'mouse') return isDown ? 0.5 : 0;
  if (rawEvent.pointerType === 'pen') return (!isDown && rawEvent.pressure < 0.05) ? 0 : rawEvent.pressure;
  return isDown ? Math.max(rawEvent.pressure || 0, 0.5) : 0;
};

const isPointerDown = (rawEvent: PointerEvent) => rawEvent.buttons === 1 || rawEvent.pressure > 0;

const lockStrokeUntilRelease = () => {
  strokeLockedUntilRelease = true;
  lastAcceptedPoint = null;
  hasAcceptedStrokePoint = false;
  ctx?.beginPath();
};

const shouldAcceptPressedPoint = (canvas: HTMLCanvasElement, x: number, y: number, p: number) => {
  const outsideCanvas = x < 0 || y < 0 || x > canvas.width || y > canvas.height;
  if (outsideCanvas) {
    if (p > 0) lockStrokeUntilRelease();
    return false;
  }

  if (p <= 0) {
    lastAcceptedPoint = { x, y };
    return true;
  }

  if (isNearCanvasEdge(canvas, x, y)) {
    lockStrokeUntilRelease();
    return false;
  }

  if (!lastAcceptedPoint) {
    lastAcceptedPoint = { x, y };
    hasAcceptedStrokePoint = true;
    return true;
  }

  const moved = Math.hypot(x - lastAcceptedPoint.x, y - lastAcceptedPoint.y);
  if (moved < MIN_ACCEPTED_MOVE_PX && hasAcceptedStrokePoint) return false;
  lastAcceptedPoint = { x, y };
  hasAcceptedStrokePoint = true;
  return true;
};

const hasPointerMovement = (rawEvent: PointerEvent, x: number, y: number) => {
  if (!lastAcceptedPoint) return true;
  const coordinateMove = Math.hypot(x - lastAcceptedPoint.x, y - lastAcceptedPoint.y);
  const reportedMove = Math.hypot(rawEvent.movementX || 0, rawEvent.movementY || 0);
  return coordinateMove >= MIN_ACCEPTED_MOVE_PX || reportedMove >= MIN_ACCEPTED_MOVE_PX;
};

const registerTapSyncPoint = async (x: number, y: number, pressure: number, timestamp: number, pointerType: string) => {
  if (!canvasRef.value || currentTask.value?.guide !== 'tap-sync') return;
  const target = getTapSyncTarget(canvasRef.value);
  const hit = Math.hypot(x - target.x, y - target.y) <= target.radius;
  points.value.push({
    x,
    y,
    p: pressure,
    t: timestamp,
    tilt: 0,
    status: hit ? 'TapSyncHit' : 'TapSyncMiss',
    device: pointerType,
    tapIndex: hit ? tapSyncHitCount.value + 1 : '',
  });

  if (hit) {
    tapSyncHitCount.value += 1;
    tapSyncFeedback.value = `已记录第 ${tapSyncHitCount.value} 次`;
  } else {
    tapSyncFeedback.value = '这次偏离目标，请点红点中心';
  }

  drawTemplateBase();
  if (tapSyncHitCount.value >= TAP_SYNC_REQUIRED) {
    tapSyncFeedback.value = '点击同步完成';
    drawTemplateBase();
    window.setTimeout(() => nextTask(true), 250);
  }
};

const handleDraw = (e: PointerEvent) => {
  if (taskPhase.value !== 'writing') return;
  if (activePointerId !== null && e.pointerId !== activePointerId) return;
  const canvasEl = canvasRef.value!; const rectEl = canvasEl.getBoundingClientRect();
  const responseBox = getResponseBox(canvasEl);
  const currentX = e.clientX - rectEl.left; const currentY = e.clientY - rectEl.top;

  if (strokeLockedUntilRelease) {
    if (e.buttons === 0) {
      resetPointerState();
      activePointerId = e.pointerId;
    }
    return;
  }

  if (currentTask.value?.guide === 'tap-sync') {
    if (e.buttons !== 0 && isNearCanvasEdge(canvasEl, currentX, currentY)) {
      tapSyncPointerDown = true;
      lockStrokeUntilRelease();
      return;
    }
    if (e.buttons === 0) updateVirtualCursor(currentX, currentY);
    if (e.buttons === 0) {
      tapSyncPointerDown = false;
      resetPointerState();
    }
    return;
  }

  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  events.forEach(rawEvent => {
    const p = getPointerPressure(rawEvent);
    const cx = rawEvent.clientX - rectEl.left; const cy = rawEvent.clientY - rectEl.top;
    if (strokeLockedUntilRelease) {
      if (!isPointerDown(rawEvent)) resetPointerState();
      return;
    }
    if (p > 0 && hasAcceptedStrokePoint && !hasPointerMovement(rawEvent, cx, cy)) return;
    if (!shouldAcceptPressedPoint(canvasEl, cx, cy, p)) {
      ctx?.beginPath();
      return;
    }
    updateVirtualCursor(cx, cy);
    if (p <= 0) {
      ctx?.beginPath();
      ctx?.moveTo(cx, cy);
      return;
    }
    if (isFixedResponseBoxGuide(currentTask.value?.guide) && !isInsideBox(cx, cy, responseBox)) {
      ctx?.beginPath();
      return;
    }
    if (p > 0 && isDisappearingStimulusGuide(currentTask.value?.guide) && stimulusVisible.value) {
      stimulusVisible.value = false;
      drawTemplateBase();
      ctx?.beginPath();
      ctx?.moveTo(cx, cy);
    }
    const sdstCell = currentTask.value?.guide === 'sdst' ? getSdstCellAt(canvasEl, cx, cy) : undefined;
    points.value.push({
      x: cx,
      y: cy,
      p,
      t: rawEvent.timeStamp,
      tilt: rawEvent.tiltX || 0,
      status: p > 0 ? 'Touch' : 'Hover',
      device: rawEvent.pointerType,
      sdstItemId: sdstCell?.itemId || '',
      sdstRow: sdstCell?.row || '',
      sdstCol: sdstCell?.col || '',
      sdstSymbol: sdstCell?.symbol || '',
      sdstCorrectDigit: sdstCell?.correctDigit || '',
    });
    if (ctx) { ctx.lineTo(cx, cy); ctx.stroke(); ctx.beginPath(); ctx.moveTo(cx, cy); }
  });
};

const startDraw = (e: PointerEvent) => {
  if (taskPhase.value !== 'writing') return;
  if (strokeLockedUntilRelease && isPointerDown(e)) return;
  activePointerId = e.pointerId;
  const rectEl = canvasRef.value!.getBoundingClientRect();
  const x = e.clientX - rectEl.left, y = e.clientY - rectEl.top;
  const pressure = getPointerPressure(e);
  if (pressure > 0 && isNearCanvasEdge(canvasRef.value!, x, y)) {
    tapSyncPointerDown = true;
    lockStrokeUntilRelease();
    return;
  }
  if (currentTask.value?.guide === 'tap-sync') {
    if (tapSyncPointerDown) return;
    tapSyncPointerDown = true;
    registerTapSyncPoint(x, y, pressure, e.timeStamp, e.pointerType);
    return;
  }
  if (canReinspectStimulus(currentTask.value?.guide) && canvasRef.value) {
    const button = getReinspectButton(canvasRef.value);
    if (Math.hypot(x - button.x, y - button.y) <= button.radius + 8) {
      stimulusVisible.value = true;
      drawTemplateBase();
      return;
    }
  }
  lastAcceptedPoint = { x, y };
  hasAcceptedStrokePoint = true;
  updateVirtualCursor(x, y); ctx?.beginPath(); ctx?.moveTo(x, y);
};

const endDraw = (e?: PointerEvent) => {
  tapSyncPointerDown = false;
  releasePointerCapture(e);
  resetPointerState();
  ctx?.beginPath();
};

const leaveDraw = (e: PointerEvent) => {
  clearCursor();
  if (e.buttons === 0) endDraw(e);
  else lockStrokeUntilRelease();
};

const clearCursor = () => {
  if (cursorCtx && cursorCanvasRef.value) cursorCtx.clearRect(0, 0, cursorCanvasRef.value.width, cursorCanvasRef.value.height);
};

const clearCanvas = () => {
  if (!canvasRef.value || !ctx) return;
  resetPointerState();
  points.value = []; penFrames.value = []; penFrameCount.value = 0; drawTemplateBase();
};
</script>

<template>
  <div class="relative h-full w-full bg-white overflow-hidden flex flex-col">
    <div class="w-full px-6 py-4 flex items-center justify-between gap-4 z-30 bg-white/95 backdrop-blur border-b border-slate-200 shadow-sm shrink-0">
      <div class="flex items-center gap-4">
        <div class="relative flex items-center justify-center"><svg class="w-10 h-10 transform -rotate-90"><circle cx="20" cy="20" r="16" stroke="currentColor" stroke-width="4" fill="transparent" class="text-slate-200" /><circle cx="20" cy="20" r="16" stroke="currentColor" stroke-width="4" fill="transparent" :stroke-dasharray="100" :stroke-dashoffset="100 - progress" class="text-blue-600 transition-all duration-500" /></svg><span class="absolute text-[10px] font-bold text-blue-700">{{ progress }}%</span></div>
        <div><h2 class="text-sm font-bold text-slate-700">{{ currentTask?.name }}</h2><p class="text-xs text-slate-400">受试者: {{ store.subjectId }}<span v-if="currentTask?.guide === 'tap-sync' && taskPhase === 'writing'"> · 点击 {{ tapSyncHitCount }}/{{ TAP_SYNC_REQUIRED }}</span><span v-if="writingCountdown > 0"> · 剩余 {{ writingCountdown }} 秒</span></p></div>
      </div>
      <div class="flex items-center gap-3 ml-auto">
        <div v-if="writingCountdown > 0" class="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 text-white font-mono text-sm">
          <Timer class="w-4 h-4 text-blue-300" />
          <span>{{ writingCountdown }}s</span>
        </div>
        <div v-if="currentTask?.guide === 'tap-sync' && taskPhase === 'writing'" class="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-red-50 text-red-700 font-mono text-sm border border-red-100">
          <span>{{ tapSyncHitCount }}/{{ TAP_SYNC_REQUIRED }}</span>
        </div>
        <div v-if="penState === 'connected' && penCollectionActive" class="flex items-center gap-1.5 text-xs font-mono px-2 py-1 rounded-full text-green-600 bg-green-50"><span class="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse"></span>{{ penFrameCount }} 帧</div>
        <button v-if="penState === 'idle' || penState === 'disconnected'" @click="connectPen" class="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 text-slate-600 rounded-full hover:bg-slate-50 text-xs transition-colors"><Bluetooth class="w-3.5 h-3.5" /><span>连接智能笔</span></button>
        <button v-else-if="penState === 'scanning' || penState === 'connecting'" disabled class="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 border border-blue-200 text-blue-600 rounded-full text-xs"><BluetoothSearching class="w-3.5 h-3.5 animate-pulse" /><span>{{ penState === 'scanning' ? '扫描中...' : '连接中...' }}</span></button>
        <button v-else @click="disconnectPen" class="flex items-center gap-1.5 px-3 py-1.5 bg-green-50 border border-green-300 text-green-700 rounded-full hover:bg-green-100 text-xs transition-colors"><BluetoothConnected class="w-3.5 h-3.5" /><span>{{ penDeviceName || '已连接' }}</span><WifiOff class="w-3 h-3 ml-0.5 opacity-60" /></button>
        <template v-if="taskPhase === 'writing'">
          <button @click="clearCanvas" class="flex items-center gap-2 px-5 py-2 bg-white border border-slate-200 text-slate-600 rounded-full hover:bg-slate-50 text-sm transition-colors"><RotateCcw class="w-4 h-4" /><span>重画</span></button>
          <button @click="nextTask()" class="flex items-center gap-2 px-6 py-2 bg-blue-600 text-white rounded-full font-bold hover:bg-blue-700 text-sm transition-colors shadow-md"><span>{{ currentTaskIndex === tasks.length - 1 && currentTrial === currentTask!.trials ? '完成采集' : (currentTrial < currentTask!.trials ? `第 ${currentTrial+1} 次` : '下一项') }}</span><ArrowRight v-if="currentTaskIndex < tasks.length - 1 || currentTrial < currentTask!.trials" class="w-4 h-4" /><CheckCircle2 v-else class="w-4 h-4" /></button>
        </template>
        <button v-if="taskPhase === 'pen-collect' || taskPhase === 'writing'" @click="forceSkip" class="flex items-center gap-1.5 px-3 py-2 bg-slate-100 border border-slate-200 text-slate-500 rounded-full hover:bg-slate-200 text-xs font-bold transition-colors"><FastForward class="w-3.5 h-3.5" />跳过</button>
      </div>
    </div>
    <div v-if="penCollectionActive && latestFrame" class="w-full px-6 py-2 bg-slate-900 text-green-400 font-mono text-[11px] flex items-center gap-6 overflow-x-auto shrink-0 border-b border-slate-700">
      <span class="text-white/60 whitespace-nowrap">LIVE</span>
      <span>压阻: <b>{{ latestFrame.pr1.toFixed(3) }}</b>/<b>{{ latestFrame.pr2.toFixed(3) }}</b>/<b>{{ latestFrame.pr3.toFixed(3) }}</b> V</span>
      <span>压电: <b>{{ latestFrame.pe1.toFixed(3) }}</b>/<b>{{ latestFrame.pe2.toFixed(3) }}</b>/<b>{{ latestFrame.pe3.toFixed(3) }}</b> V</span>
      <span>角度: <b>{{ latestFrame.angleX }}</b>/<b>{{ latestFrame.angleY }}</b>/<b>{{ latestFrame.angleZ }}</b>°</span>
      <span>加速度: <b>{{ latestFrame.accelX }}</b>/<b>{{ latestFrame.accelY }}</b>/<b>{{ latestFrame.accelZ }}</b></span>
      <span class="text-white/40 whitespace-nowrap">共 {{ penFrameCount }} 帧</span>
    </div>
    <div class="flex-1 relative w-full h-full flex overflow-hidden">
      <template v-if="taskPhase === 'ready'">
        <div class="w-[360px] h-full bg-slate-50 border-r border-slate-200 p-8 overflow-y-auto shrink-0 z-20 flex flex-col">
          <div class="flex items-center gap-2 text-slate-400 mb-6"><LayoutTemplate class="w-4 h-4" /><span class="text-xs font-bold tracking-widest uppercase">任务指导</span></div>
          <div class="p-6 bg-white rounded-xl border border-slate-200 w-full flex justify-center items-center mb-6 shadow-sm min-h-[180px]">
            <svg v-if="currentTask?.guide === 'mergl-circles' || currentTask?.guide === 'mergl-bimanual-circles'" width="150" height="90" viewBox="0 0 150 90" class="stroke-slate-800 fill-none"><line x1="20" y1="25" x2="130" y2="25" class="stroke-slate-300 stroke-2"/><line x1="20" y1="65" x2="130" y2="65" class="stroke-slate-300 stroke-2"/><circle cx="75" cy="45" r="16" class="stroke-blue-500 stroke-2"/><circle cx="75" cy="45" r="20" class="stroke-blue-400 stroke-2"/><circle cx="75" cy="45" r="24" class="stroke-blue-300 stroke-2"/></svg>
            <svg v-else-if="currentTask?.guide === 'fitts-aiming'" width="140" height="90" viewBox="0 0 140 90" class="stroke-slate-800 fill-none"><circle cx="25" cy="20" r="10"/><circle cx="25" cy="70" r="10"/><line x1="25" y1="30" x2="25" y2="60" class="stroke-slate-300 stroke-2"/><circle cx="60" cy="20" r="6"/><circle cx="60" cy="70" r="6"/><line x1="60" y1="26" x2="60" y2="64" class="stroke-slate-300 stroke-2"/><circle cx="100" cy="20" r="10"/><circle cx="100" cy="70" r="10"/><line x1="100" y1="30" x2="100" y2="60" class="stroke-slate-300 stroke-2"/></svg>
            <svg v-else-if="currentTask?.guide === 'trail-making'" width="150" height="90" viewBox="0 0 150 90"><circle cx="22" cy="48" r="11" class="stroke-red-400 fill-red-50 stroke-2"/><text x="22" y="53" text-anchor="middle" class="fill-slate-700 text-[12px] font-bold">1</text><circle cx="58" cy="22" r="11" class="stroke-slate-500 fill-white stroke-2"/><text x="58" y="27" text-anchor="middle" class="fill-slate-700 text-[12px] font-bold">2</text><circle cx="92" cy="56" r="11" class="stroke-slate-500 fill-white stroke-2"/><text x="92" y="61" text-anchor="middle" class="fill-slate-700 text-[12px] font-bold">3</text><circle cx="124" cy="28" r="11" class="stroke-green-500 fill-green-50 stroke-2"/><text x="124" y="33" text-anchor="middle" class="fill-slate-700 text-[12px] font-bold">25</text><path d="M33,43 L48,28 M68,29 L82,49 M103,49 L114,35" class="stroke-slate-300 stroke-2 fill-none" stroke-dasharray="4,4"/></svg>
            <svg v-else-if="currentTask?.guide === 'polyline-trace'" width="150" height="90" viewBox="0 0 150 90" class="fill-none"><path d="M18,68 L42,28 L66,54 L92,24 L120,56 L138,34" class="stroke-slate-200 stroke-[12]" stroke-linecap="round" stroke-linejoin="round"/><path d="M18,68 L42,28 L66,54 L92,24 L120,56 L138,34" class="stroke-slate-500 stroke-2" stroke-dasharray="5,5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="18" cy="68" r="5" fill="#ef4444"/><circle cx="138" cy="34" r="5" fill="#16a34a"/></svg>
            <svg v-else-if="isDisappearingStimulusGuide(currentTask?.guide)" width="150" height="90" viewBox="0 0 150 90" class="stroke-slate-800 fill-none"><rect x="82" y="20" width="50" height="50" class="stroke-slate-300 stroke-2" stroke-dasharray="5,5"/><path d="M20,45 L62,22 L62,68 Z" class="stroke-slate-800 stroke-3"/><circle cx="64" cy="75" r="8" class="stroke-red-400 fill-red-50"/></svg>
            <svg v-else-if="currentTask?.guide === 'sdst'" width="160" height="90" viewBox="0 0 160 90"><text x="25" y="28" text-anchor="middle" class="fill-slate-700 text-[18px]">○</text><text x="25" y="52" text-anchor="middle" class="fill-slate-700 text-[16px]">1</text><text x="65" y="28" text-anchor="middle" class="fill-slate-700 text-[18px]">□</text><text x="65" y="52" text-anchor="middle" class="fill-slate-700 text-[16px]">2</text><text x="105" y="28" text-anchor="middle" class="fill-slate-700 text-[18px]">△</text><text x="105" y="52" text-anchor="middle" class="fill-slate-700 text-[16px]">3</text><line x1="15" y1="70" x2="145" y2="70" class="stroke-slate-300 stroke-2"/></svg>
            <svg v-else-if="currentTask?.guide === 'llee'" width="160" height="80" viewBox="0 0 200 100" class="stroke-slate-800 fill-none stroke-2"><path d="M20,80 Q40,0 50,40 Q60,80 70,80 Q80,0 90,40 Q100,80 110,80 Q120,40 130,60 Q140,80 150,80" /><line x1="10" y1="20" x2="190" y2="20" class="stroke-slate-300 stroke-1"/><line x1="10" y1="50" x2="190" y2="50" class="stroke-slate-400 stroke-[1.5]" stroke-dasharray="4,4"/><line x1="10" y1="80" x2="190" y2="80" class="stroke-slate-300 stroke-1" /></svg>
            <svg v-else-if="currentTask?.guide === 'tap-sync'" width="100" height="100" viewBox="0 0 100 100"><circle cx="50" cy="50" r="10" fill="#ef4444" /><circle cx="50" cy="50" r="28" fill="none" stroke="#fecaca" stroke-width="4" stroke-dasharray="5 5" /></svg>
            <svg v-else-if="currentTask?.guide === 'loop-scaling'" width="150" height="90" viewBox="0 0 150 90" class="stroke-slate-700 fill-none"><path d="M20,45 C20,20 45,20 45,45 C45,70 20,70 20,45" class="stroke-slate-300 stroke-[5]" /><path d="M75,45 C75,10 115,10 115,45 C115,80 75,80 75,45" class="stroke-slate-500 stroke-[5]" /><path d="M130,45 C130,25 145,25 145,45 C145,65 130,65 130,45" class="stroke-slate-300 stroke-[3]" /></svg>
            <svg v-else-if="currentTask?.guide === 'simple-lines'" width="140" height="90" viewBox="0 0 140 90" class="stroke-slate-700 fill-none stroke-[5]" stroke-linecap="round"><line x1="15" y1="18" x2="55" y2="18" /><line x1="15" y1="43" x2="55" y2="58" /><line x1="15" y1="76" x2="55" y2="62" /><line x1="82" y1="18" x2="125" y2="18" class="stroke-slate-300 stroke-[1.5]" stroke-dasharray="5,5" /><line x1="82" y1="43" x2="125" y2="43" class="stroke-slate-300 stroke-[1.5]" stroke-dasharray="5,5" /><line x1="82" y1="76" x2="125" y2="76" class="stroke-slate-300 stroke-[1.5]" stroke-dasharray="5,5" /></svg>
            <svg v-else-if="currentTask?.guide === 'pentagon-copy'" width="100" height="80" viewBox="0 0 160 120" class="stroke-slate-800 fill-none stroke-2"><polygon points="50,10 80,40 65,90 25,90 10,40" /><polygon points="75,20 105,50 90,100 50,100 35,50" /></svg>
            <svg v-else-if="currentTask?.guide === 'bounded-circle-cw'" width="100" height="100" viewBox="0 0 100 100" class="stroke-slate-800 fill-none"><circle cx="50" cy="50" r="45" class="stroke-slate-300 stroke-2" /><circle cx="50" cy="50" r="25" class="stroke-slate-300 stroke-2" /><path d="M 50 15 A 35 35 0 0 1 85 50" class="stroke-blue-500 stroke-[1.5]" stroke-dasharray="4,4" /><polygon points="80,40 85,50 90,40" fill="#3b82f6" class="stroke-none" /></svg>
            <svg v-else-if="currentTask?.guide === 'bounded-circle-ccw'" width="100" height="100" viewBox="0 0 100 100" class="stroke-slate-800 fill-none"><circle cx="50" cy="50" r="45" class="stroke-slate-300 stroke-2" /><circle cx="50" cy="50" r="25" class="stroke-slate-300 stroke-2" /><path d="M 50 15 A 35 35 0 0 0 15 50" class="stroke-blue-500 stroke-[1.5]" stroke-dasharray="4,4" /><polygon points="10,40 15,50 20,40" fill="#3b82f6" class="stroke-none" /></svg>
            <svg v-else-if="currentTask?.guide === 'free-spiral'" width="100" height="100" viewBox="0 0 100 100" class="stroke-blue-500 fill-none stroke-2"><path d="M50,50 m0,-5 a5,5 0 1,1 0,10 a10,10 0 1,1 0,-20 a15,15 0 1,1 0,30 a20,20 0 1,1 0,-40" stroke-dasharray="4,4"/><circle cx="50" cy="50" r="4" fill="#ef4444" class="stroke-none"/></svg>
            <Activity v-else-if="currentTask?.guide === 'pen-sustained'" class="w-16 h-16 text-emerald-500" />
            <PenTool v-else-if="currentTask?.type === 'pen-collect'" class="w-20 h-20 text-blue-500" />
            <div v-else class="text-slate-300 text-center"><PenTool class="w-16 h-16 mx-auto mb-2" /><span class="text-xs text-slate-400">绘制区域示意</span></div>
          </div>
          <h3 class="text-xl font-bold text-slate-800 mb-3">{{ currentTask?.name }}</h3>
          <p class="text-sm text-slate-600 leading-relaxed whitespace-pre-wrap mb-4">{{ currentTask?.desc }}</p>
          <div class="mb-4 space-y-2">
            <div class="text-xs bg-slate-100 rounded-lg px-3 py-2 text-slate-600"><strong>构念</strong>：{{ currentTask?.construct }}</div>
            <div class="text-xs bg-slate-100 rounded-lg px-3 py-2 text-slate-600"><strong>主要传感器</strong>：{{ currentTask?.primarySensors.join(' / ') }}</div>
            <div v-if="currentTask?.guide === 'tap-sync'" class="text-xs bg-red-50 border border-red-100 rounded-lg px-3 py-2 text-red-700"><strong>同步规则</strong>：需要命中红点 {{ TAP_SYNC_REQUIRED }} 次，每次都要短促抬笔后再点。</div>
            <div v-if="isFixedResponseBoxGuide(currentTask?.guide)" class="text-xs bg-blue-50 border border-blue-100 rounded-lg px-3 py-2 text-blue-700"><strong>尺度控制</strong>：左侧只呈现刺激，右侧固定框作答；两框同尺寸，框外轨迹自动忽略。</div>
          </div>
          <div v-if="(currentTask?.trials ?? 0) > 1" class="text-xs text-blue-600 bg-blue-50 rounded-lg px-3 py-2 mb-4">本任务共需完成 <strong>{{ currentTask?.trials }}</strong> 次。</div>
          <div class="mt-auto">
            <div v-if="penState === 'connected'" class="text-xs text-green-600 bg-green-50 rounded-lg px-3 py-2 flex items-center gap-2"><span class="w-1.5 h-1.5 rounded-full bg-green-500"></span>智能笔已连接，数据将自动采集</div>
            <div v-else class="text-xs text-amber-600 bg-amber-50 rounded-lg px-3 py-2">智能笔未连接，本次仅记录平板坐标数据</div>
          </div>
        </div>
        <div class="flex-1 h-full bg-white flex flex-col items-center justify-center gap-8">
          <div class="text-center">
            <p class="text-slate-400 text-lg mb-2">准备就绪后请点击</p>
            <button @click="startTask" class="px-12 py-5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xl rounded-2xl shadow-lg shadow-blue-500/30 flex items-center gap-3 transition-all active:scale-95"><Play class="w-6 h-6" /><span>开始任务</span></button>
          </div>
          <p class="text-xs text-slate-300">任务开始后将自动记录数据</p>
        </div>
      </template>

      <template v-if="taskPhase === 'pen-collect'">
        <div class="w-[320px] h-full bg-slate-50 border-r border-slate-200 p-6 overflow-y-auto shrink-0 z-20">
          <div class="flex items-center gap-2 text-slate-400 mb-6"><Fingerprint v-if="currentTask?.guide === 'pen-press'" class="w-4 h-4" /><Activity v-else-if="currentTask?.guide === 'pen-sustained'" class="w-4 h-4"/><Timer v-else class="w-4 h-4" /><span class="text-xs font-bold tracking-widest uppercase">校准与传感器采集</span></div>
          <div class="p-4 bg-white rounded-xl border border-slate-200 w-full flex justify-center min-h-[120px] items-center shadow-sm mb-6"><PenTool class="w-16 h-16 text-blue-500" /></div>
          <div v-if="latestFrame" class="mb-6 p-3 bg-slate-900 rounded-xl font-mono text-xs" :class="currentTask?.guide === 'pen-tremor' ? 'text-blue-400' : 'text-green-400'">
            <div class="text-white/50 mb-2 text-[10px] uppercase tracking-wider">实时{{ currentTask?.guide === 'pen-tremor' ? '压电 (PE)' : '压阻 (PR)' }}传感器 (V)</div>
            <div class="grid grid-cols-3 gap-2 text-center">
              <template v-if="currentTask?.guide === 'pen-tremor'">
                <div><div class="text-[10px] text-white/40 mb-0.5">PE1</div><div class="text-sm font-bold">{{ latestFrame.pe1.toFixed(3) }}</div></div>
                <div><div class="text-[10px] text-white/40 mb-0.5">PE2</div><div class="text-sm font-bold">{{ latestFrame.pe2.toFixed(3) }}</div></div>
                <div><div class="text-[10px] text-white/40 mb-0.5">PE3</div><div class="text-sm font-bold">{{ latestFrame.pe3.toFixed(3) }}</div></div>
              </template>
              <template v-else>
                <div><div class="text-[10px] text-white/40 mb-0.5">PR1</div><div class="text-sm font-bold" :class="latestFrame.pr1 > 1.0 ? 'text-red-400' : ''">{{ latestFrame.pr1.toFixed(3) }}</div></div>
                <div><div class="text-[10px] text-white/40 mb-0.5">PR2</div><div class="text-sm font-bold" :class="latestFrame.pr2 > 1.0 ? 'text-red-400' : ''">{{ latestFrame.pr2.toFixed(3) }}</div></div>
                <div><div class="text-[10px] text-white/40 mb-0.5">PR3</div><div class="text-sm font-bold" :class="latestFrame.pr3 > 1.0 ? 'text-red-400' : ''">{{ latestFrame.pr3.toFixed(3) }}</div></div>
              </template>
            </div>
            <div class="mt-2 h-1.5 bg-slate-700 rounded-full overflow-hidden">
              <div v-if="currentTask?.guide === 'pen-tremor'" class="h-full bg-gradient-to-r from-blue-400 to-indigo-500 rounded-full transition-all duration-100" :style="{ width: Math.min((Math.max(Math.abs(latestFrame.pe1), Math.abs(latestFrame.pe2), Math.abs(latestFrame.pe3)) / 3.3) * 100, 100) + '%' }"></div>
              <div v-else class="h-full bg-gradient-to-r from-green-400 to-red-500 rounded-full transition-all duration-100" :style="{ width: Math.min((Math.max(latestFrame.pr1, latestFrame.pr2, latestFrame.pr3) / 3.3) * 100, 100) + '%' }"></div>
            </div>
          </div>
          <div class="w-full"><h3 class="text-lg font-bold text-slate-800 mb-2">{{ currentTask?.name }}</h3><p class="text-sm text-slate-600 leading-relaxed whitespace-pre-wrap">{{ currentTask?.desc }}</p></div>
        </div>
        <div class="flex-1 relative h-full flex flex-col items-center justify-center" :class="(currentTask?.guide === 'pen-press' && penPressPhase === 'press') || currentTask?.guide === 'pen-sustained' ? 'bg-slate-800' : 'bg-slate-900'" :style="{ transition: 'background-color 0.4s ease' }">
          <template v-if="currentTask?.guide === 'pen-tremor'">
            <div class="w-40 h-40 rounded-full border-8 flex items-center justify-center mb-6" :class="penTaskCountdown <= 3 ? 'border-red-500 bg-red-500/10' : 'border-blue-500 bg-blue-500/10'"><span class="text-6xl font-bold text-white font-mono">{{ penTaskCountdown }}</span></div>
            <p class="text-white/60 text-lg">请自然握笔，手臂有支撑，笔尖轻触但不要书写</p><p class="text-white/30 text-sm mt-2">静息基线采集中... 剩余 {{ penTaskCountdown }} 秒</p>
          </template>
          <template v-else-if="currentTask?.guide === 'pen-sustained'">
             <div class="w-80 h-16 bg-slate-900 rounded-full border-4 border-slate-700 overflow-hidden relative mb-8 shadow-inner shadow-black/50">
                <div class="h-full bg-gradient-to-r from-emerald-400 to-emerald-600 transition-all duration-100" :style="{ width: Math.min((Math.max(latestFrame?.pr1||0, latestFrame?.pr2||0, latestFrame?.pr3||0) / 3.3) * 100, 100) + '%' }"></div>
                <div class="absolute top-0 bottom-0 border-x-4 border-white/60 bg-white/10 pointer-events-none" :style="{ left: gripTargetLowerPct + '%', width: gripTargetWidthPct + '%' }"></div>
             </div>
             <p class="text-white text-2xl font-bold tracking-widest mb-4">请将握压保持在白色目标区间内</p>
             <p class="text-white/40 text-sm mb-4">MVC峰值: {{ gripMvcPeak ? gripMvcPeak.toFixed(3) + ' V' : '尚未记录，使用默认目标区间' }} · 当前握力: {{ currentGripValue.toFixed(3) }} V</p>
             <div class="flex items-center gap-4"><span class="text-white/40 text-sm">持续握压采集 剩余</span><span class="text-4xl font-bold text-white font-mono">{{ penTaskCountdown }}</span><span class="text-white/40 text-sm">秒</span></div>
          </template>
          <template v-else-if="currentTask?.guide === 'pen-press'">
            <div class="mb-8 transition-all duration-300" :class="penPressPhase === 'press' ? 'scale-110' : 'scale-100'">
              <div class="w-48 h-48 rounded-full border-[10px] flex items-center justify-center transition-all duration-300" :class="penPressPhase === 'press' ? 'border-red-500 bg-red-500/20 shadow-[0_0_60px_rgba(239,68,68,0.5)]' : 'border-emerald-500 bg-emerald-500/10 shadow-[0_0_30px_rgba(16,185,129,0.3)]'"><span class="text-4xl font-bold text-white tracking-widest select-none transition-all duration-200" :class="penPressPhase === 'press' ? 'scale-110' : ''">{{ penPressPhase === 'press' ? '用力按压 !' : '放松 ~~' }}</span></div>
            </div>
            <div class="flex items-center gap-4 mb-4"><span class="text-white/40 text-sm">剩余</span><span class="text-3xl font-bold text-white font-mono">{{ penTaskCountdown }}</span><span class="text-white/40 text-sm">秒</span></div>
          </template>
        </div>
      </template>

      <template v-if="taskPhase === 'writing'">
        <div class="w-[320px] h-full bg-slate-50 border-r border-slate-200 p-6 overflow-y-auto shrink-0 z-20 shadow-[2px_0_15px_rgba(0,0,0,0.03)]">
          <div class="flex items-center gap-2 text-slate-400 mb-6"><LayoutTemplate class="w-4 h-4" /><span class="text-xs font-bold tracking-widest uppercase">指导语</span></div>
          <div class="flex flex-col items-center gap-6">
            <div class="p-4 bg-white rounded-xl border border-slate-200 w-full flex justify-center min-h-[160px] items-center shadow-sm">
              <svg v-if="currentTask?.guide === 'mergl-circles' || currentTask?.guide === 'mergl-bimanual-circles'" width="130" height="80" viewBox="0 0 150 90" class="stroke-slate-800 fill-none"><line x1="20" y1="25" x2="130" y2="25" class="stroke-slate-300 stroke-2"/><line x1="20" y1="65" x2="130" y2="65" class="stroke-slate-300 stroke-2"/><circle cx="75" cy="45" r="16" class="stroke-blue-500 stroke-2"/><circle cx="75" cy="45" r="20" class="stroke-blue-400 stroke-2"/><circle cx="75" cy="45" r="24" class="stroke-blue-300 stroke-2"/></svg>
              <svg v-else-if="currentTask?.guide === 'fitts-aiming'" width="130" height="80" viewBox="0 0 140 90" class="stroke-slate-800 fill-none"><circle cx="25" cy="20" r="10"/><circle cx="25" cy="70" r="10"/><line x1="25" y1="30" x2="25" y2="60" class="stroke-slate-300 stroke-2"/><circle cx="60" cy="20" r="6"/><circle cx="60" cy="70" r="6"/><line x1="60" y1="26" x2="60" y2="64" class="stroke-slate-300 stroke-2"/></svg>
              <svg v-else-if="isDisappearingStimulusGuide(currentTask?.guide)" width="130" height="80" viewBox="0 0 150 90" class="stroke-slate-800 fill-none"><rect x="82" y="20" width="50" height="50" class="stroke-slate-300 stroke-2" stroke-dasharray="5,5"/><path d="M20,45 L62,22 L62,68 Z" class="stroke-slate-800 stroke-3"/><circle cx="64" cy="75" r="8" class="stroke-red-400 fill-red-50"/></svg>
              <svg v-else-if="currentTask?.guide === 'sdst'" width="140" height="80" viewBox="0 0 160 90"><text x="25" y="28" text-anchor="middle" class="fill-slate-700 text-[18px]">○</text><text x="25" y="52" text-anchor="middle" class="fill-slate-700 text-[16px]">1</text><text x="65" y="28" text-anchor="middle" class="fill-slate-700 text-[18px]">□</text><text x="65" y="52" text-anchor="middle" class="fill-slate-700 text-[16px]">2</text><line x1="15" y1="70" x2="145" y2="70" class="stroke-slate-300 stroke-2"/></svg>
              <svg v-else-if="currentTask?.guide === 'llee'" width="120" height="60" viewBox="0 0 200 100" class="stroke-slate-800 fill-none stroke-2"><path d="M20,80 Q40,0 50,40 Q60,80 70,80 Q80,0 90,40 Q100,80 110,80 Q120,40 130,60 Q140,80 150,80" /><line x1="10" y1="20" x2="190" y2="20" class="stroke-slate-300 stroke-1"/><line x1="10" y1="50" x2="190" y2="50" class="stroke-slate-400 stroke-[1.5]" stroke-dasharray="4,4"/><line x1="10" y1="80" x2="190" y2="80" class="stroke-slate-300 stroke-1" /></svg>
              <svg v-else-if="currentTask?.guide === 'pentagon-copy'" width="100" height="80" viewBox="0 0 160 120" class="stroke-slate-800 fill-none stroke-2"><polygon points="50,10 80,40 65,90 25,90 10,40" /><polygon points="75,20 105,50 90,100 50,100 35,50" /></svg>
              <svg v-else-if="currentTask?.guide === 'bounded-circle-cw'" width="100" height="100" viewBox="0 0 100 100" class="stroke-slate-800 fill-none"><circle cx="50" cy="50" r="45" class="stroke-slate-300 stroke-2" /><circle cx="50" cy="50" r="25" class="stroke-slate-300 stroke-2" /><path d="M 50 15 A 35 35 0 0 1 85 50" class="stroke-blue-500 stroke-[1.5]" stroke-dasharray="4,4" /><polygon points="80,40 85,50 90,40" fill="#3b82f6" class="stroke-none" /></svg>
              <svg v-else-if="currentTask?.guide === 'bounded-circle-ccw'" width="100" height="100" viewBox="0 0 100 100" class="stroke-slate-800 fill-none"><circle cx="50" cy="50" r="45" class="stroke-slate-300 stroke-2" /><circle cx="50" cy="50" r="25" class="stroke-slate-300 stroke-2" /><path d="M 50 15 A 35 35 0 0 0 15 50" class="stroke-blue-500 stroke-[1.5]" stroke-dasharray="4,4" /><polygon points="10,40 15,50 20,40" fill="#3b82f6" class="stroke-none" /></svg>
              <svg v-else-if="currentTask?.guide === 'free-spiral'" width="100" height="100" viewBox="0 0 100 100" class="stroke-blue-500 fill-none stroke-2"><path d="M50,50 m0,-5 a5,5 0 1,1 0,10 a10,10 0 1,1 0,-20 a15,15 0 1,1 0,30 a20,20 0 1,1 0,-40" stroke-dasharray="4,4"/><circle cx="50" cy="50" r="4" fill="#ef4444" class="stroke-none"/></svg>
              <div v-else class="text-slate-300"><PenTool class="w-16 h-16" /></div>
            </div>
            <div class="w-full"><h3 class="text-lg font-bold text-slate-800 mb-2">{{ currentTask?.name }}</h3><p class="text-sm text-slate-600 leading-relaxed whitespace-pre-wrap">{{ currentTask?.desc }}</p></div>
          </div>
        </div>
        <div class="flex-1 relative h-full bg-white">
          <canvas ref="canvasRef" style="cursor: none !important;" class="block touch-none w-full h-full relative z-10" @pointerdown="startDraw" @pointermove="handleDraw" @pointerup="endDraw" @pointercancel="endDraw" @pointerleave="leaveDraw"></canvas>
          <canvas ref="cursorCanvasRef" class="absolute top-0 left-0 w-full h-full pointer-events-none z-20"></canvas>
        </div>
      </template>
    </div>
  </div>
</template>
