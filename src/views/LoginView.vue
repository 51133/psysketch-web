<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useDataStore } from '../stores/dataStore';
import { Activity, ArrowRight, User, Bluetooth, WifiOff } from 'lucide-vue-next';
import { penBle, type PenConnectionState } from '../services/penBleService';

const router = useRouter();
const store = useDataStore();
const inputId = ref('');

// ===== 智能笔 BLE =====
const penState = ref<PenConnectionState>('idle');
const penDeviceName = ref('');

penBle.onStateChange((s) => { penState.value = s; });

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
  penDeviceName.value = '';
}

function generateSubjectId() {
  const now = new Date();
  inputId.value = `P${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
}

const startExperiment = () => {
  if (!inputId.value) return alert('请输入受试者编号！');
  store.subjectId = inputId.value;
  router.push('/phq9');
};
</script>

<template>
  <div class="h-full w-full flex items-center justify-center bg-gradient-to-br from-slate-50 to-slate-200 p-4">

    <div class="bg-white/80 backdrop-blur-sm p-10 rounded-2xl shadow-xl w-[520px] border border-white/50 max-h-full overflow-y-auto">

      <div class="flex flex-col items-center mb-8">
        <div class="p-4 bg-blue-50 rounded-full mb-4">
          <Activity class="w-12 h-12 text-blue-600" />
        </div>
        <h1 class="text-3xl font-bold text-slate-800 tracking-tight">PsySketch</h1>
        <p class="text-slate-500 mt-2 text-sm font-medium">多模态手写精神运动采集系统</p>
      </div>

      <!-- ═══ 实验前准备说明 ═══ -->
      <div class="mb-6 p-4 bg-blue-50/60 rounded-xl border border-blue-100">
        <p class="text-xs font-bold text-blue-800 mb-2">实验流程说明</p>
        <ol class="text-xs text-blue-700 space-y-1.5 leading-relaxed">
          <li class="flex items-start gap-1.5">
            <span class="font-bold text-blue-500 shrink-0">①</span>
            <span>配对智能笔 — 请确认笔已开机，蓝牙指示灯闪烁</span>
          </li>
          <li class="flex items-start gap-1.5">
            <span class="font-bold text-blue-500 shrink-0">②</span>
            <span>填写受试者编号</span>
          </li>
          <li class="flex items-start gap-1.5">
            <span class="font-bold text-blue-500 shrink-0">③</span>
            <span>进入 PHQ-9 量表 → 手写/绘图任务 → 自动导出数据</span>
          </li>
        </ol>
      </div>

      <!-- ═══ Step 1: 蓝牙智能笔连接 ═══ -->
      <div class="mb-6 p-5 rounded-xl border-2 transition-all duration-300"
        :class="penState === 'connected' ? 'border-green-300 bg-green-50/40' : 'border-amber-200 bg-amber-50/30'">
        <div class="flex items-center gap-2 mb-3">
          <div class="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
            :class="penState === 'connected' ? 'bg-green-500 text-white' : 'bg-amber-500 text-white'">
            1
          </div>
          <span class="text-sm font-bold text-slate-700">配对智能笔</span>
          <span v-if="penState === 'connected'" class="text-xs text-green-600 font-medium ml-auto">{{ penDeviceName || '已连接' }}</span>
          <span v-else class="text-xs text-amber-600 font-medium ml-auto">待连接</span>
        </div>

        <!-- 未连接 -->
        <template v-if="penState === 'idle' || penState === 'disconnected'">
          <div class="text-xs text-slate-500 mb-3 leading-relaxed space-y-1">
            <p class="flex items-start gap-1">
              <span class="text-amber-500 shrink-0">•</span>
              <span>请先将智能笔开机，确认蓝色蓝牙指示灯处于<strong>闪烁</strong>状态（配对模式）</span>
            </p>
            <p class="flex items-start gap-1">
              <span class="text-amber-500 shrink-0">•</span>
              <span>如指示灯常亮，请长按电源键 3 秒进入配对模式</span>
            </p>
            <p class="flex items-start gap-1">
              <span class="text-amber-500 shrink-0">•</span>
              <span>安卓平板会自动搜索并连接 <strong>GX-PD001</strong>；浏览器模式才会弹出系统蓝牙选择框</span>
            </p>
          </div>
          <button @click="connectPen"
            class="w-full flex items-center justify-center gap-2 py-3 bg-blue-600 text-white rounded-xl font-medium hover:bg-blue-700 transition-colors text-sm shadow-md">
            <Bluetooth class="w-4 h-4" />
            <span>点击配对智能笔</span>
          </button>
        </template>

        <!-- 扫描中 -->
        <div v-else-if="penState === 'scanning' || penState === 'connecting'"
          class="flex flex-col items-center gap-3 py-4">
          <div class="w-10 h-10 rounded-full border-4 border-blue-200 border-t-blue-600 animate-spin"></div>
          <p class="text-sm text-blue-600 font-medium">{{ penState === 'scanning' ? '正在搜索 GX-PD001 ...' : '正在建立连接 ...' }}</p>
          <p class="text-xs text-slate-400">安卓平板为自动连接模式，首次使用可能需要等待蓝牙权限授权</p>
        </div>

        <!-- 已连接 -->
        <div v-else class="flex items-center gap-2">
          <div class="flex-1 flex items-center gap-2 text-sm text-green-700 bg-white/60 rounded-lg px-3 py-2">
            <span class="w-2.5 h-2.5 rounded-full bg-green-500 animate-pulse"></span>
            <span>智能笔已就绪 — 传感器数据将在书写任务中自动采集</span>
          </div>
          <button @click="disconnectPen"
            class="flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-500 hover:text-red-500 bg-white border border-slate-200 rounded-lg hover:border-red-200 transition-colors shrink-0">
            <WifiOff class="w-3 h-3" />
            <span>断开</span>
          </button>
        </div>
      </div>

      <!-- ═══ Step 2: 受试者编号 ═══ -->
      <div class="mb-6 p-5 rounded-xl border-2 border-slate-200 bg-slate-50/50 transition-all duration-300"
        :class="inputId ? 'border-blue-300 bg-blue-50/30' : ''">
        <div class="flex items-center gap-2 mb-3">
          <div class="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
            :class="inputId ? 'bg-blue-500 text-white' : 'bg-slate-400 text-white'">
            2
          </div>
          <span class="text-sm font-bold text-slate-700">填写受试者编号</span>
          <span v-if="inputId" class="text-xs text-blue-500 font-medium ml-auto">已填写</span>
        </div>
        <div class="relative">
          <User class="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
          <input
            v-model="inputId"
            type="text"
            inputmode="text"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            enterkeyhint="done"
            placeholder="请输入受试者编号 (如: P001)"
            class="w-full pl-12 pr-4 py-4 bg-white border border-slate-200 rounded-xl text-lg font-medium text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all"
          />
        </div>
        <div class="mt-3 flex items-center gap-2">
          <button type="button" @click="generateSubjectId"
            class="flex-1 py-2.5 px-3 rounded-lg bg-white border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 whitespace-nowrap">
            自动生成编号
          </button>
          <button type="button" @click="inputId = ''"
            class="py-2.5 px-3 rounded-lg bg-white border border-slate-200 text-slate-500 text-sm font-medium hover:bg-slate-50 whitespace-nowrap">
            清空
          </button>
        </div>
      </div>

      <!-- ═══ Step 3: 开始实验 ═══ -->
      <div class="mb-6">
        <div class="flex items-center gap-2 mb-3">
          <div class="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 bg-slate-400 text-white">3</div>
          <span class="text-sm font-bold text-slate-700">开始实验</span>
        </div>

        <!-- 未连接笔时的提醒 -->
        <div v-if="penState !== 'connected'" class="text-xs text-amber-600 mb-3 flex items-start gap-1.5 bg-amber-50 px-3 py-2 rounded-lg">
          <span class="shrink-0">⚠</span>
          <span>建议先完成步骤 ① 配对智能笔后再开始。如跳过，实验中仅记录平板坐标数据。</span>
        </div>

        <button
          @click="startExperiment"
          class="group w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-4 rounded-xl text-lg shadow-lg shadow-blue-500/30 flex items-center justify-center gap-2 transition-all active:scale-98 disabled:opacity-40 disabled:cursor-not-allowed"
          :disabled="!inputId"
        >
          <span>{{ inputId ? '开始采集' : '请先填写受试者编号' }}</span>
          <ArrowRight class="w-5 h-5 group-hover:translate-x-1 transition-transform" />
        </button>
      </div>

      <div class="text-center">
        <p class="text-xs text-slate-400">Copyright © 2026 Lab Project. All Data Encrypted.</p>
      </div>
    </div>
  </div>
</template>
