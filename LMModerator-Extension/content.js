// Looksmax Moderator Extension — Fixed for Active Reports Page

let userTags = {};
let INJECTING_UI = false;
let REPORT_LIST_ROOT = null;
let INDEX = [];
let listObserver = null;
let nextPageUrl = null;
let loading = false;

// ===== Storage =====
async function loadTags() {
  try { userTags = JSON.parse(localStorage.getItem('looksmax_user_tags') || '{}'); }
  catch { userTags = {}; }
}
function saveTags() { localStorage.setItem('looksmax_user_tags', JSON.stringify(userTags)); }

function readLastFilterState() {
  try {
    return JSON.parse(localStorage.getItem('looksmax_last_filter') || '{"filterType":"all","timeFilter":"all","keyword":""}');
  } catch {
    return { filterType:'all', timeFilter:'all', keyword:'' };
  }
}
function saveLastFilterState(s) { localStorage.setItem('looksmax_last_filter', JSON.stringify(s)); }

// ===== Helpers =====
function waitForElement(selectors, timeout = 8000) {
  return new Promise((resolve) => {
    const list = Array.isArray(selectors) ? selectors : [selectors];
    for (const s of list) { const el = document.querySelector(s); if (el) return resolve(el); }
    const obs = new MutationObserver(() => {
      for (const s of list) { const el = document.querySelector(s); if (el) { obs.disconnect(); return resolve(el); } }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => { obs.disconnect(); resolve(null); }, timeout);
  });
}

function parseRelativeTime(text) {
  if (!text) return null;
  const now = Date.now();
  const t = text.trim().toLowerCase();
  let m;
  if ((m = t.match(/(\d+)\s*minute/))) return now - (+m[1] * 60 * 1000);
  if ((m = t.match(/(\d+)\s*hour/)))   return now - (+m[1] * 60 * 60 * 1000);
  if ((m = t.match(/(\d+)\s*day/)))    return now - (+m[1] * 24 * 60 * 60 * 1000);
  if ((m = t.match(/([a-z]+)\s+(\d+),\s+(\d+)/i))) {
    const months = { jan:0,feb:1,mar:2,apr:3,may:4,jun:5,jul:6,aug:7,sep:8,oct:9,nov:10,dec:11 };
    const mo = months[m[1].toLowerCase()];
    if (mo !== undefined) return new Date(+m[3], mo, +m[2]).getTime();
  }
  return null;
}

// ===== Find Report List Root =====
function findReportListRoot() {
  // Look for the structItemContainer div that holds all report items
  const container = document.querySelector('.structItemContainer');
  if (container) return container;
  
  // Fallback to block-body
  return document.querySelector('.block-body');
}

// ===== Classify & Index Rows =====
function classifyRow(el) {
  const text = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (text.includes('post in thread')) return 'post';
  if (text.includes('multiple accounts')) return 'multi';
  if (text.includes('conversation message')) return 'conversation';
  return 'other';
}

function rowTimeMs(el) {
  const timeEl = el.querySelector('.structItem-cell--latest time, time.u-dt, .u-dt') || el.querySelector('time');
  if (!timeEl) return null;
  return parseRelativeTime(timeEl.textContent || '');
}

function buildIndex() {
  if (!REPORT_LIST_ROOT) return;
  const items = Array.from(REPORT_LIST_ROOT.querySelectorAll('.structItem')).filter(el => el.offsetParent !== null);
  INDEX = items.map(el => {
    let type = el.dataset.lmType;
    if (!type) { type = classifyRow(el); el.dataset.lmType = type; }
    let tms = el.dataset.lmTimeMs ? +el.dataset.lmTimeMs : null;
    if (tms == null) { tms = rowTimeMs(el); if (tms != null) el.dataset.lmTimeMs = String(tms); }
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    return { el, type, timeMs: tms, text };
  });
}

// ===== Filtering =====
function applyFiltersIndexed(filterType, timeFilter, keyword, statusDiv) {
  const now = Date.now();
  let shown = 0;
  const total = INDEX.length;

  for (const row of INDEX) {
    // Content match
    let contentOk = false;
    switch (filterType) {
      case 'all':      
        contentOk = true; 
        break;
      case 'post':     
        contentOk = (row.type === 'post'); 
        break;
      case 'multiple': 
        contentOk = (row.type === 'multi'); 
        break;
      case 'conversation':
        contentOk = (row.type === 'conversation');
        break;
      case 'custom': {
        const kw = keyword.toLowerCase();
        contentOk = row.text.includes(kw);
        break;
      }
    }

    // Time match
    let timeOk = false;
    if (!row.timeMs) {
      timeOk = true;
    } else {
      const ageH = (now - row.timeMs) / (1000 * 60 * 60);
      const ageD = ageH / 24;
      if (timeFilter === 'all') timeOk = true;
      else if (timeFilter === '1h'  && ageH <= 1)  timeOk = true;
      else if (timeFilter === '24h' && ageH <= 24) timeOk = true;
      else if (timeFilter === '3d'  && ageD <= 3)  timeOk = true;
      else if (timeFilter === '7d'  && ageD <= 7)  timeOk = true;
    }

    const show = contentOk && timeOk;
    row.el.style.display = show ? '' : 'none';
    if (show) shown++;
  }

  // Update status
  if (statusDiv) {
    statusDiv.textContent =
      (filterType === 'all' && timeFilter === 'all') ? '' : `Showing ${shown} of ${total} reports`;
  }
}

// ===== UI Injection =====
async function createFilterUI() {
  if (document.querySelector('.looksmax-filter-container')) return;
  if (INJECTING_UI) return;
  INJECTING_UI = true;

  // Find the block-outer div that contains the "Find reports" button
  const blockOuter = document.querySelector('.block-outer');
  if (!blockOuter) { 
    console.log('[Looksmax] Could not find .block-outer');
    INJECTING_UI = false; 
    return; 
  }

  const filterDiv = document.createElement('div');
  filterDiv.className = 'looksmax-filter-container';
  filterDiv.innerHTML = `
    <div class="looksmax-filters">
      <button class="looksmax-filter-btn" data-filter="all">All</button>
      <button class="looksmax-filter-btn" data-filter="post">Post in thread</button>
      <button class="looksmax-filter-btn" data-filter="multiple">Multiple accounts</button>
      <button class="looksmax-filter-btn" data-filter="conversation">Conversation messages</button>
      <button class="looksmax-filter-btn" data-filter="custom">Custom</button>
    </div>
    <div class="looksmax-time-filters">
      <span class="looksmax-time-label">Time:</span>
      <button class="looksmax-time-btn" data-time="all">All</button>
      <button class="looksmax-time-btn" data-time="1h">Last hour</button>
      <button class="looksmax-time-btn" data-time="24h">Last 24h</button>
      <button class="looksmax-time-btn" data-time="3d">Last 3 days</button>
      <button class="looksmax-time-btn" data-time="7d">Last 7 days</button>
    </div>
    <div class="looksmax-custom-search" style="display:none;">
      <input type="text" class="looksmax-search-input" placeholder="Enter keyword...">
      <button class="looksmax-search-apply">Apply</button>
    </div>
    <div class="looksmax-filter-status"></div>
  `;

  // Insert right after block-outer
  blockOuter.parentElement.insertBefore(filterDiv, blockOuter.nextSibling);

  REPORT_LIST_ROOT = findReportListRoot();
  
  if (!REPORT_LIST_ROOT) {
    console.log('[Looksmax] Could not find report list root');
    INJECTING_UI = false;
    return;
  }

  buildIndex();
  observeReportList();
  attachFilterListeners();
  restoreFilterStateAndApply();

  // Add CSS
  addStyles();

  INJECTING_UI = false;
}

function addStyles() {
  if (document.getElementById('looksmax-filter-styles')) return;
  
  const style = document.createElement('style');
  style.id = 'looksmax-filter-styles';
  style.textContent = `
    .looksmax-filter-container {
      background: var(--xf-paletteColor1, #2a2a2a);
      border: 1px solid var(--xf-borderColor, #333);
      border-radius: 4px;
      padding: 15px;
      margin: 10px 0;
    }
    
    .looksmax-filters, .looksmax-time-filters {
      display: flex;
      gap: 8px;
      margin-bottom: 10px;
      flex-wrap: wrap;
      align-items: center;
    }
    
    .looksmax-filter-btn, .looksmax-time-btn, .looksmax-search-apply {
      padding: 6px 12px;
      background: var(--xf-paletteColor3, #3a3a3a);
      border: 1px solid var(--xf-borderColor, #444);
      border-radius: 3px;
      color: var(--xf-textColor, #e4e4e4);
      cursor: pointer;
      font-size: 13px;
      transition: all 0.2s;
    }
    
    .looksmax-filter-btn:hover, .looksmax-time-btn:hover, .looksmax-search-apply:hover {
      background: var(--xf-paletteColor4, #4a4a4a);
      border-color: var(--xf-linkColor, #2196f3);
    }
    
    .looksmax-filter-btn.active, .looksmax-time-btn.active {
      background: var(--xf-linkColor, #2196f3);
      border-color: var(--xf-linkColor, #2196f3);
      color: white;
    }
    
    .looksmax-time-label {
      font-weight: 600;
      color: var(--xf-textColor, #e4e4e4);
      margin-right: 4px;
    }
    
    .looksmax-custom-search {
      display: flex;
      gap: 8px;
      margin-bottom: 10px;
    }
    
    .looksmax-search-input {
      flex: 1;
      padding: 6px 12px;
      background: var(--xf-paletteColor3, #3a3a3a);
      border: 1px solid var(--xf-borderColor, #444);
      border-radius: 3px;
      color: var(--xf-textColor, #e4e4e4);
      font-size: 13px;
    }
    
    .looksmax-filter-status {
      color: var(--xf-textColorMuted, #999);
      font-size: 12px;
      margin-top: 8px;
    }
  `;
  document.head.appendChild(style);
}

function attachFilterListeners() {
  const filterBtns = document.querySelectorAll('.looksmax-filter-btn');
  const timeBtns = document.querySelectorAll('.looksmax-time-btn');
  const customSearch = document.querySelector('.looksmax-custom-search');
  const searchInput = document.querySelector('.looksmax-search-input');
  const applyBtn = document.querySelector('.looksmax-search-apply');
  const statusDiv = document.querySelector('.looksmax-filter-status');

  const last = readLastFilterState();
  let currentFilter = last.filterType;
  let currentTimeFilter = last.timeFilter;
  let currentKeyword = last.keyword;

  function setActiveButtons() {
    filterBtns.forEach(b => b.classList.toggle('active', b.dataset.filter === currentFilter));
    timeBtns.forEach(b => b.classList.toggle('active', b.dataset.time === currentTimeFilter));
    if (currentFilter === 'custom') { 
      customSearch.style.display = 'flex'; 
      searchInput.value = currentKeyword; 
    } else { 
      customSearch.style.display = 'none'; 
      searchInput.value = ''; 
    }
  }

  filterBtns.forEach(btn => btn.addEventListener('click', function() {
    currentFilter = this.dataset.filter;
    setActiveButtons();
    saveLastFilterState({ filterType: currentFilter, timeFilter: currentTimeFilter, keyword: currentKeyword });
    if (currentFilter !== 'custom') currentKeyword = '';
    applyFiltersIndexed(currentFilter, currentTimeFilter, currentKeyword.toLowerCase(), statusDiv);
  }));

  timeBtns.forEach(btn => btn.addEventListener('click', function() {
    currentTimeFilter = this.dataset.time;
    setActiveButtons();
    saveLastFilterState({ filterType: currentFilter, timeFilter: currentTimeFilter, keyword: currentKeyword });
    applyFiltersIndexed(currentFilter, currentTimeFilter, currentKeyword.toLowerCase(), statusDiv);
  }));

  function runCustom() {
    const kw = (searchInput.value || '').trim();
    if (!kw) return;
    currentKeyword = kw;
    saveLastFilterState({ filterType: currentFilter, timeFilter: currentTimeFilter, keyword: currentKeyword });
    applyFiltersIndexed(currentFilter, currentTimeFilter, currentKeyword.toLowerCase(), statusDiv);
  }
  
  applyBtn.addEventListener('click', runCustom);
  searchInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') runCustom();
  });

  setActiveButtons();
}

