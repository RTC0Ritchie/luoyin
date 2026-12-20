import { FIELD_W, FIELD_H } from '../core/constants.js';

export function fieldTransform(width, height, topInset = 0) {
  const availableHeight = height - topInset;
  const scale = Math.min(width / FIELD_W, availableHeight / FIELD_H);
  return {
    scale,
    left: (width - FIELD_W * scale) / 2,
    top: topInset + (availableHeight - FIELD_H * scale) / 2,
  };
}

export function eventTimeMs(event) {
  const now = performance.now();
  const stamp = event.timeStamp;
  return stamp <= 0 || Math.abs(stamp - now) > 250 ? now : stamp;
}

export function listenInput(canvas, { down, move, up, pause, topInsetPx }) {
  const active = new Set();
  canvas.style.touchAction = 'none';

  function handle(event) {
    event.preventDefault();
    const { type, pointerId } = event;
    if (type !== 'pointerdown' && !active.has(pointerId)) return;
    if (type === 'pointerup' || type === 'pointercancel') {
      active.delete(pointerId);
      up(pointerId, eventTimeMs(event));
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const { scale, left, top } = fieldTransform(rect.width, rect.height, topInsetPx);
    const x0 = rect.left + left;
    const y0 = rect.top + top;
    if (type === 'pointerdown') {
      try {
        canvas.setPointerCapture(pointerId);
      } catch (error) {
        // 指针可能在事件分发前已被系统取消。
        if (error.name !== 'NotFoundError') throw error;
      }
      const x = (event.clientX - x0) / scale;
      const y = (event.clientY - y0) / scale;
      if (x >= 0 && x <= 110 && y >= 0 && y <= 110) {
        pause();
        return;
      }
      active.add(pointerId);
      down(pointerId, eventTimeMs(event), x, y);
      return;
    }

    const samples = event.getCoalescedEvents?.();
    if (samples?.length) {
      samples.sort((a, b) => a.timeStamp - b.timeStamp);
      for (const sample of samples) {
        move(pointerId, eventTimeMs(sample), (sample.clientX - x0) / scale, (sample.clientY - y0) / scale);
      }
    } else {
      move(pointerId, eventTimeMs(event), (event.clientX - x0) / scale, (event.clientY - y0) / scale);
    }
  }

  const types = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
  for (const type of types) canvas.addEventListener(type, handle, { passive: false });
  return () => {
    for (const type of types) canvas.removeEventListener(type, handle);
    active.clear();
  };
}
