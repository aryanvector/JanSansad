console.log('app.js loaded');
const API_BASE = '/api';
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function safeMarkdown(text) {
    const parsed = new DOMParser().parseFromString(marked.parse(String(text || '')), 'text/html');
    const allowed = new Set(['P','BR','HR','H1','H2','H3','H4','H5','H6','UL','OL','LI','STRONG','EM','DEL','CODE','PRE','BLOCKQUOTE','TABLE','THEAD','TBODY','TR','TH','TD','A']);
    for (const el of Array.from(parsed.body.querySelectorAll('*'))) {
        if (!allowed.has(el.tagName)) { el.replaceWith(parsed.createTextNode(el.textContent || '')); continue; }
        const href = el.getAttribute('href');
        for (const attr of Array.from(el.attributes)) el.removeAttribute(attr.name);
        if (el.tagName === 'A' && href) {
            try { const url = new URL(href, location.origin); if (['https:','http:'].includes(url.protocol)) { el.setAttribute('href', url.href); el.setAttribute('target','_blank'); el.setAttribute('rel','noopener noreferrer'); } } catch {}
        }
    }
    return parsed.body.innerHTML;
}
// LOK_NO kept for any remaining per-lok references; MP list now loads from combined endpoint
const LOK_NO = 18;

// Feature flag: clean card text display
// When true: show only first C chunks per card, strip repeated headers (header shown once at top)
// When false: show all chunks as-is with '---' separators (original behaviour)
const CLEAN_CARD_TEXT = true;

const elements = {
    form: document.getElementById('search-form'),
    queryInput: document.getElementById('query-input'),
    submitBtn: document.getElementById('submit-btn'),
    aiMode: document.getElementById('ai-mode'),
    topkInput: document.getElementById('topk-input'),
    topnInput: document.getElementById('topn-input'),
    cpqInput: document.getElementById('cpq-input'),
    results: document.getElementById('results'),
    answerSection: document.getElementById('answer-section'),
    answerContent: document.getElementById('answer-content'),
    evidenceTitle: document.getElementById('evidence-title'),
    evidenceCount: document.getElementById('evidence-count'),
    evidenceCards: document.getElementById('evidence-cards'),
    error: document.getElementById('error'),
    errorMessage: document.getElementById('error-message'),
    modal: document.getElementById('modal'),
    modalClose: document.getElementById('modal-close'),
    modalTitle: document.getElementById('modal-title'),
    modalChips: document.getElementById('modal-chips'),
    modalBody: document.getElementById('modal-body'),
    modalFooter: document.getElementById('modal-footer'),
    mpDropdown: document.getElementById('mp-dropdown'),
    activeFilters: document.getElementById('active-filters'),
    topqInput: document.getElementById('topq-input'),
    resultsLayout: document.getElementById('results-layout'),
    statsPanel: document.getElementById('stats-panel'),
    statsContent: document.getElementById('stats-content'),
    settingsBtn: document.getElementById('settings-btn'),
    settingsModal: document.getElementById('settings-modal'),
    settingsClose: document.getElementById('settings-close'),
};

let currentEvidence = [];

// Cache for lazy-fetched absolute leading chunk text: key = "lok-sess-qno-cN"
const _questionTextCache = new Map();

// --- Autocomplete state (MP + Ministry) ---

let mpList = [];          // full list of MP names from API
let ministryList = [];    // full list of ministry names from API
let dropdownIndex = -1;   // keyboard navigation index in dropdown
let mpFilter = null;      // currently selected MP name for Qdrant filtering
let ministryFilter = null; // currently selected ministry name for Qdrant filtering

async function loadMpList() {
    try {
        const res = await fetch(`${API_BASE}/members`);
        if (res.ok) {
            mpList = await res.json();
            console.log(`Loaded ${mpList.length} MP names for autocomplete`);
        } else {
            console.warn('Failed to load MP list:', res.status);
        }
    } catch (err) {
        console.warn('Failed to load MP list:', err);
    }
}

async function loadMinistryList() {
    try {
        const res = await fetch(`${API_BASE}/ministries`);
        if (res.ok) {
            ministryList = await res.json();
            console.log(`Loaded ${ministryList.length} ministry names for autocomplete`);
        } else {
            console.warn('Failed to load ministry list:', res.status);
        }
    } catch (err) {
        console.warn('Failed to load ministry list:', err);
    }
}

function getMpTrigger() {
    const val = elements.queryInput.value;
    const cursorPos = elements.queryInput.selectionStart;
    const textBeforeCursor = val.slice(0, cursorPos);

    const match = textBeforeCursor.match(/(?:^|\s)mp:(\S*)$/i);
    if (!match) return null;

    return {
        search: match[1].toLowerCase(),
        tokenStart: match.index + (match[0].startsWith(' ') ? 1 : 0),
        tokenEnd: cursorPos,
    };
}

function getMinTrigger() {
    const val = elements.queryInput.value;
    const cursorPos = elements.queryInput.selectionStart;
    const textBeforeCursor = val.slice(0, cursorPos);

    const match = textBeforeCursor.match(/(?:^|\s)min:(\S*)$/i);
    if (!match) return null;

    return {
        search: match[1].toLowerCase(),
        tokenStart: match.index + (match[0].startsWith(' ') ? 1 : 0),
        tokenEnd: cursorPos,
    };
}

function fuzzyMatch(name, search) {
    return name.toLowerCase().includes(search);
}

function highlightMatch(name, search) {
    if (!search) return name;
    const idx = name.toLowerCase().indexOf(search);
    if (idx === -1) return name;
    return name.slice(0, idx) +
        `<span class="mp-match">${name.slice(idx, idx + search.length)}</span>` +
        name.slice(idx + search.length);
}

function showDropdown(trigger, list, selectFn, emptyLabel) {
    if (!trigger || list.length === 0) {
        hideDropdown();
        return;
    }

    const matches = list
        .filter(name => fuzzyMatch(name, trigger.search))
        .slice(0, 8);

    if (matches.length === 0) {
        elements.mpDropdown.innerHTML = `<div class="mp-dropdown-item" style="color: var(--color-text-muted)">${emptyLabel}</div>`;
        elements.mpDropdown.classList.add('visible');
        dropdownIndex = -1;
        return;
    }

    elements.mpDropdown.innerHTML = matches.map((name, i) =>
        `<div class="mp-dropdown-item${i === dropdownIndex ? ' active' : ''}" data-index="${i}" data-name="${name}">${highlightMatch(name, trigger.search)}</div>`
    ).join('') + '<div class="mp-dropdown-hint">Tab or Enter to select</div>';

    elements.mpDropdown.classList.add('visible');

    // Click handler on items
    elements.mpDropdown.querySelectorAll('.mp-dropdown-item[data-name]').forEach(el => {
        el.addEventListener('mousedown', (e) => {
            e.preventDefault(); // prevent blur
            selectFn(el.dataset.name, trigger);
        });
    });
}

