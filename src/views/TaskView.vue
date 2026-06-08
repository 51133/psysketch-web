<script setup lang="ts">
import { ref, onMounted, computed, watch, nextTick, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useDataStore } from '../stores/dataStore';
import { CheckCircle2, RotateCcw, PenTool, LayoutTemplate, ArrowRight, Bluetooth, BluetoothSearching, BluetoothConnected, WifiOff, Timer, Fingerprint, Play } from 'lucide-vue-next';
import { resamplePath } from "../utils/sampling";
import { penBle, type PenSensorFrame, type PenConnectionState } from '../services/penBleService';

import stimulusImg from '../assets/mdd-sad-pic.jpg';
import stimulusVideo from '../assets/mdd-sad-video.mp4';

const router = useRouter();
const store = useDataStore();
const canvasRef = ref<HTMLCanvasElement | null>(null);
const points = ref<any[]>([]);
let ctx: CanvasRenderingContext2D | null = null;

// ready=任务前指导 | stimulus=情绪刺激 | writing=书写绘画 | pen-collect=笔专项采集
const taskPhase = ref<'ready' | 'stimulus' | 'writing' | 'pen-collect'>('ready');
const currentTrial = ref(1);

// ===== 智能笔 BLE =====
const penState = ref<PenConnectionState>('idle');
const penFrames = ref<PenSensorFrame[]>([]);
const penFrameCount = ref(0);
const penDeviceName = ref('');
const latestFrame = ref<PenSensorFrame | null>(null);
const penCollectionActive = ref(false);

// ===== 刺激物控制 =====
const stimulusCountdown = ref(0);
let stimulusTimerInterval: any = null;
const videoEnded = ref(false);

// ===== 笔专项任务倒计时 =====
const penTaskCountdown = ref(0);
let penTaskTimer: any = null;

// ===== 指压测试：按压/放松 循环 =====
const penPressPhase = ref<'press' | 'relax'>('press');
let penPressCycleTimer: any = null;

const tasks = [
  { id: 'P0A', name: '传感器: 震颤测试', desc: '请用惯用手握住智能笔，手臂悬空，保持笔尖朝下，尽量保持静止不动。测试时长 10 秒。', type: 'pen-collect', guide: 'pen-tremor', trials: 1, duration: 10 },
  { id: 'P0B', name: '传感器: 指压测试', desc: '请用惯用手正常握住智能笔（手指捏住笔杆中段的压阻区域）。跟随屏幕提示，听到"用力"时使劲握紧笔杆，听到"放松"时完全松开力度。', type: 'pen-collect', guide: 'pen-press', trials: 1, duration: 12 },
  { id: 'T1A', name: '任务 1A: llee范式', desc: '请在"四线三格"内连续书写小草书 "llee"。', type: 'writing', guide: 'llee', trials: 1 },
  { id: 'T1B', name: '任务 1B: 连续签名', desc: '请在右侧的四个田字格内书写您的真实姓名。', type: 'writing', guide: 'signature', trials: 3 },
  { id: 'T2A', name: '任务 2A: 临摹螺旋线', desc: '请从中心开始，沿着浅灰色的轨迹，由内向外临摹螺旋线。', type: 'drawing', guide: 'spiral-trace', trials: 1 },
  { id: 'T2B', name: '任务 2B: 仿画房子', desc: '请模仿左侧的房子，在右侧的"绘画区域"框内画一个大小相似的立体房子。', type: 'drawing', guide: 'house-copy', trials: 1 },
  { id: 'T3A', name: '任务 3A: 短文抄写', desc: '请将下方段落抄写在右侧的田字格中：\n\n"今天天气非常晴朗，微风拂过湖面。"', type: 'writing', guide: 'chinese-copy', trials: 1 },
  { id: 'T4A', name: '任务 4A: 图片激发书写', desc: '请观察图片5秒钟。图片消失后，在田字格内写下你的直观感受。', type: 'writing', guide: 'pic-desc', hasStimulus: true, stimulusType: 'image', trials: 1 },
  { id: 'T4B', name: '任务 4B: 视频激发书写', desc: '请观看视频。结束后，在格子内抄写："我感到有些疲惫"。', type: 'writing', guide: 'video-copy', hasStimulus: true, stimulusType: 'video', trials: 1 },
];

const currentTaskIndex = ref(0);
const currentTask = computed(() => tasks[currentTaskIndex.value]);
const progress = computed(() => Math.round(((currentTaskIndex.value) / tasks.length) * 100));

// ===== BLE 笔连接 =====
async function connectPen() {
  try {
    const name = await penBle.connect();
    penDeviceName.value = name;
  } catch (err: any) {
    console.error('笔连接失败:', err);
    alert('智能笔连接失败: ' + (err.message || '未知错误'));
  }
}

