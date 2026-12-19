import { CanvasCropper } from './cropper.js';
import {
  fetchAvailableGeminiModels,
  runGeminiOcr,
  runTesseractOcr,
  tidyOcrText,
} from './ocr.js';

const STORAGE_KEYS = {
  apiKey: 'screenOcr.geminiApiKey',
  model: 'screenOcr.geminiModel',
  engine: 'screenOcr.engine',
  lang: 'screenOcr.lang',
  format: 'screenOcr.format',
  autoCopy: 'screenOcr.autoCopy',
  history: 'screenOcr.history',
  bannerDismissed: 'screenOcr.ipadBannerDismissed',
};

const MAX_HISTORY = 20;

const els = {
  engineBadge: document.getElementById('engineBadge'),
  ipadBanner: document.getElementById('ipadBanner'),
  btnDismissBanner: document.getElementById('btnDismissBanner'),
  btnCapture: document.getElementById('btnCapture'),
  btnPaste: document.getElementById('btnPaste'),
  fileInput: document.getElementById('fileInput'),
  cameraInput: document.getElementById('cameraInput'),
  btnSample: document.getElementById('btnSample'),

  canvasContainer: document.getElementById('canvasContainer'),
  canvasScroll: document.getElementById('canvasScroll'),
  canvasSizer: document.getElementById('canvasSizer'),
  imageCanvas: document.getElementById('imageCanvas'),
  emptyState: document.getElementById('emptyState'),
  captureSupportHint: document.getElementById('captureSupportHint'),
  dropOverlay: document.getElementById('dropOverlay'),
  selectionInfo: document.getElementById('selectionInfo'),

  btnZoomOut: document.getElementById('btnZoomOut'),
  btnZoomFit: document.getElementById('btnZoomFit'),
  btnZoomIn: document.getElementById('btnZoomIn'),
  btnPanMode: document.getElementById('btnPanMode'),
  btnRotate: document.getElementById('btnRotate'),
  btnSelectAll: document.getElementById('btnSelectAll'),
  btnClearSelection: document.getElementById('btnClearSelection'),
  btnRunOcr: document.getElementById('btnRunOcr'),
  btnRunOcrLabel: document.getElementById('btnRunOcrLabel'),

  cropPreviewCanvas: document.getElementById('cropPreviewCanvas'),
  selectEngine: document.getElementById('selectEngine'),
  selectLang: document.getElementById('selectLang'),
  selectFormat: document.getElementById('selectFormat'),
  statusBox: document.getElementById('statusBox'),
  statusText: document.getElementById('statusText'),
  statusPercent: document.getElementById('statusPercent'),
  progressBar: document.getElementById('progressBar'),
  errorBox: document.getElementById('errorBox'),
  errorText: document.getElementById('errorText'),
  btnFallbackTesseract: document.getElementById('btnFallbackTesseract'),
  resultText: document.getElementById('resultText'),
  charCount: document.getElementById('charCount'),
  chkAutoCopy: document.getElementById('chkAutoCopy'),
  btnTidyText: document.getElementById('btnTidyText'),
  btnClearResult: document.getElementById('btnClearResult'),
  btnCopyResult: document.getElementById('btnCopyResult'),

  btnSettings: document.getElementById('btnSettings'),
  settingsDialog: document.getElementById('settingsDialog'),
  settingsForm: document.getElementById('settingsForm'),
  inputApiKey: document.getElementById('inputApiKey'),
  btnToggleKeyVis: document.getElementById('btnToggleKeyVis'),
  selectGeminiModel: document.getElementById('selectGeminiModel'),
  inputCustomModel: document.getElementById('inputCustomModel'),
  btnFetchModels: document.getElementById('btnFetchModels'),
  modelStatusMsg: document.getElementById('modelStatusMsg'),
  btnDeleteApiKey: document.getElementById('btnDeleteApiKey'),

  btnHistory: document.getElementById('btnHistory'),
  historyDialog: document.getElementById('historyDialog'),
  historyList: document.getElementById('historyList'),
  btnClearHistory: document.getElementById('btnClearHistory'),

  toast: document.getElementById('toast'),
};

const isIPadOrIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const supportsDisplayMedia = Boolean(
  navigator.mediaDevices &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function'
);

