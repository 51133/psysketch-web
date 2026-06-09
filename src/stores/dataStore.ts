import { defineStore } from 'pinia';
import { ref } from 'vue';

export const useDataStore = defineStore('data', () => {
  const subjectId = ref('');
  const phq9Score = ref(0);
  const dassScores = ref<{ D: number; A: number; S: number }>({ D: 0, A: 0, S: 0 });
  const drawings = ref<any[]>([]);
  const penDataMap = ref<Record<string, any[]>>({});

  function saveDrawing(taskId: string, points: any[]) {
    drawings.value.push({ task: taskId, data: points, time: Date.now() });
  }

  function savePenData(taskId: string, frames: any[]) {
    console.log(`[Store] 成功保存任务 ${taskId} 的智能笔数据，共 ${frames.length} 帧！`);
    penDataMap.value[taskId] = frames;
  }

  function getPhq9Severity(score: number): string {
    if (score <= 4) return 'Minimal';
    if (score <= 9) return 'Mild';
    if (score <= 14) return 'Moderate';
    if (score <= 19) return 'Moderately Severe';
    return 'Severe';
  }

  // 【核心机制】：把所有数据拼接成一个字符串，只下载1次！
  function exportAllData() {
    if (drawings.value.length === 0 && Object.keys(penDataMap.value).length === 0) {
      return alert("数据为空，请先完成实验！");
    }

    const timeOffset = Date.now() - performance.now(); // 计算时间锚点
    const today = new Date();
    const dateStr = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;

    let megaCsv = ""; 
    
    // ================= 1. 画板原生数据 =================
    if (drawings.value.length > 0) {
      megaCsv += "=============== 平板绘图数据 (Canvas Drawings) ===============\n";
      // 【修改】：统一表现形式，输出绝对时间(ms)和相对时间(ms)
      megaCsv += "任务ID,序号,绝对时间戳(ms),相对时间戳(ms),X,Y,压力,倾角\n";
      drawings.value.forEach((record) => {
        if (record.data.length === 0) return;
        const t0 = record.data[0]!.t; // 获取第一笔的时间作为0点
        record.data.forEach((p: any, i: number) => {
          const absTime = Math.round(timeOffset + p.t); // 统一为13位绝对时间
          const relTime = Math.round(p.t - t0);         // 统一为从0开始的相对时间
          megaCsv += `${record.task},${i + 1},${absTime},${relTime},${p.x},${p.y},${p.p?.toFixed(4) || 0},${p.tilt || 0}\n`;
        });
      });
      megaCsv += "\n\n";
    }

    // ================= 2. 智能笔原生数据 =================
    const penTaskIds = Object.keys(penDataMap.value);
    if (penTaskIds.length > 0) {
      megaCsv += "=============== 智能笔传感器数据 (Smart Pen BLE) ===============\n";
      // 【修改】：和画板列名完全对应，也是绝对时间和相对时间
      megaCsv += "任务ID,序号,绝对时间戳(ms),相对时间戳(ms),PR1(V),PR2(V),PR3(V),PE1(V),PE2(V),PE3(V),角度X(°),角度Y(°),角度Z(°),加速度X,加速度Y,加速度Z\n";
      
      penTaskIds.forEach(taskId => {
        const frames = penDataMap.value[taskId];
        if (!frames || frames.length === 0) return;
        
        const t0 = frames[0].timestamp; // 获取第一帧时间作为0点
        frames.forEach((f: any, i: number) => {
          const absTime = f.timestamp;         // 本身就是绝对时间
          const relTime = absTime - t0;        // 计算相对时间
          megaCsv += `${taskId},${i + 1},${absTime},${relTime},${f.pr1.toFixed(4)},${f.pr2.toFixed(4)},${f.pr3.toFixed(4)},${f.pe1.toFixed(4)},${f.pe2.toFixed(4)},${f.pe3.toFixed(4)},${f.angleX.toFixed(2)},${f.angleY.toFixed(2)},${f.angleZ.toFixed(2)},${f.accelX.toFixed(2)},${f.accelY.toFixed(2)},${f.accelZ.toFixed(2)}\n`;
        });
      });
      megaCsv += "\n\n";
    }

    // ================= 3. 量表数据 =================
    megaCsv += "=============== 临床问卷量表 (PHQ-9) ===============\n";
    megaCsv += "受试者编号,量表,总分,严重程度\n";
    megaCsv += `${subjectId.value || 'Subject'},PHQ-9,${phq9Score.value},${getPhq9Severity(phq9Score.value)}\n`;

    const fileName = `${subjectId.value || 'Subject'}_RawData_${dateStr}.csv`;
    downloadFile(megaCsv, fileName);
    setTimeout(() => { alert("实验圆满完成！原生数据已导出！"); }, 300);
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