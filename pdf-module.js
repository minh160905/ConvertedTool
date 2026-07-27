/**
 * pdf-module.js — Xử lý PDF tiếng Nhật dọc
 * Hỗ trợ: PDF text layer + PDF scanned (OCR)
 * Giới hạn: 15MB file, OCR tối đa 20 trang
 */
'use strict';

/* ══════════════════════════════════════════
   CONSTANTS
══════════════════════════════════════════ */
const PDFJS_URL    = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.mjs';
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.worker.mjs';
const TESS_URL     = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js';

const FILE_LIMIT_MB  = 15;
const OCR_MAX_PAGES  = 20;   // tối đa trang OCR
const BATCH_SIZE     = 5;    // trang/batch
const COL_TOLERANCE  = 12;   // px tolerance gom cột

/* ══════════════════════════════════════════
   STATE
══════════════════════════════════════════ */
let _pdfjsLib     = null;
let _tessLib      = null;
let _currentPdf   = null;
let _abortFlag    = false;
let _startTime    = 0;
let _currentFile  = null;

/* ══════════════════════════════════════════
   DYNAMIC LIBRARY LOADING
══════════════════════════════════════════ */
async function loadPDFJS() {
  if (_pdfjsLib) return _pdfjsLib;
  setPdfStatus('📦 Đang tải thư viện PDF.js...');
  const mod = await import(PDFJS_URL);
  mod.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  _pdfjsLib = mod;
  return _pdfjsLib;
}

async function loadTesseract() {
  if (window.Tesseract && typeof window.Tesseract.createWorker === 'function') {
    return window.Tesseract;
  }
  if (_tessLib) return _tessLib;
  setPdfStatus('📦 Đang tải Tesseract OCR (~10MB lần đầu)...');
  try {
    const mod = await import(TESS_URL);
    _tessLib = mod;
    return _tessLib;
  } catch (err) {
    if (window.Tesseract) return window.Tesseract;
    throw err;
  }
}

function getCreateWorkerFn(tess) {
  if (typeof window.Tesseract?.createWorker === 'function') {
    return window.Tesseract.createWorker.bind(window.Tesseract);
  }
  if (typeof tess?.createWorker === 'function') {
    return tess.createWorker.bind(tess);
  }
  if (typeof tess?.default?.createWorker === 'function') {
    return tess.default.createWorker.bind(tess.default);
  }
  throw new Error('Thư viện Tesseract OCR chưa được tải đầy đủ. Hãy làm mới trang và thử lại.');
}

/* ══════════════════════════════════════════
   FILE VALIDATION
══════════════════════════════════════════ */
function validateFile(file) {
  if (!file) return 'Chưa chọn file';
  if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf')
    return 'Chỉ hỗ trợ file PDF';
  const mb = file.size / (1024 * 1024);
  if (mb > FILE_LIMIT_MB)
    return `File quá lớn: ${mb.toFixed(1)} MB (giới hạn ${FILE_LIMIT_MB} MB)`;
  return null;
}

/* ══════════════════════════════════════════
   COLUMN DETECTION ALGORITHM
   Phân tích tọa độ X,Y từ PDF.js để phục hồi
   thứ tự đọc dọc Nhật: cột phải→trái, trên→dưới
══════════════════════════════════════════ */
function detectAndExtractColumns(items) {
  if (!items || items.length === 0) return '';

  // Lọc item có text thực
  const valid = items.filter(it => it.str && it.str.trim());
  if (!valid.length) return '';

  // Nhận diện text dọc qua transform matrix
  // Text ngang: [fontSize, 0, 0, fontSize, x, y]
  // Text dọc:  [0, -fontSize, fontSize, 0, x, y] hoặc tương tự
  const isVertical = valid.some(it => {
    const [a, b] = it.transform;
    return Math.abs(b) > 1 && Math.abs(b) > Math.abs(a) * 0.3;
  });

  // Group items theo X (= cột)
  const colMap = new Map();
  for (const it of valid) {
    // Dùng transform[4] = x, transform[5] = y
    const rawX = it.transform[4];
    const rawY = it.transform[5];
    const colKey = Math.round(rawX / COL_TOLERANCE) * COL_TOLERANCE;

    if (!colMap.has(colKey)) colMap.set(colKey, []);
    colMap.get(colKey).push({ str: it.str, x: rawX, y: rawY });
  }

  // Sắp xếp cột RTL (X giảm dần = cột phải trước)
  const sortedCols = [...colMap.entries()].sort(([xA], [xB]) => xB - xA);

  // Trong mỗi cột: sắp xếp Y giảm dần (PDF coords: 0 ở đáy, nên Y lớn = trên cao)
  const lines = sortedCols.map(([, colItems]) => {
    const sorted = colItems.sort((a, b) => b.y - a.y);
    return sorted.map(i => i.str).join('');
  });

  return lines.join('');
}

