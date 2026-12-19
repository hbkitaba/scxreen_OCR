const TESSERACT_CDN =
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

let tesseractScriptPromise = null;
let cachedWorker = null;
let cachedWorkerLang = null;

const JP_CHAR_CLASS =
  '[\\u3040-\\u309F\\u30A0-\\u30FF\\u4E00-\\u9FFF\\u3400-\\u4DBF\\uF900-\\uFAFF\\u3001-\\u303F\\uFF01-\\uFF60\\uFFE0-\\uFFEEー々〆ヵヶ]';
const JP_WORD_CLASS =
  '[\\u3040-\\u309F\\u30A0-\\u30FF\\u4E00-\\u9FFF\\u3400-\\u4DBF\\uF900-\\uFAFFー々〆ヵヶ]';
const JP_PUNCT_CLASS = '[、。・「」『』【】（）！？：；〜，．]';

const RE_JP_SPACE_JP = new RegExp(
  `(${JP_CHAR_CLASS})[ \\u00A0\\t]+(${JP_CHAR_CLASS})`,
  'g'
);
const RE_PUNCT_SPACE_ALNUM = new RegExp(
  `(${JP_PUNCT_CLASS})[ \\u00A0\\t]+([A-Za-z0-9])`,
  'g'
);
const RE_ALNUM_SPACE_PUNCT = new RegExp(
  `([A-Za-z0-9])[ \\u00A0\\t]+(${JP_PUNCT_CLASS})`,
  'g'
);
const RE_DIGIT_SPACE_JP = new RegExp(
  `([0-9])[ \\u00A0\\t]+(${JP_WORD_CLASS})`,
  'g'
);
const RE_JP_SPACE_DIGIT = new RegExp(
  `(${JP_WORD_CLASS})[ \\u00A0\\t]+([0-9])`,
  'g'
);

/**
 * Remove extraneous spaces inserted between Japanese characters/punctuation by OCR,
 * while preserving spaces between English words.
 * @param {string} text
 * @returns {string}
 */
export function cleanJapaneseSpacing(text) {
  if (!text) return '';
  let result = text;
  let prev;
  // Repeat to collapse overlapping pairs such as "以 前 は"
  do {
    prev = result;
    result = result.replace(RE_JP_SPACE_JP, '$1$2');
  } while (result !== prev);

  result = result
    .replace(RE_PUNCT_SPACE_ALNUM, '$1$2')
    .replace(RE_ALNUM_SPACE_PUNCT, '$1$2')
    .replace(RE_DIGIT_SPACE_JP, '$1$2')
    .replace(RE_JP_SPACE_DIGIT, '$1$2');

  return result;
}

/**
 * Clean up unnatural line breaks and Japanese OCR spacing while keeping paragraph breaks and bullet lists.
 * @param {string} rawText
 * @returns {string}
 */
export function tidyOcrText(rawText) {
  if (!rawText) return '';
  const normalized = cleanJapaneseSpacing(rawText.replace(/\r\n?/g, '\n')).trim();
  const paragraphs = normalized.split(/\n{2,}/);

  const cleanedParagraphs = paragraphs.map((para) => {
    const lines = para
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length <= 1) return lines[0] || '';

    let out = '';
    for (let i = 0; i < lines.length; i += 1) {
      const curr = lines[i];
      const isBullet = /^([-*•・]|\d+[.)、])\s*/.test(curr);
      if (i === 0) {
        out = curr;
        continue;
      }
      if (isBullet) {
        out += `\n${curr}`;
        continue;
      }
      const prevChar = out.slice(-1);
      const nextChar = curr[0];
      const prevIsAscii = /[A-Za-z0-9.,;:!?)\]"']/.test(prevChar);
      const nextIsAscii = /[A-Za-z0-9(\["']/.test(nextChar);
      // Add space between ASCII words, join Japanese directly without extra space
      out += prevIsAscii && nextIsAscii ? ` ${curr}` : curr;
    }
    return out;
  });

  return cleanedParagraphs.filter(Boolean).join('\n\n');
}

