// Looksmax Moderator Extension — client-side script

let userTags = {};
let INJECTING_UI = false;
let REPORT_LIST_ROOT = null;     // where report rows live
let INDEX = [];                  // [{el, type:'post'|'multi'|'other', timeMs:number}]
let listObserver = null;

// pagination state for loader
let nextPageUrl = null;
let loading = false;

// ===== storage =====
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

// ===== helpers =====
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

function getUsernameFromElement(element) {
  const usernameLink =
    element.closest?.('.structItem')?.querySelector('.username') ||
    element.querySelector?.('.username') ||
    document.querySelector('.memberHeader-main .username');
  if (usernameLink) return usernameLink.textContent.trim();
  const profileName = document.querySelector('.memberHeader-main h1 .username');
  if (profileName) return profileName.textContent.trim();
  return null;
}

// ===== find the visible report list root under our toolbar =====
function findReportListRoot(filterDiv) {
  // climb to a block, then scan next few siblings for .block-body with .structItem
  let node = filterDiv.parentElement;
  while (node && !node.classList?.contains('block')) node = node.parentElement || node;
  let cur = node ? node.nextElementSibling : null;
  for (let i = 0; i < 6 && cur; i += 1, cur = cur.nextElementSibling) {
    const cand = cur.querySelector?.('.block-body') || cur;
    if (cand && cand.querySelector('.structItem')) return cand;
  }
  const body = document.querySelector('.p-body .block-body');
  if (body?.querySelector('.structItem')) return body;
  return null;
}

// ===== classify & cache rows =====
function classifyRow(el) {
  // Get ALL text content from the entire row
  const text = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
  
  // Strict matching rules
  if (text.includes('post in thread')) return 'post';
  if (text.includes('multiple accounts')) return 'multi';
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
    return { el, type, timeMs: tms };
  });
}



  // loader visibility
  const loadWrap = document.querySelector('.looksmax-loadmore-wrap');
  if (loadWrap) {
    const btn = loadWrap.querySelector('button');
    const hint = loadWrap.querySelector('.looksmax-loadmore-hint');
    const activeContentFilter = filterType !== 'all'; // only useful when filtering
    loadWrap.style.display = activeContentFilter ? '' : 'none';
    btn.disabled = !nextPageUrl || loading;
    hint.textContent = nextPageUrl ? '' : 'No more pages.';
  }
// ===== filtering (fast: use index) =====
function applyFiltersIndexed(filterType, timeFilter, keyword, statusDiv) {
  console.log('Filtering:', filterType, 'Index size:', INDEX.length);
  const now = Date.now();
  let shown = 0;
  const total = INDEX.length;

  for (const row of INDEX) {
    // content
    let contentOk = false;
    switch (filterType) {
      case 'all':      
        contentOk = true; 
        break;
      case 'post':     
        console.log('Row type:', row.type, 'Element:', row.el);
        contentOk = (row.type === 'post'); 
        break;
      case 'multiple': 
        contentOk = (row.type === 'multi'); 
        break;
      case 'custom': {
        const kw = keyword.toLowerCase();
        contentOk = row.text.includes(kw);
        break;
      }
    }

    // time match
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
    
    // NUCLEAR APPROACH - Remove from DOM completely
    if (show) {
      if (!row.el.parentElement) {
        const container = document.querySelector('.structItemContainer');
        container?.appendChild(row.el);
      }
      row.el.classList.remove('looksmax-hidden');
      shown++;
    } else {
      row.el.classList.add('looksmax-hidden');
      row.el.remove();
    }
  } // <-- THIS CLOSING BRACE WAS MISSING!

  // Update status
  if (statusDiv) {
    statusDiv.textContent =
      (filterType === 'all' && timeFilter === 'all') ? '' : `Showing ${shown} of ${total} reports`;
  }
  console.log('Should show:', shown, 'out of', total);
}