let toastTimer = null;
let isProcessing = false;

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 2400);
}

function getSettings() {
  return {
    apiKey: localStorage.getItem(STORAGE_KEYS.apiKey) || '',
    model: localStorage.getItem(STORAGE_KEYS.model) || 'gemini-flash-latest',
    engine: localStorage.getItem(STORAGE_KEYS.engine) || 'auto',
    lang: localStorage.getItem(STORAGE_KEYS.lang) || 'jpn+eng',
    format: localStorage.getItem(STORAGE_KEYS.format) || 'raw',
    autoCopy: localStorage.getItem(STORAGE_KEYS.autoCopy) === 'true',
  };
}

function resolveEffectiveEngine() {
  const { apiKey, engine } = getSettings();
  if (engine === 'tesseract') return 'tesseract';
  if (engine === 'gemini') return 'gemini';
  return apiKey.trim() ? 'gemini' : 'tesseract';
}

function updateEngineBadge() {
  const { apiKey, engine } = getSettings();
  const effective = resolveEffectiveEngine();
  if (effective === 'gemini') {
    els.engineBadge.textContent =
      engine === 'auto' ? '自動 → Gemini API' : 'Gemini API';
    els.engineBadge.className = 'badge badge-gemini';
  } else if (engine === 'gemini' && !apiKey.trim()) {
    els.engineBadge.textContent = 'Gemini（キー未設定）';
    els.engineBadge.className = 'badge badge-neutral';
  } else {
    els.engineBadge.textContent =
      engine === 'auto' ? '自動 → ブラウザOCR' : 'ブラウザOCR';
    els.engineBadge.className = 'badge badge-local';
  }
}

function updateCharCount() {
  const len = els.resultText.value.length;
  els.charCount.textContent = `${len.toLocaleString()} 文字`;
}

const cropper = new CanvasCropper({
  canvas: els.imageCanvas,
  container: els.canvasContainer,
  scrollEl: els.canvasScroll,
  sizerEl: els.canvasSizer,
  previewCanvas: els.cropPreviewCanvas,
  onChange: ({
    hasImage,
    selection,
    imageWidth,
    imageHeight,
    zoom,
    interactionMode,
  }) => {
    const controls = [
      els.btnZoomOut,
      els.btnZoomFit,
      els.btnZoomIn,
      els.btnPanMode,
      els.btnRotate,
      els.btnSelectAll,
      els.btnRunOcr,
    ];
    controls.forEach((btn) => {
      btn.disabled = !hasImage || isProcessing;
    });
    els.btnClearSelection.disabled = !hasImage || !selection || isProcessing;

    const isPan = interactionMode === 'pan';
    els.btnPanMode.classList.toggle('is-active', hasImage && isPan);
    els.btnPanMode.setAttribute('aria-pressed', String(hasImage && isPan));

    if (!hasImage) {
      els.canvasContainer.classList.remove('has-image');
      els.emptyState.classList.remove('hidden');
      els.selectionInfo.textContent = '画像未読込';
      els.btnRunOcrLabel.textContent = '選択範囲をOCR';
      return;
    }

    els.canvasContainer.classList.add('has-image');
    els.emptyState.classList.add('hidden');

    const zoomTag = Math.abs(zoom - 1) > 0.02 ? ` (${Math.round(zoom * 100)}%)` : '';
    if (selection) {
      els.selectionInfo.textContent = `選択: ${selection.w} × ${selection.h} px${zoomTag}`;
      els.btnRunOcrLabel.textContent = '選択範囲をOCR';
    } else {
      els.selectionInfo.textContent = `全体: ${imageWidth} × ${imageHeight} px${zoomTag}`;
      els.btnRunOcrLabel.textContent = '画像全体をOCR';
    }
  },
});

function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      cropper.setImage(img);
      hideError();
      resolve();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('画像の読み込みに失敗しました。'));
    };
    img.src = url;
  });
}