function hideDropdown() {
    elements.mpDropdown.classList.remove('visible');
    elements.mpDropdown.innerHTML = '';
    dropdownIndex = -1;
}

function selectMp(name, trigger) {
    // Replace "mp:..." token with the full MP name inline
    const val = elements.queryInput.value;
    const before = val.slice(0, trigger.tokenStart);
    const after = val.slice(trigger.tokenEnd);
    elements.queryInput.value = before + name + after;

    // Place cursor right after the inserted name
    const cursorPos = before.length + name.length;
    elements.queryInput.setSelectionRange(cursorPos, cursorPos);

    // Set as active filter — mutual exclusion with ministry
    mpFilter = name;
    ministryFilter = null;
    renderActiveFilters();
    console.log('MP filter set:', name);

    hideDropdown();
    elements.queryInput.focus();
}

function selectMinistry(name, trigger) {
    const val = elements.queryInput.value;
    const before = val.slice(0, trigger.tokenStart);
    const after = val.slice(trigger.tokenEnd);
    elements.queryInput.value = before + name + after;

    const cursorPos = before.length + name.length;
    elements.queryInput.setSelectionRange(cursorPos, cursorPos);

    // Set as active filter — mutual exclusion with MP
    ministryFilter = name;
    mpFilter = null;
    renderActiveFilters();
    console.log('Ministry filter set:', name);

    hideDropdown();
    elements.queryInput.focus();
}

function renderActiveFilters() {
    if (!mpFilter && !ministryFilter) {
        elements.activeFilters.classList.remove('visible');
        elements.activeFilters.innerHTML = '';
        return;
    }

    const label = mpFilter ? `MP: ${mpFilter}` : `Ministry: ${ministryFilter}`;

    elements.activeFilters.classList.add('visible');
    elements.activeFilters.innerHTML = `
        <span class="filter-label">Filtering by:</span>
        <span class="filter-tag">
            ${label}
            <button type="button" class="filter-tag-remove" title="Remove filter">\u00d7</button>
        </span>
    `;

    elements.activeFilters.querySelector('.filter-tag-remove').addEventListener('click', () => {
        mpFilter = null;
        ministryFilter = null;
        renderActiveFilters();
        console.log('Filter cleared');
    });
}

function clearFilters() {
    mpFilter = null;
    ministryFilter = null;
    renderActiveFilters();
}

function getVisibleDropdownItems() {
    return elements.mpDropdown.querySelectorAll('.mp-dropdown-item[data-name]');
}

function handleDropdownKeyboard(e) {
    const isVisible = elements.mpDropdown.classList.contains('visible');
    if (!isVisible) return false;

    const items = getVisibleDropdownItems();
    if (items.length === 0) return false;

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        dropdownIndex = Math.min(dropdownIndex + 1, items.length - 1);
        updateDropdownActive(items);
        return true;
    }

    if (e.key === 'ArrowUp') {
        e.preventDefault();
        dropdownIndex = Math.max(dropdownIndex - 1, 0);
        updateDropdownActive(items);
        return true;
    }

    if (e.key === 'Tab' || e.key === 'Enter') {
        // Determine which trigger is active
        const mpTrigger = getMpTrigger();
        const minTrigger = getMinTrigger();
        const trigger = mpTrigger || minTrigger;
        const selectFn = mpTrigger ? selectMp : selectMinistry;
        if (!trigger) return false;

        e.preventDefault();

        if (dropdownIndex >= 0 && dropdownIndex < items.length) {
            selectFn(items[dropdownIndex].dataset.name, trigger);
        } else if (items.length > 0) {
            selectFn(items[0].dataset.name, trigger);
        }
        return true;
    }

    if (e.key === 'Escape') {
        hideDropdown();
        return true;
    }

    return false;
}

function updateDropdownActive(items) {
    items.forEach((el, i) => {
        el.classList.toggle('active', i === dropdownIndex);
    });
}

// --- Shared helpers ---

function setLoading(loading) {
    elements.submitBtn.disabled = loading;
    if (loading) {
        elements.submitBtn.classList.add('loading');
    } else {
        elements.submitBtn.classList.remove('loading');
    }
}

function showError(message) {
    elements.results.classList.remove('visible');
    elements.answerSection.classList.remove('visible');
    elements.answerContent.textContent = '';
    elements.evidenceCards.textContent = '';
    hideStatsPanel();
    elements.error.classList.add('visible');
    elements.errorMessage.textContent = message;
    elements.error.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function offerSearchOptions(payload) {
    const actions = document.getElementById('retry-options');
    const house = document.getElementById('house-select');
    const content = document.getElementById('content-select');
    function retry(label, change) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('click', () => {
            change();
            elements.queryInput.focus({preventScroll:true});
            elements.form.requestSubmit();
        });
        actions.append(button);
    }
    if (payload.house !== 'both' || payload.content_type !== 'all' || payload.mp_names || payload.ministry) {
        retry('Search both Houses · All records', () => {
            house.value = 'both';
            content.value = 'all';
            house.dispatchEvent(new Event('change'));
            content.dispatchEvent(new Event('change'));
        });
    }
    retry('Edit search', () => elements.queryInput.focus());
}

function hideError() {
    document.getElementById('retry-options').replaceChildren();
    elements.error.classList.remove('visible');
}

function formatCitations(text, evidenceGroups) {
    return text.replace(/\[Q(\d+)\]/g, (match, num) => {
        const idx = parseInt(num, 10);
        const group = evidenceGroups ? evidenceGroups.find(g => g.group_index === idx) : null;
        if (!group) {
            return `<sup class="citation" data-index="${num}">${match}</sup>`;
        }
        const tipParts = [];
        if (group.subject) tipParts.push(group.subject);
        const meta = [];
        meta.push(group.house === 'rajya_sabha' ? 'Rajya Sabha' : 'Lok Sabha');
        if (group.date) meta.push(group.date);
        if (group.lok_no) meta.push(`Lok ${group.lok_no}`);
        if (group.session_no) meta.push(`Session ${group.session_no}`);
        if (group.ques_no) meta.push(`Q${group.ques_no}`);
        if (group.type) meta.push(group.type);
        if (group.ministry) meta.push(group.ministry);
        if (meta.length) tipParts.push(meta.join(' · '));
        const tipText = tipParts.join('\n');
        const pdfUrl = group.pdf_url || group.document_url || group.source_url || '';
        return `<sup class="citation" data-index="${num}" data-tip="${escapeHtml(tipText)}" data-pdf="${escapeHtml(pdfUrl)}">${match}</sup>`;
    });
}

