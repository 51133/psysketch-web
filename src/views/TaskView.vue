<script setup lang="ts">
import { ref, onMounted, computed, watch, nextTick, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useDataStore } from '../stores/dataStore';
import { CheckCircle2, RotateCcw, PenTool, LayoutTemplate, ArrowRight, Bluetooth, BluetoothSearching, BluetoothConnected, WifiOff, Timer, Fingerprint, Play, FastForward, Activity } from 'lucide-vue-next';
import { penBle, type PenSensorFrame, type PenConnectionState } from '../services/penBleService';

import stimulusVideo from '../assets/mdd-sad-video.mp4';

const router = useRouter();
const store = useDataStore();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const cursorCanvasRef = ref<HTMLCanvasElement | null>(null);
const points = ref<any[]>([]);
let ctx: CanvasRenderingContext2D | null = null;
let cursorCtx: CanvasRenderingContext2D | null = null;

const taskPhase = ref<'ready' | 'stimulus' | 'writing' | 'pen-collect'>('ready');
const currentTrial = ref(1);
const currentTaskStartTime = ref(0); 

// ===== 智能笔 BLE =====
const penState = ref<PenConnectionState>(penBle.state);
const penFrames = ref<PenSensorFrame[]>([]);
const penFrameCount = ref(0);
const penDeviceName = ref('');
const latestFrame = ref<PenSensorFrame | null>(null);
const penCollectionActive = ref(false);

const videoEnded = ref(false);
const penTaskCountdown = ref(0);
let penTaskTimer: any = null;
const penPressPhase = ref<'press' | 'relax'>('press');
let penPressCycleTimer: any = null;

// 动态螺旋线动画
let animFrameId = 0;
let isWritingPhase = false;
let mouseX = -100;
let mouseY = -100;
let dynamicTaskStartTime = 0;

// 【任务更新】：修改了自由螺旋线的描述，加入了边界停止提示
const tasks = [
  { id: 'P0A', name: '传感器: 震颤测试', desc: '请用惯用手握住智能笔，手臂悬空，保持笔尖朝下，尽量保持静止不动。测试时长 10 秒。', type: 'pen-collect', guide: 'pen-tremor', trials: 1, duration: 10 },
  { id: 'P0B', name: '传感器: 指压测试', desc: '请用惯用手正常握住智能笔。听到"用力"时使劲握紧笔杆，听到"放松"时完全松开。', type: 'pen-collect', guide: 'pen-press', trials: 1, duration: 12 },
  { id: 'P0C', name: '传感器: 握力维持 (持续疲劳测试)', desc: '请用大约70%的最大力量紧握笔杆传感器处，并将屏幕上的“能量条”维持在目标区间内，坚持 15 秒。', type: 'pen-collect', guide: 'pen-sustained', trials: 1, duration: 15 },
  
  { id: 'T1A', name: '任务 1A: llee范式', desc: '请在"四线三格"内连续书写小草书 "llee"。', type: 'writing', guide: 'llee', trials: 1 },
  { id: 'T1B', name: '任务 1B: 连续签名', desc: '请在右侧的四个田字格内书写您的真实姓名。', type: 'writing', guide: 'signature', trials: 3 },
  
  { id: 'T2A', name: '任务 2A: 临摹螺旋线', desc: '请从中心开始，沿着浅灰色的轨迹，由内向外临摹螺旋线。', type: 'drawing', guide: 'spiral-trace', trials: 1 },
  { id: 'T2B', name: '任务 2B: 自由绘制螺旋线', desc: '请从正中心的红点起笔，由内向外自由画出一个不断扩大的螺旋线，直到触及最外围的虚线边界为止。', type: 'drawing', guide: 'free-spiral', trials: 1 },
  { id: 'T2C', name: '任务 2C: 动态螺旋线追踪', desc: '落笔后，画面中心会出现一个【蓝色的移动靶点】。请将笔尖尽量保持在移动的靶点内，跟随它由内向外移动。', type: 'drawing', guide: 'spiral-dynamic', trials: 1 },
  { id: 'T2D', name: '任务 2D: 交叉五边形', desc: '请模仿左侧的交叉五边形，在右侧空白处尽可能准确地画出该图形，注意交叉重叠的部分。', type: 'drawing', guide: 'pentagon-copy', trials: 1 },
  { id: 'T2E', name: '任务 2E: 顺时针连续画圆', desc: '请在右侧圆环内，【顺时针】方向尽可能快速平滑地连续画 5 圈。尽量不要碰到内外边界。', type: 'drawing', guide: 'bounded-circle-cw', trials: 1 },
  { id: 'T2F', name: '任务 2F: 逆时针连续画圆', desc: '请在右侧圆环内，【逆时针】方向尽可能快速平滑地连续画 5 圈。尽量不要碰到内外边界。', type: 'drawing', guide: 'bounded-circle-ccw', trials: 1 },
  { id: 'T2G', name: '任务 2G: 画钟测验', desc: '请在右侧预先画好的圆圈表盘内，标出所有1-12的数字，并将指针画到11点10分。', type: 'drawing', guide: 'clock-draw', trials: 1 },
  { id: 'T2H', name: '任务 2H: 连线测验 (TMT-A)', desc: '请用笔依次将右侧画板上的数字圈按 1、2、3... 到 10 的顺序连起来。请尽可能快速准确。', type: 'drawing', guide: 'tmt-a', trials: 1 },
  { id: 'T2I', name: '任务 2I: 仿画房子', desc: '请模仿左侧的房子，在"作画区域"框内画一个大小相似的立体房子。', type: 'drawing', guide: 'house-copy', trials: 1 },
  
  { id: 'T3A', name: '任务 3A: 短文抄写', desc: '请将下方句子抄写在右侧的田字格中：\n\n"今天天气非常晴朗，微风拂过湖面。"', type: 'writing', guide: 'chinese-copy', trials: 1 },
  { id: 'T4A', name: '任务 4A: 视频激发书写', desc: '请观看视频。结束后，在格子内抄写：\n\n"今天天气非常晴朗，微风拂过湖面。"', type: 'writing', guide: 'video-copy', hasStimulus: true, stimulusType: 'video', trials: 1 },
];

