/**
 * jp2vi-module.js
 * Chức năng Dịch thuật Tiếng Nhật → Tiếng Việt Chuyên nghiệp
 * Chú trọng đặc biệt đến NGỮ CẢNH, HỆ THỐNG XƯNG HÔ và SẮC THÁI VĂN PHONG
 * Sử dụng Google Gemini API (Tự động thử Stream & Direct POST với Model Fallback)
 */

'use strict';

/* ══════════════════════════════════════════
   CONSTANTS & STATE
══════════════════════════════════════════ */
const LS_GEMINI_KEY      = 'tategaki_gemini_api_key';
const LS_JP2VI_MODE      = 'tategaki_jp2vi_mode';
const LS_JP2VI_AUTO      = 'tategaki_jp2vi_auto';

let _jp2viTranslating    = false;
let _jp2viAbortController = null;
let _lastJp2ViResult     = '';

/* ══════════════════════════════════════════
   JP → VI PROMPT MODES (Tập trung Ngữ cảnh & Xưng hô)
══════════════════════════════════════════ */
const JP2VI_MODES = {
  auto: {
    name: '🔍 Tự động (Chuẩn xưng hô)',
    desc: 'AI tự phân tích thể loại, quan hệ nhân vật và bối cảnh để chọn xưng hô và văn phong tiếng Việt tự nhiên nhất.',
    icon: '🔍',
    prompt: (text) => `Bạn là một dịch giả chuyên nghiệp Nhật–Việt với 20 năm kinh nghiệm. Hãy dịch đoạn văn bản tiếng Nhật dưới đây sang tiếng Việt một cách tự nhiên, mượt mà, đặc biệt chú ý đến NGỮ CẢNH và HỆ THỐNG XƯNG HÔ.

QUY TẮC BẮT BUỘC VỀ XƯNG HÔ & NGỮ CẢNH:
1. Xưng hô cá nhân (Pronouns):
   - 私 (watashi): dịch là "tôi" (trang trọng/trung lập) hoặc "mình" (thân mật) tùy ngữ cảnh.
   - 僕 (boku): "tôi" (nam trẻ, lịch sự) hoặc "mình" / "em" (trong tình yêu).
   - 俺 (ore): "tao" (thân mệt, bạn bè) hoặc "tôi" / "hắn" (kể chuyện).
   - あなた (anata): "bạn" / "anh" / "chị" / "em" / "chồng" tùy giới tính và mối quan hệ.
   - 君 (kimi): "cậu" (bạn bè) hoặc "em" (anh nói với em).
   - お前 (omae): "mày" (suồng sã) hoặc "cô/anh" (văn phong kịch tính).
   - 彼 (kare) / 彼女 (kanojo): "anh ấy/hắn/chàng" / "cô ấy/nàng/chị ấy".
   - 先生 / 様 / さん / くん / ちゃん: dịch linh hoạt (thầy/cô/bác sĩ/ngài/bé/nhóc...).

2. Cấp độ kính ngữ:
   - 丁寧語 (desu/masu): dịch lịch sự, thêm "ạ/thưa" khi thích hợp.
   - 尊敬語 / 謙譲語: dùng từ ngữ trang trọng, tôn kính hoặc khiêm tốn.
   - タメ口 (không kính ngữ): dịch tự nhiên như hội thoại thực tế.

3. Chất lượng bản dịch:
   - Không dịch thô từng từ (word-by-word), câu văn tiếng Việt phải mượt mà như tác phẩm gốc.
   - Giữ nguyên tên riêng Nhật Bản (Sakura, Tokyo, Yamada...).
   - Chỉ xuất ra bản dịch tiếng Việt, không kèm lời giải thích hay tiền tố.

VĂN BẢN TIẾNG NHẬT:
${text}

BẢN DỊCH TIẾNG VIỆT:`
  },

  novel: {
    name: '📚 Văn học / Tiểu thuyết',
    desc: 'Văn phong văn học bay bổng, giàu cảm xúc, chọn đại từ xưng hô tinh tế cho từng nhân vật.',
    icon: '📚',
    prompt: (text) => `Hãy dịch đoạn văn bản tiểu thuyết/văn học tiếng Nhật sau sang tiếng Việt theo phong cách văn học mượt mà, sâu lắng. Chú ý giữ đúng sắc thái tâm trạng, không gian nghệ thuật và mối quan hệ xưng hô của các nhân vật.

VĂN BẢN TIẾNG NHẬT:
${text}

BẢN DỊCH TIẾNG VIỆT VĂN HỌC:`
  },

  manga: {
    name: '🎌 Manga / Hội thoại',
    desc: 'Văn phong thoại đời sống, sinh động, chuẩn xưng hô bạn bè, đối thủ, người yêu (tao/mày, tôi/cậu, anh/em...).',
    icon: '🎌',
    prompt: (text) => `Hãy dịch các đoạn hội thoại tiếng Nhật sau sang tiếng Việt theo phong cách Manga/Anime/Đời sống cực kỳ tự nhiên và sống động. Chọn ngay xưng hô sát với tính cách nhân vật (tao/mày, anh/em, tôi/cậu, ngài/kẻ hạ thần...).

VĂN BẢN TIẾNG NHẬT:
${text}

BẢN DỊCH TIẾNG VIỆT HỘI THOẠI:`
  },

  news: {
    name: '📰 Báo chí / Tin tức',
    desc: 'Văn phong trang trọng, khách quan, ngắn gọn, dùng xưng hô trung lập chuẩn báo chí.',
    icon: '📰',
    prompt: (text) => `Hãy dịch bài báo/văn bản tin tức tiếng Nhật sau sang tiếng Việt chuẩn phong cách báo chí khách quan, ngắn gọn, chuẩn xác.

VĂN BẢN TIẾNG NHẬT:
${text}

BẢN DỊCH BÁO CHÍ:`
  },

  business: {
    name: '📋 Hành chính / Công sở',
    desc: 'Dùng ngôn ngữ công sở, đối tác, kính ngữ tôn trọng và trang trọng.',
    icon: '📋',
    prompt: (text) => `Hãy dịch văn bản công việc/thư từ thương mại tiếng Nhật sau sang tiếng Việt theo phong cách giao tiếp công sở, đối tác chuyên nghiệp, trang trọng.

VĂN BẢN TIẾNG NHẬT:
${text}

BẢN DỊCH CÔNG SỞ:`
  }
};