async function handleScreenCapture() {
  if (!supportsDisplayMedia) {
    showToast('このブラウザでは直接画面キャプチャに対応していません。');
    return;
  }

  let stream = null;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { cursor: 'never' },
      audio: false,
    });

    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;

    await new Promise((resolve) => {
      video.onloadedmetadata = () => resolve();
    });
    await video.play();

    // Wait one animation frame so the first video frame is painted
    await new Promise((resolve) => requestAnimationFrame(resolve));

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    cropper.setImage(canvas);
    hideError();
    showToast('画面をキャプチャしました。範囲をドラッグして指定してください');
  } catch (err) {
    if (err?.name !== 'AbortError' && err?.name !== 'NotAllowedError') {
      showError(`画面キャプチャに失敗しました: ${err?.message || err}`);
    }
  } finally {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }
  }
}

async function handlePasteButton() {
  if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
    showToast('キーボードの Ctrl+V / Cmd+V または画像選択をご利用ください');
    return;
  }

  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imageType = item.types.find((t) => t.startsWith('image/'));
      if (imageType) {
        const blob = await item.getType(imageType);
        await loadImageFromBlob(blob);
        showToast('クリップボードから画像を読み込みました');
        return;
      }
    }
    showToast('クリップボードに画像が見つかりませんでした');
  } catch (err) {
    if (err?.name === 'NotAllowedError') {
      showToast('貼り付けが許可されませんでした。再度お試しください');
    } else {
      showToast('画像を取得できませんでした。Ctrl+V / Cmd+V もお試しください');
    }
  }
}

function loadSampleImage() {
  const c = document.createElement('canvas');
  c.width = 960;
  c.height = 540;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.fillStyle = '#4f46e5';
  ctx.fillRect(0, 0, c.width, 76);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText('Screen OCR サンプル画像 / Sample Document', 36, 48);

  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.fillRect(36, 108, 888, 170);
  ctx.strokeRect(36, 108, 888, 170);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 24px sans-serif';
  ctx.fillText('日本語テキストのサンプル領域', 60, 152);
  ctx.fillStyle = '#334155';
  ctx.font = '22px sans-serif';
  ctx.fillText(
    'ドラッグして画面の一部だけを指定し、文字起こしできます。',
    60,
    198
  );
  ctx.fillText(
    'iPadではSafariの「共有」→「ホーム画面に追加」でPWA化できます。',
    60,
    240
  );

  ctx.fillStyle = '#eef2ff';
  ctx.strokeStyle = '#a5b4fc';
  ctx.fillRect(36, 306, 888, 190);
  ctx.strokeRect(36, 306, 888, 190);

  ctx.fillStyle = '#1e1b4b';
  ctx.font = 'bold 24px sans-serif';
  ctx.fillText('English & Mixed Text Region', 60, 352);
  ctx.font = '22px sans-serif';
  ctx.fillText(
    'Hybrid Mode: Free browser OCR (Tesseract.js) + Gemini API.',
    60,
    398
  );
  ctx.fillText(
    'Order ID: OCR-2026-1211 / Total: $0.00 (Free Tier Compatible)',
    60,
    442
  );

  cropper.setImage(c);
  hideError();
  showToast('サンプル画像を読み込みました');
}

function setProgress(status, progress) {
  els.statusBox.classList.remove('hidden');
  els.statusText.textContent = status;
  const pct = Math.round((progress || 0) * 100);
  els.statusPercent.textContent = `${pct}%`;
  els.progressBar.style.width = `${pct}%`;
}

function hideProgress() {
  els.statusBox.classList.add('hidden');
  els.progressBar.style.width = '0%';
}

function showError(message, showFallback = false) {
  els.errorText.textContent = message;
  els.errorBox.classList.remove('hidden');
  els.btnFallbackTesseract.classList.toggle('hidden', !showFallback);
}

function hideError() {
  els.errorBox.classList.add('hidden');
  els.btnFallbackTesseract.classList.add('hidden');
}

async function copyToClipboard(text) {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    els.resultText.select();
    return document.execCommand('copy');
  }
}

function saveToHistory({ text, engineLabel }) {
  if (!text) return;
  let items = [];
  try {
    items = JSON.parse(localStorage.getItem(STORAGE_KEYS.history) || '[]');
  } catch {
    items = [];
  }
  items.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    engine: engineLabel,
    text,
  });
  localStorage.setItem(
    STORAGE_KEYS.history,
    JSON.stringify(items.slice(0, MAX_HISTORY))
  );
}

