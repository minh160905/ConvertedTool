/**
 * 縦書き変換ツール – JavaScript
 * Converts Japanese vertical text (tate-gumi) to horizontal (yoko-gumi)
 */

'use strict';

/* ─────────────────────────────────────────────
   STATE
───────────────────────────────────────────── */
let autoConvertEnabled = false;
let autoConvertTimer   = null;

/* ─────────────────────────────────────────────
   TAB NAVIGATION
───────────────────────────────────────────── */
function showTab(name) {
  document.querySelectorAll('.tab-panel').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('active'));

  const panel = document.getElementById('tab' + name.charAt(0).toUpperCase() + name.slice(1));
  const btn   = document.getElementById('nav' + name.charAt(0).toUpperCase() + name.slice(1));
  if (panel) panel.classList.add('active');
  if (btn)   btn.classList.add('active');
}

/* ─────────────────────────────────────────────
   MODE CHANGE
───────────────────────────────────────────── */
document.querySelectorAll('input[name="mode"]').forEach(radio => {
  radio.addEventListener('change', () => {
    const isGrid = radio.value === 'grid';
    document.getElementById('gridSettings').style.display = isGrid ? 'flex' : 'none';
    if (autoConvertEnabled) convertText();
  });
});

/* ─────────────────────────────────────────────
   INPUT HANDLER
───────────────────────────────────────────── */
function onInputChange() {
  const input = document.getElementById('inputText');
  const text  = input.value;
  const count = text.length;

  document.getElementById('inputCount').textContent = `${count.toLocaleString()} ký tự`;
  document.getElementById('langHint').textContent = detectLang(text);

  // Update vertical preview if active
  if (document.getElementById('showVertical').checked) {
    updateVerticalPreview(text);
  }

  if (autoConvertEnabled) {
    clearTimeout(autoConvertTimer);
    autoConvertTimer = setTimeout(convertText, 400);
  }
}

function detectLang(text) {
  if (!text) return '';
  const hasHiragana  = /[\u3040-\u309F]/.test(text);
  const hasKatakana  = /[\u30A0-\u30FF]/.test(text);
  const hasKanji     = /[\u4E00-\u9FFF]/.test(text);
  const hasHalfKana  = /[\uFF65-\uFF9F]/.test(text);
  const parts = [];
  if (hasKanji)    parts.push('Hán tự');
  if (hasHiragana) parts.push('Hiragana');
  if (hasKatakana) parts.push('Katakana');
  if (hasHalfKana) parts.push('Katakana bán phần');
  return parts.length ? '✓ ' + parts.join(', ') : '';
}

/* ─────────────────────────────────────────────
   VERTICAL PREVIEW TOGGLE
───────────────────────────────────────────── */
function toggleVerticalPreview(enabled) {
  const inputTA  = document.getElementById('inputText');
  const vPreview = document.getElementById('verticalPreview');

  if (enabled) {
    inputTA.style.display  = 'none';
    vPreview.style.display = 'block';
    updateVerticalPreview(inputTA.value);
  } else {
    inputTA.style.display  = 'block';
    vPreview.style.display = 'none';
  }
}

function updateVerticalPreview(text) {
  const vPreview = document.getElementById('verticalPreview');
  vPreview.textContent = text;
}

/* ─────────────────────────────────────────────
   CORE CONVERSION LOGIC
───────────────────────────────────────────── */

/**
 * MODE 1: lines-rtl
 * Each input LINE is treated as one vertical column.
 * Columns are read right-to-left (last line = leftmost column).
 * Within each column chars are read top-to-bottom.
 * Output: concat columns from rightmost (last line) to leftmost (first line).
 *
 * Example input (3 lines = 3 columns, rightmost first in vertical text):
 *   Line 0 (rightmost col): 日本語
 *   Line 1 (middle col):    縦書き
 *   Line 2 (leftmost col):  変換
 *
 * Reading order: col0 top→down, then col1, then col2  →  日本語縦書き変換
 * But because digital copy reverses col order (rightmost = first line),
 * we join lines[0] + lines[1] + ... already in correct order.
 */
