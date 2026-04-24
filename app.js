const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });

const elColor = document.getElementById("color");
const elSize = document.getElementById("size");
const elSizeValue = document.getElementById("sizeValue");
const elPen = document.getElementById("pen");
const elEraser = document.getElementById("eraser");
const elUndo = document.getElementById("undo");
const elRedo = document.getElementById("redo");
const elClear = document.getElementById("clear");
const elSave = document.getElementById("save");
const elStatus = document.getElementById("status");

/** @type {"pen"|"eraser"} */
let tool = "pen";
let brushColor = elColor.value;
let brushSize = Number(elSize.value);

let isDrawing = false;
let last = null; // {x,y}

// view transform (CSS px space)
let panX = 0;
let panY = 0;
let zoom = 1;
let spaceDown = false;
let isPanning = false;
let panStart = null; // {x,y,panX,panY}

// history (undo/redo) - stored in canvas pixel space
const MAX_HISTORY = 40;
/** @type {ImageData[]} */
const undoStack = [];
/** @type {ImageData[]} */
const redoStack = [];

function setStatus(text) {
  elStatus.textContent = text;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function updateUi() {
  elSizeValue.textContent = String(brushSize);
  elUndo.disabled = undoStack.length === 0;
  elRedo.disabled = redoStack.length === 0;
}

function setTool(next) {
  tool = next;
  elPen.classList.toggle("primary", tool === "pen");
  elEraser.classList.toggle("primary", tool === "eraser");
  elPen.setAttribute("aria-pressed", String(tool === "pen"));
  elEraser.setAttribute("aria-pressed", String(tool === "eraser"));
  canvas.style.cursor = tool === "eraser" ? "cell" : "crosshair";
  setStatus(tool === "eraser" ? "消しゴム" : "ペン");
}

function setBrushSize(next) {
  brushSize = clamp(Number(next), 1, 128);
  updateUi();
}

function setBrushColor(next) {
  brushColor = next;
}

function applyViewTransform() {
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.scale(dpr, dpr);
  ctx.translate(panX, panY);
  ctx.scale(zoom, zoom);
}

function resetView() {
  panX = 0;
  panY = 0;
  zoom = 1;
  applyViewTransform();
  setStatus("表示: リセット");
}

function canvasPointFromClient(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const xCss = clientX - rect.left;
  const yCss = clientY - rect.top;
  const xWorld = (xCss - panX) / zoom;
  const yWorld = (yCss - panY) / zoom;
  return { x: xWorld, y: yWorld };
}

function beginStroke(pt) {
  isDrawing = true;
  last = pt;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = brushSize;
  if (tool === "eraser") {
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = "#ffffff";
  } else {
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = brushColor;
  }
  ctx.beginPath();
  ctx.moveTo(pt.x, pt.y);
}

function continueStroke(pt) {
  if (!isDrawing || !last) return;
  ctx.lineTo(pt.x, pt.y);
  ctx.stroke();
  last = pt;
}

function endStroke() {
  if (!isDrawing) return;
  isDrawing = false;
  last = null;
  ctx.closePath();
  pushHistorySnapshot();
}

function pushHistorySnapshot() {
  // snapshot in raw canvas pixel space (no view transform)
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  undoStack.push(img);
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack.length = 0;
  applyViewTransform();
  updateUi();
}

function restoreImageData(img) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.putImageData(img, 0, 0);
  applyViewTransform();
  updateUi();
}

function undo() {
  if (undoStack.length === 0) return;
  const current = snapshotNow();
  const prev = undoStack.pop();
  redoStack.push(current);
  restoreImageData(prev);
  setStatus("戻しました");
}

function redo() {
  if (redoStack.length === 0) return;
  const current = snapshotNow();
  const next = redoStack.pop();
  undoStack.push(current);
  restoreImageData(next);
  setStatus("やり直しました");
}

function snapshotNow() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  applyViewTransform();
  return img;
}

function clearAll() {
  const current = snapshotNow();
  undoStack.push(current);
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack.length = 0;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  applyViewTransform();
  updateUi();
  setStatus("全消去しました");
}

function savePng() {
  // export raw pixels (no transform); already contains white bg
  const url = canvas.toDataURL("image/png");
  const a = document.createElement("a");
  const ts = new Date()
    .toISOString()
    .replaceAll(":", "")
    .replaceAll("-", "")
    .replace("T", "_")
    .slice(0, 15);
  a.download = `sketch_${ts}.png`;
  a.href = url;
  a.click();
  setStatus("PNGを保存しました");
}