function loadTesseractScript() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractScriptPromise) return tesseractScriptPromise;

  tesseractScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TESSERACT_CDN;
    script.async = true;
    script.onload = () => {
      if (window.Tesseract) resolve(window.Tesseract);
      else reject(new Error('Tesseract.js の読み込みに失敗しました。'));
    };
    script.onerror = () => {
      tesseractScriptPromise = null;
      reject(
        new Error(
          'ブラウザOCRライブラリの読み込みに失敗しました。ネットワーク接続を確認してください。'
        )
      );
    };
    document.head.appendChild(script);
  });

  return tesseractScriptPromise;
}

const TESSERACT_STATUS_LABELS = {
  'loading tesseract core': 'OCRコアを読み込み中...',
  'initializing tesseract': 'OCRエンジンを初期化中...',
  'initialized tesseract': 'OCRエンジン準備完了',
  'loading language traineddata': '言語データを読み込み中（初回のみ少し時間がかかります）...',
  'initializing api': '解析APIを準備中...',
  'recognizing text': '文字を認識中...',
};

function upscaleSmallCanvasForTesseract(sourceCanvas) {
  const maxDim = Math.max(sourceCanvas.width, sourceCanvas.height);
  if (maxDim >= 650) return sourceCanvas;
  const factor = maxDim < 280 ? 3 : 2;
  const scaled = document.createElement('canvas');
  scaled.width = sourceCanvas.width * factor;
  scaled.height = sourceCanvas.height * factor;
  const ctx = scaled.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, 0, 0, scaled.width, scaled.height);
  return scaled;
}

/**
 * Run client-side OCR using Tesseract.js.
 * @param {HTMLCanvasElement} canvas
 * @param {{ lang?: string, format?: string, onProgress?: (p: { status: string, progress: number }) => void }} options
 */
export async function runTesseractOcr(
  canvas,
  { lang = 'jpn+eng', format = 'raw', onProgress = null } = {}
) {
  onProgress?.({ status: 'ブラウザOCRを読み込み中...', progress: 0.05 });
  const Tesseract = await loadTesseractScript();

  if (cachedWorker && cachedWorkerLang !== lang) {
    try {
      await cachedWorker.terminate();
    } catch {
      // Ignore cleanup errors
    }
    cachedWorker = null;
    cachedWorkerLang = null;
  }

  const handleLog = (msg) => {
    if (!msg || typeof msg.status !== 'string') return;
    const label = TESSERACT_STATUS_LABELS[msg.status] || msg.status;
    const progress =
      typeof msg.progress === 'number'
        ? Math.max(0.05, Math.min(0.99, msg.progress))
        : 0.2;
    onProgress?.({ status: label, progress });
  };

  if (!cachedWorker) {
    cachedWorker = await Tesseract.createWorker(lang, 1, {
      logger: handleLog,
    });
    cachedWorkerLang = lang;
  }

  const preparedCanvas = upscaleSmallCanvasForTesseract(canvas);
  onProgress?.({ status: '文字を認識中...', progress: 0.4 });
  const result = await cachedWorker.recognize(preparedCanvas);
  let text = (result?.data?.text || '').trim();

  if (lang.includes('jpn')) {
    text = cleanJapaneseSpacing(text);
  }

  if (format === 'clean') {
    text = tidyOcrText(text);
  }

  onProgress?.({ status: '完了', progress: 1 });
  return text;
}