function convertLinesRtl(text) {
  // Split into lines, remove trailing empty lines
  const lines = text.split('\n').map(l => l.trimEnd());
  
  // Remove leading/trailing blank lines
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();

  if (!lines.length) return '';

  // In standard vertical-to-digital copy:
  // The rightmost column appears FIRST.
  // So lines are already in reading order (right col first).
  // Just join them with a space between lines (or newline for paragraphs).
  
  // Detect if lines look like paragraphs (some are blank)
  const result = lines.join('');
  return result;
}

/**
 * MODE 2: grid
 * Text is a flat string from OCR where characters came out
 * row-by-row from the original vertical grid.
 * We need to transpose a W×H grid (col-major, RTL) to H×W (row-major, LTR).
 *
 * Params: colCount (number of cols), colDir (rtl|ltr)
 */
function convertGrid(text, colCount, colDir) {
  // Strip newlines, keep only printable chars
  const chars = [...text].filter(c => c !== '\n' && c !== '\r');
  if (!chars.length) return '';

  const rows = Math.ceil(chars.length / colCount);
  
  // Build W×H grid (row-indexed)
  const grid = [];
  for (let r = 0; r < rows; r++) {
    grid[r] = [];
    for (let c = 0; c < colCount; c++) {
      grid[r][c] = chars[r * colCount + c] || '';
    }
  }

  // Read column by column (RTL: from last col to first; LTR: first to last)
  const colOrder = [];
  if (colDir === 'rtl') {
    for (let c = colCount - 1; c >= 0; c--) colOrder.push(c);
  } else {
    for (let c = 0; c < colCount; c++) colOrder.push(c);
  }

  let result = '';
  for (const c of colOrder) {
    for (let r = 0; r < rows; r++) {
      if (grid[r][c]) result += grid[r][c];
    }
  }
  return result;
}

/**
 * MODE 3: reverse-para
 * Reverses the order of paragraphs (blocks separated by blank lines).
 * Useful when a copy results in paragraphs in reversed order.
 */
function convertReversePara(text) {
  const paras = text.split(/\n\s*\n/);
  return paras.reverse().map(p => p.trim()).join('\n\n');
}

/**
 * MODE 4: char-grid (vertical columns as interleaved characters)
 * In some OCR outputs, text from vertical columns is interleaved row-by-row:
 * col1char1, col2char1, col3char1, col1char2, col2char2, col3char2, ...
 * We detect number of columns automatically or use provided count,
 * then transpose reading column by column RTL.
 *
 * Also handles a common case where each line IS one row of the vertical grid
 * with characters space-separated representing different columns.
 */
function convertCharGrid(text) {
  const lines = text.split('\n').filter(l => l.trim());
  if (!lines.length) return '';

  // Check if lines have space-separated chars (multi-column row layout)
  const sampleLine = lines[0].trim();
  if (/\s{2,}/.test(sampleLine) || sampleLine.includes(' ')) {
    // Each line is a row; cells separated by spaces
    // Col order: rightmost cell (last) to leftmost (first) – RTL
    const rows = lines.map(l => l.trim().split(/\s+/));
    const maxCols = Math.max(...rows.map(r => r.length));
    let result = '';
    // Read col by col, RTL
    for (let c = maxCols - 1; c >= 0; c--) {
      for (const row of rows) {
        if (row[c]) result += row[c];
      }
    }
    return result;
  }

  // Otherwise fall back to line-by-line join
  return convertLinesRtl(text);
}