/* ══════════════════════════════════════════
   API KEY STORAGE HELPERS
══════════════════════════════════════════ */
function getStoredGeminiKey() {
  try {
    const k = localStorage.getItem(LS_GEMINI_KEY) || '';
    return k.trim().replace(/^["']|["']$/g, '');
  } catch { return ''; }
}

function setStoredGeminiKey(key) {
  try {
    const cleanKey = (key || '').trim().replace(/^["']|["']$/g, '');
    localStorage.setItem(LS_GEMINI_KEY, cleanKey);
  } catch {}
}

function getStoredJp2ViMode() {
  try { return localStorage.getItem(LS_JP2VI_MODE) || 'auto'; } catch { return 'auto'; }
}

function setStoredJp2ViMode(mode) {
  try { localStorage.setItem(LS_JP2VI_MODE, mode); } catch {}
}

function getIsJp2ViAuto() {
  try { return localStorage.getItem(LS_JP2VI_AUTO) === 'true'; } catch { return false; }
}

function setIsJp2ViAuto(val) {
  try { localStorage.setItem(LS_JP2VI_AUTO, val ? 'true' : 'false'); } catch {}
}

/* ══════════════════════════════════════════
   ROBUST GEMINI API CALLER (SSE + DIRECT POST + MODEL FALLBACK)
══════════════════════════════════════════ */
async function callGeminiApi(text, modeKey, options = {}) {
  const { onToken, apiKey } = options;

  const finalKey = (apiKey || getStoredGeminiKey()).trim().replace(/^["']|["']$/g, '');
  if (!finalKey) {
    throw new Error('Vui lòng bấm vào nút "⚙️ API Key" để nhập Gemini API Key trước khi dịch.');
  }

  const modeObj = JP2VI_MODES[modeKey] || JP2VI_MODES.auto;
  const prompt  = modeObj.prompt(text);

  const models = ['gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-1.5-pro'];
  let lastError = null;

  for (const model of models) {
    try {
      _jp2viAbortController = new AbortController();

      // 1. Thử Stream API (SSE)
      const streamUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(finalKey)}`;
      
      const response = await fetch(streamUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: _jp2viAbortController.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.3,
            topP: 0.85,
            maxOutputTokens: 8192
          }
        })
      });

      if (response.ok) {
        const reader = response.body.getReader();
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

        if (accumulated.trim()) {
          return accumulated;
        }
      }

      // 2. Thử Direct POST (Non-streaming) nếu stream rỗng hoặc không OK
      const directUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(finalKey)}`;
      const directResp = await fetch(directUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.3,
            topP: 0.85,
            maxOutputTokens: 8192
          }
        })
      });

      if (directResp.ok) {
        const data = await directResp.json();
        const textResult = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (textResult.trim()) {
          if (onToken) onToken(textResult, textResult);
          return textResult;
        }
      } else {
        let errText = `HTTP Error ${directResp.status}`;
        try {
          const errData = await directResp.json();
          errText = errData?.error?.message || errText;
        } catch {}
        if (directResp.status === 400 && errText.includes('API key')) {
          throw new Error('Gemini API Key không hợp lệ. Vui lòng kiểm tra lại Key trong phần Cài đặt.');
        }
        lastError = new Error(errText);
      }

    } catch (err) {
      if (err.name === 'AbortError') throw err;
      if (err.message.includes('API Key không hợp lệ')) throw err;
      lastError = err;
    }
  }

  throw lastError || new Error('Không thể kết nối đến Gemini API. Vui lòng kiểm tra lại API Key và mạng internet.');
}

/* ══════════════════════════════════════════
   HIGH LEVEL EXECUTION FOR CONVERT & PDF TABS
══════════════════════════════════════════ */

/**
 * Thực hiện dịch Nhật → Việt cho Tab Chuyển đổi thủ công (Convert Tab)
 */
async function executeJp2ViForConvertTab(sourceText) {
  if (!sourceText || !sourceText.trim()) {
    if (typeof showToast === 'function') showToast('⚠️ Chưa có kết quả chuyển đổi để dịch');
    return;
  }

  const key = getStoredGeminiKey();
  if (!key) {
    showJp2ViSettingsModal('Vui lòng nhập Gemini API Key để bắt đầu dịch thuật AI');
    return;
  }

  const modeKey = document.getElementById('jp2viModeSelect')?.value || getStoredJp2ViMode();
  const resultSection = document.getElementById('jp2viResultSection');
  const outputEl      = document.getElementById('jp2viOutputDisplay');
  const statusEl      = document.getElementById('jp2viStatus');

  if (resultSection) resultSection.style.display = 'block';
  if (outputEl) outputEl.innerHTML = '<span class="loading-pulse">🤖 Đang dịch Tiếng Nhật → Tiếng Việt (chú ý ngữ cảnh & xưng hô)...</span>';
  if (statusEl) statusEl.textContent = '⚡ Đang gọi AI dịch thuật...';

  _jp2viTranslating = true;
  _lastJp2ViResult  = '';

  try {
    const result = await callGeminiApi(sourceText, modeKey, {
      apiKey: key,
      onToken: (chunk, acc) => {
        _lastJp2ViResult = acc;
        if (outputEl) outputEl.textContent = acc;
      }
    });

    _lastJp2ViResult = result;
    _jp2viTranslating = false;
    if (outputEl) outputEl.textContent = result;
    if (statusEl) statusEl.textContent = `✅ Hoàn tất Dịch Nhật → Việt (${JP2VI_MODES[modeKey]?.name || 'Tự động'})`;
    if (typeof showToast === 'function') showToast('✅ Dịch Tiếng Nhật → Tiếng Việt thành công!');

  } catch (err) {
    _jp2viTranslating = false;
    if (err.name === 'AbortError') {
      if (statusEl) statusEl.textContent = '⛔ Đã hủy dịch';
    } else {
      if (statusEl) statusEl.textContent = '❌ Lỗi dịch thuật';
      if (outputEl) outputEl.innerHTML = `<div style="color:#f87171; font-weight:600; padding:0.5rem 0;">⚠️ Lỗi: ${err.message}</div>`;
      if (typeof showToast === 'function') showToast('❌ ' + err.message);
    }
  }
}

/**
 * Thực hiện dịch Nhật → Việt cho Tab PDF
 */
async function executeJp2ViForPdfTab(sourceText) {
  if (!sourceText || !sourceText.trim()) {
    if (typeof showToast === 'function') showToast('⚠️ Chưa có văn bản PDF để dịch');
    return;
  }

  const key = getStoredGeminiKey();
  if (!key) {
    showJp2ViSettingsModal('Vui lòng nhập Gemini API Key để bắt đầu dịch thuật AI');
    return;
  }

  const modeKey = document.getElementById('pdfJp2viModeSelect')?.value || getStoredJp2ViMode();
  const pdfResultSec = document.getElementById('pdfJp2viResultSection');
  const pdfOutputEl  = document.getElementById('pdfJp2viOutputDisplay');
  const pdfStatusEl  = document.getElementById('pdfJp2viStatus');

  if (pdfResultSec) pdfResultSec.style.display = 'block';
  if (pdfOutputEl) pdfOutputEl.innerHTML = '<span class="loading-pulse">🤖 Đang dịch đoạn PDF sang Tiếng Việt...</span>';
  if (pdfStatusEl) pdfStatusEl.textContent = '⚡ Đang gọi AI...';

  _jp2viTranslating = true;

  try {
    const result = await callGeminiApi(sourceText, modeKey, {
      apiKey: key,
      onToken: (chunk, acc) => {
        if (pdfOutputEl) pdfOutputEl.textContent = acc;
      }
    });

    _jp2viTranslating = false;
    if (pdfOutputEl) pdfOutputEl.textContent = result;
    if (pdfStatusEl) pdfStatusEl.textContent = `✅ Hoàn tất đoạn này (${JP2VI_MODES[modeKey]?.name || 'Tự động'})`;
    if (typeof showToast === 'function') showToast('✅ Dịch đoạn PDF xong!');

  } catch (err) {
    _jp2viTranslating = false;
    if (pdfStatusEl) pdfStatusEl.textContent = '❌ Lỗi: ' + err.message;
    if (pdfOutputEl) pdfOutputEl.innerHTML = `<div style="color:#f87171; font-weight:600; padding:0.5rem 0;">⚠️ Lỗi: ${err.message}</div>`;
  }
}

/* ══════════════════════════════════════════
   SETTINGS MODAL & UI CONTROLS
══════════════════════════════════════════ */
function showJp2ViSettingsModal(msg) {
  const modal = document.getElementById('jp2viModal');
  if (modal) {
    modal.classList.add('show');
    if (msg) {
      const hint = document.getElementById('jp2viModalHint');
      if (hint) hint.textContent = msg;
    }
  }
}

function hideJp2ViSettingsModal() {
  const modal = document.getElementById('jp2viModal');
  if (modal) modal.classList.remove('show');
}

function saveJp2ViSettingsFromUI() {
  const keyInput  = document.getElementById('modalGeminiKey');
  const modeInp   = document.getElementById('modalJp2viMode');
  const autoCheck = document.getElementById('modalJp2viAuto');

  if (keyInput)  setStoredGeminiKey(keyInput.value);
  if (modeInp)   setStoredJp2ViMode(modeInp.value);
  if (autoCheck) setIsJp2ViAuto(autoCheck.checked);

  syncSettingsToUI();
  hideJp2ViSettingsModal();
  if (typeof showToast === 'function') showToast('💾 Đã lưu Gemini API Key thành công!');
}

function syncSettingsToUI() {
  const key  = getStoredGeminiKey();
  const mode = getStoredJp2ViMode();
  const auto = getIsJp2ViAuto();

  // Modal
  const modalKey  = document.getElementById('modalGeminiKey');
  const modalMode = document.getElementById('modalJp2viMode');
  const modalAuto = document.getElementById('modalJp2viAuto');
  if (modalKey)  modalKey.value  = key;
  if (modalMode) modalMode.value = mode;
  if (modalAuto) modalAuto.checked = auto;

  // Convert tab controls
  const mainMode = document.getElementById('jp2viModeSelect');
  const mainAuto = document.getElementById('jp2viAutoToggle');
  if (mainMode) mainMode.value   = mode;
  if (mainAuto) mainAuto.checked = auto;

  // PDF tab controls
  const pdfMode = document.getElementById('pdfJp2viModeSelect');
  const pdfAuto = document.getElementById('pdfJp2viAutoToggle');
  if (pdfMode) pdfMode.value   = mode;
  if (pdfAuto) pdfAuto.checked = auto;
}

/* ══════════════════════════════════════════
   INIT & EVENT LISTENERS
══════════════════════════════════════════ */
function initJp2ViModule() {
  // Populate dropdown options
  const optionsHtml = Object.entries(JP2VI_MODES).map(([key, val]) => `
    <option value="${key}">${val.icon} ${val.name}</option>
  `).join('');

  ['jp2viModeSelect', 'pdfJp2viModeSelect', 'modalJp2viMode'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = optionsHtml;
  });

  // Sync settings
  syncSettingsToUI();

  // Mode select change listeners
  document.getElementById('jp2viModeSelect')?.addEventListener('change', e => setStoredJp2ViMode(e.target.value));
  document.getElementById('pdfJp2viModeSelect')?.addEventListener('change', e => setStoredJp2ViMode(e.target.value));

  // Auto toggle listeners
  document.getElementById('jp2viAutoToggle')?.addEventListener('change', e => setIsJp2ViAuto(e.target.checked));
  document.getElementById('pdfJp2viAutoToggle')?.addEventListener('change', e => setIsJp2ViAuto(e.target.checked));

  // Modal buttons
  document.getElementById('btnSaveJp2viSettings')?.addEventListener('click', saveJp2ViSettingsFromUI);
  document.getElementById('btnCloseJp2viModal')?.addEventListener('click', hideJp2ViSettingsModal);
  document.getElementById('btnOpenJp2viSettings')?.addEventListener('click', () => showJp2ViSettingsModal());
  document.getElementById('btnOpenPdfJp2viSettings')?.addEventListener('click', () => showJp2ViSettingsModal());

  // Close modal when clicking overlay background
  document.getElementById('jp2viModal')?.addEventListener('click', e => {
    if (e.target.id === 'jp2viModal') hideJp2ViSettingsModal();
  });

  // Close modal on ESC key
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') hideJp2ViSettingsModal();
  });

  // Execute buttons
  document.getElementById('btnRunJp2viConvert')?.addEventListener('click', () => {
    const outputEl = document.getElementById('outputDisplay');
    const text = outputEl ? outputEl.textContent : '';
    executeJp2ViForConvertTab(text);
  });

  document.getElementById('btnRunJp2viPdf')?.addEventListener('click', () => {
    if (window._convertedChunks && window._convertedChunks.length) {
      const activeIdx = window._activeChunkIndex || 0;
      const chunkText = window._convertedChunks[activeIdx];
      executeJp2ViForPdfTab(chunkText);
    } else if (window._pdfResult) {
      executeJp2ViForPdfTab(window._pdfResult);
    } else {
      const pdfOut = document.getElementById('pdfOutput');
      const text = pdfOut ? pdfOut.textContent : '';
      executeJp2ViForPdfTab(text);
    }
  });

  // Copy JP2VI output buttons
  document.getElementById('btnCopyJp2viOutput')?.addEventListener('click', async () => {
    if (!_lastJp2ViResult) return;
    try {
      await navigator.clipboard.writeText(_lastJp2ViResult);
      if (typeof showToast === 'function') showToast('✅ Đã sao chép bản dịch Tiếng Việt');
    } catch {}
  });

  document.getElementById('btnApplyJp2viToOutput')?.addEventListener('click', () => {
    if (!_lastJp2ViResult) return;
    if (typeof displayOutput === 'function') {
      displayOutput(_lastJp2ViResult);
      if (typeof showToast === 'function') showToast('✅ Đã thay thế Output gốc bằng bản dịch Tiếng Việt');
    }
  });
}

// Expose
window.jp2viModule = {
  init: initJp2ViModule,
  executeForConvert: executeJp2ViForConvertTab,
  executeForPdf: executeJp2ViForPdfTab,
  getIsAuto: getIsJp2ViAuto,
  getMode: getStoredJp2ViMode,
  showSettings: showJp2ViSettingsModal
};
