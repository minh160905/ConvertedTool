/**
 * jp2jp-module.js
 * Chức năng Dịch thuật & Diễn giải Tiếng Nhật → Tiếng Nhật (日本語 → 日本語 翻訳・整文)
 * Hỗ trợ: Dịch sang Tiếng Nhật hiện đại (現代語訳), Sửa lỗi OCR (OCR補正), Tiếng Nhật đơn giản (やさしい日本語), Thêm Furigana (ルビ), Tóm tắt (要約)
 */

'use strict';

/* ══════════════════════════════════════════
   CONSTANTS & STATE
══════════════════════════════════════════ */
const GEMINI_MODEL       = 'gemini-2.0-flash';
const GEMINI_STREAM_URL  = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:streamGenerateContent?alt=sse&key=`;
const LS_GEMINI_KEY      = 'tategaki_gemini_api_key';
const LS_JP2JP_MODE      = 'tategaki_jp2jp_mode';
const LS_JP2JP_AUTO      = 'tategaki_jp2jp_auto';

let _jp2jpTranslating    = false;
let _jp2jpAbortController = null;
let _lastJp2JpResult     = '';

/* ══════════════════════════════════════════
   JP → JP PROMPT MODES
══════════════════════════════════════════ */
const JP2JP_MODES = {
  modern: {
    name: '現代語訳 (Tiếng Nhật Hiện đại)',
    desc: 'Chuyển văn bản Nhật cổ, văn học cũ, từ ngữ cổ (旧仮名遣い・旧字体) sang tiếng Nhật hiện đại dễ hiểu.',
    icon: '🎌',
    prompt: (text) => `あなたは日本文学および日本語学の専門家です。
以下の縦書きから変換された日本語テキスト（古語、旧仮名遣い、旧字体、または明治・大正・昭和初期の文体を含む）を、意味や段落構成を維持したまま、自然で読みやすい【現代日本語】に翻訳・整文してください。

【注意点】
1. 余計な解説・前置き・後書きは一切含めず、現代語訳された日本語テキストのみを出力してください。
2. 誤字・脱字や不自然な改行があれば自然に補正してください。

【対象テキスト】
${text}

【現代語訳】`
  },

  ocr_fix: {
    name: 'OCR補正・文章整形 (Sửa lỗi OCR & Dấu câu)',
    desc: 'Tự động sửa các lỗi dính chữ, sai ký tự, ngắt dòng bất hợp lý do OCR từ sách/tạp chí đọc dọc.',
    icon: '🛠',
    prompt: (text) => `あなたはプロの日本語校正者です。
以下は縦書きOCRから抽出・変換された日本語テキストです。文字認識のエラー（誤字・脱字・似た漢字の誤認識）、不自然な改行、記号の誤りを補正し、正しく美しい日本語文章に校正してください。

【注意点】
1. 原文の意味や文体を変えずに、間違いのみを正しく補正してください。
2. 解説や前置きは含めず、校正後の日本語テキストのみを出力してください。

【対象テキスト】
${text}

【校正後テキスト】`
  },

  easy: {
    name: 'やさしい日本語 (Tiếng Nhật Đơn giản)',
    desc: 'Diễn giải lại bằng từ vựng & cấu trúc ngữ pháp đơn giản (trình độ N3/N4) dành cho người học.',
    icon: '🐣',
    prompt: (text) => `以下の日本語テキストを、日本語学習者にも分かりやすい【やさしい日本語】に書き換えてください。

【注意点】
1. 難しい言葉や漢字は簡単な表現に言い換えてください。
2. 1文を短くし、分かりやすい文法にしてください。
3. 解説は含めず、書き換えた日本語テキストのみを出力してください。

【対象テキスト】
${text}

【やさしい日本語】`
  },

  furigana: {
    name: 'ルビ・ふりがな付き (Thêm Furigana)',
    desc: 'Đính kèm phiên âm Furigana cho Hán tự dưới dạng thẻ HTML <ruby>漢字<rt>かんじ</rt></ruby>.',
    icon: '🌸',
    prompt: (text) => `以下の日本語テキストに含まれるすべての漢字に、適切なふりがな（ルビ）を付けたHTML形式のテキストを出力してください。
例：<ruby>日本語<rt>にほんご</rt></ruby>