/* ══════════════════════════════════════════
   DETECT SCANNED PAGE
══════════════════════════════════════════ */
function isScannedPage(textItems) {
  const joined = (textItems || []).map(i => i.str || '').join('').trim();
  // Nếu ít hơn 5 ký tự → khả năng cao là trang ảnh
  return joined.length < 5;
}

/* ══════════════════════════════════════════
   RENDER PAGE → CANVAS (cho OCR)
══════════════════════════════════════════ */
async function renderPageToCanvas(page, scale = 1.8) {
  const viewport = page.getViewport({ scale });
  const canvas   = document.createElement('canvas');
  canvas.width   = Math.floor(viewport.width);
  canvas.height  = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}

/* ══════════════════════════════════════════
   PROCESS SINGLE PAGE
══════════════════════════════════════════ */
async function processOnePage(page, pageNum, tessWorker) {
  const textContent = await page.getTextContent();

  if (isScannedPage(textContent.items)) {
    // ── Scanned: dùng OCR ──
    if (!tessWorker) {
      return `[Trang ${pageNum}: trang ảnh – cần bật OCR]\n`;
    }
    setPdfStatus(`🔍 OCR trang ${pageNum}...`);
    const canvas = await renderPageToCanvas(page);
    const { data: { text } } = await tessWorker.recognize(canvas);
    // Giải phóng canvas
    canvas.width = 0; canvas.height = 0;
    return (text || '').trim() + '\n';
  } else {
    // ── Text layer: phân tích cột ──
    setPdfStatus(`📄 Đọc text trang ${pageNum}...`);
    return detectAndExtractColumns(textContent.items) + '\n';
  }
}

