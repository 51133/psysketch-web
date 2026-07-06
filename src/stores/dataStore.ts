import { defineStore } from 'pinia';
import { ref } from 'vue';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export const useDataStore = defineStore('data', () => {
  const subjectId = ref('');
  const phq9Score = ref(0);
  const phq9Answers = ref<number[]>([]);
  const drawings = ref<any[]>([]);
  const taskMetadata = ref<any[]>([]);
  // 结构优化：同时包裹智能笔数据与其对应的关卡公共零点
  const penDataMap = ref<Record<string, { frames: any[], startTime: number, metadata?: any }>>({});

  function setTaskMetadata(tasks: any[]) {
    taskMetadata.value = tasks.map((task) => ({
      id: task.id,
      name: task.name,
      module: task.module || '',
      construct: task.construct || '',
      literature: task.literature || '',
      primarySensors: Array.isArray(task.primarySensors) ? task.primarySensors.join('|') : '',
      primaryFeatures: Array.isArray(task.primaryFeatures) ? task.primaryFeatures.join('|') : '',
      required: task.required ? 'yes' : 'no',
      type: task.type || '',
      guide: task.guide || '',
      trials: task.trials || 1,
      duration: task.duration || '',
    }));
  }

  function saveDrawing(taskId: string, points: any[], startTime: number, metadata: any = {}) {
    drawings.value.push({ task: taskId, data: points, startTime: startTime, metadata });
  }

  function savePenData(taskId: string, frames: any[], startTime: number, metadata: any = {}) {
    console.log(`[Store] 成功保存任务 ${taskId} 的智能笔数据，共 ${frames.length} 帧！`);
    penDataMap.value[taskId] = { frames, startTime, metadata };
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

  function getRunMetadata(record: any, taskRunId: string) {
    return {
      taskRunId,
      baseTaskId: record?.metadata?.baseTaskId || taskRunId.replace(/_Trial\d+$/, ''),
      trialIndex: record?.metadata?.trialIndex || 1,
      trialTotal: record?.metadata?.trialTotal || 1,
      stimulusSet: record?.metadata?.stimulusSet || '',
      stimulusId: record?.metadata?.stimulusId || '',
      stimulusLabel: record?.metadata?.stimulusLabel || '',
      stimulusIndex: record?.metadata?.stimulusIndex || '',
      stimulusRepeatIndex: record?.metadata?.stimulusRepeatIndex || '',
    };
  }

  async function exportAllData() {
    if (drawings.value.length === 0 && Object.keys(penDataMap.value).length === 0) {
      return alert("数据为空，请先完成实验！");
    }

    const timeOffset = Date.now() - performance.now(); 
    const today = new Date();
    const dateStr = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;

    let megaCsv = ""; 

    // ================= 0. 实验任务元数据 =================
    if (taskMetadata.value.length > 0) {
      megaCsv += "=============== 实验任务元数据 (Task Metadata) ===============\n";
      megaCsv += "任务ID,任务名,模块,目标构念,文献依据,主要传感器,主要特征,是否必做,任务类型,引导模板,重复次数,固定时长(s)\n";
      taskMetadata.value.forEach((task) => {
        megaCsv += `${task.id},"${task.name}",${task.module},${task.construct},"${task.literature}",${task.primarySensors},${task.primaryFeatures},${task.required},${task.type},${task.guide},${task.trials},${task.duration}\n`;
      });
      megaCsv += "\n\n";
    }
    
    // ================= 1. 平板绘图数据 =================
    if (drawings.value.length > 0) {
      megaCsv += "=============== 平板绘图数据 (Canvas Drawings) ===============\n";
      megaCsv += "任务运行ID,基础任务ID,重复序号,重复总数,刺激集,刺激ID,刺激名称,刺激序号,刺激重复序号,采样序号,绝对时间戳(ms),相对时间轴(ms),系统标准时间,相对秒表时间,X,Y,压力,倾角,状态,设备,SDST格ID,SDST行,SDST列,SDST符号,SDST正确数字,点击同步序号\n";
      drawings.value.forEach((record) => {
        if (record.data.length === 0) return;
        const run = getRunMetadata(record, record.task);
        record.data.forEach((p: any, i: number) => {
          const absTime = timeOffset + p.t; 
          const relTime = p.t - record.startTime; // 核心修复：统一减去该任务关卡的全局零点         
          megaCsv += `${run.taskRunId},${run.baseTaskId},${run.trialIndex},${run.trialTotal},${run.stimulusSet},${run.stimulusId},"${run.stimulusLabel}",${run.stimulusIndex},${run.stimulusRepeatIndex},${i + 1},${absTime.toFixed(2)},${relTime.toFixed(2)},"${formatSystemTime(absTime)}","${formatRelativeTime(relTime)}",${p.x},${p.y},${p.p?.toFixed(4) || 0},${p.tilt || 0},${p.status || ''},${p.device || ''},${p.sdstItemId || ''},${p.sdstRow || ''},${p.sdstCol || ''},${p.sdstSymbol || ''},${p.sdstCorrectDigit || ''},${p.tapIndex || ''}\n`;
        });
      });
      megaCsv += "\n\n";
    }

    const sdstRecords = drawings.value.filter((record: any) => record.metadata?.sdstItems?.length);
    if (sdstRecords.length > 0) {
      megaCsv += "=============== SDST呈现序列与正确答案 (SDST Item Map) ===============\n";
      megaCsv += "任务运行ID,基础任务ID,重复序号,重复总数,刺激集,刺激ID,刺激名称,刺激序号,刺激重复序号,格ID,呈现序号,行,列,符号,正确数字\n";
      sdstRecords.forEach((record: any) => {
        const run = getRunMetadata(record, record.task);
        record.metadata.sdstItems.forEach((item: any, idx: number) => {
          megaCsv += `${run.taskRunId},${run.baseTaskId},${run.trialIndex},${run.trialTotal},${run.stimulusSet},${run.stimulusId},"${run.stimulusLabel}",${run.stimulusIndex},${run.stimulusRepeatIndex},${item.itemId},${idx + 1},${item.row},${item.col},${item.symbol},${item.correctDigit}\n`;
        });
      });
      megaCsv += "\n\n";
    }

    // ================= 2. 智能笔原生数据 =================
    const penTaskIds = Object.keys(penDataMap.value);
    if (penTaskIds.length > 0) {
      megaCsv += "=============== 智能笔传感器数据 (Smart Pen BLE) ===============\n";
      megaCsv += "任务运行ID,基础任务ID,重复序号,重复总数,刺激集,刺激ID,刺激名称,刺激序号,刺激重复序号,采样序号,绝对时间戳(ms),相对时间轴(ms),系统标准时间,相对秒表时间,PR1(V),PR2(V),PR3(V),PE1(V),PE2(V),PE3(V),角度X(°),角度Y(°),角度Z(°),加速度X,加速度Y,加速度Z\n";
      
      penTaskIds.forEach(taskId => {
        const item = penDataMap.value[taskId];
        if (!item || !item.frames || item.frames.length === 0) return;
        const run = getRunMetadata(item, taskId);
        
        item.frames.forEach((f: any, i: number) => {
          const absTime = timeOffset + f.timestamp; // 单调时钟完美还原挂钟绝对时间轴         
          const relTime = f.timestamp - item.startTime; // 核心修复：减去与画板一模一样的关卡零点      
          megaCsv += `${run.taskRunId},${run.baseTaskId},${run.trialIndex},${run.trialTotal},${run.stimulusSet},${run.stimulusId},"${run.stimulusLabel}",${run.stimulusIndex},${run.stimulusRepeatIndex},${i + 1},${absTime.toFixed(2)},${relTime.toFixed(2)},"${formatSystemTime(absTime)}","${formatRelativeTime(relTime)}",${f.pr1.toFixed(4)},${f.pr2.toFixed(4)},${f.pr3.toFixed(4)},${f.pe1.toFixed(4)},${f.pe2.toFixed(4)},${f.pe3.toFixed(4)},${f.angleX.toFixed(2)},${f.angleY.toFixed(2)},${f.angleZ.toFixed(2)},${f.accelX.toFixed(2)},${f.accelY.toFixed(2)},${f.accelZ.toFixed(2)}\n`;
        });
      });
      megaCsv += "\n\n";
    }

    // ================= 3. 量表数据 =================
    megaCsv += "=============== 临床问卷量表 (PHQ-9) ===============\n";
    megaCsv += "受试者编号,量表,总分,严重程度\n";
    megaCsv += `${subjectId.value || 'Subject'},PHQ-9,${phq9Score.value},${getPhq9Severity(phq9Score.value)}\n`;

    if (phq9Answers.value.length > 0) {
      megaCsv += "\n=============== PHQ-9 条目级数据 ===============\n";
      megaCsv += "受试者编号,量表,题号,得分\n";
      phq9Answers.value.forEach((score, idx) => {
        megaCsv += `${subjectId.value || 'Subject'},PHQ-9,Q${idx + 1},${score}\n`;
      });
    }

    const fileName = `${subjectId.value || 'Subject'}_PerfectAlignedData_${dateStr}.csv`;
    try {
      const savedTo = await saveCsvFile(megaCsv, fileName);
      setTimeout(() => { alert(`实验完成！数据已保存：\n${savedTo}`); }, 300);
      await shareCsvFile(fileName, savedTo);
    } catch (err: any) {
      console.error('[Export] 文件保存失败，回退到浏览器下载', err);
      downloadFile(megaCsv, fileName);
      setTimeout(() => { alert(`实验完成！文件系统保存失败，已尝试浏览器下载。\n${err?.message || err}`); }, 300);
    }
  }

  async function saveCsvFile(content: string, filename: string): Promise<string> {
    if (!Capacitor.isNativePlatform()) {
      downloadFile(content, filename);
      return `浏览器下载目录/${filename}`;
    }

    const path = `PsySketchExports/${filename}`;
    await Filesystem.writeFile({
      path,
      data: "\uFEFF" + content,
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
      recursive: true,
    });

    const uri = await Filesystem.getUri({
      path,
      directory: Directory.Documents,
    });
    return uri.uri || `Documents/${path}`;
  }

  async function shareCsvFile(filename: string, uri: string) {
    if (!Capacitor.isNativePlatform()) return;

    try {
      const canShare = await Share.canShare();
      if (!canShare.value) return;
      await Share.share({
        title: 'PsySketch实验数据',
        text: `导出实验数据：${filename}`,
        files: [uri],
        dialogTitle: '分享或保存实验CSV数据',
      });
    } catch (err) {
      console.warn('[Export] 分享面板打开失败，文件仍已保存', err);
    }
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

  return { subjectId, phq9Score, phq9Answers, drawings, penDataMap, taskMetadata, setTaskMetadata, saveDrawing, savePenData, exportAllData, getPhq9Severity };
});
