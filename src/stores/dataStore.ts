import { defineStore } from 'pinia';
import { ref } from 'vue';

export const useDataStore = defineStore('data', () => {
  const subjectId = ref('');
  const phq9Score = ref(0);
  const dassScores = ref<{ D: number; A: number; S: number }>({ D: 0, A: 0, S: 0 });
  const drawings = ref<any[]>([]);
  // 结构优化：同时包裹智能笔数据与其对应的关卡公共零点
  const penDataMap = ref<Record<string, { frames: any[], startTime: number }>>({});

  function saveDrawing(taskId: string, points: any[], startTime: number) {
    drawings.value.push({ task: taskId, data: points, startTime: startTime });
  }

  function savePenData(taskId: string, frames: any[], startTime: number) {
    console.log(`[Store] 成功保存任务 ${taskId} 的智能笔数据，共 ${frames.length} 帧！`);
    penDataMap.value[taskId] = { frames, startTime };
  }

  function getPhq9Severity(score: number): string {
    if (score <= 4) return 'Minimal';
    if (score <= 9) return 'Mild';
    if (score <= 14) return 'Moderate';
    if (score <= 19) return 'Moderately Severe';
    return 'Severe';
  }

  function formatSystemTime(msTimestamp: number): string {
    const d = new Date(msTimestamp);
    const yyyy = d.getFullYear();
    const MM = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    const mll = String(Math.floor(msTimestamp % 1000)).padStart(3, '0');
    return `${yyyy}-${MM}-${dd} ${hh}:${mm}:${ss}.${mll}`;
  }

  function formatRelativeTime(ms: number): string {
    const totalSecs = Math.floor(ms / 1000);
    const mins = String(Math.floor(totalSecs / 60)).padStart(2, '0');
    const secs = String(totalSecs % 60).padStart(2, '0');
    const mll = String(Math.floor(ms % 1000)).padStart(3, '0');
    return `${mins}:${secs}.${mll}`;
  }

  function exportAllData() {
    if (drawings.value.length === 0 && Object.keys(penDataMap.value).length === 0) {
      return alert("数据为空，请先完成实验！");
    }

    const timeOffset = Date.now() - performance.now(); 
    const today = new Date();
    const dateStr = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;

    let megaCsv = ""; 
    
    // ================= 1. 平板绘图数据 =================
    if (drawings.value.length > 0) {
      megaCsv += "=============== 平板绘图数据 (Canvas Drawings) ===============\n";
      megaCsv += "任务ID,序号,绝对时间戳(ms),相对时间轴(ms),系统标准时间,相对秒表时间,X,Y,压力,倾角\n";
      drawings.value.forEach((record) => {
        if (record.data.length === 0) return;
        record.data.forEach((p: any, i: number) => {
          const absTime = timeOffset + p.t; 
          const relTime = p.t - record.startTime; // 核心修复：统一减去该任务关卡的全局零点         
          megaCsv += `${record.task},${i + 1},${absTime.toFixed(2)},${relTime.toFixed(2)},"${formatSystemTime(absTime)}","${formatRelativeTime(relTime)}",${p.x},${p.y},${p.p?.toFixed(4) || 0},${p.tilt || 0}\n`;
        });
      });
      megaCsv += "\n\n";
    }

    // ================= 2. 智能笔原生数据 =================
    const penTaskIds = Object.keys(penDataMap.value);
    if (penTaskIds.length > 0) {
      megaCsv += "=============== 智能笔传感器数据 (Smart Pen BLE) ===============\n";
      megaCsv += "任务ID,序号,绝对时间戳(ms),相对时间轴(ms),系统标准时间,相对秒表时间,PR1(V),PR2(V),PR3(V),PE1(V),PE2(V),PE3(V),角度X(°),角度Y(°),角度Z(°),加速度X,加速度Y,加速度Z\n";
      
      penTaskIds.forEach(taskId => {
        const item = penDataMap.value[taskId];
        if (!item || !item.frames || item.frames.length === 0) return;
        
        item.frames.forEach((f: any, i: number) => {
          const absTime = timeOffset + f.timestamp; // 单调时钟完美还原挂钟绝对时间轴         
          const relTime = f.timestamp - item.startTime; // 核心修复：减去与画板一模一样的关卡零点      
          megaCsv += `${taskId},${i + 1},${absTime.toFixed(2)},${relTime.toFixed(2)},"${formatSystemTime(absTime)}","${formatRelativeTime(relTime)}",${f.pr1.toFixed(4)},${f.pr2.toFixed(4)},${f.pr3.toFixed(4)},${f.pe1.toFixed(4)},${f.pe2.toFixed(4)},${f.pe3.toFixed(4)},${f.angleX.toFixed(2)},${f.angleY.toFixed(2)},${f.angleZ.toFixed(2)},${f.accelX.toFixed(2)},${f.accelY.toFixed(2)},${f.accelZ.toFixed(2)}\n`;
        });
      });
      megaCsv += "\n\n";
    }

    // ================= 3. 量表数据 =================
    megaCsv += "=============== 临床问卷量表 (PHQ-9) ===============\n";
    megaCsv += "受试者编号,量表,总分,严重程度\n";
    megaCsv += `${subjectId.value || 'Subject'},PHQ-9,${phq9Score.value},${getPhq9Severity(phq9Score.value)}\n`;

    const fileName = `${subjectId.value || 'Subject'}_PerfectAlignedData_${dateStr}.csv`;
    downloadFile(megaCsv, fileName);
    setTimeout(() => { alert("实验完成！多模态绝对时序同源数据已成功导出！"); }, 300);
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