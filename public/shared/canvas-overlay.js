/**
 * Shared annotation strokes, laser dot renderer, visual filter presets,
 * and Safari <dialog closedby="any"> fallback helper.
 */

export const FILTER_CSS = {
  normal: 'none',
  whiteboard: 'contrast(1.36) brightness(1.07) saturate(1.1)',
  'high-contrast': 'grayscale(0.15) contrast(1.72) brightness(1.05)',
};

export function renderOverlayCanvas(canvas, { strokes = [], activeStroke = null, laser = null }) {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.max(1, Math.round(rect.width * dpr));
  const targetH = Math.max(1, Math.round(rect.height * dpr));

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, targetW, targetH);

  const allStrokes = activeStroke ? [...strokes, activeStroke] : strokes;
  for (const stroke of allStrokes) {
    const pts = stroke.points;
    if (!pts || pts.length === 0) continue;

    ctx.save();
    ctx.strokeStyle = stroke.color || '#ef4444';
    ctx.fillStyle = stroke.color || '#ef4444';
    ctx.lineWidth = Math.max(2, (stroke.width || 0.005) * targetW);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x * targetW, pts[0].y * targetH, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0].x * targetW, pts[0].y * targetH);
      for (let i = 1; i < pts.length - 1; i++) {
        const midX = ((pts[i].x + pts[i + 1].x) / 2) * targetW;
        const midY = ((pts[i].y + pts[i + 1].y) / 2) * targetH;
        ctx.quadraticCurveTo(pts[i].x * targetW, pts[i].y * targetH, midX, midY);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x * targetW, last.y * targetH);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (laser && laser.active) {
    const lx = laser.x * targetW;
    const ly = laser.y * targetH;
    const radius = Math.max(8, targetW * 0.01);

    ctx.save();
    const grad = ctx.createRadialGradient(lx, ly, radius * 0.15, lx, ly, radius * 2.4);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    grad.addColorStop(0.28, 'rgba(239, 68, 68, 0.95)');
    grad.addColorStop(0.6, 'rgba(239, 68, 68, 0.35)');
    grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(lx, ly, radius * 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

export function installDialogLightDismissFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}
