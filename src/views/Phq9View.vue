<script setup lang="ts">
import { ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { useDataStore } from '../stores/dataStore';
import { ClipboardList, ArrowRight, CheckCircle2, Zap } from 'lucide-vue-next';

const router = useRouter();
const store = useDataStore();

const questions = [
  { id: 1, text: "做事时提不起劲或没有兴趣" },
  { id: 2, text: "感到心情低落、沮丧或绝望" },
  { id: 3, text: "入睡困难、睡不安稳或睡眠过多" },
  { id: 4, text: "感觉疲倦或没有活力" },
  { id: 5, text: "食欲不振或吃太多" },
  { id: 6, text: "觉得自己很糟或觉得自己是个失败者，或让自己或家人失望" },
  { id: 7, text: "对事情专注有困难，例如阅读报纸或看电视时" },
  { id: 8, text: "动作或说话速度缓慢到别人已经察觉；或正好相反，烦躁或坐立不安、动来动去的情况比平常更严重" },
  { id: 9, text: "有不如死掉或用某种方式伤害自己的念头" },
];

const options = [
  { val: 0, text: "完全不会" },
  { val: 1, text: "好几天" },
  { val: 2, text: "一半以上天数" },
  { val: 3, text: "几乎每天" },
];

const answers = ref<number[]>(new Array(9).fill(-1));

const progress = computed(() => {
  const answeredCount = answers.value.filter(a => a !== -1).length;
  return Math.round((answeredCount / 9) * 100);
});

const submitPhq9 = () => {
  if (answers.value.includes(-1)) {
    const firstMissing = answers.value.indexOf(-1) + 1;
    alert(`请完成所有题目，第 ${firstMissing} 题还没选哦。`);
    const el = document.getElementById(`q-${firstMissing}`);
    if(el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  const totalScore = answers.value.reduce((sum, current) => sum + (current === -1 ? 0 : current), 0);
  store.phq9Score = totalScore;
  store.phq9Answers = [...answers.value];
  console.log("PHQ-9 得分:", totalScore, store.getPhq9Severity(totalScore));
  
  router.push('/task');
};

const devSkip = () => {
  answers.value = new Array(9).fill(0);
  setTimeout(() => submitPhq9(), 100);
}
</script>

<template>
  <div class="h-full w-full bg-slate-50 flex items-center justify-center p-4">
    <div class="max-w-3xl w-full h-full max-h-[90vh] bg-white rounded-2xl shadow-xl overflow-hidden flex flex-col relative">
      <button @click="devSkip" class="absolute top-4 right-4 z-50 bg-yellow-400 text-yellow-900 px-3 py-1.5 rounded-full text-xs font-bold shadow-md hover:bg-yellow-300 flex items-center gap-1 transition-transform active:scale-95">
        <Zap class="w-3 h-3 fill-current" /><span>DEV SKIP</span>
      </button>

      <div class="bg-blue-600 p-6 text-white shrink-0">
        <div class="flex items-center gap-3 mb-2">
          <ClipboardList class="w-8 h-8" />
          <h1 class="text-2xl font-bold">患者健康问卷 PHQ-9</h1>
        </div>
        <p class="opacity-90 text-sm">请根据<span class="font-bold underline">过去两周</span>受到以下问题困扰的频率选择，结果仅作为研究记录。</p>
        
        <div class="mt-4 w-full bg-blue-800/50 rounded-full h-2">
          <div class="bg-white h-2 rounded-full transition-all duration-300" :style="{ width: progress + '%' }"></div>
        </div>
      </div>

      <div class="flex-1 overflow-y-auto p-6 space-y-6 bg-slate-50 scroll-smooth">
        <div v-for="(q, index) in questions" :key="q.id" :id="`q-${q.id}`" class="bg-white p-5 rounded-xl border border-slate-200 shadow-sm transition-colors hover:border-blue-300">
          <p class="text-base font-medium text-slate-800 mb-3">
            <span class="text-slate-400 font-mono mr-2">{{ q.id }}.</span>{{ q.text }}
          </p>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button v-for="opt in options" :key="opt.val" @click="answers[index] = opt.val" class="py-2 px-1 rounded-lg text-sm transition-all border" :class="answers[index] === opt.val ? 'border-blue-500 bg-blue-50 text-blue-700 font-bold' : 'border-slate-100 bg-slate-50 text-slate-500 hover:bg-slate-100'">
              {{ opt.text }}
            </button>
          </div>
        </div>
      </div>

      <div class="p-4 border-t border-slate-100 bg-white shrink-0 flex justify-between items-center">
        <span class="text-xs text-slate-400">进度: {{ progress }}%</span>
        <button @click="submitPhq9" :disabled="progress < 100" class="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-xl font-bold text-base shadow-md transition-transform active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed">
          <span>进入实验</span>
          <ArrowRight v-if="progress < 100" class="w-4 h-4" />
          <CheckCircle2 v-else class="w-4 h-4" />
        </button>
      </div>
    </div>
  </div>
</template>