async function disconnectPen() {
  await penBle.disconnect();
  penCollectionActive.value = false;
  latestFrame.value = null;
}

penBle.onStateChange((s) => { penState.value = s; });
penBle.onFrame((frame) => {
  penFrames.value.push(frame);
  penFrameCount.value++;
  latestFrame.value = frame;
});

async function startPenCollection() {
  penFrames.value = [];
  penFrameCount.value = 0;
  latestFrame.value = null;
  try {
    await penBle.startCollection();
    penCollectionActive.value = true;
  } catch (err: any) { console.error('启动笔采集失败:', err); }
}

async function stopPenCollection() {
  penCollectionActive.value = false;
  try { await penBle.stopCollection(); } catch { /* ignore */ }
}

/** 保存当前 trial 的笔数据并重置缓冲 (笔继续采集) */
function snapshotPenData(taskId: string) {
  if (penFrames.value.length > 0) {
    store.savePenData(taskId, [...penFrames.value]);
  }
  penFrames.value = [];
  penFrameCount.value = 0;
}

// ===== 任务流程控制 =====
// 每个任务开始时，先进入 ready 阶段展示指导语
const initTask = async () => {
  points.value = [];
  clearInterval(stimulusTimerInterval);
  clearInterval(penTaskTimer);
  clearInterval(penPressCycleTimer);
  // 确保笔完全停止后再进入 ready 阶段
  if (penCollectionActive.value) await stopPenCollection();
  taskPhase.value = 'ready';
};

/** 用户点击"开始任务"后，进入任务的实际阶段 */
const startTask = async () => {
  const task = currentTask.value!;

  if (task.type === 'pen-collect') {
    taskPhase.value = 'pen-collect';
    await startPenCollection();
    startPenTaskTimer();
  } else if (task.hasStimulus) {
    taskPhase.value = 'stimulus';
    if (task.stimulusType === 'image') {
      stimulusCountdown.value = 5;
      stimulusTimerInterval = setInterval(() => {
        stimulusCountdown.value--;
        if (stimulusCountdown.value <= 0) {
          clearInterval(stimulusTimerInterval);
          enterWritingPhase();
        }
      }, 1000);
    } else if (task.stimulusType === 'video') {
      videoEnded.value = false;
    }
  } else {
    enterWritingPhase();
  }
};

const enterWritingPhase = async () => {
  taskPhase.value = 'writing';
  // 自动启动笔采集
  if (penState.value === 'connected' && !penCollectionActive.value) {
    await startPenCollection();
  }
  nextTick(() => initCanvas());
};

// ===== 笔专项任务定时器 =====
const startPenTaskTimer = () => {
  const task = currentTask.value!;
  penTaskCountdown.value = task.duration || 10;
  penTaskTimer = setInterval(() => {
    penTaskCountdown.value--;
    if (penTaskCountdown.value <= 0) {
      clearInterval(penTaskTimer);
      clearInterval(penPressCycleTimer);
      finishPenTask();
    }
  }, 1000);

  // 指压测试：每 2 秒切换按压/放松
  if (task.guide === 'pen-press') {
    penPressPhase.value = 'press';
    let cycleElapsed = 0;
    penPressCycleTimer = setInterval(() => {
      cycleElapsed += 2;
      if (cycleElapsed >= (task.duration || 12)) {
        clearInterval(penPressCycleTimer);
      } else {
        penPressPhase.value = penPressPhase.value === 'press' ? 'relax' : 'press';
      }
    }, 2000);
  }
};

const finishPenTask = () => {
  const taskId = currentTask.value!.id;
  snapshotPenData(taskId);
  stopPenCollection();
  moveToNextTask();
};

const moveToNextTask = () => {
  if (currentTaskIndex.value < tasks.length - 1) {
    currentTaskIndex.value++;
  } else {
    store.exportAllData();
    alert('全部任务完成，数据已记录！');
    router.push('/');
  }
};

onMounted(() => {
  initTask();
  window.addEventListener('resize', initCanvas);
});

onUnmounted(async () => {
  clearInterval(stimulusTimerInterval);
  clearInterval(penTaskTimer);
  clearInterval(penPressCycleTimer);
  window.removeEventListener('resize', initCanvas);
  if (penState.value === 'connected') await stopPenCollection();
});

watch(currentTaskIndex, () => {
  currentTrial.value = 1;
  initTask();
});