【注意点】
1. HTMLの<ruby>タグと<rt>タグのみを使用してください。
2. 前置きやコードブロック（\`\`\`html等）は含めず、HTMLテキストのみを出力してください。

【対象テキスト】
${text}`
  },

  summary: {
    name: '要約・サマリー (Tóm tắt Tiếng Nhật)',
    desc: 'Tóm tắt các ý chính của đoạn văn bản bằng tiếng Nhật ngắn gọn, súc tích.',
    icon: '📝',
    prompt: (text) => `以下の日本語テキストの重要ポイントを分かりやすく日本語で要約してください。

【注意点】
1. 箇条書き（ bullet points ）を活用して整理してください。
2. 前置きは含めず、要約結果のみを出力してください。

【対象テキスト】
${text}

【要約】`
  }
};

/* ══════════════════════════════════════════
   API KEY STORAGE HELPERS
══════════════════════════════════════════ */
function getStoredGeminiKey() {
  try { return localStorage.getItem(LS_GEMINI_KEY) || ''; } catch { return ''; }
}

function setStoredGeminiKey(key) {
  try { localStorage.setItem(LS_GEMINI_KEY, key.trim()); } catch {}
}

function getStoredJp2JpMode() {
  try { return localStorage.getItem(LS_JP2JP_MODE) || 'modern'; } catch { return 'modern'; }
}

function setStoredJp2JpMode(mode) {
  try { localStorage.setItem(LS_JP2JP_MODE, mode); } catch {}
}

function getIsJp2JpAuto() {
  try { return localStorage.getItem(LS_JP2JP_AUTO) === 'true'; } catch { return false; }
}

function setIsJp2JpAuto(val) {
  try { localStorage.setItem(LS_JP2JP_AUTO, val ? 'true' : 'false'); } catch {}
}

/* ══════════════════════════════════════════
   CORE GEMINI JP → JP STREAMING API
══════════════════════════════════════════ */
async function streamJp2JpTranslation(text, modeKey, options = {}) {
  const { onToken, onComplete, onError, apiKey } = options;

  const finalKey = apiKey || getStoredGeminiKey();
  if (!finalKey) {
    throw new Error('Vui lòng nhập Gemini API Key trong phần Cài đặt JP → JP để sử dụng chức năng này.');
  }

  const modeObj = JP2JP_MODES[modeKey] || JP2JP_MODES.modern;
  const prompt  = modeObj.prompt(text);

  _jp2jpAbortController = new AbortController();

  const response = await fetch(GEMINI_STREAM_URL + encodeURIComponent(finalKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: _jp2jpAbortController.signal,
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.3,
        topP: 0.85,
        maxOutputTokens: 8192
      }
    })
  });

  if (!response.ok) {
    let errorMsg = `HTTP Error ${response.status}`;
    try {
      const errData = await response.json();
      errorMsg = errData?.error?.message || errorMsg;
    } catch {}
    throw new Error(errorMsg);
  }

  const reader  = response.body.getReader();
  const decoder = new TextDecoder();
  let accumulated = '';
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      if (line.startsWith('data: ')) {
        const jsonStr = line.slice(6).trim();
        if (jsonStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(jsonStr);
          const chunk = parsed?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          if (chunk) {
            accumulated += chunk;
            if (onToken) onToken(chunk, accumulated);
          }
        } catch {}
      }
    }
  }

  if (onComplete) onComplete(accumulated);
  return accumulated;
}

/* ══════════════════════════════════════════
   HIGH LEVEL EXECUTION FOR CONVERT & PDF TABS
══════════════════════════════════════════ */

/**
 * Thực hiện dịch JP → JP cho Tab Chuyển đổi thủ công (Convert Tab)
 */
async function executeJp2JpForConvertTab(sourceText) {
  if (!sourceText || !sourceText.trim()) return;

  const key = getStoredGeminiKey();
  if (!key) {
    showJp2JpSettingsModal('Vui lòng nhập Gemini API Key để thực hiện dịch Nhật → Nhật');
    return;
  }

  const modeKey = document.getElementById('jp2jpModeSelect')?.value || getStoredJp2JpMode();
  const resultSection = document.getElementById('jp2jpResultSection');
  const outputEl      = document.getElementById('jp2jpOutputDisplay');
  const statusEl      = document.getElementById('jp2jpStatus');
  const badgeEl       = document.getElementById('jp2jpBadge');

  if (resultSection) resultSection.style.display = 'block';
  if (outputEl) outputEl.innerHTML = '<span class="loading-pulse">🤖 正在翻訳中... (Đang dịch Nhật → Nhật)</span>';
  if (statusEl) statusEl.textContent = '⚡ Đang gọi AI xử lý Tiếng Nhật → Tiếng Nhật...';

  _jp2jpTranslating = true;
  _lastJp2JpResult  = '';

  try {
    const result = await streamJp2JpTranslation(sourceText, modeKey, {
      apiKey: key,
      onToken: (chunk, acc) => {
        _lastJp2JpResult = acc;
        if (outputEl) {
          if (modeKey === 'furigana') {
            outputEl.innerHTML = acc;
          } else {
            outputEl.textContent = acc;
          }
        }
      },
      onComplete: (acc) => {
        _lastJp2JpResult = acc;
        _jp2jpTranslating = false;
        if (statusEl) statusEl.textContent = `✅ Hoàn tất Dịch Nhật → Nhật (${JP2JP_MODES[modeKey].name})`;
        if (typeof showToast === 'function') showToast('✅ Dịch Tiếng Nhật → Tiếng Nhật xong!');
      }
    });
  } catch (err) {
    _jp2jpTranslating = false;
    if (err.name === 'AbortError') {
      if (statusEl) statusEl.textContent = '⛔ Đã hủy dịch JP → JP';
    } else {
      if (statusEl) statusEl.textContent = '❌ Lỗi: ' + err.message;
      if (outputEl) outputEl.innerHTML = `<span class="text-error">⚠️ Lỗi: ${err.message}</span>`;
    }
  }
}