/* ─────────────────────────────────────────────
   MAIN CONVERT DISPATCHER
───────────────────────────────────────────── */
function convertText() {
  const inputText = document.getElementById('inputText').value;
  if (!inputText.trim()) {
    showToast('⚠️ Vui lòng nhập văn bản trước');
    return;
  }

  const mode    = document.querySelector('input[name="mode"]:checked').value;
  const colCount = parseInt(document.getElementById('colCount').value) || 10;
  const colDir   = document.getElementById('colDir').value;

  let result = '';
  try {
    switch (mode) {
      case 'lines-rtl':   result = convertLinesRtl(inputText);             break;
      case 'grid':        result = convertGrid(inputText, colCount, colDir); break;
      case 'reverse-para': result = convertReversePara(inputText);          break;
      case 'char-grid':   result = convertCharGrid(inputText);              break;
      default:            result = convertLinesRtl(inputText);
    }
  } catch (e) {
    showToast('❌ Lỗi chuyển đổi: ' + e.message);
    return;
  }

  displayOutput(result);
  showAnalysis(inputText, result, mode);
}

/* ─────────────────────────────────────────────
   DISPLAY OUTPUT
───────────────────────────────────────────── */
function displayOutput(text) {
  const display = document.getElementById('outputDisplay');
  const count   = document.getElementById('outputCount');

  if (!text) {
    display.innerHTML = `
      <div class="output-placeholder">
        <div class="placeholder-icon">変</div>
        <p>Không có kết quả</p>
        <p class="placeholder-hint">Thử chọn chế độ khác</p>
      </div>`;
    count.textContent = '0 ký tự';
    return;
  }

  // Wrap in styled span preserving whitespace
  display.textContent = '';
  const pre = document.createElement('div');
  pre.style.cssText = 'padding:1rem; white-space:pre-wrap; word-break:break-word; font-family:var(--font-ja); font-size:0.9rem; line-height:1.8; color:var(--text-primary);';
  pre.textContent = text;
  display.appendChild(pre);

  count.textContent = `${text.length.toLocaleString()} ký tự`;

  // Tự động kích hoạt Dịch thuật Nhật → Việt nếu bật công tắc Tự động
  if (text && window.jp2viModule && window.jp2viModule.getIsAuto()) {
    setTimeout(() => {
      window.jp2viModule.executeForConvert(text);
    }, 200);
  }
}

/* ─────────────────────────────────────────────
   ANALYSIS
───────────────────────────────────────────── */
function showAnalysis(input, output, mode) {
  const section = document.getElementById('analysisSection');
  const grid    = document.getElementById('analysisGrid');

  const stats = [
    { label: 'Ký tự đầu vào',  value: input.length },
    { label: 'Ký tự đầu ra',   value: output.length },
    { label: 'Số dòng vào',    value: input.split('\n').length },
    { label: 'Hán tự (漢字)',  value: (output.match(/[\u4E00-\u9FFF]/g) || []).length },
    { label: 'Hiragana',        value: (output.match(/[\u3040-\u309F]/g) || []).length },
    { label: 'Katakana',        value: (output.match(/[\u30A0-\u30FF]/g) || []).length },
  ];

  grid.innerHTML = stats.map(s => `
    <div class="stat-card">
      <div class="stat-value">${s.value.toLocaleString()}</div>
      <div class="stat-label">${s.label}</div>
    </div>
  `).join('');

  section.style.display = 'block';
}

function toggleAnalysis() {
  const section = document.getElementById('analysisSection');
  section.style.display = 'none';
}

/* ─────────────────────────────────────────────
   CLIPBOARD & FILE ACTIONS
───────────────────────────────────────────── */
async function pasteFromClipboard() {
  try {
    const text = await navigator.clipboard.readText();
    const ta   = document.getElementById('inputText');
    ta.value   = text;
    onInputChange();
    showToast('✅ Đã dán từ clipboard');
  } catch (e) {
    showToast('⚠️ Không thể truy cập clipboard. Hãy dán thủ công (Ctrl+V)');
  }
}