// ===== Canvas =====
const initCanvas = () => {
  if (taskPhase.value !== 'writing') return;
  const canvas = canvasRef.value;
  if (!canvas) return;
  canvas.width = canvas.clientWidth;
  canvas.height = canvas.clientHeight;
  ctx = canvas.getContext('2d');
  if (ctx) { ctx.lineCap = 'round'; ctx.lineJoin = 'round'; drawTemplateBase(); }
};

const drawTemplateBase = () => {
  if (!ctx || !canvasRef.value) return;
  const w = canvasRef.value.width, h = canvasRef.value.height;
  ctx.clearRect(0, 0, w, h);
  ctx.save();

  const guide = currentTask.value?.guide;
  if (guide === 'llee') {
    const startY = h / 2 - 40;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(50, startY + i * 30);
      ctx.lineTo(w - 50, startY + i * 30);
      ctx.strokeStyle = (i === 1 || i === 2) ? '#94a3b8' : '#cbd5e1';
      ctx.setLineDash(i === 3 ? [] : [4, 4]);
      ctx.lineWidth = 1.5; ctx.stroke();
    }
  } else if (guide === 'signature') {
    const gridSize = 100, spacing = 20;
    const totalWidth = 4 * gridSize + 3 * spacing;
    const startX = w/2 - totalWidth/2, startY = h/2 - gridSize/2 + 20;
    ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      const x = startX + i * (gridSize + spacing), y = startY;
      ctx.setLineDash([]); ctx.strokeRect(x, y, gridSize, gridSize);
      ctx.beginPath(); ctx.setLineDash([6, 6]);
      ctx.moveTo(x + gridSize/2, y); ctx.lineTo(x + gridSize/2, y + gridSize);
      ctx.moveTo(x, y + gridSize/2); ctx.lineTo(x + gridSize, y + gridSize/2); ctx.stroke();
    }
    ctx.font = 'bold 20px sans-serif'; ctx.fillStyle = '#64748b'; ctx.textAlign = 'center';
    ctx.setLineDash([]);
    ctx.fillText(`第 ${currentTrial.value} / ${currentTask.value!.trials} 次签名采集`, w/2, startY - 30);
  } else if (guide === 'spiral-trace') {
    ctx.beginPath();
    const centerX = w/2, centerY = h/2, gap = 60, turns = 3.5;
    const b = gap / (2 * Math.PI), maxAngle = turns * 2 * Math.PI;
    for (let i = 0; i <= 800; i++) {
      const angle = (i / 800) * maxAngle, r = b * angle;
      const x = centerX + r * Math.cos(angle), y = centerY + r * Math.sin(angle);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#e2e8f0'; ctx.lineCap = 'round'; ctx.lineWidth = 14; ctx.stroke();
  } else if (guide === 'house-copy') {
    const s = Math.min(w * 0.4, h * 0.5), sx = w/2 - s/2, sy = h/2 - s/2;
    ctx.beginPath(); ctx.rect(sx, sy, s, s);
    ctx.strokeStyle = '#94a3b8'; ctx.setLineDash([5, 5]); ctx.lineWidth = 2; ctx.stroke();
    ctx.font = '16px sans-serif'; ctx.fillStyle = '#94a3b8'; ctx.textAlign = 'center';
    ctx.fillText('请在此区域内仿画', sx + s/2, sy + s - 20);
  } else if (guide && ['chinese-copy', 'pic-desc', 'video-copy'].includes(guide)) {
    const gridSize = 70, margin = 50;
    const cols = Math.floor((w - margin * 2) / gridSize), rows = Math.floor((h - margin * 2) / gridSize);
    const startX = (w - cols * gridSize) / 2, startY = (h - rows * gridSize) / 2;
    ctx.strokeStyle = '#cbd5e1';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = startX + c * gridSize, y = startY + r * gridSize;
        ctx.setLineDash([]); ctx.lineWidth = 1; ctx.strokeRect(x, y, gridSize, gridSize);
        ctx.beginPath(); ctx.setLineDash([4, 4]);
        ctx.moveTo(x + gridSize/2, y); ctx.lineTo(x + gridSize/2, y + gridSize);
        ctx.moveTo(x, y + gridSize/2); ctx.lineTo(x + gridSize, y + gridSize/2); ctx.stroke();
      }
    }
  }
  ctx.restore();
  ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 2.5; ctx.setLineDash([]);
};

const getPos = (e: PointerEvent) => {
  const canvas = canvasRef.value!;
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top, p: e.pressure };
};