async function executeOcr(forceEngine = null) {
  if (isProcessing || !cropper.hasImage()) return;

  const targetCanvas = cropper.exportTargetCanvas();
  if (!targetCanvas) return;

  const settings = getSettings();
  const engine = forceEngine || resolveEffectiveEngine();

  if (engine === 'gemini' && !settings.apiKey.trim()) {
    showError(
      'Gemini API キーが未設定です。「設定 / APIキー」から入力するか、ブラウザOCRをご使用ください。',
      true
    );
    return;
  }

  isProcessing = true;
  els.btnRunOcr.disabled = true;
  hideError();
  setProgress('準備中...', 0.05);

  try {
    let text = '';
    if (engine === 'gemini') {
      text = await runGeminiOcr(targetCanvas, {
        apiKey: settings.apiKey,
        model: settings.model,
        lang: settings.lang,
        format: settings.format,
        onProgress: ({ status, progress }) => setProgress(status, progress),
      });
    } else {
      text = await runTesseractOcr(targetCanvas, {
        lang: settings.lang,
        format: settings.format,
        onProgress: ({ status, progress }) => setProgress(status, progress),
      });
    }

    els.resultText.value = text;
    updateCharCount();

    if (!text) {
      showToast('文字が検出されませんでした。範囲を少し広げてお試しください');
    } else {
      const engineLabel =
        engine === 'gemini' ? `Gemini (${settings.model})` : 'ブラウザOCR';
      saveToHistory({ text, engineLabel });

      if (settings.autoCopy) {
        const ok = await copyToClipboard(text);
        showToast(
          ok
            ? '文字起こし完了（クリップボードにコピーしました）'
            : '文字起こしが完了しました'
        );
      } else {
        showToast('文字起こしが完了しました');
      }
    }
  } catch (err) {
    showError(err?.message || '文字起こし中にエラーが発生しました。', engine === 'gemini');
  } finally {
    isProcessing = false;
    els.btnRunOcr.disabled = !cropper.hasImage();
    setTimeout(hideProgress, 600);
  }
}

function renderHistory() {
  let items = [];
  try {
    items = JSON.parse(localStorage.getItem(STORAGE_KEYS.history) || '[]');
  } catch {
    items = [];
  }

  els.historyList.innerHTML = '';
  if (items.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'history-empty';
    empty.textContent = 'まだ文字起こし履歴はありません。';
    els.historyList.appendChild(empty);
    return;
  }

  for (const item of items) {
    const card = document.createElement('div');
    card.className = 'history-item';

    const head = document.createElement('div');
    head.className = 'history-item-head';
    const dt = new Date(item.createdAt).toLocaleString('ja-JP');
    const left = document.createElement('span');
    left.textContent = dt;
    const right = document.createElement('span');
    right.textContent = item.engine || 'OCR';
    head.append(left, right);

    const body = document.createElement('p');
    body.className = 'history-item-text';
    body.textContent = item.text;

    const actions = document.createElement('div');
    actions.className = 'history-item-actions';

    const btnLoad = document.createElement('button');
    btnLoad.type = 'button';
    btnLoad.className = 'btn btn-xs btn-ghost';
    btnLoad.textContent = '結果欄に戻す';
    btnLoad.addEventListener('click', () => {
      els.resultText.value = item.text;
      updateCharCount();
      els.historyDialog.close();
      showToast('履歴から読み込みました');
    });

    const btnCopy = document.createElement('button');
    btnCopy.type = 'button';
    btnCopy.className = 'btn btn-xs btn-primary-soft';
    btnCopy.textContent = 'コピー';
    btnCopy.addEventListener('click', async () => {
      await copyToClipboard(item.text);
      showToast('コピーしました');
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn btn-xs btn-danger-soft';
    btnDel.textContent = '削除';
    btnDel.addEventListener('click', () => {
      const next = items.filter((x) => x.id !== item.id);
      localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(next));
      renderHistory();
    });

    actions.append(btnLoad, btnCopy, btnDel);
    card.append(head, body, actions);
    els.historyList.appendChild(card);
  }
}

function syncSettingsModal() {
  const { apiKey, model } = getSettings();
  els.inputApiKey.value = apiKey;
  els.modelStatusMsg.textContent = '';

  const options = Array.from(els.selectGeminiModel.options).map((o) => o.value);
  if (options.includes(model)) {
    els.selectGeminiModel.value = model;
    els.inputCustomModel.classList.add('hidden');
  } else {
    els.selectGeminiModel.value = 'custom';
    els.inputCustomModel.value = model;
    els.inputCustomModel.classList.remove('hidden');
  }
}

function initUI() {
  const settings = getSettings();
  els.selectEngine.value = settings.engine;
  els.selectLang.value = settings.lang;
  els.selectFormat.value = settings.format;
  els.chkAutoCopy.checked = settings.autoCopy;
  updateEngineBadge();
  updateCharCount();

  if (!supportsDisplayMedia) {
    els.btnCapture.classList.add('hidden');
    els.captureSupportHint.textContent =
      '※ この環境（iPad/モバイル等）では画面直接キャプチャ非対応のため、「貼り付け」「画像を選択」「カメラ」をご使用ください。';
  } else {
    els.captureSupportHint.textContent =
      'PCでは「画面キャプチャ」からそのまま画面の一部を切り抜けます。';
  }

  if (
    isIPadOrIOS &&
    localStorage.getItem(STORAGE_KEYS.bannerDismissed) !== 'true'
  ) {
    els.ipadBanner.classList.remove('hidden');
  }
}

// Event bindings
els.btnDismissBanner.addEventListener('click', () => {
  els.ipadBanner.classList.add('hidden');
  localStorage.setItem(STORAGE_KEYS.bannerDismissed, 'true');
});

els.btnCapture.addEventListener('click', handleScreenCapture);
els.btnPaste.addEventListener('click', handlePasteButton);
els.btnSample.addEventListener('click', loadSampleImage);

const handleFileChange = async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    await loadImageFromBlob(file);
    showToast('画像を読み込みました');
  } catch (err) {
    showError(err.message);
  }
};
els.fileInput.addEventListener('change', handleFileChange);
els.cameraInput.addEventListener('change', handleFileChange);