/* ══════════════════════════════════════════
   MAIN: PROCESS PDF FILE
══════════════════════════════════════════ */
async function processPDF(file, opts = {}) {
  const {
    enableOCR  = false,
    onProgress = () => {},
    onPageDone = () => {},
    onComplete = () => {},
    onError    = () => {},
  } = opts;

  _abortFlag = false;
  _startTime = Date.now();

  try {
    // 1. Load PDF.js
    const pdfjsLib = await loadPDFJS();
    if (_abortFlag) return;

    // 2. Read file
    setPdfStatus('📂 Đang đọc file...');
    const arrayBuf = await file.arrayBuffer();
    if (_abortFlag) return;

    // 3. Parse PDF
    setPdfStatus('🗂 Đang phân tích cấu trúc PDF...');
    _currentPdf = await pdfjsLib.getDocument({ data: arrayBuf }).promise;
    const total = _currentPdf.numPages;
    setPdfStatus(`✅ PDF đã tải: ${total} trang`);

    // 4. Khởi tạo OCR worker nếu cần
    let tessWorker = null;
    let ocrCount   = 0;

    if (enableOCR) {
      const tess = await loadTesseract();
      if (_abortFlag) return;
      setPdfStatus('🤖 Khởi tạo engine OCR (jpn_vert)...');
      const createWorkerFn = getCreateWorkerFn(tess);
      tessWorker = await createWorkerFn('jpn_vert', 1, {
        logger: m => {
          if (m.status === 'recognizing text') {
            const pct = Math.round((m.progress || 0) * 100);
            setOcrSubProgress(pct);
          }
        },
        cacheMethod: 'refresh',
      });
      await tessWorker.setParameters({ tessedit_pageseg_mode: '5' });
      setPdfStatus('✅ OCR engine sẵn sàng');
    }

    // 5. Xử lý từng batch trang
    let fullText = '';
    let done     = 0;

    for (let i = 1; i <= total; i += BATCH_SIZE) {
      if (_abortFlag) { setPdfStatus('⛔ Đã hủy'); break; }

      const batchEnd = Math.min(i + BATCH_SIZE - 1, total);

      for (let p = i; p <= batchEnd; p++) {
        if (_abortFlag) break;

        const page = await _currentPdf.getPage(p);

        // Kiểm tra giới hạn OCR
        const textContent = await page.getTextContent();
        const needOCR     = isScannedPage(textContent.items);

        let pageText = '';
        if (needOCR && enableOCR && ocrCount >= OCR_MAX_PAGES) {
          pageText = `[Trang ${p}: bỏ qua OCR – đã đạt giới hạn ${OCR_MAX_PAGES} trang]\n`;
        } else {
          if (needOCR && enableOCR) ocrCount++;
          pageText = await processOnePage(page, p, enableOCR ? tessWorker : null);
        }

        fullText += pageText;
        done++;
        page.cleanup();

        const pct     = Math.round((done / total) * 100);
        const elapsed = (Date.now() - _startTime) / 1000;
        const eta     = done > 0 ? Math.ceil((total - done) * elapsed / done) : 0;
        onProgress(done, total, pct, eta);
        onPageDone(p, total, pageText);
      }

      // Yield — không block UI
      await new Promise(r => setTimeout(r, 0));
    }

    // 6. Dọn dẹp
    if (tessWorker) await tessWorker.terminate();
    try { _currentPdf.cleanup(); _currentPdf.destroy(); } catch (e) {}
    _currentPdf = null;

    if (!_abortFlag) {
      onComplete(fullText);
      setPdfStatus(`✅ Hoàn thành! Đã xử lý ${done}/${total} trang`);
    }

  } catch (err) {
    console.error('[pdf-module]', err);
    onError(err);
    setPdfStatus(`❌ Lỗi: ${err.message}`);
  }
}

/* ══════════════════════════════════════════
   CANCEL
══════════════════════════════════════════ */
function cancelProcessing() {
  _abortFlag = true;
  if (_currentPdf) {
    try { _currentPdf.destroy(); } catch (e) {}
    _currentPdf = null;
  }
}

/* ══════════════════════════════════════════
   UI HELPERS
══════════════════════════════════════════ */
function setPdfStatus(msg) {
  const el = document.getElementById('pdfStatus');
  if (el) el.textContent = msg;
}

function setOcrSubProgress(pct) {
  const el = document.getElementById('pdfOcrSub');
  if (el) el.textContent = `OCR: ${pct}%`;
}

function showPdfError(msg) {
  const el = document.getElementById('pdfError');
  if (!el) return;
  el.textContent = '⚠️ ' + msg;
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, 6000);
}

function resetPdfUI() {
  const ids = {
    pdfProgressWrap: 'none', pdfActionBtns: 'none',
    pdfCancelBtn:    'none', pdfError: 'none',
  };
  for (const [id, disp] of Object.entries(ids)) {
    const el = document.getElementById(id);
    if (el) el.style.display = disp;
  }
  const bar = document.getElementById('pdfProgressBar');
  if (bar) bar.style.width = '0%';
  document.getElementById('pdfProgressPct')  && (document.getElementById('pdfProgressPct').textContent  = '0%');
  document.getElementById('pdfProgressLabel') && (document.getElementById('pdfProgressLabel').textContent = '');
  document.getElementById('pdfProgressEta')   && (document.getElementById('pdfProgressEta').textContent   = '');
  document.getElementById('pdfOcrSub')        && (document.getElementById('pdfOcrSub').textContent        = '');
  document.getElementById('pdfOutput')        && (document.getElementById('pdfOutput').textContent        = '');
  setPdfStatus('');
}

