/**
 * translate.js
 * Dịch thuật Nhật → Việt bằng Google Gemini API (Streaming & Chunking)
 * Tự động chia nhỏ đoạn văn dài để tránh lỗi vượt hạn mức Token (Quota Exceeded)
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'gemini_api_key';
  
  // Danh sách các model thử nghiệm theo thứ tự ưu tiên
  const MODELS = [
    'gemini-2.0-flash-lite',
    'gemini-1.5-flash',
    'gemini-2.0-flash'
  ];

  const MAX_CHUNK_CHARS = 1000; // Giới hạn an toàn ký tự mỗi đợt gửi lên Gemini Free Tier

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

  /* ── Split long text into smart paragraph chunks ── */
  function splitTextIntoChunks(text, maxChars) {
    if (text.length <= maxChars) return [text];

    const lines = text.split('\n');
    const chunks = [];
    let currentChunk = '';

    for (const line of lines) {
      if ((currentChunk + '\n' + line).length > maxChars) {
        if (currentChunk.trim()) {
          chunks.push(currentChunk.trim());
        }
        currentChunk = line;
      } else {
        currentChunk += (currentChunk ? '\n' : '') + line;
      }
    }
    if (currentChunk.trim()) {
      chunks.push(currentChunk.trim());
    }
    return chunks;
  }

  /* ── Stream single chunk API Call with Model Fallback ── */
  async function fetchChunkTranslation(chunk, apiKey, onChunkText) {
    let lastError = '';

    for (const modelName of MODELS) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:streamGenerateContent?alt=sse&key=${apiKey}`;
      const body = {
        system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ parts: [{ text: chunk }] }],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 4096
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
          try {
            const errJson = JSON.parse(errText);
            lastError = errJson.error?.message || `HTTP ${resp.status}`;
          } catch (e) {
            lastError = `HTTP ${resp.status}`;
          }
          // Thử model tiếp theo nếu dính quota
          continue;
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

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
              const piece = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
              if (piece) {
                onChunkText(piece);
              }
            } catch (e) { /* skip */ }
          }
        }

        // Nếu thành công thì return kết thúc loop model
        return { success: true };
      } catch (err) {
        lastError = err.message;
      }
    }

    return { success: false, error: lastError };
  }

  /* ── Main Translation Manager ── */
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

    // Split text to prevent token limit exceed
    const chunks = splitTextIntoChunks(text, MAX_CHUNK_CHARS);

    statusEl.innerHTML = `<span class="translate-loading">⏳ Đang xử lý ${chunks.length > 1 ? `(${chunks.length} phần)` : ''}...</span>`;
    outputEl.textContent = '';
    outputEl.parentElement.style.display = '';

    let totalTranslated = '';

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      if (chunks.length > 1) {
        statusEl.innerHTML = `<span class="translate-streaming">✨ Đang dịch phần ${i + 1}/${chunks.length} (${chunk.length} ký tự)...</span>`;
      } else {
        statusEl.innerHTML = '<span class="translate-streaming">✨ Đang nhận bản dịch...</span>';
      }

      if (i > 0) {
        totalTranslated += '\n\n';
        outputEl.textContent = totalTranslated;
      }

      const res = await fetchChunkTranslation(chunk, apiKey, (piece) => {
        totalTranslated += piece;
        outputEl.textContent = totalTranslated;
        outputEl.scrollTop = outputEl.scrollHeight;
      });

      if (!res.success) {
        statusEl.innerHTML = `<span class="translate-error">❌ Lỗi ở phần ${i + 1}: ${res.error}</span>`;
        return;
      }

      // Nghỉ 500ms giữa các chunk để tránh bị dính Rate Limit RPM
      if (i < chunks.length - 1) {
        await new Promise(r => setTimeout(r, 500));
      }
    }

    statusEl.innerHTML = '<span class="translate-done">✅ Dịch hoàn tất thành công!</span>';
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

    // Observe output display
    observeOutput();
  }

  /* ── Show/hide translate section ── */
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

  /* ── Expose ── */
  window.translateModule = {
    init,
    translateText,
    getApiKey,
    openModal
  };

  document.addEventListener('DOMContentLoaded', init);
})();