// Global clipboard paste (Ctrl+V / Cmd+V)
document.addEventListener('paste', async (e) => {
  const activeTag = document.activeElement?.tagName;
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      e.preventDefault();
      const blob = item.getAsFile();
      if (blob) {
        await loadImageFromBlob(blob);
        showToast('クリップボードから画像を貼り付けました');
      }
      return;
    }
  }
});

// Drag & drop support (PC & iPad Split View)
let dragDepth = 0;
document.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  dragDepth += 1;
  els.dropOverlay.classList.remove('hidden');
});
document.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types?.includes('Files')) {
    e.preventDefault();
  }
});
document.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) els.dropOverlay.classList.add('hidden');
});
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  els.dropOverlay.classList.add('hidden');
  const file = Array.from(e.dataTransfer?.files || []).find((f) =>
    f.type.startsWith('image/')
  );
  if (file) {
    await loadImageFromBlob(file);
    showToast('ドロップされた画像を読み込みました');
  }
});

// Editor buttons
els.btnZoomIn.addEventListener('click', () => cropper.zoomBy(1.25));
els.btnZoomOut.addEventListener('click', () => cropper.zoomBy(0.8));
els.btnZoomFit.addEventListener('click', () => cropper.resetView());
els.btnPanMode.addEventListener('click', () => {
  const next = cropper.interactionMode === 'pan' ? 'select' : 'pan';
  cropper.setInteractionMode(next);
  showToast(
    next === 'pan'
      ? '移動モード：ドラッグで拡大画像をスクロールできます'
      : '範囲選択モード：ドラッグで切り抜き範囲を指定できます'
  );
});
els.btnRotate.addEventListener('click', () => cropper.rotate90());
els.btnSelectAll.addEventListener('click', () => cropper.selectAll());
els.btnClearSelection.addEventListener('click', () => cropper.clearSelection());
els.btnRunOcr.addEventListener('click', () => executeOcr());
els.btnFallbackTesseract.addEventListener('click', () => executeOcr('tesseract'));

// OCR options persistence
els.selectEngine.addEventListener('change', () => {
  localStorage.setItem(STORAGE_KEYS.engine, els.selectEngine.value);
  updateEngineBadge();
});
els.selectLang.addEventListener('change', () => {
  localStorage.setItem(STORAGE_KEYS.lang, els.selectLang.value);
});
els.selectFormat.addEventListener('change', () => {
  localStorage.setItem(STORAGE_KEYS.format, els.selectFormat.value);
});
els.chkAutoCopy.addEventListener('change', () => {
  localStorage.setItem(STORAGE_KEYS.autoCopy, String(els.chkAutoCopy.checked));
});