// ===== UI injection =====
async function createFilterUI() {
  if (document.querySelector('.looksmax-filter-container')) return;
  if (INJECTING_UI) return;
  INJECTING_UI = true;

  const container = await waitForElement([
    '.block-outer-opposite',
    '.p-body-header',
    '.p-body .p-title',
    '.p-body .block-outer'
  ], 8000);

  if (!container || document.querySelector('.looksmax-filter-container')) { INJECTING_UI = false; return; }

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
    <div class="looksmax-loadmore-wrap" style="display:none; margin-top:6px;">
      <button class="looksmax-search-apply looksmax-loadmore-btn">Load filtered results</button>
      <span class="looksmax-loadmore-hint" style="margin-left:8px; font-size:11px; color:#777;"></span>
    </div>
  `;

  if (container.classList.contains('block-outer-opposite')) container.prepend(filterDiv);
  else container.appendChild(filterDiv);

  REPORT_LIST_ROOT = findReportListRoot(filterDiv);
  nextPageUrl = findNextPageUrl(document);

  // index rows & observe only the list root
  buildIndex();
  observeReportList();

  attachFilterListeners();
  restoreFilterStateAndApply();

  // loader click
  const loadBtn = document.querySelector('.looksmax-loadmore-btn');
  loadBtn?.addEventListener('click', onLoadMoreClick);

  INJECTING_UI = false;
}

function attachFilterListeners() {
  const filterBtns = document.querySelectorAll('.looksmax-filter-btn');
  const timeBtns = document.querySelectorAll('.looksmax-time-btn');
  const customSearch = document.querySelector('.looksmax-custom-search');
  const searchInput = document.querySelector('.looksmax-search-input');
  const applyBtn = document.querySelector('.looksmax-search-apply');
  const statusDiv = document.querySelector('.looksmax-filter-status');

  const last = Object.assign({ filterType:'all', timeFilter:'all', keyword:'' }, readLastFilterState());
  let currentFilter = last.filterType;
  let currentTimeFilter = last.timeFilter;
  let currentKeyword = last.keyword;

  function setActiveButtons() {
    filterBtns.forEach(b => b.classList.toggle('active', b.dataset.filter === currentFilter));
    timeBtns.forEach(b => b.classList.toggle('active', b.dataset.time === currentTimeFilter));
    if (currentFilter === 'custom') { customSearch.style.display = 'flex'; searchInput.value = currentKeyword; }
    else { customSearch.style.display = 'none'; searchInput.value = ''; }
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
  // only bind to the custom Apply button (avoid binding to Load button which shares class)
  applyBtn?.addEventListener && applyBtn.addEventListener('click', runCustom);

  setActiveButtons();
}

function restoreFilterStateAndApply() {
  const statusDiv = document.querySelector('.looksmax-filter-status');
  const last = Object.assign({ filterType:'all', timeFilter:'all', keyword:'' }, readLastFilterState());
  document.querySelectorAll('.looksmax-filter-btn').forEach(b => b.classList.toggle('active', b.dataset.filter === last.filterType));
  document.querySelectorAll('.looksmax-time-btn').forEach(b => b.classList.toggle('active', b.dataset.time === last.timeFilter));
  if (last.filterType === 'custom') {
    const cs = document.querySelector('.looksmax-custom-search');
    const si = document.querySelector('.looksmax-search-input');
    if (cs) cs.style.display = 'flex';
    if (si) si.value = last.keyword;
  }
  applyFiltersIndexed(last.filterType, last.timeFilter, (last.keyword || '').toLowerCase(), statusDiv);
}

// ===== tags (scoped to list root) =====
function addTagsToProfiles() {
  const profileHeader = document.querySelector('.memberHeader-main');
  if (profileHeader) {
    const username = getUsernameFromElement(profileHeader);
    if (username) addTagIndicator(profileHeader, username, 'profile');
  }
}
function addTagsToReports() {
  if (!REPORT_LIST_ROOT) return;
  REPORT_LIST_ROOT.querySelectorAll('.structItem').forEach(item => {
    const usernameLink = item.querySelector('.username');
    if (usernameLink && !usernameLink.querySelector('.looksmax-tag-indicator')) {
      const username = usernameLink.textContent.trim();
      addTagIndicator(usernameLink, username, 'report');
    }
  });
}
function addTagIndicator(container, username, type) {
  const tag = userTags[username];
  const indicator = document.createElement('span');
  indicator.className = 'looksmax-tag-indicator';
  if (tag) {
    const circle = document.createElement('span');
    circle.className = `looksmax-tag-circle looksmax-tag-${tag.color}`;
    circle.title = `${getTagLabel(tag.color)}: ${tag.reason}`;
    indicator.appendChild(circle);
  }
  const button = document.createElement('button');
  button.className = 'looksmax-tag-button';
  button.textContent = tag ? '✎' : '+';
  button.title = tag ? 'Edit tag' : 'Add tag';
  button.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openTagModal(username); };
  indicator.appendChild(button);

  if (type === 'profile') {
    const nameEl = container.querySelector('h1, .username');
    if (nameEl?.parentElement) nameEl.parentElement.insertBefore(indicator, nameEl.nextSibling);
  } else container.appendChild(indicator);
}
function getTagLabel(c) { return ({ red:'Ban watch', yellow:'Watchlist', blue:'Custom' }[c] || 'Tagged'); }

function openTagModal(username) {
  document.querySelector('.looksmax-tag-modal')?.remove();
  const tag = userTags[username];
  const modal = document.createElement('div');
  modal.className = 'looksmax-tag-modal';
  modal.innerHTML = `
    <div class="looksmax-tag-modal-content">
      <div class="looksmax-tag-modal-header">
        <h3>Tag User: ${username}</h3>
        <button class="looksmax-tag-modal-close">×</button>
      </div>
      <div class="looksmax-tag-modal-body">
        <div class="looksmax-tag-options">
          <label class="looksmax-tag-option">
            <input type="radio" name="tag-color" value="red" ${tag?.color === 'red' ? 'checked' : ''}>
            <span class="looksmax-tag-color-preview looksmax-tag-red"></span><span>Ban watch</span>
          </label>
          <label class="looksmax-tag-option">
            <input type="radio" name="tag-color" value="yellow" ${tag?.color === 'yellow' ? 'checked' : ''}>
            <span class="looksmax-tag-color-preview looksmax-tag-yellow"></span><span>Watchlist</span>
          </label>
          <label class="looksmax-tag-option">
            <input type="radio" name="tag-color" value="blue" ${tag?.color === 'blue' ? 'checked' : ''}>
            <span class="looksmax-tag-color-preview looksmax-tag-blue"></span><span>Custom</span>
          </label>
        </div>
        <div class="looksmax-tag-reason">
          <label>Reason:</label>
          <textarea placeholder="Enter reason for tag..." rows="3">${tag?.reason || ''}</textarea>
        </div>
      </div>
      <div class="looksmax-tag-modal-footer">
        ${tag ? '<button class="looksmax-tag-remove">Remove tag</button>' : ''}
        <button class="looksmax-tag-save">Save</button>
      </div>
    </div>`;
  document.body.appendChild(modal);

  modal.querySelector('.looksmax-tag-modal-close').onclick = () => modal.remove();
  modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
  modal.querySelector('.looksmax-tag-save').onclick = () => {
    const color = modal.querySelector('input[name="tag-color"]:checked')?.value;
    const reason = modal.querySelector('textarea').value.trim();
    if (color && reason) { userTags[username] = { color, reason }; saveTags(); modal.remove(); refreshTags(); }
    else alert('Please select a tag color and enter a reason.');
  };
  modal.querySelector('.looksmax-tag-remove')?.addEventListener('click', () => {
    delete userTags[username]; saveTags(); modal.remove(); refreshTags();
  });
}
function refreshTags() {
  if (!REPORT_LIST_ROOT) return;
  REPORT_LIST_ROOT.querySelectorAll('.looksmax-tag-indicator').forEach(el => el.remove());
  addTagsToReports();
}

// ===== observe just the list root (fast) =====
function observeReportList() {
  if (!REPORT_LIST_ROOT) return;
  if (listObserver) { listObserver.disconnect(); listObserver = null; }
  listObserver = new MutationObserver((muts) => {
    let touched = false;
    for (const m of muts) {
      if (m.type === 'childList' && (m.addedNodes.length || m.removedNodes.length)) { touched = true; break; }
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
  listObserver.observe(REPORT_LIST_ROOT, { childList: true, subtree: false });
}

// ===== pagination helpers =====
function findNextPageUrl(doc) {
  // Try link rel=next first
  const relNext = doc.querySelector('link[rel="next"]');
  if (relNext?.href) return relNext.href;

  // Try XenForo pageNav
  const nav = doc.querySelector('.pageNav');
  if (!nav) return null;
  const aRelNext = nav.querySelector('a[rel="next"]');
  if (aRelNext?.href) return aRelNext.href;

  // Try a "next" jump button
  const jumpNext = nav.querySelector('.pageNav-jump.pageNav-jump--next, a.pageNav-jump--next');
  if (jumpNext?.href) return jumpNext.href;

  // Fallback: last <a> with a higher page number
  const links = Array.from(nav.querySelectorAll('a[href]'));
  const current = getCurrentPageNumber(doc);
  const candidate = links.find(a => pageNumFromHref(a.href) > current);
  return candidate?.href || null;
}
function getCurrentPageNumber(doc) {
  const cur = doc.querySelector('.pageNav-page.pageNav-page--current');
  if (cur) { const n = parseInt(cur.textContent.trim(), 10); return isNaN(n) ? 1 : n; }
  const url = new URL(doc.URL);
  const p = parseInt(url.searchParams.get('page'), 10);
  return isNaN(p) ? 1 : p;
}
function pageNumFromHref(href) {
  try {
    const u = new URL(href, location.origin);
    const p = parseInt(u.searchParams.get('page'), 10);
    return isNaN(p) ? 0 : p;
  } catch { return 0; }
}

// ===== loader click =====
async function onLoadMoreClick() {
  if (loading || !nextPageUrl) return;
  loading = true;
  const btn = document.querySelector('.looksmax-loadmore-btn');
  const hint = document.querySelector('.looksmax-loadmore-hint');
  btn.disabled = true;
  const originalLabel = btn.textContent;
  btn.textContent = 'Loading…';

  try {
    const res = await fetch(nextPageUrl, { credentials: 'same-origin' });
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');

    // find rows in the fetched page
    const pageRoot =
      doc.querySelector('.p-body .block-body') ||
      doc.querySelector('.block-body') ||
      doc;

    const fetchedRows = Array.from(pageRoot.querySelectorAll('.structItem'));
    if (!fetchedRows.length) {
      nextPageUrl = null;
      hint.textContent = 'No more pages.';
      return;
    }

    // determine current filter to only append matching rows
    const filterBtn = document.querySelector('.looksmax-filter-btn.active');
    const timeBtn = document.querySelector('.looksmax-time-btn.active');
    const searchInput = document.querySelector('.looksmax-search-input');
    const filterType = filterBtn?.dataset.filter || 'all';
    const timeFilter = timeBtn?.dataset.time || 'all';
    const kw = (filterType === 'custom') ? (searchInput?.value.trim().toLowerCase() || '') : '';

    const now = Date.now();
    const fragment = document.createDocumentFragment();
    let appended = 0;

    for (const row of fetchedRows) {
      // match content
      const titleNode = row.querySelector('.structItem-title') ||
                        row.querySelector('.structItem-cell--main, .contentRow-main') || row;
      const text = (titleNode.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();

      let contentOk = false;
      switch (filterType) {
        case 'all': contentOk = true; break;
        case 'post': contentOk = text.includes('post in thread'); break;
        case 'multiple': contentOk = text.includes('has 1 multiple accounts'); break;
        case 'custom': contentOk = kw ? text.includes(kw) : true; break;
      }
      if (!contentOk) continue;

      // match time (same logic as on-page)
      let timeOk = false;
      if (timeFilter === 'all') timeOk = true;
      else {
        const timeEl = row.querySelector('.structItem-cell--latest time, time.u-dt, .u-dt') || row.querySelector('time');
        if (timeEl) {
          const ts = parseRelativeTime((timeEl.textContent || '').trim());
          if (ts) {
            const ageH = (now - ts) / 36e5;
            const ageD = ageH / 24;
            timeOk =
              (timeFilter === '1h'  && ageH <= 1) ||
              (timeFilter === '24h' && ageH <= 24) ||
              (timeFilter === '3d'  && ageD <= 3) ||
              (timeFilter === '7d'  && ageD <= 7);
          } else timeOk = true;
        } else timeOk = true;
      }
      if (!timeOk) continue;

      // adopt and append row
      const adopted = document.importNode(row, true);
      fragment.appendChild(adopted);
      appended++;
    }

    if (appended > 0) {
      // append after the last existing row
      const anchor = REPORT_LIST_ROOT.querySelector('.structItem:last-of-type');
      if (anchor && anchor.parentElement) {
        anchor.parentElement.appendChild(fragment);
      } else {
        REPORT_LIST_ROOT.appendChild(fragment);
      }
    }

    // refresh tags + re-index (so further filtering is instant)
    addTagsToReports();
    buildIndex();
    const statusDiv = document.querySelector('.looksmax-filter-status');
    applyFiltersIndexed(filterType, timeFilter, kw, statusDiv);

    // compute next page URL from fetched doc
    nextPageUrl = findNextPageUrl(doc);
    const btnRef = document.querySelector('.looksmax-loadmore-btn');
    const hintRef = document.querySelector('.looksmax-loadmore-hint');
    if (!nextPageUrl) {
      if (hintRef) hintRef.textContent = 'No more pages.';
      if (btnRef) btnRef.disabled = true;
    } else {
      if (hintRef) hintRef.textContent = '';
      if (btnRef) btnRef.disabled = false;
    }
  } catch (e) {
    const hint = document.querySelector('.looksmax-loadmore-hint');
    if (hint) hint.textContent = 'Fetch failed. Try again.';
    console.error('[Looksmax Mod] load more error:', e);
  } finally {
    const btn2 = document.querySelector('.looksmax-loadmore-btn');
    if (btn2) btn2.textContent = originalLabel || 'Load filtered results';
    loading = false;
  }
}

// ===== init + hooks =====
async function init() {
  await loadTags();
  addTagsToProfiles();
  await createFilterUI(); // sets REPORT_LIST_ROOT, indexes rows, observers
  addTagsToReports();

  // initial next page discovery (in case pagination appears later)
  nextPageUrl = findNextPageUrl(document);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

// soft navigation hooks (no polling)
(function hookHistory() {
  const push = history.pushState;
  const replace = history.replaceState;
  function onNav() {
    setTimeout(async () => {
      if (!document.querySelector('.looksmax-filter-container')) await createFilterUI();
      REPORT_LIST_ROOT && buildIndex();
      addTagsToReports();
      nextPageUrl = findNextPageUrl(document);
      // refresh loader state
      const filterBtn = document.querySelector('.looksmax-filter-btn.active');
      const timeBtn = document.querySelector('.looksmax-time-btn.active');
      const searchInput = document.querySelector('.looksmax-search-input');
      const statusDiv = document.querySelector('.looksmax-filter-status');
      const f = filterBtn?.dataset.filter || 'all';
      const t = timeBtn?.dataset.time || 'all';
      const kw = (f === 'custom') ? (searchInput?.value.trim().toLowerCase() || '') : '';
      applyFiltersIndexed(f, t, kw, statusDiv);
    }, 150);
  }
  history.pushState = function(...args) { const r = push.apply(this, args); onNav(); return r; };
  history.replaceState = function(...args) { const r = replace.apply(this, args); onNav(); return r; };
  window.addEventListener('popstate', onNav, true);
})();
