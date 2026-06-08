import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { PenSensorFrame } from '../services/penBleService';

export const useDataStore = defineStore('data', () => {
  const subjectId = ref('');
  const phq9Score = ref(0);
  const dassScores = ref<{ D: number; A: number; S: number }>({ D: 0, A: 0, S: 0 });
  const drawings = ref<any[]>([]);
  const penDataMap = ref<Record<string, PenSensorFrame[]>>({});

  function saveDrawing(taskId: string, points: any[]) {
    drawings.value.push({ task: taskId, data: points, time: Date.now() });
  }

  function savePenData(taskId: string, frames: PenSensorFrame[]) {
    penDataMap.value[taskId] = frames;
  }

  function getPhq9Severity(score: number): string {
    if (score <= 4) return 'Minimal (无/极轻度)';
    if (score <= 9) return 'Mild (轻度)';
    if (score <= 14) return 'Moderate (中度)';
    if (score <= 19) return 'Moderately Severe (中重度)';
    return 'Severe (重度)';
  }

  // 【终极防拦截】：将所有数据合并为单一文件导出
  function exportAllData() {
    if (drawings.value.length === 0 && Object.keys(penDataMap.value).length === 0) {
      return alert("数据为空，请先完成实验！");
    }

    const timeOffset = Date.now() - performance.now();
    const today = new Date();
    const dateStr = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;

    // 使用一个超级字符串收集所有内容
    let megaCsv = ""; 
    
    // ================= 1. 画图数据板块 =================
    if (drawings.value.length > 0) {
      megaCsv += "=============== 平板绘图数据 (Canvas Drawings) ===============\n";
      megaCsv += "任务ID,序号,相对时间戳(ms),真实时间,X,Y,压力(Pressure),倾角(Tilt),状态(Status)\n";
      drawings.value.forEach((record) => {
        if (record.data.length === 0) return;
        const t0 = record.data[0]!.t;
        record.data.forEach((p: any, i: number) => {
          const relativeTime = p.t - t0;
          const realTimestamp = timeOffset + p.t;
          const date = new Date(realTimestamp);
          const localDateString = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}.${String(date.getMilliseconds()).padStart(3, '0')}`;
          
          megaCsv += `${record.task},${i + 1},${relativeTime},"\t${localDateString}",${p.x},${p.y},${p.p.toFixed(4)},${p.tilt || 0},${p.status || 'down'}\n`;
        });
      });
      megaCsv += "\n\n"; // 空两行，方便在 Excel 中区分
    }

    // ================= 2. 智能笔板块 =================
    const penTaskIds = Object.keys(penDataMap.value);
    if (penTaskIds.length > 0) {
      megaCsv += "=============== 智能笔传感器数据 (Smart Pen BLE) ===============\n";
      megaCsv += "任务ID,序号,相对时间戳(ms),真实时间,PR1(V),PR2(V),PR3(V),PE1(V),PE2(V),PE3(V),角度X(°),角度Y(°),角度Z(°),加速度X,加速度Y,加速度Z\n";
      
      // 在 exportAllData 方法中，处理笔数据时：
penTaskIds.forEach(taskId => {
  const frames = penDataMap.value[taskId];
  if (!frames || frames.length === 0) return;
  
  // 以第一帧作为该任务的起始时间基准
  const t0 = frames[0]!.timestamp; 
  
  frames.forEach((f, i) => {
    // 相对时间：当前帧时间 - 起始帧时间
    const relativeTime = f.timestamp - t0;
    
    // ... 写入 CSV，使用 relativeTime 作为时间列 ...
    // 这样在分析时，无论你什么时候采集的，数据起点都是 0s，非常符合运动学分析惯例
  });
});
      megaCsv += "\n\n";
    }

    // ================= 3. 量表问卷板块 =================
    megaCsv += "=============== 临床问卷量表 (PHQ-9) ===============\n";
    megaCsv += "受试者编号,量表,总分,严重程度\n";
    megaCsv += `${subjectId.value || 'Subject'},PHQ-9,${phq9Score.value},${getPhq9Severity(phq9Score.value)}\n`;

    // 终极绝招：一次性触发下载这一个文件！
    const fileName = `${subjectId.value || 'Subject'}_AllDataExport_${dateStr}.csv`;
    downloadFile(megaCsv, fileName);
    
    setTimeout(() => { alert("实验圆满完成！所有数据已成功合成至一个文件！"); }, 300);
  }

  function downloadFile(content: string, filename: string) {
    const blob = new Blob(["\uFEFF" + content], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return { subjectId, phq9Score, dassScores, drawings, penDataMap, saveDrawing, savePenData, exportAllData, getPhq9Severity };
});