const currentTaskIndex = ref(0);
const currentTask = computed(() => tasks[currentTaskIndex.value]);
const progress = computed(() => Math.round(((currentTaskIndex.value) / tasks.length) * 100));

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

function snapshotPenData(taskId: string) {
  if (penFrames.value.length > 0) store.savePenData(taskId, [...penFrames.value], currentTaskStartTime.value);
  penFrames.value = []; penFrameCount.value = 0;
}

const initTask = async () => {
  points.value = [];
  clearInterval(penTaskTimer); clearInterval(penPressCycleTimer);
  if (penCollectionActive.value || penState.value === 'connected') await stopPenCollection();
  taskPhase.value = 'ready';
};

const startTask = async () => {
  const task = currentTask.value!;
  if (task.type === 'pen-collect') {
    taskPhase.value = 'pen-collect'; 
    currentTaskStartTime.value = performance.now(); 
    await startPenCollection(); startPenTaskTimer();
  } else if (task.hasStimulus) {
    taskPhase.value = 'stimulus';
    if (task.stimulusType === 'video') videoEnded.value = false;
  } else enterWritingPhase();
};

const enterWritingPhase = async () => {
  taskPhase.value = 'writing';
  isWritingPhase = true;
  currentTaskStartTime.value = performance.now(); 
  dynamicTaskStartTime = performance.now();
  if (penState.value === 'connected' && !penCollectionActive.value) await startPenCollection();
  nextTick(() => {
    initCanvas();
    startRenderLoop();
  });
};

const nextTask = async () => {
  if (taskPhase.value === 'writing' && points.value.length < 5) return alert('请至少记录一些书写轨迹再继续');
  if (currentTask.value && taskPhase.value === 'writing') {
    const taskId = currentTask.value!.trials > 1 ? `${currentTask.value!.id}_Trial${currentTrial.value}` : currentTask.value!.id;
    store.saveDrawing(taskId, points.value, currentTaskStartTime.value); 
    snapshotPenData(taskId);
  }
  points.value = [];
  if (currentTrial.value < currentTask.value!.trials) { 
    currentTrial.value++; clearCanvas(); 
    currentTaskStartTime.value = performance.now(); 
    dynamicTaskStartTime = performance.now();
  } 
  else { await stopPenCollection(); moveToNextTask(); }
};

const finishPenTask = async () => {
  snapshotPenData(currentTask.value!.id); await stopPenCollection(); moveToNextTask();
};

const moveToNextTask = () => {
  isWritingPhase = false;
  cancelAnimationFrame(animFrameId);
  if (currentTaskIndex.value < tasks.length - 1) currentTaskIndex.value++;
  else { store.exportAllData(); alert('全部任务完成，数据已记录！'); router.push('/'); }
};