/* ══════════════════════════════════════════
   FILE SELECTION HANDLER
══════════════════════════════════════════ */
function handleFileSelect(file) {
  const err = validateFile(file);
  if (err) { showPdfError(err); return; }

  _currentFile = file;
  const mb = (file.size / (1024 * 1024)).toFixed(2);

  document.getElementById('pdfFileName').textContent = file.name;
  document.getElementById('pdfFileSize').textContent = mb + ' MB';
  document.getElementById('pdfFileInfo').style.display  = 'flex';
  document.getElementById('pdfDropZone').classList.add('has-file');
  document.getElementById('pdfError').style.display     = 'none';
  document.getElementById('pdfStartBtn').style.display  = 'inline-flex';
  document.getElementById('pdfOutputSection').style.display = 'none';
  document.getElementById('pdfActionBtns').style.display    = 'none';
  setPdfStatus('✅ File đã sẵn sàng. Nhấn "Bắt đầu" để xử lý.');
}

/* ══════════════════════════════════════════
   PAGINATION & CHUNKING STATE
   Giới hạn: 10,000 ký tự / đoạn
   Ưu tiên kết thúc đoạn ngay lập tức nếu câu tiếp theo làm quá 10,000 ký tự
══════════════════════════════════════════ */
const CHUNK_MAX_CHARS  = 10000;
let _convertedChunks   = [];
let _activeChunkIndex  = 0;
let _userInteractedNav = false;

/**
 * Tách văn bản thành các đoạn (tối đa 10,000 ký tự).
 * Tách theo câu Nhật (。！？\n).
 * Nếu số lượng ký tự còn dư của đoạn hiện tại KHÔNG ĐỦ chứa câu tiếp theo,
 * chốt đoạn hiện tại ngay lập tức và chuyển câu đó sang đoạn mới.
 */
function chunkConvertedText(text, maxChars = CHUNK_MAX_CHARS) {
  if (!text || !text.trim()) return [];

  // Tách theo câu Nhật giữ lại dấu ngắt: [。！？\n]
  const sentences = text.split(/(?<=[。！？\n])/);
  const chunks = [];
  let currentChunk = '';

  for (const sentence of sentences) {
    if (!sentence) continue;

    if (currentChunk.length + sentence.length <= maxChars) {
      currentChunk += sentence;
    } else {
      // Không đủ chỗ chứa câu tiếp theo → chốt đoạn hiện tại ngay lập tức
      if (currentChunk.length > 0) {
        chunks.push(currentChunk.trim());
        currentChunk = '';
      }

      // Xử lý câu đơn lẻ cực dài vượt 10,000 ký tự (trường hợp hiếm)
      if (sentence.length > maxChars) {
        for (let i = 0; i < sentence.length; i += maxChars) {
          chunks.push(sentence.slice(i, i + maxChars));
        }
      } else {
        currentChunk = sentence;
      }
    }
  }

  if (currentChunk.trim().length > 0) {
    chunks.push(currentChunk.trim());
  }

  return chunks;
}

/**
 * Cập nhật giao diện phân trang (Pagination UI) và hiển thị đoạn được chọn
 */