function buildGeminiPrompt(lang, format) {
  const langInstruction =
    lang === 'jpn'
      ? '画像内の日本語テキストを正確に文字起こししてください。日本語の文字間に不要な半角スペースを入れないでください。'
      : lang === 'eng'
        ? 'Transcribe all English text visible in the image accurately.'
        : '画像内の日本語および英語のテキストを正確に文字起こししてください。日本語の文字間に不要な半角スペースを入れないでください。';

  let formatInstruction =
    '見たままの改行・語順をできるだけ保ち、読み取れたテキストのみを出力してください。余計な前置き、解説、```コードブロックでの囲みは付けないでください。';

  if (format === 'clean') {
    formatInstruction =
      '文の途中にある不自然な改行を除去して自然な段落に整え、文字起こし結果のテキストのみを出力してください。余計な前置きや解説は付けないでください。';
  } else if (format === 'markdown') {
    formatInstruction =
      '見出し・箇条書き・表の構造を適切なMarkdown形式に整えて文字起こししてください。余計な前置きや挨拶は出力しないでください。';
  }

  return `${langInstruction}\n${formatInstruction}\n画像に文字が見つからない場合は空文字のみ返してください。`;
}

function canvasToBase64Image(canvas) {
  const dataUrl = canvas.toDataURL('image/png');
  const commaIdx = dataUrl.indexOf(',');
  return {
    mimeType: 'image/png',
    data: dataUrl.slice(commaIdx + 1),
  };
}

/**
 * Run OCR using Gemini API (client-side BYOK).
 * @param {HTMLCanvasElement} canvas
 * @param {{ apiKey: string, model: string, lang?: string, format?: string, onProgress?: (p: { status: string, progress: number }) => void }} options
 */
export async function runGeminiOcr(
  canvas,
  {
    apiKey,
    model = 'gemini-flash-latest',
    lang = 'jpn+eng',
    format = 'raw',
    onProgress = null,
  }
) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Gemini APIキーが設定されていません。');
  }

  const trimmedModel = model.trim() || 'gemini-flash-latest';
  onProgress?.({ status: `Gemini (${trimmedModel}) に送信中...`, progress: 0.35 });

  const { mimeType, data } = canvasToBase64Image(canvas);
  const prompt = buildGeminiPrompt(lang, format);

  const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(
    trimmedModel
  )}:generateContent`;

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey.trim(),
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: mimeType,
                  data,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
        },
      }),
    });
  } catch {
    throw new Error(
      'Gemini API への接続に失敗しました（オフラインまたはネットワークエラー）。'
    );
  }

  onProgress?.({ status: '解析結果を受信中...', progress: 0.85 });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const apiMsg = payload?.error?.message || `HTTP ${response.status}`;
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new Error(`APIキーまたはリクエストが無効です: ${apiMsg}`);
    }
    if (response.status === 404) {
      throw new Error(
        `指定されたモデル (${trimmedModel}) が見つかりません。設定画面でモデルを更新してください。`
      );
    }
    if (response.status === 429) {
      throw new Error(
        'Gemini API 無料枠の利用上限（RPM/RPD）に達しました。少し待つか、ブラウザOCRをご利用ください。'
      );
    }
    throw new Error(`Gemini API エラー (${response.status}): ${apiMsg}`);
  }

  const candidate = payload?.candidates?.[0];
  const parts = candidate?.content?.parts || [];
  const text = parts
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .join('')
    .trim();

  if (!text && candidate?.finishReason && candidate.finishReason !== 'STOP') {
    throw new Error(`文字起こしを完了できませんでした (${candidate.finishReason})。`);
  }

  onProgress?.({ status: '完了', progress: 1 });
  return text;
}

/**
 * Fetch available generateContent Gemini models for the given API key.
 * @param {string} apiKey
 * @returns {Promise<string[]>}
 */
export async function fetchAvailableGeminiModels(apiKey) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('先にAPIキーを入力してください。');
  }

  const res = await fetch(`${GEMINI_API_BASE}/models`, {
    headers: {
      'x-goog-api-key': apiKey.trim(),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `HTTP ${res.status}`);
  }

  const models = (data.models || [])
    .filter((m) => {
      const methods = m.supportedGenerationMethods || [];
      const name = (m.name || '').toLowerCase();
      return (
        methods.includes('generateContent') &&
        name.includes('gemini') &&
        !name.includes('embedding') &&
        !name.includes('tts') &&
        !name.includes('imagen')
      );
    })
    .map((m) => m.name.replace(/^models\//, ''));

  return models;
}