const handleDraw = (e: PointerEvent) => {
  if (taskPhase.value !== 'writing') return;
  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  events.forEach(rawEvent => {
    const isDown = rawEvent.buttons === 1;
    let p = 0;
    if (rawEvent.pointerType === 'touch') p = 0.5;
    else if (rawEvent.pointerType === 'mouse') p = isDown ? 0.5 : 0;
    else if (rawEvent.pointerType === 'pen') p = (!isDown && rawEvent.pressure < 0.05) ? 0 : rawEvent.pressure;
    const { x, y } = getPos(rawEvent);
    points.value.push({ x, y, p, t: performance.now(), tilt: rawEvent.tiltX || 0, status: p > 0 ? 'Touch' : 'Hover', device: rawEvent.pointerType });
    if (ctx && p > 0) { ctx.lineTo(x, y); ctx.stroke(); ctx.beginPath(); ctx.moveTo(x, y); }
    else if (ctx) { ctx.moveTo(x, y); }
  });
};

const startDraw = (e: PointerEvent) => {
  if (taskPhase.value !== 'writing') return;
  const { x, y } = getPos(e);
  ctx?.beginPath(); ctx?.moveTo(x, y);
};

const clearCanvas = () => {
  if (!canvasRef.value || !ctx) return;
  points.value = [];
  penFrames.value = [];
  penFrameCount.value = 0;
  drawTemplateBase();
};

const nextTask = async () => {
  if (taskPhase.value === 'writing' && points.value.length < 5) {
    return alert('请至少记录一些书写轨迹再继续');
  }

  if (currentTask.value && taskPhase.value === 'writing') {
    const taskId = currentTask.value!.trials > 1
      ? `${currentTask.value!.id}_Trial${currentTrial.value}`
      : currentTask.value!.id;
    store.saveDrawing(taskId, resamplePath(points.value, 100));
    snapshotPenData(taskId);
  }
  points.value = [];

  if (currentTrial.value < currentTask.value!.trials) {
    currentTrial.value++;
    clearCanvas();
  } else {
    await stopPenCollection();
    moveToNextTask();
  }
};
</script>