/**
 * Thực hiện dịch JP → JP cho Tab PDF
 */
async function executeJp2JpForPdfTab(sourceText) {
  if (!sourceText || !sourceText.trim()) return;

  const key = getStoredGeminiKey();
  if (!key) {
    showJp2JpSettingsModal('Vui lòng nhập Gemini API Key để thực hiện dịch Nhật → Nhật');
    return;
  }

  const modeKey = document.getElementById('pdfJp2jpModeSelect')?.value || getStoredJp2JpMode();
  const pdfJpResultSec = document.getElementById('pdfJp2jpResultSection');
  const pdfJpOutputEl  = document.getElementById('pdfJp2jpOutputDisplay');
  const pdfJpStatusEl  = document.getElementById('pdfJp2jpStatus');

  if (pdfJpResultSec) pdfJpResultSec.style.display = 'block';
  if (pdfJpOutputEl) pdfJpOutputEl.innerHTML = '<span class="loading-pulse">🤖 Đang xử lý Nhật → Nhật cho PDF...</span>';
  if (pdfJpStatusEl) pdfJpStatusEl.textContent = '⚡ Đang xử lý AI...';

  _jp2jpTranslating = true;

  try {
    await streamJp2JpTranslation(sourceText, modeKey, {
      apiKey: key,
      onToken: (chunk, acc) => {
        if (pdfJpOutputEl) {
          if (modeKey === 'furigana') {
            pdfJpOutputEl.innerHTML = acc;
          } else {
            pdfJpOutputEl.textContent = acc;
          }
        }
      },
      onComplete: (acc) => {
        _jp2jpTranslating = false;
        if (pdfJpStatusEl) pdfJpStatusEl.textContent = `✅ Xong đoạn này (${JP2JP_MODES[modeKey].name})`;
        if (typeof showToast === 'function') showToast('✅ Dịch đoạn PDF JP → JP hoàn tất!');
      }
    });
  } catch (err) {
    _jp2jpTranslating = false;
    if (pdfJpStatusEl) pdfJpStatusEl.textContent = '❌ Lỗi: ' + err.message;
  }
}

/* ══════════════════════════════════════════
   SETTINGS MODAL & UI CONTROLS
══════════════════════════════════════════ */
function showJp2JpSettingsModal(msg) {
  const modal = document.getElementById('jp2jpModal');
  if (modal) {
    modal.classList.add('show');
    if (msg) {
      const hint = document.getElementById('jp2jpModalHint');
      if (hint) hint.textContent = msg;
    }
  }
}

function hideJp2JpSettingsModal() {
  const modal = document.getElementById('jp2jpModal');
  if (modal) modal.classList.remove('show');
}

function saveJp2JpSettingsFromUI() {
  const keyInput  = document.getElementById('modalGeminiKey');
  const modeInp   = document.getElementById('modalJp2jpMode');
  const autoCheck = document.getElementById('modalJp2jpAuto');

  if (keyInput)  setStoredGeminiKey(keyInput.value);
  if (modeInp)   setStoredJp2JpMode(modeInp.value);
  if (autoCheck) setIsJp2JpAuto(autoCheck.checked);

  // Sync back to tab selectors
  syncSettingsToUI();
  hideJp2JpSettingsModal();
  if (typeof showToast === 'function') showToast('💾 Đã lưu cài đặt Dịch thuật JP → JP');
}

