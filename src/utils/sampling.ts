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

  // 引入游标，避免每次从头查找，解决严重卡顿问题
  let currentIndex = 1;

  for (let t = startTime; t <= endTime; t += interval) {
    while (currentIndex < points.length - 1 && points[currentIndex]!.t < t) {
      currentIndex++;
    }

    const nextPoint = points[currentIndex];
    const prevPoint = points[currentIndex - 1];

    if (!nextPoint || !prevPoint) continue;

    const timeSpan = nextPoint.t - prevPoint.t;
    const ratio = timeSpan === 0 ? 0 : (t - prevPoint.t) / timeSpan;

    const newX = prevPoint.x + (nextPoint.x - prevPoint.x) * ratio;
    const newY = prevPoint.y + (nextPoint.y - prevPoint.y) * ratio;

    let newP = 0;
    let newStatus = '';

    if (prevPoint.status === nextPoint.status) {
      newP = prevPoint.p + (nextPoint.p - prevPoint.p) * ratio;
      newStatus = prevPoint.status;
    } else {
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
      status: newStatus,
      device: prevPoint.device || 'pen'
    });
  }

  return newPoints;
}
