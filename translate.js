/**
 * translate.js
 * Dịch thuật Nhật → Việt bằng Google Gemini API (Streaming)
 * Chú trọng ngữ cảnh, xưng hô, văn phong tự nhiên
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'gemini_api_key';
  const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:streamGenerateContent';

  const SYSTEM_PROMPT = `Bạn là một dịch giả chuyên nghiệp Nhật → Việt. Hãy dịch đoạn văn bản tiếng Nhật sau sang tiếng Việt tự nhiên, chính xác.

QUY TẮC:
1. Dịch nghĩa chính xác theo ngữ cảnh, KHÔNG dịch từng từ.
2. Xưng hô tiếng Việt phải phù hợp bối cảnh:
   - 私 (watashi) → "tôi" (lịch sự) hoặc "mình/em/anh/chị" tùy ngữ cảnh
   - 僕 (boku) → "tôi" (nam, bình thường) hoặc "mình/anh" tùy ngữ cảnh  
   - 俺 (ore) → "tao/tôi" (nam, thân mật/thô)
   - あなた (anata) → "bạn/anh/chị/em" tùy ngữ cảnh
   - 君 (kimi) → "cậu/em/bạn" tùy ngữ cảnh
   - お前 (omae) → "mày/cậu" (thân mật/thô)
   - 先生 (sensei) → "thầy/cô/bác sĩ" tùy ngữ cảnh
   - 先輩 (senpai) → "anh/chị" (người đi trước)
   - 後輩 (kouhai) → "em" (người đi sau)
3. Kính ngữ (敬語): Nếu văn bản dùng です/ます, dịch văn phong lịch sự. Nếu dùng thể thường, dịch tự nhiên thân mật.
4. GIỮ NGUYÊN tên riêng tiếng Nhật (người, địa danh) bằng phiên âm.
5. Câu văn tiếng Việt phải mượt mà, đọc tự nhiên như người Việt viết.
6. CHỈ trả về bản dịch tiếng Việt, KHÔNG giải thích, KHÔNG ghi chú.`;

  /* ── Helpers ── */
  function getApiKey() {
    return localStorage.getItem(STORAGE_KEY) || '';
  }
  function setApiKey(key) {
    localStorage.setItem(STORAGE_KEY, key.trim());
  }
  function showToast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 2500);
  }

  /* ── Modal logic ── */
  function openModal() {
    const modal = document.getElementById('apiKeyModal');
    const input = document.getElementById('apiKeyInput');
    if (!modal || !input) return;
    input.value = getApiKey();
    modal.classList.add('active');
    setTimeout(() => input.focus(), 100);
  }
  function closeModal() {
    const modal = document.getElementById('apiKeyModal');
    if (modal) modal.classList.remove('active');
  }
  function saveApiKey() {
    const input = document.getElementById('apiKeyInput');
    if (!input) return;
    const key = input.value.trim();
    if (!key) {
      showToast('⚠️ Vui lòng nhập API Key');
      return;
    }
    setApiKey(key);
    closeModal();
    showToast('✅ Đã lưu API Key');
  }

  /* ── Streaming translation ── */
  async function translateText(text, statusEl, outputEl) {
    const apiKey = getApiKey();
    if (!apiKey) {
      openModal();
      showToast('⚠️ Cần nhập Gemini API Key trước');
      return;
    }
    if (!text || !text.trim()) {
      showToast('⚠️ Không có văn bản để dịch');
      return;
    }

    // Show status
    statusEl.innerHTML = '<span class="translate-loading">⏳ Đang dịch...</span>';
    outputEl.textContent = '';
    outputEl.parentElement.style.display = '';

    const url = `${API_BASE}?alt=sse&key=${apiKey}`;
    const body = {
      system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ parts: [{ text: text }] }],
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 8192
      }
    };

    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      if (!resp.ok) {
        const errText = await resp.text();
        let errMsg = `Lỗi API (${resp.status})`;
        try {
          const errJson = JSON.parse(errText);
          errMsg = errJson.error?.message || errMsg;
        } catch (e) { /* ignore */ }
        statusEl.innerHTML = `<span class="translate-error">❌ ${errMsg}</span>`;
        return;
      }

      // Stream SSE
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';

      statusEl.innerHTML = '<span class="translate-streaming">✨ Đang nhận bản dịch...</span>';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const jsonStr = line.slice(6).trim();
          if (jsonStr === '[DONE]') continue;

          try {
            const parsed = JSON.parse(jsonStr);
            const chunk = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
            if (chunk) {
              fullText += chunk;
              outputEl.textContent = fullText;
              // Auto-scroll
              outputEl.scrollTop = outputEl.scrollHeight;
            }
          } catch (e) { /* skip bad JSON */ }
        }
      }

      if (fullText) {
        statusEl.innerHTML = '<span class="translate-done">✅ Dịch xong</span>';
      } else {
        statusEl.innerHTML = '<span class="translate-error">❌ Không nhận được kết quả</span>';
      }
    } catch (err) {
      statusEl.innerHTML = `<span class="translate-error">❌ ${err.message}</span>`;
    }
  }

  /* ── Copy helper ── */
  function copyText(outputEl) {
    const text = outputEl.textContent;
    if (!text) {
      showToast('⚠️ Chưa có nội dung để sao chép');
      return;
    }
    navigator.clipboard.writeText(text).then(() => {
      showToast('✅ Đã sao chép bản dịch');
    }).catch(() => {
      showToast('❌ Không thể sao chép');
    });
  }

  /* ── Get source text helpers ── */
  function getConvertOutputText() {
    const el = document.getElementById('outputDisplay');
    if (!el) return '';
    return el.textContent || el.innerText || '';
  }
  function getPdfOutputText() {
    const el = document.getElementById('pdfOutput');
    if (!el) return '';
    return el.textContent || el.innerText || '';
  }

  /* ── Init ── */
  function init() {
    // Convert tab buttons
    const btnTranslate = document.getElementById('btnTranslate');
    const btnSettings = document.getElementById('btnTranslateSettings');
    const btnCopy = document.getElementById('btnCopyTranslate');
    const statusEl = document.getElementById('translateStatus');
    const outputEl = document.getElementById('translateOutput');

    if (btnTranslate) {
      btnTranslate.addEventListener('click', () => {
        translateText(getConvertOutputText(), statusEl, outputEl);
      });
    }
    if (btnSettings) {
      btnSettings.addEventListener('click', openModal);
    }
    if (btnCopy) {
      btnCopy.addEventListener('click', () => copyText(outputEl));
    }

    // PDF tab buttons
    const btnTranslatePdf = document.getElementById('btnTranslatePdf');
    const btnPdfSettings = document.getElementById('btnTranslatePdfSettings');
    const btnCopyPdf = document.getElementById('btnCopyTranslatePdf');
    const pdfStatusEl = document.getElementById('pdfTranslateStatus');
    const pdfOutputEl = document.getElementById('pdfTranslateOutput');

    if (btnTranslatePdf) {
      btnTranslatePdf.addEventListener('click', () => {
        translateText(getPdfOutputText(), pdfStatusEl, pdfOutputEl);
      });
    }
    if (btnPdfSettings) {
      btnPdfSettings.addEventListener('click', openModal);
    }
    if (btnCopyPdf) {
      btnCopyPdf.addEventListener('click', () => copyText(pdfOutputEl));
    }

    // Modal buttons
    const btnCloseModal = document.getElementById('btnCloseModal');
    const btnSave = document.getElementById('btnSaveApiKey');
    const modalOverlay = document.getElementById('apiKeyModal');

    if (btnCloseModal) btnCloseModal.addEventListener('click', closeModal);
    if (btnSave) btnSave.addEventListener('click', saveApiKey);
    if (modalOverlay) {
      modalOverlay.addEventListener('click', (e) => {
        if (e.target === modalOverlay) closeModal();
      });
    }

    // Show translate section when there's output
    observeOutput();
  }

  /* ── Show/hide translate section based on output content ── */
  function observeOutput() {
    const outputDisplay = document.getElementById('outputDisplay');
    const translateSection = document.getElementById('translateSection');
    if (!outputDisplay || !translateSection) return;

    const observer = new MutationObserver(() => {
      const hasContent = outputDisplay.textContent.trim().length > 0
        && !outputDisplay.querySelector('.output-placeholder');
      translateSection.style.display = hasContent ? '' : 'none';
    });
    observer.observe(outputDisplay, { childList: true, subtree: true, characterData: true });
  }

  /* ── Expose for app.js integration ── */
  window.translateModule = {
    init,
    translateText,
    getApiKey,
    openModal
  };

  // Auto-init on DOMContentLoaded
  document.addEventListener('DOMContentLoaded', init);
})();