// Result actions
els.resultText.addEventListener('input', updateCharCount);
els.btnTidyText.addEventListener('click', () => {
  if (!els.resultText.value.trim()) return;
  els.resultText.value = tidyOcrText(els.resultText.value);
  updateCharCount();
  showToast('改行・空白を整形しました');
});
els.btnClearResult.addEventListener('click', () => {
  els.resultText.value = '';
  updateCharCount();
});
els.btnCopyResult.addEventListener('click', async () => {
  if (!els.resultText.value) {
    showToast('コピーするテキストがありません');
    return;
  }
  const ok = await copyToClipboard(els.resultText.value);
  showToast(ok ? 'クリップボードにコピーしました' : 'コピーに失敗しました');
});

// Modals
document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById(btn.dataset.closeDialog)?.close();
  });
});

els.btnSettings.addEventListener('click', () => {
  syncSettingsModal();
  els.settingsDialog.showModal();
});

els.btnToggleKeyVis.addEventListener('click', () => {
  const isPwd = els.inputApiKey.type === 'password';
  els.inputApiKey.type = isPwd ? 'text' : 'password';
});

els.selectGeminiModel.addEventListener('change', () => {
  const isCustom = els.selectGeminiModel.value === 'custom';
  els.inputCustomModel.classList.toggle('hidden', !isCustom);
});

els.btnFetchModels.addEventListener('click', async () => {
  const key = els.inputApiKey.value.trim();
  els.modelStatusMsg.textContent = '利用可能なモデルを取得中...';
  try {
    const models = await fetchAvailableGeminiModels(key);
    if (models.length === 0) {
      els.modelStatusMsg.textContent = '利用可能なモデルが見つかりませんでした。';
      return;
    }

    const currentVal =
      els.selectGeminiModel.value === 'custom'
        ? els.inputCustomModel.value.trim()
        : els.selectGeminiModel.value;

    els.selectGeminiModel.innerHTML = '';
    for (const m of models) {
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = m;
      els.selectGeminiModel.appendChild(opt);
    }
    const customOpt = document.createElement('option');
    customOpt.value = 'custom';
    customOpt.textContent = 'カスタムモデル名を入力...';
    els.selectGeminiModel.appendChild(customOpt);

    if (models.includes(currentVal)) {
      els.selectGeminiModel.value = currentVal;
    } else {
      const flashDefault =
        models.find((m) => m.includes('flash')) || models[0];
      els.selectGeminiModel.value = flashDefault;
    }
    els.inputCustomModel.classList.add('hidden');
    els.modelStatusMsg.textContent = `${models.length} 件のモデルを取得しました。`;
  } catch (err) {
    els.modelStatusMsg.textContent = `取得失敗: ${err.message}`;
  }
});

els.settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const key = els.inputApiKey.value.trim();
  const model =
    els.selectGeminiModel.value === 'custom'
      ? els.inputCustomModel.value.trim() || 'gemini-flash-latest'
      : els.selectGeminiModel.value;

  if (key) {
    localStorage.setItem(STORAGE_KEYS.apiKey, key);
  } else {
    localStorage.removeItem(STORAGE_KEYS.apiKey);
  }
  localStorage.setItem(STORAGE_KEYS.model, model);

  updateEngineBadge();
  els.settingsDialog.close();
  showToast(key ? '設定とAPIキーを保存しました' : '設定を保存しました');
});

els.btnDeleteApiKey.addEventListener('click', () => {
  localStorage.removeItem(STORAGE_KEYS.apiKey);
  els.inputApiKey.value = '';
  updateEngineBadge();
  showToast('APIキーを削除しました');
});

els.btnHistory.addEventListener('click', () => {
  renderHistory();
  els.historyDialog.showModal();
});

els.btnClearHistory.addEventListener('click', () => {
  localStorage.removeItem(STORAGE_KEYS.history);
  renderHistory();
  showToast('履歴を削除しました');
});

// Service Worker registration
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // SW requires HTTPS or localhost; silently ignore if opened via file://
    });
  });
}

initUI();
