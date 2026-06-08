// 文件路径: src/utils/sampling.ts

export interface Point {
  x: number;
  y: number;
  p: number;
  t: number;
  [key: string]: any; 
}

export function resamplePath(points: Point[], frequency: number = 100): Point[] {
  if (!points || points.length < 2) return points;

  const newPoints: Point[] = [];
  const interval = 1000 / frequency;

  const startTime = points[0]!.t;
  const endTime = points[points.length - 1]!.t;

  for (let t = startTime; t <= endTime; t += interval) {
    let nextIndex = points.findIndex(p => p.t >= t);
    
    if (nextIndex === 0) nextIndex = 1; 
    if (nextIndex === -1) nextIndex = points.length - 1;

    const nextPoint = points[nextIndex];
    const prevPoint = points[nextIndex - 1];

    if (!nextPoint || !prevPoint) continue;

    const timeSpan = nextPoint.t - prevPoint.t;
    const ratio = timeSpan === 0 ? 0 : (t - prevPoint.t) / timeSpan;

    // 1. 坐标 (X, Y) 依然使用【线性插值】，保证轨迹顺滑
    const newX = prevPoint.x + (nextPoint.x - prevPoint.x) * ratio;
    const newY = prevPoint.y + (nextPoint.y - prevPoint.y) * ratio;

    // 2. 压力 (P) 和 状态 (Status) 的智能判定
    let newP = 0;
    let newStatus = '';

    if (prevPoint.status === nextPoint.status) {
      // 场景 A: 状态没变 (比如一直画，或者一直悬空)
      // 压力可以正常线性过渡 (适用于真实压感笔的轻重变化)
      newP = prevPoint.p + (nextPoint.p - prevPoint.p) * ratio;
      newStatus = prevPoint.status;
    } else {
      // 🌟 场景 B: 状态突变 (刚好在抬笔或落笔的瞬间)
      // 使用【最近邻插值】：时间上离谁近，就继承谁的状态和压力，绝不凭空创造中间值
      if (ratio < 0.5) {
        newP = prevPoint.p;
        newStatus = prevPoint.status;
      } else {
        newP = nextPoint.p;
        newStatus = nextPoint.status;
      }
    }

    newPoints.push({
      x: Number(newX.toFixed(2)),
      y: Number(newY.toFixed(2)),
      p: Number(newP.toFixed(4)),
      t: Math.round(t),
      tilt: prevPoint.tilt || 0,
      status: newStatus,          // <--- 使用智能判定的状态
      device: prevPoint.device || 'pen'
    });
  }

  return newPoints;
}