function formatAskedBy(askedBy) {
    if (!askedBy) return null;

    let names = [];
    if (typeof askedBy === 'string') {
        if (askedBy.startsWith('[')) {
            try {
                names = JSON.parse(askedBy.replace(/'/g, '"'));
            } catch {
                names = askedBy.split(',').map(s => s.trim());
            }
        } else {
            names = askedBy.split(',').map(s => s.trim());
        }
    } else if (Array.isArray(askedBy)) {
        names = askedBy;
    }

    names = names.filter(n => n && n.trim());
    if (names.length === 0) return null;

    if (names.length === 1) {
        return names[0];
    }
    return `${names[0]} + ${names.length - 1} more`;
}

function renderAnswer(answer, evidenceGroups, coverage = null, sourceScope = null, answerChecks = null) {
    elements.answerSection.classList.add('visible');
    let checksNote = document.getElementById('answer-checks-note');
    if (!checksNote) {
        checksNote = document.createElement('details');
        checksNote.id = 'answer-checks-note';
        checksNote.className = 'comparison-source-note';
        elements.answerContent.before(checksNote);
    }
    checksNote.replaceChildren();
    checksNote.hidden = !answerChecks;
    if (answerChecks) {
        const needsReview = answerChecks.status === 'review_needed';
        checksNote.open = needsReview;
        const summary = document.createElement('summary');
        summary.textContent = needsReview ? 'Answer needs review — some figures or claims could not be supported' : 'Limited automated checks completed — verify important claims against the sources';
        checksNote.appendChild(summary);
        const description = document.createElement('p');
        description.textContent = answerChecks.limitations;
        checksNote.appendChild(description);
        if (needsReview) {
            const list = document.createElement('ul');
            for (const issue of answerChecks.issues || []) {
                const item = document.createElement('li');
                item.textContent = `${issue.message} Claim: ${issue.claim}`;
                list.appendChild(item);
            }
            checksNote.appendChild(list);
        }
    }
    let requestNote = document.getElementById('requested-source-note');
    if (!requestNote) {
        requestNote = document.createElement('p');
        requestNote.id = 'requested-source-note';
        requestNote.className = 'comparison-source-note';
        elements.answerContent.before(requestNote);
    }
    requestNote.hidden = !sourceScope;
    if (sourceScope) {
        const dates = (sourceScope.requested_dates || []).map(d => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', {day:'numeric', month:'short', year:'numeric'}));
        const labels = [...dates, ...(sourceScope.anchors || []), ...(sourceScope.schemes || [])];
        const missing = [...(sourceScope.missing_dates || []), ...(sourceScope.missing_anchors || [])];
        requestNote.textContent = `Source constraints: ${labels.join(' · ')}. ${missing.length ? `Missing matches: ${missing.join(', ')}. ` : ''}Check the cited passages for each figure and its reporting period.`;
    }
    let scopeNote = document.getElementById('comparison-source-note');
    if (!scopeNote) {
        scopeNote = document.createElement('p');
        scopeNote.id = 'comparison-source-note';
        scopeNote.className = 'comparison-source-note';
        elements.answerContent.before(scopeNote);
    }
    scopeNote.hidden = !coverage;
    if (coverage) {
        const counts = Object.entries(coverage.records_in_context || {}).map(([year, count]) => `${year}: ${count} records`).join(' · ');
        const missing = coverage.missing_years?.length ? ` Missing evidence for: ${coverage.missing_years.join(', ')}.` : '';
        scopeNote.textContent = `Sources by parliamentary record year — ${counts}.${missing} Figures may refer to different reporting periods; check the dates in the answer.`;
    }
    const html = safeMarkdown(answer);
    elements.answerContent.innerHTML = formatCitations(html, evidenceGroups);

    const cited = new Set();
    const sources = document.createElement('details');
    sources.className = 'answer-sources';
    const summary = document.createElement('summary');
    sources.append(summary);
    elements.answerContent.querySelectorAll('.citation').forEach(el => {
        const group = evidenceGroups?.find(g => g.group_index === Number(el.dataset.index));
        if (!group) return;
        if (!cited.has(group.group_index)) {
            cited.add(group.group_index);
            const row = document.createElement('div');
            const passage = document.createElement('button');
            passage.type = 'button';
            passage.textContent = '[Q' + group.group_index + '] ' + (group.subject || 'Read passage');
            passage.onclick = () => scrollToEvidence(group.group_index);
            const meta = document.createElement('small');
            meta.textContent = [group.house === 'rajya_sabha' ? 'Rajya Sabha' : 'Lok Sabha', group.date, group.ministry].filter(Boolean).join(' · ');
            row.append(passage,meta);
            const url = group.pdf_url || group.document_url || group.source_url;
            if (url && /^https?:\/\//i.test(url)) {
                const link = document.createElement('a');
                link.href = url;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.textContent = group.pdf_url ? 'View official PDF' : 'View source';
                row.append(link);
            }
            sources.append(row);
        }
        el.addEventListener('click', () => {
            const index = parseInt(el.dataset.index, 10);
            scrollToEvidence(index);
        });

        el.tabIndex = 0;
        el.setAttribute('role','button');
        el.setAttribute('aria-label', 'Read supporting passage Q' + el.dataset.index);
        el.addEventListener('keydown', event => {
            if (event.target === el && ['Enter', ' '].includes(event.key)) {
                event.preventDefault();
                el.click();
            }
        });

        // Hover tooltip
        if (el.dataset.tip) {
            const tooltip = document.createElement('div');
            tooltip.className = 'citation-tooltip';
            const lines = el.dataset.tip.split('\n');
            let tipHTML = lines.map(l => `<div>${escapeHtml(l)}</div>`).join('');
            if (/^https?:\/\//i.test(el.dataset.pdf)) {
                tipHTML += `<a href="${escapeHtml(el.dataset.pdf)}" target="_blank" rel="noopener noreferrer" class="citation-tooltip-pdf" onclick="event.stopPropagation()">View source &rarr;</a>`;
            }
            tooltip.innerHTML = tipHTML;
            el.appendChild(tooltip);
        }
    });
    if (cited.size) {
        summary.textContent = 'Cited records (' + cited.size + ')';
        sources.open = cited.size <= 3;
        elements.answerContent.append(sources);
    }
}

// --- Synthesizing indicator ---

let _synthTimer = null;

const SYNTH_STAGES = [
    'Collecting questions',
    'Analysing sources',
    'Collating answers',
    'Drafting response',
];

function showSynthesizingIndicator() {
    elements.results.classList.add('visible');
    elements.answerSection.classList.add('visible');
    elements.answerContent.innerHTML =
        '<div class="synth-indicator"><span id="synth-stage-text"></span></div>';

    let stageIdx = 0;
    let dots = 1;
    const textEl = document.getElementById('synth-stage-text');

    const render = () => {
        textEl.textContent = SYNTH_STAGES[stageIdx] + '.'.repeat(dots);
    };
    render();

    // Advance stage every 2 seconds (stop at last stage)
    const stageTimer = setInterval(() => {
        if (stageIdx < SYNTH_STAGES.length - 1) stageIdx++;
        render();
    }, 2000);

    // Animate dots 1 → 2 → 3 → 1 every 500ms
    const dotTimer = setInterval(() => {
        dots = dots >= 3 ? 1 : dots + 1;
        render();
    }, 500);

    _synthTimer = { stageTimer, dotTimer };
}

function hideSynthesizingIndicator() {
    if (_synthTimer) {
        clearInterval(_synthTimer.stageTimer);
        clearInterval(_synthTimer.dotTimer);
        _synthTimer = null;
    }
    const el = document.querySelector('.synth-indicator');
    if (el) el.remove();
}

function showStatsPanel() {
    document.querySelector('.container').classList.add('has-stats');
    elements.resultsLayout.classList.add('has-stats');
    elements.statsPanel.classList.add('visible');
}

function hideStatsPanel() {
    document.querySelector('.container').classList.remove('has-stats');
    elements.resultsLayout.classList.remove('has-stats');
    elements.statsPanel.classList.remove('visible');
    elements.statsContent.innerHTML = '';
}

function renderStatsProgressive(stats, kind) {
    if (!stats) {
        hideStatsPanel();
        return;
    }

    const isMp = kind === 'mp';
    const headerName = isMp ? stats.mp_name : stats.ministry;
    const panelTitle = isMp ? 'MP Activity Summary' : 'Ministry Activity Summary';

    showStatsPanel();
    document.querySelector('.stats-panel-header h2').textContent = panelTitle;
    elements.statsContent.innerHTML = '';

    // Phase 1: Header (name + big number + lok/type chips)
    const lokHTML = Object.entries(stats.by_lok)
        .map(([k, v]) => `<span class="chip">Lok Sabha ${k}: ${v}</span>`)
        .join('');
    const typeHTML = Object.entries(stats.by_type)
        .map(([k, v]) => `<span class="chip secondary">${k}: ${v}</span>`)
        .join('');

    const headerEl = document.createElement('div');
    headerEl.className = 'stats-header stats-phase';
    headerEl.innerHTML = `
        <div class="stats-name">${headerName}</div>
        <div class="stats-total">
            <span class="stats-big-number">${stats.total_questions}</span>
            <span class="stats-label">total questions</span>
        </div>
        <div class="stats-breakdown">
            ${lokHTML}${typeHTML}
        </div>
    `;
    elements.statsContent.appendChild(headerEl);

    // Phase 2: Bar chart — top ministries (for MP) or top MPs (for ministry)
    const barItems = isMp ? stats.top_ministries : stats.top_mps;
    const barLabel = isMp ? 'Top Ministries' : 'Top MPs';
    const barNameKey = isMp ? 'ministry' : 'mp_name';

    const maxBarCount = barItems.length > 0 ? barItems[0].count : 1;
    const barHTML = barItems.slice(0, 10).map(item =>
        `<div class="stats-bar">
            <span class="stats-bar-label" title="${item[barNameKey]}">${item[barNameKey]}</span>
            <div class="stats-bar-track">
                <div class="stats-bar-fill" data-width="${(item.count / maxBarCount * 100).toFixed(0)}%"></div>
            </div>
            <span class="stats-bar-count">${item.count}</span>
        </div>`
    ).join('');

    const barEl = document.createElement('div');
    barEl.className = 'stats-ministries stats-phase';
    barEl.innerHTML = `<h4>${barLabel}</h4>${barHTML}`;
    elements.statsContent.appendChild(barEl);

    // Animate bar widths after DOM paint
    requestAnimationFrame(() => {
        barEl.querySelectorAll('.stats-bar-fill').forEach(bar => {
            bar.style.width = bar.dataset.width;
        });
    });

    // Phase 3: Recent questions
    if (stats.recent_questions.length > 0) {
        const recentHTML = stats.recent_questions.map(q =>
            `<li class="stats-question">
                <span class="stats-q-subject">${q.subject}</span>
                <span class="stats-q-meta">Lok ${q.lok_no}, Session ${q.session_no}, Q${q.ques_no} &middot; ${q.ministry} &middot; ${q.date || 'N/A'}</span>
            </li>`
        ).join('');

        const recentEl = document.createElement('div');
        recentEl.className = 'stats-recent stats-phase';
        recentEl.innerHTML = `<h4>Recent Questions</h4><ol>${recentHTML}</ol>`;
        elements.statsContent.appendChild(recentEl);
    }
}

function scrollToEvidence(index) {
    const card = document.querySelector(`.evidence-card[data-group-index="${index}"]`);
    if (card) {
        document.querySelectorAll('.evidence-card').forEach(c => c.classList.remove('highlighted'));
        card.classList.add('highlighted');
        const toggle = card.querySelector('.card-expand-toggle');
        const passage = card.querySelector('.card-text');
        if (!passage.classList.contains('visible')) toggle.click();
        toggle.focus({preventScroll:true});
        card.scrollIntoView({ behavior: 'instant', block: 'start' });
        setTimeout(() => card.classList.remove('highlighted'), 2000);
    }
}

// --- Client-side grouping for search mode (flat results) ---

function groupByQuestionFlat(evidence) {
    const groups = new Map();

    for (const item of evidence) {
        const key = item.question_id || `${item.house || "lok_sabha"}-${item.lok_no}-${item.session_no}-${item.type || ""}-${item.ques_no}`;
        if (!groups.has(key)) {
            groups.set(key, {
                ...item,
                indices: [item.index],
                chunks: [item],
                best_score: item.score,
            });
        } else {
            const group = groups.get(key);
            group.indices.push(item.index);
            group.chunks.push(item);
            if (item.score > group.best_score) {
                group.best_score = item.score;
                group.subject = item.subject || group.subject;
                group.text_preview = item.text_preview || group.text_preview;
            }
        }
    }

    return Array.from(groups.values()).sort((a, b) => b.best_score - a.best_score);
}

// --- Shared card helpers ---

function buildChips(group) {
    const chips = [];
    if (group.content_type === "debate") {
        chips.push({label:"Debate",type:"primary"});
        chips.push({label:group.transcript_status === "indexed_text" ? "Speech text match" : "Catalogue match",type:"default"});
        if(group.debate_category)chips.push({label:group.debate_category,type:"default"});
        if(group.original_pages)chips.push({label:`Original pages ${group.original_pages}`,type:"default"});
    }
    if (group.house === "rajya_sabha") {
        chips.push({label:"Rajya Sabha",type:"default"});
        if (group.question_id) chips.push({label:`Dataset record ${group.question_id.split('_').pop()}`,type:'default'});
    }
    if (group.date) chips.push({label:group.date,type:"default"});

    if (group.house === 'lok_sabha' && !group.lok_no) chips.push({label:'Lok Sabha',type:'default'});
    if (group.lok_no) {
        chips.push({ label: `Lok Sabha ${group.lok_no}`, type: 'default' });
    }

    if (group.session_no) {
        chips.push({ label: `Session ${group.session_no}`, type: 'default' });
    }

    if (group.ques_no) {
        chips.push({ label: `Q${group.ques_no}`, type: 'default' });
    }

    return chips;
}

function buildMetaText(group) {
    const parts = [];

    if (group.ministry) {
        parts.push(`Ministry: ${group.ministry}`);
    }

    const askedBy = formatAskedBy(group.asked_by);
    if (askedBy) {
        parts.push(`${group.content_type === "debate" ? "Participants" : "Asked by"}: ${askedBy}`);
    }

    return parts;
}

function buildSecondaryChips(group) {
    const chips = [];

    chips.push({ label: group.retrieval_method === 'title_only' ? 'Question title only' : group.retrieval_method === 'keyword' ? 'Keyword match' : group.retrieval_method === 'date_anchor_passages' ? 'Scoped source' : group.retrieval_method === 'rank_fusion' ? 'Ranked result' : `${(group.best_score * 100).toFixed(0)}% match`, type: 'secondary' });

    if (group.chunks.length > 1) {
        chips.push({ label: `${group.chunks.length} parts`, type: 'secondary' });
    }

    // Show how many trailing chunks were trimmed
    const total = group.total_chunks_available || group.chunks.length;
    const trimmed = total - group.chunks.length;
    if (trimmed > 0) {
        chips.push({ label: `+${trimmed} more in PDF`, type: 'secondary' });
    }

    return chips;
}

function renderChipsHTML(chips) {
    return chips.map(c => {
        const cls = c.type === 'primary' ? 'chip primary' : c.type === 'secondary' ? 'chip secondary' : 'chip';
        return `<span class="${cls}">${escapeHtml(c.label)}</span>`;
    }).join('');
}

function getCleanCardText(chunks, maxC) {
    // Sort by chunk_index, take first maxC chunks
    const sorted = chunks
        .slice()
        .sort((a, b) => (a.chunk_index || 0) - (b.chunk_index || 0))
        .slice(0, maxC);

    if (sorted.length === 0) return '';

    // First chunk: keep header + body intact
    // Subsequent chunks: strip the header (everything up to and including the first blank line)
    const parts = sorted.map((chunk, i) => {
        if (i === 0) return chunk.text;
        const sep = chunk.text.indexOf('\n\n');
        return sep !== -1 ? chunk.text.slice(sep + 2) : chunk.text;
    });

    return parts.join('\n\n');
}

function getCombinedText(chunks) {
    if (CLEAN_CARD_TEXT) {
        const maxC = parseInt(elements.cpqInput?.value, 10) || 1;
        return getCleanCardText(chunks, maxC);
    }
    // Original behaviour: all chunks with repeated headers and '---' separators
    return chunks
        .slice()
        .sort((a, b) => (a.chunk_index || 0) - (b.chunk_index || 0))
        .map(c => c.text)
        .join('\n\n---\n\n');
}

// Fetch the absolute leading C chunks for a question from the backend.
// Uses a module-level cache so repeated opens/expands don't re-fetch.
async function fetchQuestionText(group, c) {
    // AI citations show the exact passages supplied to the generator.
    if (typeof group.group_index === 'number') {
        return getCombinedText(group.chunks || []);
    }
    if (group.content_type === 'debate' && group.transcript_status === 'indexed_text') {
        return (group.chunks || []).map(chunk => chunk.text || '').join('\n\n');
    }
    const key = group.question_id
        ? `${group.question_id}-c${c}`
        : `${group.lok_no}-${group.session_no}-${group.type || ''}-${group.ques_no}-c${c}`;
    if (_questionTextCache.has(key)) {
        return _questionTextCache.get(key);
    }
    try {
        const payload = { c };
        if (group.question_id) {
            payload.question_id = group.question_id;
        } else {
            payload.lok_no = group.lok_no;
            payload.session_no = group.session_no;
            payload.ques_no = group.ques_no;
            if (group.type) payload.type = group.type;
        }

        const res = await fetch(`${API_BASE}/question-text`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        if (!res.ok) return null;
        const data = await res.json();
        _questionTextCache.set(key, data.text);
        return data.text;
    } catch {
        return null;
    }
}

// --- Render evidence cards ---

function renderEvidenceCards(data, isGrouped) {
    currentEvidence = data;
    elements.evidenceCards.innerHTML = '';

    if (isGrouped) {
        renderEvidenceCardsGrouped(data);
    } else {
        renderEvidenceCardsFlat(data);
    }
}

function renderEvidenceCardsGrouped(evidenceGroups) {
    const totalChunks = evidenceGroups.reduce((sum, g) => sum + g.chunks.length, 0);
    elements.evidenceCount.textContent = `(${evidenceGroups.length} records from ${totalChunks} chunks)`;

    evidenceGroups.forEach((group) => {
        const card = document.createElement('div');
        card.className = 'evidence-card';
        if (group.content_type === 'debate') card.classList.add('debate-card');
        card.dataset.groupIndex = group.group_index;

        const chips = buildChips(group);
        const metaText = buildMetaText(group);
        const secondaryChips = buildSecondaryChips(group);

        // In CLEAN_CARD_TEXT mode, card-text is lazy-loaded on first expand.
        // In original mode, pre-render now so expand is instant.
        const preRendered = CLEAN_CARD_TEXT ? '' : safeMarkdown(getCombinedText(group.chunks));

        card.innerHTML = `
            <div class="card-main">
                <div class="card-header">
                    <div class="card-title">${escapeHtml(group.subject || 'Parliamentary record')}</div>
                    <div class="card-chips">${renderChipsHTML(chips)}</div>
                </div>
                <div class="card-meta">${metaText.map(t => `<span>${escapeHtml(t)}</span>`).join('')}</div>
                <div class="card-footer">
                    <div class="card-secondary">${renderChipsHTML(secondaryChips)}</div>
                    ${(group.pdf_url || group.document_url || group.source_url) ? `<a href="${escapeHtml(group.pdf_url || group.document_url || group.source_url)}" target="_blank" rel="noopener noreferrer" class="card-link" onclick="event.stopPropagation()">${group.pdf_url ? "View official PDF" : group.document_url ? "View document" : group.content_type === "debate" ? "Official record" : "Dataset source"}</a>` : ""}
                </div>
            </div>
            <div class="card-expand">
                <button class="card-expand-toggle" data-card="${group.group_index}">
                    <span>Show source text</span>
                    <span class="arrow">&#9662;</span>
                </button>
                <div class="card-text" id="card-text-g${group.group_index}">${preRendered}</div>
            </div>
        `;

        card.querySelector('.card-main').addEventListener('click', () => openModal(group));

        const toggleBtn = card.querySelector('.card-expand-toggle');
        const textEl = card.querySelector('.card-text');

        toggleBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const isExpanded = textEl.classList.contains('visible');

            if (!isExpanded && CLEAN_CARD_TEXT && !textEl.dataset.loaded) {
                // First expand in clean mode: lazy-fetch absolute leading C chunks
                const maxC = parseInt(elements.cpqInput?.value, 10) || 1;
                textEl.innerHTML = '<div class="card-text-loading">Loading\u2026</div>';
                textEl.classList.add('visible');
                toggleBtn.classList.add('expanded');
                toggleBtn.querySelector('span:first-child').textContent = 'Hide source text';

                if (!textEl.dataset.loading) {
                    textEl.dataset.loading = '1';
                    const text = await fetchQuestionText(group, maxC);
                    textEl.innerHTML = text
                        ? safeMarkdown(text)
                        : '<em style="color:var(--color-text-muted)">No content found for this question.</em>';
                    textEl.dataset.loaded = '1';
                    delete textEl.dataset.loading;
                }
            } else {
                // Toggle: collapsing, or already loaded — just flip visibility
                textEl.classList.toggle('visible');
                toggleBtn.classList.toggle('expanded');
                toggleBtn.querySelector('span:first-child').textContent =
                    textEl.classList.contains('visible') ? 'Hide source text' : 'Show source text';
            }
        });

        elements.evidenceCards.appendChild(card);
        attachParliamentaryProfiles(card, group);
    });
}

function renderEvidenceCardsFlat(evidence) {
    const grouped = groupByQuestionFlat(evidence);
    elements.evidenceCount.textContent = `(${grouped.length} records from ${evidence.length} chunks)`;

    grouped.forEach((group, idx) => {
        const card = document.createElement('div');
        card.className = 'evidence-card';
        if (group.content_type === 'debate') card.classList.add('debate-card');
        card.dataset.indices = JSON.stringify(group.indices);

        const chips = buildChips(group);
        const metaText = buildMetaText(group);
        const secondaryChips = buildSecondaryChips(group);

        const preRendered = CLEAN_CARD_TEXT ? '' : safeMarkdown(getCombinedText(group.chunks));

        card.innerHTML = `
            <div class="card-main">
                <div class="card-header">
                    <div class="card-title">${escapeHtml(group.subject || 'Parliamentary record')}</div>
                    <div class="card-chips">${renderChipsHTML(chips)}</div>
                </div>
                <div class="card-meta">${metaText.map(t => `<span>${escapeHtml(t)}</span>`).join('')}</div>
                <div class="card-footer">
                    <div class="card-secondary">${renderChipsHTML(secondaryChips)}</div>
                    ${(group.pdf_url || group.document_url || group.source_url) ? `<a href="${escapeHtml(group.pdf_url || group.document_url || group.source_url)}" target="_blank" rel="noopener noreferrer" class="card-link" onclick="event.stopPropagation()">${group.pdf_url ? "View official PDF" : group.document_url ? "View document" : group.content_type === "debate" ? "Official record" : "Dataset source"}</a>` : ""}
                </div>
            </div>
            <div class="card-expand">
                <button class="card-expand-toggle" data-card="${idx}">
                    <span>Show source text</span>
                    <span class="arrow">&#9662;</span>
                </button>
                <div class="card-text" id="card-text-${idx}">${preRendered}</div>
            </div>
        `;

        card.querySelector('.card-main').addEventListener('click', () => openModal(group));

        const toggleBtn = card.querySelector('.card-expand-toggle');
        const textEl = card.querySelector('.card-text');

        toggleBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const isExpanded = textEl.classList.contains('visible');

            if (!isExpanded && CLEAN_CARD_TEXT && !textEl.dataset.loaded) {
                const maxC = parseInt(elements.cpqInput?.value, 10) || 1;
                textEl.innerHTML = '<div class="card-text-loading">Loading\u2026</div>';
                textEl.classList.add('visible');
                toggleBtn.classList.add('expanded');
                toggleBtn.querySelector('span:first-child').textContent = 'Hide source text';

                if (!textEl.dataset.loading) {
                    textEl.dataset.loading = '1';
                    const text = await fetchQuestionText(group, maxC);
                    textEl.innerHTML = text
                        ? safeMarkdown(text)
                        : '<em style="color:var(--color-text-muted)">No content found for this question.</em>';
                    textEl.dataset.loaded = '1';
                    delete textEl.dataset.loading;
                }
            } else {
                textEl.classList.toggle('visible');
                toggleBtn.classList.toggle('expanded');
                toggleBtn.querySelector('span:first-child').textContent =
                    textEl.classList.contains('visible') ? 'Hide source text' : 'Show source text';
            }
        });

        elements.evidenceCards.appendChild(card);
        attachParliamentaryProfiles(card, group);
    });
}