function resizeCanvasToDisplaySize() {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.floor(rect.width * dpr));
  const h = Math.max(1, Math.floor(rect.height * dpr));
  if (canvas.width === w && canvas.height === h) return;

  // preserve previous content by drawing into temp canvas
  const tmp = document.createElement("canvas");
  tmp.width = canvas.width || w;
  tmp.height = canvas.height || h;
  const tctx = tmp.getContext("2d", { alpha: false });
  if (canvas.width && canvas.height) {
    tctx.drawImage(canvas, 0, 0);
  } else {
    tctx.fillStyle = "#ffffff";
    tctx.fillRect(0, 0, tmp.width, tmp.height);
  }

  canvas.width = w;
  canvas.height = h;

  // init white background
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // draw old content scaled to new
  ctx.drawImage(tmp, 0, 0, canvas.width, canvas.height);
  applyViewTransform();
  updateUi();
  setStatus(`${Math.round(rect.width)}×${Math.round(rect.height)} に調整`);
}

function onPointerDown(e) {
  canvas.setPointerCapture(e.pointerId);
  const pt = canvasPointFromClient(e.clientX, e.clientY);

  if (spaceDown) {
    isPanning = true;
    panStart = { x: e.clientX, y: e.clientY, panX, panY };
    setStatus("パン: 移動中");
    return;
  }

  beginStroke(pt);
}

function onPointerMove(e) {
  if (isPanning && panStart) {
    panX = panStart.panX + (e.clientX - panStart.x);
    panY = panStart.panY + (e.clientY - panStart.y);
    applyViewTransform();
    return;
  }
  if (!isDrawing) return;
  continueStroke(canvasPointFromClient(e.clientX, e.clientY));
}

function onPointerUp(e) {
  if (isPanning) {
    isPanning = false;
    panStart = null;
    setStatus("パン: 完了");
    return;
  }
  endStroke();
}

function onWheel(e) {
  // pinch trackpad & wheel: zoom around pointer
  e.preventDefault();
  const delta = -e.deltaY;
  const factor = delta > 0 ? 1.08 : 1 / 1.08;
  const nextZoom = clamp(zoom * factor, 0.25, 6);
  if (nextZoom === zoom) return;

  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;

  // keep point under cursor stable
  const wx = (x - panX) / zoom;
  const wy = (y - panY) / zoom;
  zoom = nextZoom;
  panX = x - wx * zoom;
  panY = y - wy * zoom;
  applyViewTransform();
  setStatus(`ズーム: ${Math.round(zoom * 100)}%`);
}

function onKeyDown(e) {
  if (e.code === "Space") {
    spaceDown = true;
    if (!isDrawing) canvas.style.cursor = "grab";
    e.preventDefault();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
    e.preventDefault();
    redo();
  }
  if (e.key === "0" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    resetView();
  }
}

function onKeyUp(e) {
  if (e.code === "Space") {
    spaceDown = false;
    canvas.style.cursor = tool === "eraser" ? "cell" : "crosshair";
    e.preventDefault();
  }
}

// UI wiring
elPen.addEventListener("click", () => setTool("pen"));
elEraser.addEventListener("click", () => setTool("eraser"));
elColor.addEventListener("input", (e) => setBrushColor(e.target.value));
elSize.addEventListener("input", (e) => setBrushSize(e.target.value));
elUndo.addEventListener("click", undo);
elRedo.addEventListener("click", redo);
elClear.addEventListener("click", clearAll);
elSave.addEventListener("click", savePng);

// canvas events
canvas.addEventListener("pointerdown", onPointerDown);
canvas.addEventListener("pointermove", onPointerMove);
canvas.addEventListener("pointerup", onPointerUp);
canvas.addEventListener("pointercancel", onPointerUp);
canvas.addEventListener("wheel", onWheel, { passive: false });

window.addEventListener("keydown", onKeyDown, { passive: false });
window.addEventListener("keyup", onKeyUp, { passive: false });
window.addEventListener("resize", resizeCanvasToDisplaySize);

// init
setTool("pen");
updateUi();
resizeCanvasToDisplaySize();
pushHistorySnapshot();
setStatus("準備完了");