function updatePaginationUI() {
  const pagBar     = document.getElementById('pdfPaginationBar');
  const prevBtn    = document.getElementById('pdfPrevChunkBtn');
  const nextBtn    = document.getElementById('pdfNextChunkBtn');
  const selectEl   = document.getElementById('pdfChunkSelect');
  const countEl    = document.getElementById('pdfChunkCharCount');
  const badgeEl    = document.getElementById('pdfChunkBadge');
  const outputEl   = document.getElementById('pdfOutput');
  const zipBtn     = document.getElementById('pdfZipDownloadBtn');

  if (!_convertedChunks.length) {
    if (pagBar)  pagBar.style.display  = 'none';
    if (badgeEl) badgeEl.style.display = 'none';
    if (outputEl) outputEl.textContent = '';
    return;
  }

  // Đảm bảo activeIndex hợp lệ
  if (_activeChunkIndex >= _convertedChunks.length) {
    _activeChunkIndex = _convertedChunks.length - 1;
  }
  if (_activeChunkIndex < 0) _activeChunkIndex = 0;

  const totalChunks = _convertedChunks.length;
  const currentText = _convertedChunks[_activeChunkIndex];

  // Hiển thị thanh phân trang & badge
  if (pagBar)  pagBar.style.display  = 'flex';
  if (badgeEl) {
    badgeEl.textContent   = `Đoạn ${_activeChunkIndex + 1} / ${totalChunks}`;
    badgeEl.style.display = 'inline-block';
  }

  // Cập nhật dropdown chọn đoạn
  if (selectEl) {
    selectEl.innerHTML = _convertedChunks.map((chunk, idx) => {
      const len = chunk.length.toLocaleString();
      return `<option value="${idx}" ${idx === _activeChunkIndex ? 'selected' : ''}>
        Đoạn ${idx + 1}/${totalChunks} (${len} / ${CHUNK_MAX_CHARS.toLocaleString()} ký tự)
      </option>`;
    }).join('');
  }

  // Cập nhật đếm ký tự đoạn hiện tại
  if (countEl) {
    countEl.textContent = `${currentText.length.toLocaleString()} / ${CHUNK_MAX_CHARS.toLocaleString()} ký tự`;
  }

  // Nút Prev / Next
  if (prevBtn) prevBtn.disabled = _activeChunkIndex === 0;
  if (nextBtn) nextBtn.disabled = _activeChunkIndex === totalChunks - 1;

  // Nút ZIP
  if (zipBtn) zipBtn.style.display = totalChunks > 0 ? 'inline-flex' : 'none';

  // Hiển thị nội dung đoạn active
  if (outputEl) {
    outputEl.textContent = currentText;
    outputEl.scrollTop   = 0;
  }

  // Tự động kích hoạt Dịch JP → JP cho đoạn PDF này nếu bật công tắc Tự động
  if (currentText && window.jp2jpModule && window.jp2jpModule.getIsAuto()) {
    setTimeout(() => {
      window.jp2jpModule.executeForPdf(currentText);
    }, 250);
  }
}

/* ══════════════════════════════════════════
   START BUTTON HANDLER
══════════════════════════════════════════ */
async function startPdfProcessing() {
  if (!_currentFile) { showPdfError('Chưa chọn file'); return; }

  const enableOCR = document.getElementById('pdfOcrToggle')?.checked || false;

  // UI: chuyển sang trạng thái xử lý
  document.getElementById('pdfStartBtn').style.display       = 'none';
  document.getElementById('pdfCancelBtn').style.display      = 'inline-flex';
  document.getElementById('pdfProgressWrap').style.display   = 'block';
  document.getElementById('pdfOutputSection').style.display  = 'block';
  document.getElementById('pdfActionBtns').style.display     = 'none';
  document.getElementById('pdfPaginationBar').style.display = 'none';
  document.getElementById('pdfOutput').textContent           = '';

  window._pdfResult    = '';
  _convertedChunks     = [];
  _activeChunkIndex    = 0;
  _userInteractedNav   = false;

  await processPDF(_currentFile, {
    enableOCR,

    onProgress: (done, total, pct, eta) => {
      const bar   = document.getElementById('pdfProgressBar');
      const label = document.getElementById('pdfProgressPct');
      const etaEl = document.getElementById('pdfProgressEta');
      if (bar)   bar.style.width  = pct + '%';
      if (label) label.textContent = pct + '%';
      if (etaEl) etaEl.textContent = eta > 0 ? `⏱ Còn ${eta}s` : '';
      document.getElementById('pdfProgressLabel').textContent =
        `Trang ${done}/${total}`;
    },

    onPageDone: (pageNum, total, text) => {
      window._pdfResult += text;
      
      // Re-chunk văn bản tích lũy
      _convertedChunks = chunkConvertedText(window._pdfResult, CHUNK_MAX_CHARS);

      // Nếu user chưa tự điều hướng, luôn ở đoạn mới nhất
      if (!_userInteractedNav && _convertedChunks.length > 0) {
        _activeChunkIndex = _convertedChunks.length - 1;
      }
      
      updatePaginationUI();
    },

    onComplete: (fullText) => {
      window._pdfResult = fullText;
      _convertedChunks  = chunkConvertedText(fullText, CHUNK_MAX_CHARS);
      _activeChunkIndex = 0; // Trở về đoạn 1 khi xong hoàn toàn
      _userInteractedNav = false;

      document.getElementById('pdfCancelBtn').style.display  = 'none';
      document.getElementById('pdfActionBtns').style.display = 'flex';
      document.getElementById('pdfProgressBar').style.width  = '100%';
      document.getElementById('pdfProgressPct').textContent  = '100%';
      document.getElementById('pdfProgressEta').textContent  = '✅ Xong!';
      document.getElementById('pdfOcrSub').textContent       = '';

      updatePaginationUI();
    },

    onError: (err) => {
      showPdfError(err.message || 'Lỗi không xác định');
      document.getElementById('pdfCancelBtn').style.display = 'none';
      document.getElementById('pdfStartBtn').style.display  = 'inline-flex';
    },
  });
}