function clearInput() {
  document.getElementById('inputText').value = '';
  document.getElementById('verticalPreview').textContent = '';
  document.getElementById('inputCount').textContent = '0 ký tự';
  document.getElementById('langHint').textContent = '';
  displayOutput('');
  document.getElementById('analysisSection').style.display = 'none';
  showToast('🗑 Đã xóa văn bản');
}

async function copyOutput() {
  const display = document.getElementById('outputDisplay');
  const text    = display.textContent.trim();
  if (!text || text.includes('Kết quả sẽ hiển thị')) {
    showToast('⚠️ Chưa có kết quả để sao chép');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    const fb = document.getElementById('copyFeedback');
    fb.textContent = '✓ Đã sao chép!';
    fb.classList.add('show');
    setTimeout(() => fb.classList.remove('show'), 2000);
    showToast('✅ Đã sao chép vào clipboard');
  } catch (e) {
    showToast('❌ Không thể sao chép. Hãy chọn và sao chép thủ công');
  }
}

function downloadOutput() {
  const display = document.getElementById('outputDisplay');
  const text    = display.textContent.trim();
  if (!text || text.includes('Kết quả sẽ hiển thị')) {
    showToast('⚠️ Chưa có kết quả để tải xuống');
    return;
  }
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href     = url;
  a.download = `jp-text-converted-${Date.now()}.txt`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('💾 Đã tải xuống file txt');
}

/* ─────────────────────────────────────────────
   SAMPLE TEXT
───────────────────────────────────────────── */
const SAMPLES = [
  {
    mode: 'lines-rtl',
    label: 'Mẫu: Haiku (cột phải trước)',
    text: `古池や
蛙飛び込む
水の音`,
    note: 'Haiku nổi tiếng của Matsuo Bashō – 3 cột dọc'
  },
  {
    mode: 'lines-rtl',
    label: 'Mẫu: Văn xuôi',
    text: `吾輩は猫である。
名前はまだない。
どこで生れたかとんと見当がつかぬ。`,
    note: 'Đoạn đầu tiểu thuyết "Tôi là con mèo" – Natsume Soseki'
  },
  {
    mode: 'char-grid',
    label: 'Mẫu: Lưới ký tự',
    text: `書縦日
ききほ
までん
すある`,
    note: 'Lưới ký tự 3 cột – đọc từng cột từ phải sang trái'
  }
];

let sampleIdx = 0;
function loadSample() {
  const sample = SAMPLES[sampleIdx % SAMPLES.length];
  sampleIdx++;

  // Set mode
  const radio = document.querySelector(`input[name="mode"][value="${sample.mode}"]`);
  if (radio) {
    radio.checked = true;
    radio.dispatchEvent(new Event('change'));
  }

  // Set text
  const ta = document.getElementById('inputText');
  ta.value = sample.text;
  onInputChange();

  showToast(`📄 ${sample.label}: ${sample.note}`);
  convertText();
}

/* ─────────────────────────────────────────────
   AUTO CONVERT TOGGLE
───────────────────────────────────────────── */
function toggleAuto(enabled) {
  autoConvertEnabled = enabled;
  if (enabled) showToast('⚡ Tự động chuyển đổi: Bật');
  else         showToast('⚡ Tự động chuyển đổi: Tắt');
}

/* ─────────────────────────────────────────────
   TOAST NOTIFICATION
───────────────────────────────────────────── */
let toastTimer = null;
function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
}

/* ─────────────────────────────────────────────
   KEYBOARD SHORTCUT
───────────────────────────────────────────── */
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    convertText();
  }
});

/* ─────────────────────────────────────────────
   INIT
───────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', () => {
  // Khởi tạo PDF module
  if (window.pdfModule) window.pdfModule.init();

  // Khởi tạo JP → VI Translation module
  if (window.jp2viModule) window.jp2viModule.init();

  // Welcome toast
  setTimeout(() => {
    showToast('👋 Chào mừng! Dùng tab 📄 PDF để upload file hoặc 🔄 để chuyển đổi văn bản thủ công');
  }, 800);
});
