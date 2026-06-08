import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { PenSensorFrame } from '../services/penBleService';

export const useDataStore = defineStore('data', () => {
  const subjectId = ref('');

  // PHQ-9 得分
  const phq9Score = ref(0);

  // DASS-21 得分 (保留兼容)
  const dassScores = ref<{ D: number; A: number; S: number }>({ D: 0, A: 0, S: 0 });

  // canvas 绘图数据
  const drawings = ref<any[]>([]);

  // 智能笔传感器数据：按任务分组，每个任务对应一组 PenSensorFrame[]
  const penDataMap = ref<Record<string, PenSensorFrame[]>>({});

  // 保存绘图任务数据
  function saveDrawing(taskId: string, points: any[]) {
    drawings.value.push({
      task: taskId,
      data: points,
      time: Date.now()
    });
  }

  // 保存智能笔传感器数据
  function savePenData(taskId: string, frames: PenSensorFrame[]) {
    penDataMap.value[taskId] = frames;
  }

  // 获取 PHQ-9 严重程度分类
  function getPhq9Severity(score: number): string {
    if (score <= 4) return 'Minimal (无/极轻度)';
    if (score <= 9) return 'Mild (轻度)';
    if (score <= 14) return 'Moderate (中度)';
    if (score <= 19) return 'Moderately Severe (中重度)';
    return 'Severe (重度)';
  }

  function exportAllData() {
    if (drawings.value.length === 0) {
      return alert("数据为空，请先完成实验！");
    }

    const timeOffset = Date.now() - performance.now();

    const today = new Date();
    const dateStr = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;

    // 导出 canvas 笔画数据
    drawings.value.forEach((record) => {
      if (record.data.length === 0) return;
      const t0 = record.data[0]!.t;

      let csvContent = "序号,相对时间戳(ms),真实时间,X,Y,Pressure,Tilt,Status\n";

      record.data.forEach((p: any, i: number) => {
        const relativeTime = p.t - t0;
        const realTimestamp = timeOffset + p.t;
        const date = new Date(realTimestamp);
        const localDateString = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}.${String(date.getMilliseconds()).padStart(3, '0')}`;

        const row = [
          i + 1,
          relativeTime,
          `"\t${localDateString}"`,
          p.x, p.y, p.p.toFixed(4), p.tilt || 0, p.status || 'down',
        ].join(',');
        csvContent += row + "\n";
      });

      const filename = `${subjectId.value}_${record.task}_${dateStr}.csv`;
      downloadFile(csvContent, filename);
    });

    // 导出智能笔传感器数据（每个任务一个 CSV）
    Object.entries(penDataMap.value).forEach(([taskId, frames]) => {
      if (frames.length === 0) return;

      const timeOffset = Date.now() - performance.now();
      const t0 = frames[0]!.timestamp; // 首帧时间戳，用于计算相对时间

      let csvContent = "序号,相对时间戳(ms),真实时间," +
        "PR1(V),PR2(V),PR3(V)," +
        "PE1(V),PE2(V),PE3(V)," +
        "角度X(°),角度Y(°),角度Z(°)," +
        "加速度X,加速度Y,加速度Z\n";

      frames.forEach((f, i) => {
        const relativeTime = f.timestamp - t0; // 相对于首帧的偏移
        const realTimestamp = timeOffset + f.timestamp;
        const date = new Date(realTimestamp);
        const localDateString = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}.${String(date.getMilliseconds()).padStart(3, '0')}`;

        const row = [
          i + 1,
          relativeTime,
          `"\t${localDateString}"`,
          f.pr1.toFixed(4), f.pr2.toFixed(4), f.pr3.toFixed(4),
          f.pe1.toFixed(4), f.pe2.toFixed(4), f.pe3.toFixed(4),
          f.angleX.toFixed(2), f.angleY.toFixed(2), f.angleZ.toFixed(2),
          f.accelX.toFixed(2), f.accelY.toFixed(2), f.accelZ.toFixed(2),
        ].join(',');
        csvContent += row + "\n";
      });

      const filename = `${subjectId.value}_${taskId}_PEN_${dateStr}.csv`;
      downloadFile(csvContent, filename);
    });

    exportPhq9Result(dateStr);
    alert("数据导出完成！" + (Object.keys(penDataMap.value).length > 0 ? "\n含智能笔传感器数据。" : ""));
  }

  function exportPhq9Result(dateStr: string) {
    const score = phq9Score.value;
    const now = new Date();
    const timeStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    let content = "受试者编号,量表,总分,严重程度,评估时间\n";
    content += `${subjectId.value},PHQ-9,${score},${getPhq9Severity(score)},${timeStr}\n`;
    downloadFile(content, `${subjectId.value}_PHQ9_${dateStr}.csv`);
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
  }

  return { subjectId, phq9Score, dassScores, drawings, penDataMap, saveDrawing, savePenData, exportAllData, getPhq9Severity };
});