/* ══════════════════════════════════════════
   ACTION BUTTONS
══════════════════════════════════════════ */
async function copyPdfResult() {
  const currentChunkText = _convertedChunks[_activeChunkIndex] || window._pdfResult;
  if (!currentChunkText) return showPdfError('Chưa có kết quả');
  try {
    await navigator.clipboard.writeText(currentChunkText);
    showToast(`✅ Đã sao chép Đoạn ${_activeChunkIndex + 1}/${_convertedChunks.length}`);
  } catch {
    showPdfError('Không thể sao chép – hãy bôi đen và sao chép thủ công');
  }
}

function downloadPdfResult() {
  const currentChunkText = _convertedChunks[_activeChunkIndex] || window._pdfResult;
  if (!currentChunkText) return showPdfError('Chưa có kết quả');
  
  const baseName = (_currentFile?.name || 'result').replace(/\.pdf$/i, '');
  const pad      = String(_activeChunkIndex + 1).padStart(2, '0');
  const filename = `${baseName}_doan_${pad}.txt`;

  const blob = new Blob([currentChunkText], { type: 'text/plain;charset=utf-8' });
  const url  = URL.createObjectURL(blob);
  const a    = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
  showToast(`💾 Đã tải xuống ${filename}`);
}

async function downloadAllChunksZip() {
  if (!_convertedChunks || _convertedChunks.length === 0) {
    return showPdfError('Chưa có kết quả để tải ZIP');
  }

  if (typeof JSZip === 'undefined') {
    return showPdfError('Thư viện JSZip chưa sẵn sàng. Hãy tải lại trang.');
  }

  try {
    setPdfStatus('📦 Đang đóng gói file ZIP tất cả các đoạn...');
    const zip      = new JSZip();
    const baseName = (_currentFile?.name || 'van_ban_chuyen_doi').replace(/\.pdf$/i, '');
    const folder   = zip.folder(`${baseName}_cac_doan`);

    _convertedChunks.forEach((chunkText, idx) => {
      const pad      = String(idx + 1).padStart(2, '0');
      const filename = `${baseName}_doan_${pad}.txt`;
      folder.file(filename, chunkText);
    });

    const blob = await zip.generateAsync({ type: 'blob' });
    const url  = URL.createObjectURL(blob);
    const a    = Object.assign(document.createElement('a'), {
      href: url,
      download: `${baseName}_full_chunks.zip`,
    });
    a.click();
    URL.revokeObjectURL(url);

    setPdfStatus(`✅ Đã tải xuống file ZIP (${_convertedChunks.length} đoạn)`);
    showToast(`📦 Đã tải xuống ZIP thành công (${_convertedChunks.length} đoạn)!`);
  } catch (err) {
    showPdfError('Lỗi tạo file ZIP: ' + err.message);
  }
}