// --- Modal ---

async function openModal(group) {
    elements.modalTitle.textContent = group.subject || 'Parliamentary record';

    const chips = buildChips(group);
    const metaText = buildMetaText(group);
    const secondaryChips = buildSecondaryChips(group);

    let chipsHTML = renderChipsHTML(chips);
    if (metaText.length > 0) {
        chipsHTML += `<span class="chip-divider"></span>`;
        chipsHTML += metaText.map(t => `<span class="chip">${escapeHtml(t)}</span>`).join('');
    }
    chipsHTML += `<span class="chip-divider"></span>`;
    chipsHTML += renderChipsHTML(secondaryChips);

    elements.modalChips.innerHTML = chipsHTML;

    if (group.pdf_url || group.document_url || group.source_url) {
        elements.modalFooter.innerHTML = `<a href="${escapeHtml(group.pdf_url || group.document_url || group.source_url)}" target="_blank" rel="noopener noreferrer">${group.pdf_url ? "View Original PDF" : group.document_url ? "View original document" : group.content_type === "debate" ? "Official record" : "Dataset source"} &rarr;</a>`;
    } else {
        elements.modalFooter.innerHTML = '';
    }

    // Open modal immediately — don't wait for content
    elements.modal.classList.add('open');
    document.body.style.overflow = 'hidden';

    if (CLEAN_CARD_TEXT) {
        // Lazy-fetch absolute leading C chunks from Qdrant (cache shared with card expand)
        const maxC = parseInt(elements.cpqInput?.value, 10) || 1;
        elements.modalBody.innerHTML = '<div class="card-text-loading">Loading\u2026</div>';
        const text = await fetchQuestionText(group, maxC);
        elements.modalBody.innerHTML = text
            ? safeMarkdown(text)
            : '<em style="color:var(--color-text-muted)">No content found for this question.</em>';
    } else {
        const combinedText = getCombinedText(group.chunks);
        elements.modalBody.innerHTML = safeMarkdown(combinedText);
    }
}

