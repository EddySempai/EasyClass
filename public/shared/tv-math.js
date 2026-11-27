/**
 * Shared pure geometry math for rendering the phone camera on a 16:9 TV
 * and matching the phone's WYSIWYG preview + normalized annotations.
 */

export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function normalizeRotation(deg) {
  const num = Number(deg) || 0;
  const mod = ((Math.round(num / 90) * 90) % 360 + 360) % 360;
  return mod;
}

/**
 * Compute effective upright width/height and aspect ratio after rotation.
 */
export function computeEffectiveSize(videoW, videoH, rotation) {
  const safeW = Math.max(1, Number(videoW) || 1280);
  const safeH = Math.max(1, Number(videoH) || 720);
  const rot = normalizeRotation(rotation);
  const swapped = rot === 90 || rot === 270;
  const effW = swapped ? safeH : safeW;
  const effH = swapped ? safeW : safeH;
  return { effW, effH, aspect: effW / effH, rotation: rot };
}

/**
 * Calculate the exact scale, pan limits, pixel offsets, and CSS transform string
 * so a video of intrinsic size (videoW x videoH) fills or fits (stageW x stageH).
 *
 * Notice transform order in CSS (applied right-to-left around element center):
 *   translate(calc(-50% + tx), calc(-50% + ty)) scale(totalScale) scaleX(mirrorSign) rotate(rot)
 * Placing scaleX(mirrorSign) before/outside rotate(rot) mirrors left-right in TV screen space.
 */
export function computeStageTransform({
  videoW,
  videoH,
  stageW,
  stageH,
  rotation = 0,
  mirror = false,
  fitMode = 'cover',
  zoom = 1,
  panX = 0,
  panY = 0,
}) {
  const safeStageW = Math.max(1, Number(stageW) || 1920);
  const safeStageH = Math.max(1, Number(stageH) || 1080);
  const { effW, effH, rotation: rot } = computeEffectiveSize(videoW, videoH, rotation);

  const safeZoom = clamp(Number(zoom) || 1, 1, 6);
  const baseScale =
    fitMode === 'contain'
      ? Math.min(safeStageW / effW, safeStageH / effH)
      : Math.max(safeStageW / effW, safeStageH / effH);

  const totalScale = baseScale * safeZoom;
  const dispW = effW * totalScale;
  const dispH = effH * totalScale;

  const overflowX = Math.max(0, (dispW - safeStageW) / 2);
  const overflowY = Math.max(0, (dispH - safeStageH) / 2);

  const clampedPanX = clamp(Number(panX) || 0, -1, 1);
  const clampedPanY = clamp(Number(panY) || 0, -1, 1);

  const offsetX = clampedPanX * overflowX;
  const offsetY = clampedPanY * overflowY;
  const mirrorSign = mirror ? -1 : 1;

  const cssTransform = `translate(calc(-50% + ${offsetX.toFixed(2)}px), calc(-50% + ${offsetY.toFixed(2)}px)) scale(${totalScale.toFixed(5)}) scaleX(${mirrorSign}) rotate(${rot}deg)`;

  return {
    effW,
    effH,
    baseScale,
    totalScale,
    dispW,
    dispH,
    overflowX,
    overflowY,
    offsetX,
    offsetY,
    rotation: rot,
    mirrorSign,
    cssTransform,
  };
}

/**
 * Convert pointer client coordinates inside a stage bounding rect into normalized [0, 1] coordinates.
 */
export function clientPointToNormalized(clientX, clientY, rect) {
  const w = Math.max(1, rect?.width || 1);
  const h = Math.max(1, rect?.height || 1);
  return {
    x: clamp((clientX - (rect?.left || 0)) / w, 0, 1),
    y: clamp((clientY - (rect?.top || 0)) / h, 0, 1),
  };
}