function sendPdfToConverter() {
  const currentChunkText = _convertedChunks[_activeChunkIndex] || window._pdfResult;
  if (!currentChunkText) return showPdfError('Chưa có kết quả');
  showTab('convert');
  const ta = document.getElementById('inputText');
  ta.value = currentChunkText;
  onInputChange();
  showToast(`✅ Đã gửi Đoạn ${_activeChunkIndex + 1} sang bộ chuyển đổi`);
}

/* ══════════════════════════════════════════
   INIT DROP ZONE & PAGINATION LISTENERS
══════════════════════════════════════════ */
function initPdfZone() {
  const zone   = document.getElementById('pdfDropZone');
  const input  = document.getElementById('pdfFileInput');
  if (!zone || !input) return;

  // Drag & drop
  zone.addEventListener('dragover', e => {
    e.preventDefault();
    zone.classList.add('drag-over');
  });
  ['dragleave', 'dragend'].forEach(ev =>
    zone.addEventListener(ev, () => zone.classList.remove('drag-over'))
  );
  zone.addEventListener('drop', e => {
    e.preventDefault();
    zone.classList.remove('drag-over');
    const file = e.dataTransfer.files?.[0];
    if (file) handleFileSelect(file);
  });
  zone.addEventListener('click', () => input.click());

  input.addEventListener('change', e => {
    if (e.target.files?.[0]) handleFileSelect(e.target.files[0]);
    e.target.value = '';
  });

  // Start & Cancel
  document.getElementById('pdfStartBtn')
    ?.addEventListener('click', startPdfProcessing);
  document.getElementById('pdfCancelBtn')
    ?.addEventListener('click', () => { cancelProcessing(); resetPdfUI(); });

  // Action Buttons
  document.getElementById('pdfCopyBtn')
    ?.addEventListener('click', copyPdfResult);
  document.getElementById('pdfDownloadBtn')
    ?.addEventListener('click', downloadPdfResult);
  document.getElementById('pdfZipDownloadBtn')
    ?.addEventListener('click', downloadAllChunksZip);
  document.getElementById('pdfSendBtn')
    ?.addEventListener('click', sendPdfToConverter);

  // Pagination Listeners
  document.getElementById('pdfPrevChunkBtn')?.addEventListener('click', () => {
    if (_activeChunkIndex > 0) {
      _activeChunkIndex--;
      _userInteractedNav = true;
      updatePaginationUI();
    }
  });

  document.getElementById('pdfNextChunkBtn')?.addEventListener('click', () => {
    if (_activeChunkIndex < _convertedChunks.length - 1) {
      _activeChunkIndex++;
      _userInteractedNav = true;
      updatePaginationUI();
    }
  });

  document.getElementById('pdfChunkSelect')?.addEventListener('change', e => {
    const val = parseInt(e.target.value);
    if (!isNaN(val) && val >= 0 && val < _convertedChunks.length) {
      _activeChunkIndex  = val;
      _userInteractedNav = true;
      updatePaginationUI();
    }
  });

  // Keyboard navigation (Mũi tên Trái / Phải) khi ở tab PDF
  document.addEventListener('keydown', e => {
    const tabPdf = document.getElementById('tabPdf');
    if (!tabPdf || !tabPdf.classList.contains('active')) return;
    if (!_convertedChunks.length) return;

    // Bỏ qua nếu đang gõ trong input/textarea
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.key === 'ArrowLeft' && _activeChunkIndex > 0) {
      e.preventDefault();
      _activeChunkIndex--;
      _userInteractedNav = true;
      updatePaginationUI();
    } else if (e.key === 'ArrowRight' && _activeChunkIndex < _convertedChunks.length - 1) {
      e.preventDefault();
      _activeChunkIndex++;
      _userInteractedNav = true;
      updatePaginationUI();
    }
  });
}

/* ══════════════════════════════════════════
   EXPOSE
══════════════════════════════════════════ */
window.pdfModule = { init: initPdfZone };