<template>
  <div class="relative h-full w-full bg-white overflow-hidden flex flex-col">
    <!-- ═══ 顶部栏 ═══ -->
    <div class="w-full px-6 py-4 flex items-center justify-between z-30 bg-white/90 backdrop-blur border-b border-slate-200 shadow-sm shrink-0">
      <div class="flex items-center gap-4">
        <div class="relative flex items-center justify-center">
          <svg class="w-10 h-10 transform -rotate-90">
            <circle cx="20" cy="20" r="16" stroke="currentColor" stroke-width="4" fill="transparent" class="text-slate-200" />
            <circle cx="20" cy="20" r="16" stroke="currentColor" stroke-width="4" fill="transparent"
              :stroke-dasharray="100" :stroke-dashoffset="100 - progress" class="text-blue-600 transition-all duration-500" />
          </svg>
          <span class="absolute text-[10px] font-bold text-blue-700">{{ progress }}%</span>
        </div>
        <div>
          <h2 class="text-sm font-bold text-slate-700">{{ currentTask?.name }}</h2>
          <p class="text-xs text-slate-400">受试者: {{ store.subjectId }}</p>
        </div>
      </div>

      <!-- BLE 笔状态 -->
      <div class="flex items-center gap-3">
        <div v-if="penState === 'connected' && penCollectionActive" class="flex items-center gap-1.5 text-xs font-mono px-2 py-1 rounded-full text-green-600 bg-green-50">
          <span class="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse"></span>
          {{ penFrameCount }} 帧
        </div>
        <button v-if="penState === 'idle' || penState === 'disconnected'"
          @click="connectPen"
          class="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 text-slate-600 rounded-full hover:bg-slate-50 text-xs transition-colors">
          <Bluetooth class="w-3.5 h-3.5" /><span>连接智能笔</span>
        </button>
        <button v-else-if="penState === 'scanning' || penState === 'connecting'"
          disabled class="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 border border-blue-200 text-blue-600 rounded-full text-xs">
          <BluetoothSearching class="w-3.5 h-3.5 animate-pulse" />
          <span>{{ penState === 'scanning' ? '扫描中...' : '连接中...' }}</span>
        </button>
        <button v-else
          @click="disconnectPen"
          class="flex items-center gap-1.5 px-3 py-1.5 bg-green-50 border border-green-300 text-green-700 rounded-full hover:bg-green-100 text-xs transition-colors">
          <BluetoothConnected class="w-3.5 h-3.5" />
          <span>{{ penDeviceName || '已连接' }}</span>
          <WifiOff class="w-3 h-3 ml-0.5 opacity-60" />
        </button>
      </div>

      <!-- 操作按钮 -->
      <div class="flex gap-3">
        <template v-if="taskPhase === 'writing'">
          <button @click="clearCanvas" class="flex items-center gap-2 px-5 py-2 bg-white border border-slate-200 text-slate-600 rounded-full hover:bg-slate-50 text-sm transition-colors">
            <RotateCcw class="w-4 h-4" /><span>重写</span>
          </button>
          <button @click="nextTask" class="flex items-center gap-2 px-6 py-2 bg-blue-600 text-white rounded-full font-bold hover:bg-blue-700 text-sm transition-colors shadow-md">
            <span>
              {{ currentTaskIndex === tasks.length - 1 && currentTrial === currentTask!.trials ? '完成采集' :
                 (currentTrial < currentTask!.trials ? `第 ${currentTrial+1} 次` : '下一项') }}
            </span>
            <ArrowRight v-if="currentTaskIndex < tasks.length - 1 || currentTrial < currentTask!.trials" class="w-4 h-4" />
            <CheckCircle2 v-else class="w-4 h-4" />
          </button>
        </template>
      </div>
    </div>

    <!-- ═══ 笔数据实时预览条 ═══ -->
    <div v-if="penCollectionActive && latestFrame" class="w-full px-6 py-2 bg-slate-900 text-green-400 font-mono text-[11px] flex items-center gap-6 overflow-x-auto shrink-0 border-b border-slate-700">
      <span class="text-white/60 whitespace-nowrap">LIVE</span>
      <span>压阻: <b>{{ latestFrame.pr1.toFixed(3) }}</b>/<b>{{ latestFrame.pr2.toFixed(3) }}</b>/<b>{{ latestFrame.pr3.toFixed(3) }}</b> V</span>
      <span>压电: <b>{{ latestFrame.pe1.toFixed(3) }}</b>/<b>{{ latestFrame.pe2.toFixed(3) }}</b>/<b>{{ latestFrame.pe3.toFixed(3) }}</b> V</span>
      <span>角度: <b>{{ latestFrame.angleX }}</b>/<b>{{ latestFrame.angleY }}</b>/<b>{{ latestFrame.angleZ }}</b>°</span>
      <span>加速度: <b>{{ latestFrame.accelX }}</b>/<b>{{ latestFrame.accelY }}</b>/<b>{{ latestFrame.accelZ }}</b></span>
      <span class="text-white/40 whitespace-nowrap">共 {{ penFrameCount }} 帧</span>
    </div>

    <!-- ═══ 主内容区 ═══ -->
    <div class="flex-1 relative w-full h-full flex overflow-hidden">

      <!-- ════════════════════════════════════════
           Phase: READY — 任务前指导界面
           ════════════════════════════════════════ -->
      <template v-if="taskPhase === 'ready'">
        <!-- 左侧指导语 -->
        <div class="w-[360px] h-full bg-slate-50 border-r border-slate-200 p-8 overflow-y-auto shrink-0 z-20 flex flex-col">
          <div class="flex items-center gap-2 text-slate-400 mb-6">
            <LayoutTemplate class="w-4 h-4" />
            <span class="text-xs font-bold tracking-widest uppercase">任务指导</span>
          </div>

          <!-- 示意图 -->
          <div class="p-6 bg-white rounded-xl border border-slate-200 w-full flex justify-center items-center mb-6 shadow-sm min-h-[180px]">
            <svg v-if="currentTask?.guide === 'llee'" width="160" height="80" viewBox="0 0 200 100" class="stroke-slate-800 fill-none stroke-2">
              <path d="M20,80 Q40,0 50,40 Q60,80 70,80 Q80,0 90,40 Q100,80 110,80 Q120,40 130,60 Q140,80 150,80" />
              <line x1="10" y1="20" x2="190" y2="20" class="stroke-slate-300 stroke-1"/>
              <line x1="10" y1="50" x2="190" y2="50" class="stroke-slate-400 stroke-[1.5]" stroke-dasharray="4,4"/>
              <line x1="10" y1="80" x2="190" y2="80" class="stroke-slate-300 stroke-1" />
            </svg>
            <svg v-else-if="currentTask?.guide === 'house-copy'" width="160" height="160" viewBox="0 0 100 100" class="stroke-slate-800 fill-none stroke-2">
              <path d="M20,50 L50,20 L80,50 Z" /><path d="M50,20 L80,10 L100,30 L80,50" /><path d="M80,10 L50,20" />
              <rect x="20" y="50" width="60" height="40" /><path d="M80,50 L100,30 L100,70 L80,90 Z" />
              <rect x="42" y="70" width="16" height="20" /><rect x="30" y="58" width="10" height="10" /><rect x="60" y="58" width="10" height="10" />
            </svg>
            <PenTool v-else-if="currentTask?.type === 'pen-collect'" class="w-20 h-20 text-blue-500" />
            <div v-else class="text-slate-300 text-center">
              <PenTool class="w-16 h-16 mx-auto mb-2" />
              <span class="text-xs text-slate-400">书写 / 绘画区域示意</span>
            </div>
          </div>

          <!-- 任务描述 -->
          <h3 class="text-xl font-bold text-slate-800 mb-3">{{ currentTask?.name }}</h3>
          <p class="text-sm text-slate-600 leading-relaxed whitespace-pre-wrap mb-4">{{ currentTask?.desc }}</p>

          <div v-if="(currentTask?.trials ?? 0) > 1" class="text-xs text-blue-600 bg-blue-50 rounded-lg px-3 py-2 mb-4">
            本任务共需完成 <strong>{{ currentTask?.trials }}</strong> 次，每次完成后自动进入下一轮。
          </div>

          <!-- 笔状态提示 -->
          <div class="mt-auto">
            <div v-if="penState === 'connected'" class="text-xs text-green-600 bg-green-50 rounded-lg px-3 py-2 flex items-center gap-2">
              <span class="w-1.5 h-1.5 rounded-full bg-green-500"></span>
              智能笔已连接，数据将自动采集
            </div>
            <div v-else class="text-xs text-amber-600 bg-amber-50 rounded-lg px-3 py-2">
              智能笔未连接，本次仅记录平板坐标数据
            </div>
          </div>
        </div>

        <!-- 右侧：开始按钮 -->
        <div class="flex-1 h-full bg-white flex flex-col items-center justify-center gap-8">
          <div class="text-center">
            <p class="text-slate-400 text-lg mb-2">准备就绪后请点击</p>
            <button @click="startTask"
              class="px-12 py-5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xl rounded-2xl shadow-lg shadow-blue-500/30 flex items-center gap-3 transition-all active:scale-95">
              <Play class="w-6 h-6" />
              <span>开始任务</span>
            </button>
          </div>
          <p class="text-xs text-slate-300">任务开始后将自动记录数据</p>
        </div>
      </template>

      <!-- ════════════════════════════════════════
           Phase: STIMULUS — 情绪刺激
           ════════════════════════════════════════ -->
      <div v-if="taskPhase === 'stimulus'" class="absolute inset-0 bg-slate-900 z-40 flex flex-col items-center justify-center p-6">
        <div v-if="currentTask?.stimulusType === 'image'" class="text-center flex flex-col items-center w-full h-full justify-center">
          <img :src="stimulusImg" alt="情绪刺激图片" class="max-w-[90%] max-h-[60vh] object-contain rounded-xl shadow-[0_0_40px_rgba(0,0,0,0.5)] mb-8 border border-white/10" />
          <p class="text-white/90 text-2xl tracking-widest font-bold mb-6">请仔细观察并感受画面</p>
          <div class="w-24 h-24 rounded-full border-4 border-blue-500 flex items-center justify-center text-5xl font-bold text-white shadow-[0_0_30px_rgba(59,130,246,0.5)] bg-slate-900/50">
            {{ stimulusCountdown }}
          </div>
        </div>
        <div v-if="currentTask?.stimulusType === 'video'" class="text-center w-full max-w-4xl flex flex-col items-center">
          <h3 class="text-white/80 text-xl tracking-widest mb-6">请完整观看以下视频材料</h3>
          <video controls autoplay controlsList="nodownload" class="w-full aspect-video bg-black rounded-xl border border-slate-700 shadow-2xl mb-8" @ended="videoEnded = true">
            <source :src="stimulusVideo" type="video/mp4" />
          </video>
          <button @click="enterWritingPhase" :disabled="!videoEnded"
            :class="videoEnded ? 'bg-blue-600 hover:bg-blue-500 shadow-[0_0_20px_rgba(59,130,246,0.6)] cursor-pointer' : 'bg-slate-800 text-slate-500 cursor-not-allowed scale-95'"
            class="px-10 py-4 rounded-full font-bold text-lg tracking-widest transition-all duration-300 flex items-center gap-2">
            {{ videoEnded ? '观看结束，立即开始书写' : '请先完整观看视频' }}
            <ArrowRight v-if="videoEnded" class="w-5 h-5" />
          </button>
        </div>
      </div>

      <!-- ════════════════════════════════════════
           Phase: PEN-COLLECT — 笔专项采集
           ════════════════════════════════════════ -->
      <template v-if="taskPhase === 'pen-collect'">
        <!-- 左侧：指导 + 实时压阻值 -->
        <div class="w-[320px] h-full bg-slate-50 border-r border-slate-200 p-6 overflow-y-auto shrink-0 z-20">
          <div class="flex items-center gap-2 text-slate-400 mb-6">
            <Fingerprint v-if="currentTask?.guide === 'pen-press'" class="w-4 h-4" />
            <Timer v-else class="w-4 h-4" />
            <span class="text-xs font-bold tracking-widest uppercase">笔传感器测试</span>
          </div>

          <!-- 笔示意图 -->
          <div class="p-4 bg-white rounded-xl border border-slate-200 w-full flex justify-center min-h-[120px] items-center shadow-sm mb-6">
            <PenTool class="w-16 h-16 text-blue-500" />
          </div>

          <!-- 实时压阻数值 -->
          <div v-if="latestFrame" class="mb-6 p-3 bg-slate-900 rounded-xl text-green-400 font-mono text-xs">
            <div class="text-white/50 mb-2 text-[10px] uppercase tracking-wider">实时压阻传感器 (V)</div>
            <div class="grid grid-cols-3 gap-2 text-center">
              <div>
                <div class="text-[10px] text-white/40 mb-0.5">PR1</div>
                <div class="text-sm font-bold" :class="latestFrame.pr1 > 1.0 ? 'text-red-400' : ''">{{ latestFrame.pr1.toFixed(3) }}</div>
              </div>
              <div>
                <div class="text-[10px] text-white/40 mb-0.5">PR2</div>
                <div class="text-sm font-bold" :class="latestFrame.pr2 > 1.0 ? 'text-red-400' : ''">{{ latestFrame.pr2.toFixed(3) }}</div>
              </div>
              <div>
                <div class="text-[10px] text-white/40 mb-0.5">PR3</div>
                <div class="text-sm font-bold" :class="latestFrame.pr3 > 1.0 ? 'text-red-400' : ''">{{ latestFrame.pr3.toFixed(3) }}</div>
              </div>
            </div>
            <!-- 压阻强度条 -->
            <div class="mt-2 h-1.5 bg-slate-700 rounded-full overflow-hidden">
              <div class="h-full bg-gradient-to-r from-green-400 to-red-500 rounded-full transition-all duration-100"
                :style="{ width: Math.min((Math.max(latestFrame.pr1, latestFrame.pr2, latestFrame.pr3) / 3.3) * 100, 100) + '%' }"></div>
            </div>
          </div>

          <div class="w-full">
            <h3 class="text-lg font-bold text-slate-800 mb-2">{{ currentTask?.name }}</h3>
            <p class="text-sm text-slate-600 leading-relaxed whitespace-pre-wrap">{{ currentTask?.desc }}</p>
          </div>
        </div>

        <!-- 右侧：主交互区 -->
        <div class="flex-1 relative h-full flex flex-col items-center justify-center"
          :class="currentTask?.guide === 'pen-press' && penPressPhase === 'press' ? 'bg-red-950' : 'bg-slate-900'"
          :style="{ transition: 'background-color 0.4s ease' }">

          <!-- ── 震颤测试：静态倒计时 ── -->
          <template v-if="currentTask?.guide === 'pen-tremor'">
            <div class="w-40 h-40 rounded-full border-8 flex items-center justify-center mb-6"
              :class="penTaskCountdown <= 3 ? 'border-red-500 bg-red-500/10' : 'border-blue-500 bg-blue-500/10'">
              <span class="text-6xl font-bold text-white font-mono">{{ penTaskCountdown }}</span>
            </div>
            <p class="text-white/60 text-lg">请保持手臂悬空，笔尖朝下，尽量静止不动</p>
            <p class="text-white/30 text-sm mt-2">笔传感器数据采集中... 剩余 {{ penTaskCountdown }} 秒</p>
          </template>

          <!-- ── 指压测试：动态按压/放松引导 ── -->
          <template v-if="currentTask?.guide === 'pen-press'">
            <!-- 按压/放松 大圆圈 -->
            <div class="mb-8 transition-all duration-300"
              :class="penPressPhase === 'press' ? 'scale-110' : 'scale-100'">
              <div class="w-48 h-48 rounded-full border-[10px] flex items-center justify-center transition-all duration-300"
                :class="penPressPhase === 'press'
                  ? 'border-red-500 bg-red-500/20 shadow-[0_0_60px_rgba(239,68,68,0.5)]'
                  : 'border-emerald-500 bg-emerald-500/10 shadow-[0_0_30px_rgba(16,185,129,0.3)]'">
                <span class="text-4xl font-bold text-white tracking-widest select-none transition-all duration-200"
                  :class="penPressPhase === 'press' ? 'scale-110' : ''">
                  {{ penPressPhase === 'press' ? '用力按压 !' : '放松 ~~' }}
                </span>
              </div>
            </div>

            <!-- 倒计时 -->
            <div class="flex items-center gap-4 mb-4">
              <span class="text-white/40 text-sm">剩余</span>
              <span class="text-3xl font-bold text-white font-mono">{{ penTaskCountdown }}</span>
              <span class="text-white/40 text-sm">秒</span>
            </div>

            <!-- 压阻实时柱状图 -->
            <div v-if="latestFrame" class="flex items-end gap-6 h-24 mb-4">
              <div class="flex flex-col items-center gap-1">
                <div class="w-8 bg-gradient-to-t from-red-500 to-red-400 rounded-t transition-all duration-100"
                  :style="{ height: Math.min((latestFrame.pr1 / 3.3) * 96, 96) + 'px', minHeight: '4px' }"></div>
                <span class="text-[10px] text-white/40">PR1</span>
              </div>
              <div class="flex flex-col items-center gap-1">
                <div class="w-8 bg-gradient-to-t from-red-500 to-red-400 rounded-t transition-all duration-100"
                  :style="{ height: Math.min((latestFrame.pr2 / 3.3) * 96, 96) + 'px', minHeight: '4px' }"></div>
                <span class="text-[10px] text-white/40">PR2</span>
              </div>
              <div class="flex flex-col items-center gap-1">
                <div class="w-8 bg-gradient-to-t from-red-500 to-red-400 rounded-t transition-all duration-100"
                  :style="{ height: Math.min((latestFrame.pr3 / 3.3) * 96, 96) + 'px', minHeight: '4px' }"></div>
                <span class="text-[10px] text-white/40">PR3</span>
              </div>
            </div>
            <p v-if="latestFrame" class="text-white/30 font-mono text-xs">
              PR1: {{ latestFrame.pr1.toFixed(3) }}V &nbsp; PR2: {{ latestFrame.pr2.toFixed(3) }}V &nbsp; PR3: {{ latestFrame.pr3.toFixed(3) }}V
            </p>
          </template>
        </div>
      </template>

      <!-- ════════════════════════════════════════
           Phase: WRITING — 书写 / 绘画
           ════════════════════════════════════════ -->
      <template v-if="taskPhase === 'writing'">
        <div class="w-[320px] h-full bg-slate-50 border-r border-slate-200 p-6 overflow-y-auto shrink-0 z-20 shadow-[2px_0_15px_rgba(0,0,0,0.03)]">
          <div class="flex items-center gap-2 text-slate-400 mb-6">
            <LayoutTemplate class="w-4 h-4" />
            <span class="text-xs font-bold tracking-widest uppercase">指导语</span>
          </div>
          <div class="flex flex-col items-center gap-6">
            <div class="p-4 bg-white rounded-xl border border-slate-200 w-full flex justify-center min-h-[160px] items-center shadow-sm">
              <svg v-if="currentTask?.guide === 'llee'" width="120" height="60" viewBox="0 0 200 100" class="stroke-slate-800 fill-none stroke-2">
                <path d="M20,80 Q40,0 50,40 Q60,80 70,80 Q80,0 90,40 Q100,80 110,80 Q120,40 130,60 Q140,80 150,80" />
                <line x1="10" y1="20" x2="190" y2="20" class="stroke-slate-300 stroke-1"/>
                <line x1="10" y1="50" x2="190" y2="50" class="stroke-slate-400 stroke-[1.5]" stroke-dasharray="4,4"/>
                <line x1="10" y1="80" x2="190" y2="80" class="stroke-slate-300 stroke-1" />
              </svg>
              <svg v-else-if="currentTask?.guide === 'house-copy'" width="140" height="140" viewBox="0 0 100 100" class="stroke-slate-800 fill-none stroke-2">
                <path d="M20,50 L50,20 L80,50 Z" /><path d="M50,20 L80,10 L100,30 L80,50" /><path d="M80,10 L50,20" />
                <rect x="20" y="50" width="60" height="40" /><path d="M80,50 L100,30 L100,70 L80,90 Z" />
                <rect x="42" y="70" width="16" height="20" /><rect x="30" y="58" width="10" height="10" /><rect x="60" y="58" width="10" height="10" />
              </svg>
              <div v-else class="text-slate-300"><PenTool class="w-16 h-16" /></div>
            </div>
            <div class="w-full">
              <h3 class="text-lg font-bold text-slate-800 mb-2">{{ currentTask?.name }}</h3>
              <p class="text-sm text-slate-600 leading-relaxed whitespace-pre-wrap">{{ currentTask?.desc }}</p>
            </div>
          </div>
        </div>
        <div class="flex-1 relative h-full bg-white">
          <canvas ref="canvasRef" class="block cursor-crosshair touch-none w-full h-full"
            @pointerdown="startDraw" @pointermove="handleDraw"></canvas>
        </div>
      </template>
    </div>
  </div>
</template>