function restoreFilterStateAndApply() {
  const statusDiv = document.querySelector('.looksmax-filter-status');
  const last = readLastFilterState();
  
  document.querySelectorAll('.looksmax-filter-btn').forEach(b => 
    b.classList.toggle('active', b.dataset.filter === last.filterType)
  );
  document.querySelectorAll('.looksmax-time-btn').forEach(b => 
    b.classList.toggle('active', b.dataset.time === last.timeFilter)
  );
  
  if (last.filterType === 'custom') {
    const cs = document.querySelector('.looksmax-custom-search');
    const si = document.querySelector('.looksmax-search-input');
    if (cs) cs.style.display = 'flex';
    if (si) si.value = last.keyword;
  }
  
  applyFiltersIndexed(last.filterType, last.timeFilter, (last.keyword || '').toLowerCase(), statusDiv);
}

// ===== Observe Report List =====
function observeReportList() {
  if (!REPORT_LIST_ROOT) return;
  if (listObserver) { listObserver.disconnect(); listObserver = null; }
  
  listObserver = new MutationObserver((muts) => {
    let touched = false;
    for (const m of muts) {
      if (m.type === 'childList' && (m.addedNodes.length || m.removedNodes.length)) { 
        touched = true; 
        break; 
      }
    }
    if (touched) {
      buildIndex();
      const statusDiv = document.querySelector('.looksmax-filter-status');
      const filterBtn = document.querySelector('.looksmax-filter-btn.active');
      const timeBtn = document.querySelector('.looksmax-time-btn.active');
      const searchInput = document.querySelector('.looksmax-search-input');
      const f = filterBtn?.dataset.filter || 'all';
      const t = timeBtn?.dataset.time || 'all';
      const kw = (f === 'custom') ? (searchInput?.value.trim().toLowerCase() || '') : '';
      applyFiltersIndexed(f, t, kw, statusDiv);
    }
  });
  
  listObserver.observe(REPORT_LIST_ROOT, { childList: true, subtree: true });
}

// ===== Initialize =====
async function init() {
  await loadTags();
  await createFilterUI();
  console.log('[Looksmax] Filter UI initialized. Reports found:', INDEX.length);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

// Handle soft navigation
(function hookHistory() {
  const push = history.pushState;
  const replace = history.replaceState;
  
  function onNav() {
    setTimeout(async () => {
      if (!document.querySelector('.looksmax-filter-container')) {
        await createFilterUI();
      }
    }, 150);
  }
  
  history.pushState = function(...args) { 
    const r = push.apply(this, args); 
    onNav(); 
    return r; 
  };
  history.replaceState = function(...args) { 
    const r = replace.apply(this, args); 
    onNav(); 
    return r; 
  };
  window.addEventListener('popstate', onNav, true);
})();