const forceSkip = async () => {
  if (taskPhase.value === 'stimulus' && currentTask.value?.stimulusType === 'video') {
    videoEnded.value = true;
  } else if (taskPhase.value === 'pen-collect') {
    clearInterval(penTaskTimer); clearInterval(penPressCycleTimer); await finishPenTask(); 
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

onMounted(() => { initTask(); window.addEventListener('resize', initCanvas); });
onUnmounted(async () => {
  isWritingPhase = false;
  cancelAnimationFrame(animFrameId);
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
  if (!ctx || !canvasRef.value) return;
  const w = canvasRef.value.width, h = canvasRef.value.height;
  ctx.clearRect(0, 0, w, h); ctx.save();
  const guide = currentTask.value?.guide;
  
  if (guide === 'llee') {
    const startY = h / 2 - 40;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath(); ctx.moveTo(50, startY + i * 30); ctx.lineTo(w - 50, startY + i * 30);
      ctx.strokeStyle = (i === 1 || i === 2) ? '#94a3b8' : '#cbd5e1';
      ctx.setLineDash(i === 3 ? [] : [4, 4]); ctx.lineWidth = 1.5; ctx.stroke();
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
    ctx.font = 'bold 20px sans-serif'; ctx.fillStyle = '#64748b'; ctx.textAlign = 'center'; ctx.setLineDash([]);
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
    
  // 【重构】：自由螺旋线的软边界（最大限制圈）
  } else if (guide === 'free-spiral') {
    const centerX = w/2, centerY = h/2;
    const maxRadius = Math.min(w, h) * 0.4; // 设定一个占屏幕80%大小的虚线边界
    
    // 绘制外围的“软边界”
    ctx.beginPath(); ctx.arc(centerX, centerY, maxRadius, 0, Math.PI * 2);
    ctx.strokeStyle = '#cbd5e1'; ctx.setLineDash([8, 8]); ctx.lineWidth = 2; ctx.stroke();
    ctx.setLineDash([]);
    
    // 中心红点
    ctx.beginPath(); ctx.arc(centerX, centerY, 5, 0, Math.PI * 2); ctx.fillStyle = '#ef4444'; ctx.fill();
    ctx.font = '16px sans-serif'; ctx.fillStyle = '#94a3b8'; ctx.textAlign = 'center';
    ctx.fillText('请从红点起笔向外画，直到触及虚线边界时停止', centerX, centerY + maxRadius + 30);
    
  } else if (guide === 'spiral-dynamic') {
    ctx.beginPath();
    const centerX = w/2, centerY = h/2, gap = 60, turns = 3.5;
    const b = gap / (2 * Math.PI), maxAngle = turns * 2 * Math.PI;
    for (let i = 0; i <= 800; i++) {
      const angle = (i / 800) * maxAngle, r = b * angle;
      const x = centerX + r * Math.cos(angle), y = centerY + r * Math.sin(angle);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#e2e8f0'; ctx.lineCap = 'round'; ctx.lineWidth = 2; ctx.setLineDash([6, 6]); ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '16px sans-serif'; ctx.fillStyle = '#94a3b8'; ctx.textAlign = 'center';
    ctx.fillText('准备好后请直接下笔，靶点将自动开始移动', centerX, h - 40);
  } else if (guide === 'bounded-circle-cw' || guide === 'bounded-circle-ccw') {
    const centerX = w/2, centerY = h/2, outerR = Math.min(w, h) * 0.35, innerR = Math.min(w, h) * 0.2;
    ctx.beginPath(); ctx.arc(centerX, centerY, outerR, 0, Math.PI * 2); ctx.strokeStyle = '#cbd5e1'; ctx.setLineDash([]); ctx.lineWidth = 3; ctx.stroke();
    ctx.beginPath(); ctx.arc(centerX, centerY, innerR, 0, Math.PI * 2); ctx.stroke();
    const dirText = guide === 'bounded-circle-cw' ? '【 顺时针 】' : '【 逆时针 】';
    ctx.font = 'bold 22px sans-serif'; ctx.fillStyle = '#64748b'; ctx.textAlign = 'center';
    ctx.fillText(`请在此通道内 ${dirText} 连续画 5 圈`, centerX, centerY);
  } else if (guide === 'clock-draw') {
    const centerX = w/2, centerY = h/2;
    const radius = Math.min(w, h) * 0.35; 
    ctx.beginPath(); ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
    ctx.strokeStyle = '#64748b'; ctx.setLineDash([]); ctx.lineWidth = 3; ctx.stroke();
    ctx.font = '18px sans-serif'; ctx.fillStyle = '#94a3b8'; ctx.textAlign = 'center';
    ctx.fillText('请在此圆圈内标出所有1-12的数字，并画出11:10的指针', centerX, centerY - radius - 30);
  } else if (guide === 'tmt-a') {
    const centerX = w/2, centerY = h/2; const scale = Math.min(w, h) * 0.35; 
    const dists = [
      {x: -0.1, y: -0.8}, {x: 0.6, y: -0.5}, {x: 0.8, y: 0.3}, {x: 0.3, y: 0.7}, {x: -0.4, y: 0.8},
      {x: -0.8, y: 0.2}, {x: -0.6, y: -0.6}, {x: -0.2, y: -0.2}, {x: 0.4, y: -0.1}, {x: -0.1, y: 0.4}
    ];
    ctx.font = 'bold 20px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    dists.forEach((pos, idx) => {
      const px = centerX + pos.x * scale, py = centerY + pos.y * scale;
      ctx.beginPath(); ctx.arc(px, py, 20, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
      ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 2; ctx.setLineDash([]); ctx.stroke();
      ctx.fillStyle = '#475569'; ctx.fillText((idx + 1).toString(), px, py);
    });
  } else if (['house-copy', 'pentagon-copy'].includes(guide || '')) {
    // 【五边形/房子的作画区域限制框】
    const s = Math.min(w * 0.4, h * 0.5), sx = w/2 - s/2, sy = h/2 - s/2;
    ctx.beginPath(); ctx.rect(sx, sy, s, s); ctx.strokeStyle = '#94a3b8'; ctx.setLineDash([5, 5]); ctx.lineWidth = 2; ctx.stroke();
    ctx.font = '16px sans-serif'; ctx.fillStyle = '#94a3b8'; ctx.textAlign = 'center'; ctx.fillText('请在此区域内作画', sx + s/2, sy + s - 20);
  } else if (guide && ['chinese-copy', 'video-copy'].includes(guide)) {
    const gridSize = 70, margin = 50;
    const cols = Math.floor((w - margin * 2) / gridSize), rows = Math.floor((h - margin * 2) / gridSize);
    const startX = (w - cols * gridSize) / 2, startY = (h - rows * gridSize) / 2; ctx.strokeStyle = '#cbd5e1';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = startX + c * gridSize, y = startY + r * gridSize;
        ctx.setLineDash([]); ctx.lineWidth = 1; ctx.strokeRect(x, y, gridSize, gridSize);
        ctx.beginPath(); ctx.setLineDash([4, 4]); ctx.moveTo(x + gridSize/2, y); ctx.lineTo(x + gridSize/2, y + gridSize); ctx.moveTo(x, y + gridSize/2); ctx.lineTo(x + gridSize, y + gridSize/2); ctx.stroke();
      }
    }
  }
  ctx.restore(); ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 2.5; ctx.setLineDash([]);
};

const startRenderLoop = () => {
  if (!isWritingPhase) return;
  const canvas = cursorCanvasRef.value;
  if (canvas && cursorCtx) {
    cursorCtx.clearRect(0, 0, canvas.width, canvas.height);

    if (currentTask.value?.guide === 'spiral-dynamic') {
      let elapsed = performance.now() - dynamicTaskStartTime;
      if (elapsed < 2000) { elapsed = 0; } else { elapsed -= 2000; }
      
      const duration = 15000;
      const progress = Math.min(elapsed / duration, 1);
      
      const turns = 3.5, gap = 60, b = gap / (2 * Math.PI);
      const maxAngle = turns * 2 * Math.PI;
      const currentAngle = progress * maxAngle;
      
      const r = b * currentAngle;
      const tx = canvas.width/2 + r * Math.cos(currentAngle);
      const ty = canvas.height/2 + r * Math.sin(currentAngle);

      cursorCtx.beginPath(); cursorCtx.arc(tx, ty, 14, 0, Math.PI * 2);
      cursorCtx.fillStyle = 'rgba(59, 130, 246, 0.2)'; cursorCtx.fill();
      cursorCtx.lineWidth = 2; cursorCtx.strokeStyle = 'rgba(59, 130, 246, 0.8)'; cursorCtx.stroke();
      cursorCtx.beginPath(); cursorCtx.arc(tx, ty, 3, 0, Math.PI * 2);
      cursorCtx.fillStyle = 'rgba(59, 130, 246, 1)'; cursorCtx.fill();
    }

    if (mouseX >= 0 && mouseY >= 0) {
      cursorCtx.beginPath(); cursorCtx.arc(mouseX, mouseY, 2.5, 0, Math.PI * 2);
      cursorCtx.fillStyle = 'rgba(220, 38, 38, 0.8)'; cursorCtx.fill();
    }
  }
  animFrameId = requestAnimationFrame(startRenderLoop);
};

const handleDraw = (e: PointerEvent) => {
  if (taskPhase.value !== 'writing') return;
  const canvasEl = canvasRef.value!; const rectEl = canvasEl.getBoundingClientRect();
  mouseX = e.clientX - rectEl.left; mouseY = e.clientY - rectEl.top;

  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  events.forEach(rawEvent => {
    const isDown = rawEvent.buttons === 1; let p = 0;
    if (rawEvent.pointerType === 'touch') p = 0.5;
    else if (rawEvent.pointerType === 'mouse') p = isDown ? 0.5 : 0;
    else if (rawEvent.pointerType === 'pen') p = (!isDown && rawEvent.pressure < 0.05) ? 0 : rawEvent.pressure;
    const cx = rawEvent.clientX - rectEl.left; const cy = rawEvent.clientY - rectEl.top;
    points.value.push({ x: cx, y: cy, p, t: rawEvent.timeStamp, tilt: rawEvent.tiltX || 0, status: p > 0 ? 'Touch' : 'Hover', device: rawEvent.pointerType });
    if (ctx && p > 0) { ctx.lineTo(cx, cy); ctx.stroke(); ctx.beginPath(); ctx.moveTo(cx, cy); }
    else if (ctx) { ctx.moveTo(cx, cy); }
  });
};

const startDraw = (e: PointerEvent) => {
  if (taskPhase.value !== 'writing') return;
  const rectEl = canvasRef.value!.getBoundingClientRect();
  mouseX = e.clientX - rectEl.left; mouseY = e.clientY - rectEl.top;
  ctx?.beginPath(); ctx?.moveTo(mouseX, mouseY);
};

const clearCursor = () => { mouseX = -100; mouseY = -100; };

const clearCanvas = () => {
  if (!canvasRef.value || !ctx) return;
  points.value = []; penFrames.value = []; penFrameCount.value = 0; drawTemplateBase();
};
</script>

<template>
  <div class="relative h-full w-full bg-white overflow-hidden flex flex-col">
    <button v-if="taskPhase === 'stimulus' || taskPhase === 'pen-collect'" @click="forceSkip" class="absolute top-6 right-6 z-[100] px-4 py-2.5 bg-black/40 hover:bg-black/70 text-white font-bold text-sm rounded-full backdrop-blur border border-white/20 transition-all duration-200 flex items-center gap-2 cursor-pointer shadow-2xl hover:scale-105 active:scale-95"><FastForward class="w-4 h-4" /> 快速跳过测试</button>
    <div class="w-full px-6 py-4 flex items-center justify-between z-30 bg-white/90 backdrop-blur border-b border-slate-200 shadow-sm shrink-0">
      <div class="flex items-center gap-4">
        <div class="relative flex items-center justify-center"><svg class="w-10 h-10 transform -rotate-90"><circle cx="20" cy="20" r="16" stroke="currentColor" stroke-width="4" fill="transparent" class="text-slate-200" /><circle cx="20" cy="20" r="16" stroke="currentColor" stroke-width="4" fill="transparent" :stroke-dasharray="100" :stroke-dashoffset="100 - progress" class="text-blue-600 transition-all duration-500" /></svg><span class="absolute text-[10px] font-bold text-blue-700">{{ progress }}%</span></div>
        <div><h2 class="text-sm font-bold text-slate-700">{{ currentTask?.name }}</h2><p class="text-xs text-slate-400">受试者: {{ store.subjectId }}</p></div>
      </div>
      <div class="flex items-center gap-3">
        <div v-if="penState === 'connected' && penCollectionActive" class="flex items-center gap-1.5 text-xs font-mono px-2 py-1 rounded-full text-green-600 bg-green-50"><span class="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse"></span>{{ penFrameCount }} 帧</div>
        <button v-if="penState === 'idle' || penState === 'disconnected'" @click="connectPen" class="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 text-slate-600 rounded-full hover:bg-slate-50 text-xs transition-colors"><Bluetooth class="w-3.5 h-3.5" /><span>连接智能笔</span></button>
        <button v-else-if="penState === 'scanning' || penState === 'connecting'" disabled class="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 border border-blue-200 text-blue-600 rounded-full text-xs"><BluetoothSearching class="w-3.5 h-3.5 animate-pulse" /><span>{{ penState === 'scanning' ? '扫描中...' : '连接中...' }}</span></button>
        <button v-else @click="disconnectPen" class="flex items-center gap-1.5 px-3 py-1.5 bg-green-50 border border-green-300 text-green-700 rounded-full hover:bg-green-100 text-xs transition-colors"><BluetoothConnected class="w-3.5 h-3.5" /><span>{{ penDeviceName || '已连接' }}</span><WifiOff class="w-3 h-3 ml-0.5 opacity-60" /></button>
      </div>
      <div class="flex gap-3">
        <template v-if="taskPhase === 'writing'">
          <button @click="clearCanvas" class="flex items-center gap-2 px-5 py-2 bg-white border border-slate-200 text-slate-600 rounded-full hover:bg-slate-50 text-sm transition-colors"><RotateCcw class="w-4 h-4" /><span>重写</span></button>
          <button @click="nextTask" class="flex items-center gap-2 px-6 py-2 bg-blue-600 text-white rounded-full font-bold hover:bg-blue-700 text-sm transition-colors shadow-md"><span>{{ currentTaskIndex === tasks.length - 1 && currentTrial === currentTask!.trials ? '完成采集' : (currentTrial < currentTask!.trials ? `第 ${currentTrial+1} 次` : '下一项') }}</span><ArrowRight v-if="currentTaskIndex < tasks.length - 1 || currentTrial < currentTask!.trials" class="w-4 h-4" /><CheckCircle2 v-else class="w-4 h-4" /></button>
        </template>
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
            <svg v-if="currentTask?.guide === 'llee'" width="160" height="80" viewBox="0 0 200 100" class="stroke-slate-800 fill-none stroke-2"><path d="M20,80 Q40,0 50,40 Q60,80 70,80 Q80,0 90,40 Q100,80 110,80 Q120,40 130,60 Q140,80 150,80" /><line x1="10" y1="20" x2="190" y2="20" class="stroke-slate-300 stroke-1"/><line x1="10" y1="50" x2="190" y2="50" class="stroke-slate-400 stroke-[1.5]" stroke-dasharray="4,4"/><line x1="10" y1="80" x2="190" y2="80" class="stroke-slate-300 stroke-1" /></svg>
            
            <svg v-else-if="currentTask?.guide === 'pentagon-copy'" width="120" height="80" viewBox="0 0 160 120" class="stroke-slate-800 fill-none stroke-2">
              <polygon points="90,60 69,88 36,78 36,42 69,32" />
              <polygon points="65,60 86,32 119,42 119,78 86,88" />
            </svg>
            
            <svg v-else-if="currentTask?.guide === 'free-spiral'" width="100" height="100" viewBox="0 0 100 100" class="stroke-blue-500 fill-none stroke-2">
              <circle cx="50" cy="50" r="45" class="stroke-slate-300 stroke-1" stroke-dasharray="4,4" />
              <path d="M50,50 m0,-5 a5,5 0 1,1 0,10 a10,10 0 1,1 0,-20 a15,15 0 1,1 0,30 a20,20 0 1,1 0,-40" stroke-dasharray="4,4"/>
              <circle cx="50" cy="50" r="4" fill="#ef4444" class="stroke-none"/>
            </svg>

            <svg v-else-if="currentTask?.guide === 'bounded-circle-cw'" width="100" height="100" viewBox="0 0 100 100" class="stroke-slate-800 fill-none"><circle cx="50" cy="50" r="45" class="stroke-slate-300 stroke-2" /><circle cx="50" cy="50" r="25" class="stroke-slate-300 stroke-2" /><path d="M 50 15 A 35 35 0 0 1 85 50" class="stroke-blue-500 stroke-[1.5]" stroke-dasharray="4,4" /><polygon points="80,40 85,50 90,40" fill="#3b82f6" class="stroke-none" /></svg>
            <svg v-else-if="currentTask?.guide === 'bounded-circle-ccw'" width="100" height="100" viewBox="0 0 100 100" class="stroke-slate-800 fill-none"><circle cx="50" cy="50" r="45" class="stroke-slate-300 stroke-2" /><circle cx="50" cy="50" r="25" class="stroke-slate-300 stroke-2" /><path d="M 50 15 A 35 35 0 0 0 15 50" class="stroke-blue-500 stroke-[1.5]" stroke-dasharray="4,4" /><polygon points="10,40 15,50 20,40" fill="#3b82f6" class="stroke-none" /></svg>
            <svg v-else-if="currentTask?.guide === 'clock-draw'" width="80" height="80" viewBox="0 0 100 100" class="stroke-slate-800 fill-none stroke-[1.5]"><circle cx="50" cy="50" r="40" class="stroke-slate-600" stroke-width="2" /><circle cx="50" cy="50" r="3" class="fill-slate-800" /><line x1="50" y1="50" x2="35" y2="25" class="stroke-slate-800 stroke-2" /><line x1="50" y1="50" x2="70" y2="40" class="stroke-slate-800 stroke-2" /><text x="50" y="22" font-size="10" class="fill-slate-600 stroke-none" text-anchor="middle">12</text><text x="80" y="54" font-size="10" class="fill-slate-600 stroke-none" text-anchor="middle">3</text></svg>
            <svg v-else-if="currentTask?.guide === 'house-copy'" width="140" height="140" viewBox="0 0 100 100" class="stroke-slate-800 fill-none stroke-2"><path d="M20,50 L50,20 L80,50 Z" /><path d="M50,20 L80,10 L100,30 L80,50" /><path d="M80,10 L50,20" /><rect x="20" y="50" width="60" height="40" /><path d="M80,50 L100,30 L100,70 L80,90 Z" /><rect x="42" y="70" width="16" height="20" /><rect x="30" y="58" width="10" height="10" /><rect x="60" y="58" width="10" height="10" /></svg>
            <svg v-else-if="currentTask?.guide === 'spiral-dynamic'" width="100" height="100" viewBox="0 0 100 100" class="stroke-slate-400 fill-none stroke-1"><path d="M50,50 m0,-5 a5,5 0 1,1 0,10 a10,10 0 1,1 0,-20 a15,15 0 1,1 0,30 a20,20 0 1,1 0,-40" stroke-dasharray="2,2"/><circle cx="30" cy="50" r="8" class="stroke-blue-500 stroke-2"/><circle cx="30" cy="50" r="2" class="stroke-none fill-blue-500"/></svg>
            <svg v-else-if="currentTask?.guide === 'tmt-a'" width="100" height="100" viewBox="0 0 100 100" class="stroke-slate-800 fill-none stroke-2"><circle cx="30" cy="30" r="12"/><text x="30" y="35" font-size="12" class="fill-slate-800 stroke-none" text-anchor="middle">1</text><circle cx="70" cy="50" r="12"/><text x="70" y="55" font-size="12" class="fill-slate-800 stroke-none" text-anchor="middle">2</text><circle cx="40" cy="80" r="12"/><text x="40" y="85" font-size="12" class="fill-slate-800 stroke-none" text-anchor="middle">3</text><path d="M 40,36 L 62,45" class="stroke-blue-500 stroke-[1.5]" stroke-dasharray="4,4" /><path d="M 64,60 L 48,74" class="stroke-blue-500 stroke-[1.5]" stroke-dasharray="4,4" /></svg>
            <Activity v-else-if="currentTask?.guide === 'pen-sustained'" class="w-16 h-16 text-emerald-500" />
            <PenTool v-else-if="currentTask?.type === 'pen-collect'" class="w-20 h-20 text-blue-500" />
            <div v-else class="text-slate-300 text-center"><PenTool class="w-16 h-16 mx-auto mb-2" /><span class="text-xs text-slate-400">书写 / 绘画区域示意</span></div>
          </div>
          <h3 class="text-xl font-bold text-slate-800 mb-3">{{ currentTask?.name }}</h3>
          <p class="text-sm text-slate-600 leading-relaxed whitespace-pre-wrap mb-4">{{ currentTask?.desc }}</p>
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
      <div v-if="taskPhase === 'stimulus'" class="absolute inset-0 bg-slate-900 z-40 flex flex-col items-center justify-center p-6">
        <div v-if="currentTask?.stimulusType === 'video'" class="text-center w-full max-w-4xl flex flex-col items-center">
          <h3 class="text-white/80 text-xl tracking-widest mb-6">请完整观看以下视频材料</h3>
          <video controls autoplay controlsList="nodownload" class="w-full aspect-video bg-black rounded-xl border border-slate-700 shadow-2xl mb-8" @ended="videoEnded = true"><source :src="stimulusVideo" type="video/mp4" /></video>
          <button @click="enterWritingPhase" :disabled="!videoEnded" :class="videoEnded ? 'bg-blue-600 hover:bg-blue-500 shadow-[0_0_20px_rgba(59,130,246,0.6)] cursor-pointer' : 'bg-slate-800 text-slate-500 cursor-not-allowed scale-95'" class="px-10 py-4 rounded-full font-bold text-lg tracking-widest transition-all duration-300 flex items-center gap-2">{{ videoEnded ? '观看结束，立即开始书写' : '请先完整观看视频' }}<ArrowRight v-if="videoEnded" class="w-5 h-5" /></button>
        </div>
      </div>
      <template v-if="taskPhase === 'pen-collect'">
        <div class="w-[320px] h-full bg-slate-50 border-r border-slate-200 p-6 overflow-y-auto shrink-0 z-20">
          <div class="flex items-center gap-2 text-slate-400 mb-6"><Fingerprint v-if="currentTask?.guide === 'pen-press'" class="w-4 h-4" /><Activity v-else-if="currentTask?.guide === 'pen-sustained'" class="w-4 h-4"/><Timer v-else class="w-4 h-4" /><span class="text-xs font-bold tracking-widest uppercase">笔传感器测试</span></div>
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
            <p class="text-white/60 text-lg">请保持手臂悬空，笔尖朝下，尽量静止不动</p><p class="text-white/30 text-sm mt-2">笔传感器数据采集中... 剩余 {{ penTaskCountdown }} 秒</p>
          </template>
          <template v-else-if="currentTask?.guide === 'pen-sustained'">
             <div class="w-80 h-16 bg-slate-900 rounded-full border-4 border-slate-700 overflow-hidden relative mb-8 shadow-inner shadow-black/50">
                <div class="h-full bg-gradient-to-r from-emerald-400 to-emerald-600 transition-all duration-100" :style="{ width: Math.min((Math.max(latestFrame?.pr1||0, latestFrame?.pr2||0, latestFrame?.pr3||0) / 3.3) * 100, 100) + '%' }"></div>
                <div class="absolute top-0 bottom-0 left-[55%] right-[20%] border-x-4 border-white/60 bg-white/10 pointer-events-none"></div>
             </div>
             <p class="text-white text-2xl font-bold tracking-widest mb-4">请将能量条保持在白色目标区间内</p>
             <div class="flex items-center gap-4"><span class="text-white/40 text-sm">持续疲劳测试 剩余</span><span class="text-4xl font-bold text-white font-mono">{{ penTaskCountdown }}</span><span class="text-white/40 text-sm">秒</span></div>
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
              <svg v-if="currentTask?.guide === 'llee'" width="120" height="60" viewBox="0 0 200 100" class="stroke-slate-800 fill-none stroke-2"><path d="M20,80 Q40,0 50,40 Q60,80 70,80 Q80,0 90,40 Q100,80 110,80 Q120,40 130,60 Q140,80 150,80" /><line x1="10" y1="20" x2="190" y2="20" class="stroke-slate-300 stroke-1"/><line x1="10" y1="50" x2="190" y2="50" class="stroke-slate-400 stroke-[1.5]" stroke-dasharray="4,4"/><line x1="10" y1="80" x2="190" y2="80" class="stroke-slate-300 stroke-1" /></svg>
              
              <svg v-else-if="currentTask?.guide === 'pentagon-copy'" width="100" height="80" viewBox="0 0 160 120" class="stroke-slate-800 fill-none stroke-2">
                <polygon points="90,60 69,88 36,78 36,42 69,32" />
                <polygon points="65,60 86,32 119,42 119,78 86,88" />
              </svg>
              
              <svg v-else-if="currentTask?.guide === 'bounded-circle-cw'" width="100" height="100" viewBox="0 0 100 100" class="stroke-slate-800 fill-none"><circle cx="50" cy="50" r="45" class="stroke-slate-300 stroke-2" /><circle cx="50" cy="50" r="25" class="stroke-slate-300 stroke-2" /><path d="M 50 15 A 35 35 0 0 1 85 50" class="stroke-blue-500 stroke-[1.5]" stroke-dasharray="4,4" /><polygon points="80,40 85,50 90,40" fill="#3b82f6" class="stroke-none" /></svg>
              <svg v-else-if="currentTask?.guide === 'bounded-circle-ccw'" width="100" height="100" viewBox="0 0 100 100" class="stroke-slate-800 fill-none"><circle cx="50" cy="50" r="45" class="stroke-slate-300 stroke-2" /><circle cx="50" cy="50" r="25" class="stroke-slate-300 stroke-2" /><path d="M 50 15 A 35 35 0 0 0 15 50" class="stroke-blue-500 stroke-[1.5]" stroke-dasharray="4,4" /><polygon points="10,40 15,50 20,40" fill="#3b82f6" class="stroke-none" /></svg>
              <svg v-else-if="currentTask?.guide === 'clock-draw'" width="80" height="80" viewBox="0 0 100 100" class="stroke-slate-800 fill-none stroke-[1.5]"><circle cx="50" cy="50" r="40" class="stroke-slate-600" stroke-width="2" /><circle cx="50" cy="50" r="3" class="fill-slate-800" /><line x1="50" y1="50" x2="35" y2="25" class="stroke-slate-800 stroke-2" /><line x1="50" y1="50" x2="70" y2="40" class="stroke-slate-800 stroke-2" /><text x="50" y="22" font-size="10" class="fill-slate-600 stroke-none" text-anchor="middle">12</text><text x="80" y="54" font-size="10" class="fill-slate-600 stroke-none" text-anchor="middle">3</text></svg>
              <svg v-else-if="currentTask?.guide === 'house-copy'" width="140" height="140" viewBox="0 0 100 100" class="stroke-slate-800 fill-none stroke-2"><path d="M20,50 L50,20 L80,50 Z" /><path d="M50,20 L80,10 L100,30 L80,50" /><path d="M80,10 L50,20" /><rect x="20" y="50" width="60" height="40" /><path d="M80,50 L100,30 L100,70 L80,90 Z" /><rect x="42" y="70" width="16" height="20" /><rect x="30" y="58" width="10" height="10" /><rect x="60" y="58" width="10" height="10" /></svg>
              
              <svg v-else-if="currentTask?.guide === 'free-spiral'" width="100" height="100" viewBox="0 0 100 100" class="stroke-blue-500 fill-none stroke-2">
                <circle cx="50" cy="50" r="45" class="stroke-slate-300 stroke-1" stroke-dasharray="4,4" />
                <path d="M50,50 m0,-5 a5,5 0 1,1 0,10 a10,10 0 1,1 0,-20 a15,15 0 1,1 0,30 a20,20 0 1,1 0,-40" stroke-dasharray="4,4"/>
                <circle cx="50" cy="50" r="4" fill="#ef4444" class="stroke-none"/>
              </svg>
              
              <svg v-else-if="currentTask?.guide === 'spiral-dynamic'" width="100" height="100" viewBox="0 0 100 100" class="stroke-slate-400 fill-none stroke-1"><path d="M50,50 m0,-5 a5,5 0 1,1 0,10 a10,10 0 1,1 0,-20 a15,15 0 1,1 0,30 a20,20 0 1,1 0,-40" stroke-dasharray="2,2"/><circle cx="30" cy="50" r="8" class="stroke-blue-500 stroke-2"/><circle cx="30" cy="50" r="2" class="stroke-none fill-blue-500"/></svg>
              <svg v-else-if="currentTask?.guide === 'tmt-a'" width="100" height="100" viewBox="0 0 100 100" class="stroke-slate-800 fill-none stroke-2"><circle cx="30" cy="30" r="12"/><text x="30" y="35" font-size="12" class="fill-slate-800 stroke-none" text-anchor="middle">1</text><circle cx="70" cy="50" r="12"/><text x="70" y="55" font-size="12" class="fill-slate-800 stroke-none" text-anchor="middle">2</text><circle cx="40" cy="80" r="12"/><text x="40" y="85" font-size="12" class="fill-slate-800 stroke-none" text-anchor="middle">3</text><path d="M 40,36 L 62,45" class="stroke-blue-500 stroke-[1.5]" stroke-dasharray="4,4" /><path d="M 64,60 L 48,74" class="stroke-blue-500 stroke-[1.5]" stroke-dasharray="4,4" /></svg>
              <div v-else class="text-slate-300"><PenTool class="w-16 h-16" /></div>
            </div>
            <div class="w-full"><h3 class="text-lg font-bold text-slate-800 mb-2">{{ currentTask?.name }}</h3><p class="text-sm text-slate-600 leading-relaxed whitespace-pre-wrap">{{ currentTask?.desc }}</p></div>
          </div>
        </div>
        
        <div class="flex-1 relative h-full bg-white">
          <canvas ref="canvasRef" style="cursor: none !important;" class="block touch-none w-full h-full relative z-10" @pointerdown="startDraw" @pointermove="handleDraw" @pointerleave="clearCursor"></canvas>
          <canvas ref="cursorCanvasRef" class="absolute top-0 left-0 w-full h-full pointer-events-none z-20"></canvas>
        </div>
      </template>
    </div>
  </div>
</template>