function closeModal() {
    elements.modal.classList.remove('open');
    document.body.style.overflow = '';
}

// --- Submit handler ---

async function handleSubmit(e) {
    e.preventDefault();
    hideError();

    const query = elements.queryInput.value.trim();
    if (!query) return;

    const useAI = elements.aiMode.checked;
    const topK = parseInt(elements.topkInput.value, 10) || 30;
    const topN = parseInt(elements.topnInput.value, 10) || 10;
    const cpq = parseInt(elements.cpqInput.value, 10) || 2;
    const topQ = parseInt(elements.topqInput.value, 10) || 10;

    const payload = {
        query: query,
        house: document.getElementById("house-select").value,
        content_type: document.getElementById("content-select").value,
        top_k: topK,
    };

    // Only send N, C, and Q for synthesize mode (search returns flat results)
    if (useAI) {
        payload.top_n = topN;
        payload.chunks_per_question = cpq;
        payload.top_q = topQ;
    }

    // Metadata filters (mutual exclusion: only one at a time)
    if (mpFilter) {
        payload.mp_names = [mpFilter];
    } else if (ministryFilter) {
        payload.ministry = ministryFilter;
    }

    setLoading(true);
    let requestFailed = false;
    elements.results.classList.remove('visible');
    elements.answerSection.classList.remove('visible');
    hideStatsPanel();

    // Show phased thinking indicator immediately for AI mode
    if (useAI) {
        showSynthesizingIndicator();
    }

    // Fire stats fetch in parallel if a filter is active (regardless of AI mode)
    const shouldFetchStats = payload.house === "lok_sabha" && payload.content_type === "qa" && !!(mpFilter || ministryFilter);
    let statsPromise = null;
    if (shouldFetchStats && mpFilter) {
        statsPromise = fetch(`${API_BASE}/mp-stats`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mp_name: mpFilter, top_q: topQ }),
        })
        .then(res => res.ok ? res.json() : null)
        .catch(() => null);

        statsPromise.then(statsData => {
            if (statsData && !requestFailed) {
                elements.results.classList.add('visible');
                renderStatsProgressive(statsData, 'mp');
            }
        });
    } else if (shouldFetchStats && ministryFilter) {
        statsPromise = fetch(`${API_BASE}/ministry-stats`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ministry: ministryFilter, top_q: topQ }),
        })
        .then(res => res.ok ? res.json() : null)
        .catch(() => null);

        statsPromise.then(statsData => {
            if (statsData && !requestFailed) {
                elements.results.classList.add('visible');
                renderStatsProgressive(statsData, 'ministry');
            }
        });
    }

    try {
        const endpoint = useAI ? '/synthesize' : '/search';
        let response = await fetch(`${API_BASE}${endpoint}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });

        let fallbackReason = '';
        if (useAI && [429, 500, 502, 503, 504].includes(response.status)) {
            fallbackReason = 'AI answer unavailable. Showing matching parliamentary records.';
            response = await fetch(API_BASE + '/search', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(payload),
            });
        }
        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            if (response.status === 404 && err.detail?.startsWith('No results found')) {
                const house = document.getElementById('house-select').selectedOptions[0].text;
                const content = document.getElementById('content-select').selectedOptions[0].text;
                hideSynthesizingIndicator();
                showError(`No matches in ${house} (${content}) for this search.`);
                offerSearchOptions(payload);
                return;
            }
            throw new Error(err.detail || `Request failed (${response.status})`);
        }

        const data = await response.json();

        elements.results.classList.add('visible');

        if (fallbackReason) {
            hideSynthesizingIndicator();
            elements.answerSection.classList.remove('visible');
            elements.evidenceTitle.textContent = fallbackReason;
            renderEvidenceCards(data.results, false);
        } else if (useAI) {
            hideSynthesizingIndicator();
            renderAnswer(data.answer, data.evidence_groups, data.period_coverage, data.source_scope, data.answer_checks);
            // If stats weren't fetched in parallel (edge case), use inline data
            if (!shouldFetchStats && data.mp_stats) {
                renderStatsProgressive(data.mp_stats, 'mp');
            } else if (!shouldFetchStats && data.ministry_stats) {
                renderStatsProgressive(data.ministry_stats, 'ministry');
            } else if (!shouldFetchStats) {
                hideStatsPanel();
            }
            elements.evidenceTitle.textContent = 'Sources';
            renderEvidenceCards(data.evidence_groups, true);
        } else {
            elements.answerSection.classList.remove('visible');
            elements.evidenceTitle.textContent = 'Results';
            renderEvidenceCards(data.results, false);
        }
    } catch (err) {
        requestFailed = true;
        hideSynthesizingIndicator();
        showError(err.message);
    } finally {
        setLoading(false);
        if (elements.results.classList.contains('visible')) {
            elements.results.scrollIntoView({block: 'start', behavior: 'instant'});
        }
    }
}

// --- Event listeners ---

elements.form.addEventListener('submit', (e) => {
    // If dropdown is open and user presses Enter, it should select, not submit
    const mpTrigger = getMpTrigger();
    const minTrigger = getMinTrigger();
    const trigger = mpTrigger || minTrigger;
    if (trigger && elements.mpDropdown.classList.contains('visible')) {
        e.preventDefault();
        const items = getVisibleDropdownItems();
        if (items.length > 0) {
            const idx = dropdownIndex >= 0 ? dropdownIndex : 0;
            const selectFn = mpTrigger ? selectMp : selectMinistry;
            selectFn(items[idx].dataset.name, trigger);
        }
        return;
    }
    handleSubmit(e);
});

elements.queryInput.addEventListener('input', () => {
    const mpTrigger = getMpTrigger();
    const minTrigger = getMinTrigger();
    if (mpTrigger) {
        dropdownIndex = -1;
        showDropdown(mpTrigger, mpList, selectMp, 'No matching MPs');
    } else if (minTrigger) {
        dropdownIndex = -1;
        showDropdown(minTrigger, ministryList, selectMinistry, 'No matching ministries');
    } else {
        hideDropdown();
    }
});

elements.queryInput.addEventListener('keydown', (e) => {
    if (handleDropdownKeyboard(e)) return;
});

elements.queryInput.addEventListener('blur', () => {
    setTimeout(hideDropdown, 150);
});

elements.modalClose.addEventListener('click', closeModal);
elements.modal.querySelector('.modal-backdrop').addEventListener('click', closeModal);

// --- Settings modal ---

function openSettings() {
    elements.settingsModal.classList.add('open');
}

function closeSettings() {
    elements.settingsModal.classList.remove('open');
}

elements.settingsBtn.addEventListener('click', openSettings);
elements.settingsClose.addEventListener('click', closeSettings);
elements.settingsModal.querySelector('.settings-backdrop').addEventListener('click', closeSettings);

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (elements.settingsModal.classList.contains('open')) {
            closeSettings();
        } else if (elements.modal.classList.contains('open')) {
            closeModal();
        }
    }
});

// --- Init ---

const billTopic = new URLSearchParams(location.search).get('topic');
if (billTopic && location.hash === '#query-input') {
    elements.queryInput.value = billTopic.slice(0, 300);
    document.getElementById('house-select').value = 'both';
    document.getElementById('content-select').value = 'all';
    elements.queryInput.focus({preventScroll:true});
}
if (!document.documentElement.classList.contains('opening-pending')) elements.queryInput.focus({ preventScroll: true });
async function refreshHouse() {
    const house = document.getElementById('house-select').value;
    const contentType = document.getElementById('content-select').value;
    clearFilters(); hideStatsPanel();
    elements.results.classList.remove('visible');
    mpList = []; ministryList = [];
    const note = document.getElementById('coverage-note');
    document.getElementById('coverage-list')?.replaceChildren();
    note.textContent = house === 'lok_sabha' ? 'Lok Sabha corpus selected. Activity statistics cover Lok Sabha only.' : 'Loading Rajya Sabha pilot coverage…';
    try {
        const [options, coverage] = await Promise.all([
            fetch(`${API_BASE}/corpus-options?house=${house}&content_type=${contentType}`).then(r=>r.json()),
            fetch(`${API_BASE}/corpus-coverage`).then(r=>r.json())
        ]);
        if (document.getElementById('house-select').value !== house || document.getElementById('content-select').value !== contentType) return;
        mpList = options.members; ministryList = options.ministries;
        renderCoverageInventory(coverage, house, contentType);

    } catch {
        note.textContent = 'Coverage information unavailable. Please refresh.';
        document.getElementById('coverage-list')?.replaceChildren();
    }
}
document.getElementById('house-select').addEventListener('change', refreshHouse);
document.getElementById('content-select').addEventListener('change',()=>{
    refreshHouse();
});
refreshHouse();

fetch(`${API_BASE}/ai-status`).then(r=>r.json()).then(config=>{
    const provider=config.provider === 'gemini' ? 'Gemini' : 'OpenAI';
    document.getElementById('ai-provider-status').textContent=config.configured
        ? `AI provider: ${provider} · ${config.model}. Server credentials configured; availability depends on provider quota.`
        : `AI provider: ${provider}. Server credentials are missing; document search remains available.`;
}).catch(()=>{document.getElementById('ai-provider-status').textContent='AI configuration status is unavailable.';});

async function updateDebateProgress(){
    const target=document.getElementById('debate-index-status');
    if(document.getElementById('content-select').value === 'qa'){target.textContent='';return;}
    try{
        const coverage=await fetch(`${API_BASE}/corpus-coverage`).then(r=>r.json());
        const selected=document.getElementById('house-select').value;
        renderCoverageInventory(coverage, selected, document.getElementById('content-select').value);
        const houses=selected === 'both' ? ['lok_sabha','rajya_sabha'] : [selected];
        target.textContent=houses.map(h=>{
            const count=coverage.debate_fulltext?.houses?.[h]?.indexed || 0;
            const total=(h === 'lok_sabha' ? coverage.lok_sabha_debates : coverage.debates)?.records || 0;
            return `${h === 'lok_sabha' ? 'Lok Sabha' : 'Rajya Sabha'} speech text indexed: ${count.toLocaleString()} / ${total.toLocaleString()} catalogue records`;
        }).join(' · ')+`. Index job: ${coverage.debate_fulltext?.job?.status || 'not running'}. Full-text coverage is incremental; metadata search remains available.`;
    }catch{target.textContent='Full-text indexing progress is currently unavailable.';}
}
document.getElementById('content-select').addEventListener('change',updateDebateProgress);
document.getElementById('house-select').addEventListener('change',updateDebateProgress);
setInterval(updateDebateProgress,20000);
