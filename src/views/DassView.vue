<script setup lang="ts">
import { ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { useDataStore } from '../stores/dataStore';
import { ClipboardList, ArrowRight, CheckCircle2, Zap } from 'lucide-vue-next'; // 引入 Zap 图标

const router = useRouter();
const store = useDataStore();

const questions = [
  { id: 1, text: "我觉得很难让自己平静下来", type: 'S' },
  { id: 2, text: "我感到口干舌燥", type: 'A' },
  { id: 3, text: "我好像一点都没有什么开心的感觉", type: 'D' },
  { id: 4, text: "我此时出现呼吸困难（例如在没有剧烈运动时大口喘气和透不过气）", type: 'A' },
  { id: 5, text: "我感到很难主动去开始工作", type: 'D' },
  { id: 6, text: "我对事情往往做出过度的反应", type: 'S' },
  { id: 7, text: "我感到身体（例如手）在颤抖", type: 'A' },
  { id: 8, text: "我觉得自己消耗了大量的精力", type: 'S' },
  { id: 9, text: "我担心会出现恐慌的情况而让自己出丑", type: 'A' },
  { id: 10, text: "我觉得自己对未来没有什么可盼望的", type: 'D' },
  { id: 11, text: "我感到忐忑不安", type: 'S' },
  { id: 12, text: "我觉得很难放松自己", type: 'S' },
  { id: 13, text: "我感到忧伤和沮丧", type: 'D' },
  { id: 14, text: "我不能容忍任何阻碍我继续工作的事情", type: 'S' },
  { id: 15, text: "我觉得自己快要崩溃了", type: 'A' },
  { id: 16, text: "我对任何事情都不能产生热情", type: 'D' },
  { id: 17, text: "我觉得自己不值得作为一个人存在", type: 'D' },
  { id: 18, text: "我觉得自己相当容易被触怒", type: 'S' },
  { id: 19, text: "哪怕是在没有明显体力活动时，我也感到心跳不规律或心跳加速", type: 'A' },
  { id: 20, text: "我无缘无故地感到害怕", type: 'A' },
  { id: 21, text: "我觉得生命毫无意义", type: 'D' },
];

const options = [
  { val: 0, text: "不适用" },
  { val: 1, text: "偶尔适用" },
  { val: 2, text: "经常适用" },
  { val: 3, text: "总是适用" },
];

const answers = ref<number[]>(new Array(21).fill(-1));

const progress = computed(() => {
  const answeredCount = answers.value.filter(a => a !== -1).length;
  return Math.round((answeredCount / 21) * 100);
});

// 正常的提交逻辑
const submitDass = () => {
  if (answers.value.includes(-1)) {
    const firstMissing = answers.value.indexOf(-1) + 1;
    alert(`请完成所有题目，第 ${firstMissing} 题还没选哦。`);
    const el = document.getElementById(`q-${firstMissing}`);
    if(el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  let scoreD = 0, scoreA = 0, scoreS = 0;
    questions.forEach((q, index) => {
    // 方法1：加上 "!"，表示既然能提交，就一定有值
    // const val = answers.value[index]!; 
    
    // 方法2（更稳妥）：如果取不到值，就默认为 0
    const val = answers.value[index] ?? 0;

    if (q.type === 'D') scoreD += val;
    if (q.type === 'A') scoreA += val;
    if (q.type === 'S') scoreS += val;
  });

  store.dassScores = { D: scoreD * 2, A: scoreA * 2, S: scoreS * 2 };
  console.log("DASS 得分:", store.dassScores);
  router.push('/task');
};

// ★★★ 开发者功能：一键跳过 (默认全选0) ★★★
const devSkip = () => {
  // 填充全 0 (表示"不适用"，即正常状态)
  answers.value = new Array(21).fill(0);
  // 稍作延迟直接提交
  setTimeout(() => {
    submitDass();
  }, 100);
}
</script>

<template>
  <div class="h-full w-full bg-slate-50 flex items-center justify-center p-4">
    <div class="max-w-3xl w-full h-full max-h-[90vh] bg-white rounded-2xl shadow-xl overflow-hidden flex flex-col relative">
      
      <button 
        @click="devSkip"
        class="absolute top-4 right-4 z-50 bg-yellow-400 text-yellow-900 px-3 py-1.5 rounded-full text-xs font-bold shadow-md hover:bg-yellow-300 flex items-center gap-1 transition-transform active:scale-95"
        title="测试专用：全选0分并跳转"
      >
        <Zap class="w-3 h-3 fill-current" />
        <span>DEV SKIP</span>
      </button>

      <div class="bg-blue-600 p-6 text-white shrink-0">
        <div class="flex items-center gap-3 mb-2">
          <ClipboardList class="w-8 h-8" />
          <h1 class="text-2xl font-bold">DASS-21 情绪自评量表</h1>
        </div>
        <p class="opacity-90 text-sm">请根据<span class="font-bold underline">过去一周</span>的情况选择。</p>
        
        <div class="mt-4 w-full bg-blue-800/50 rounded-full h-2">
          <div class="bg-white h-2 rounded-full transition-all duration-300" :style="{ width: progress + '%' }"></div>
        </div>
      </div>

      <div class="flex-1 overflow-y-auto p-6 space-y-6 bg-slate-50 scroll-smooth">
        <div 
          v-for="(q, index) in questions" 
          :key="q.id" 
          :id="`q-${q.id}`"
          class="bg-white p-5 rounded-xl border border-slate-200 shadow-sm transition-colors hover:border-blue-300"
        >
          <p class="text-base font-medium text-slate-800 mb-3">
            <span class="text-slate-400 font-mono mr-2">{{ q.id }}.</span>
            {{ q.text }}
          </p>
          
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button 
              v-for="opt in options" 
              :key="opt.val"
              @click="answers[index] = opt.val"
              class="py-2 px-1 rounded-lg text-sm transition-all border"
              :class="answers[index] === opt.val 
                ? 'border-blue-500 bg-blue-50 text-blue-700 font-bold' 
                : 'border-slate-100 bg-slate-50 text-slate-500 hover:bg-slate-100'"
            >
              {{ opt.text }}
            </button>
          </div>
        </div>
      </div>

      <div class="p-4 border-t border-slate-100 bg-white shrink-0 flex justify-between items-center">
        <span class="text-xs text-slate-400">进度: {{ progress }}%</span>
        <button 
          @click="submitDass"
          class="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-xl font-bold text-base shadow-md transition-transform active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
          :disabled="progress < 100"
        >
          <span>进入实验</span>
          <ArrowRight v-if="progress < 100" class="w-4 h-4" />
          <CheckCircle2 v-else class="w-4 h-4" />
        </button>
      </div>

    </div>
  </div>
</template>