function syncSettingsToUI() {
  const key  = getStoredGeminiKey();
  const mode = getStoredJp2JpMode();
  const auto = getIsJp2JpAuto();

  // Modal
  const modalKey  = document.getElementById('modalGeminiKey');
  const modalMode = document.getElementById('modalJp2jpMode');
  const modalAuto = document.getElementById('modalJp2jpAuto');
  if (modalKey)  modalKey.value  = key;
  if (modalMode) modalMode.value = mode;
  if (modalAuto) modalAuto.checked = auto;

  // Convert tab controls
  const mainMode = document.getElementById('jp2jpModeSelect');
  const mainAuto = document.getElementById('jp2jpAutoToggle');
  if (mainMode) mainMode.value   = mode;
  if (mainAuto) mainAuto.checked = auto;

  // PDF tab controls
  const pdfMode = document.getElementById('pdfJp2jpModeSelect');
  const pdfAuto = document.getElementById('pdfJp2jpAutoToggle');
  if (pdfMode) pdfMode.value   = mode;
  if (pdfAuto) pdfAuto.checked = auto;
}

/* ══════════════════════════════════════════
   INIT & EVENT LISTENERS
══════════════════════════════════════════ */
function initJp2JpModule() {
  // Populate dropdown options
  const optionsHtml = Object.entries(JP2JP_MODES).map(([key, val]) => `
    <option value="${key}">${val.icon} ${val.name}</option>
  `).join('');

  ['jp2jpModeSelect', 'pdfJp2jpModeSelect', 'modalJp2jpMode'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = optionsHtml;
  });

  // Sync settings
  syncSettingsToUI();

  // Mode select change listeners
  document.getElementById('jp2jpModeSelect')?.addEventListener('change', e => setStoredJp2JpMode(e.target.value));
  document.getElementById('pdfJp2jpModeSelect')?.addEventListener('change', e => setStoredJp2JpMode(e.target.value));

  // Auto toggle listeners
  document.getElementById('jp2jpAutoToggle')?.addEventListener('change', e => setIsJp2JpAuto(e.target.checked));
  document.getElementById('pdfJp2jpAutoToggle')?.addEventListener('change', e => setIsJp2JpAuto(e.target.checked));

  // Modal buttons
  document.getElementById('btnSaveJp2jpSettings')?.addEventListener('click', saveJp2JpSettingsFromUI);
  document.getElementById('btnCloseJp2jpModal')?.addEventListener('click', hideJp2JpSettingsModal);
  document.getElementById('btnOpenJp2jpSettings')?.addEventListener('click', () => showJp2JpSettingsModal());
  document.getElementById('btnOpenPdfJp2jpSettings')?.addEventListener('click', () => showJp2JpSettingsModal());

  // Execute buttons
  document.getElementById('btnRunJp2jpConvert')?.addEventListener('click', () => {
    const outputEl = document.getElementById('outputDisplay');
    const text = outputEl ? outputEl.textContent : '';
    if (!text || text.includes('Kết quả sẽ hiển thị')) {
      if (typeof showToast === 'function') showToast('⚠️ Chưa có kết quả chuyển đổi để dịch');
      return;
    }
    executeJp2JpForConvertTab(text);
  });

  document.getElementById('btnRunJp2jpPdf')?.addEventListener('click', () => {
    // Lấy đoạn active hiện tại của PDF
    if (window._convertedChunks && window._convertedChunks.length) {
      const activeIdx = window._activeChunkIndex || 0;
      const chunkText = window._convertedChunks[activeIdx];
      executeJp2JpForPdfTab(chunkText);
    } else if (window._pdfResult) {
      executeJp2JpForPdfTab(window._pdfResult);
    } else {
      if (typeof showToast === 'function') showToast('⚠️ Chưa có kết quả PDF để dịch');
    }
  });

  // Copy JP2JP output buttons
  document.getElementById('btnCopyJp2jpOutput')?.addEventListener('click', async () => {
    if (!_lastJp2JpResult) return;
    try {
      await navigator.clipboard.writeText(_lastJp2JpResult);
      if (typeof showToast === 'function') showToast('✅ Đã sao chép kết quả JP → JP');
    } catch {}
  });

  document.getElementById('btnApplyJp2jpToOutput')?.addEventListener('click', () => {
    if (!_lastJp2JpResult) return;
    if (typeof displayOutput === 'function') {
      displayOutput(_lastJp2JpResult);
      if (typeof showToast === 'function') showToast('✅ Đã thay thế Output gốc bằng bản JP → JP');
    }
  });
}

// Expose
window.jp2jpModule = {
  init: initJp2JpModule,
  executeForConvert: executeJp2JpForConvertTab,
  executeForPdf: executeJp2JpForPdfTab,
  getIsAuto: getIsJp2JpAuto,
  getMode: getStoredJp2JpMode,
  showSettings: showJp2JpSettingsModal
};
