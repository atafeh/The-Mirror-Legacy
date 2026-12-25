(() => {
  'use strict';

  const STORAGE_KEY = 'mirror_legacy_ar_state_v1';
  const CATEGORY_LABELS = {
    all: 'الكل',
    characters: 'الشخصيات',
    realms: 'العوالم والعجلات',
    techniques: 'التقنيات والسوترات',
    clans_sects: 'العائلات والطوائف',
    locations: 'الأماكن',
    items: 'الأدوات والموارد',
    titles: 'الألقاب والمناداة'
  };

  const DEFAULT_SETTINGS = {
    theme: 'sepia',
    font: 'amiri',
    fontSize: 22,
    lineHeight: 2.0,
    width: 'medium'
  };

  const WIDTH_MAP = {
    narrow: '640px',
    medium: '760px',
    wide: '920px'
  };

  const THEME_META = {
    sepia: '#f3ede0',
    light: '#f7f8f6',
    dark: '#0f1515'
  };

  const state = {
    manifest: null,
    glossary: null,
    chapterCache: new Map(),
    volumePromises: new Map(),
    currentChapter: null,
    activeGlossaryCat: 'all',
    barsHidden: false,
    lastScrollY: 0,
    saved: loadSaved()
  };

  const $ = (id) => document.getElementById(id);

  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          lastChapter: parsed.lastChapter || null,
          readChapters: Array.isArray(parsed.readChapters) ? parsed.readChapters : [],
          bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
          scrollMap: parsed.scrollMap || {},
          settings: Object.assign({}, DEFAULT_SETTINGS, parsed.settings || {})
        };
      }
    } catch (_) { /* ignore */ }
    return {
      lastChapter: null,
      readChapters: [],
      bookmarks: [],
      scrollMap: {},
      settings: Object.assign({}, DEFAULT_SETTINGS)
    };
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.saved));
    } catch (_) { /* ignore quota errors */ }
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  function applySettings() {
    const s = state.saved.settings;
    document.documentElement.setAttribute('data-theme', s.theme);
    const meta = $('metaThemeColor');
    if (meta) meta.setAttribute('content', THEME_META[s.theme] || '#f3ede0');

    const root = document.documentElement.style;
    root.setProperty('--reader-font', s.font === 'plex' ? 'var(--font-sans)' : 'var(--font-serif)');
    root.setProperty('--reader-size', `${s.fontSize}px`);
    root.setProperty('--reader-lh', String(s.lineHeight));
    root.setProperty('--reader-max-w', WIDTH_MAP[s.width] || '760px');

    $('fontSizeRange').value = String(s.fontSize);
    $('fontSizeVal').textContent = `${s.fontSize}px`;
    $('lineHeightRange').value = String(s.lineHeight);
    $('lineHeightVal').textContent = Number(s.lineHeight).toFixed(1);

    document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeChoice === s.theme);
    });
    document.querySelectorAll('[data-font-choice]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.fontChoice === s.font);
    });
    document.querySelectorAll('[data-width-choice]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.widthChoice === s.width);
    });
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString('ar-EG');
  }

  function isBookmarked(chNum) {
    return state.saved.bookmarks.includes(chNum);
  }

  function toggleBookmark(chNum) {
    if (!chNum) return;
    if (isBookmarked(chNum)) {
      state.saved.bookmarks = state.saved.bookmarks.filter((n) => n !== chNum);
      showToast('تمت إزالة الإشارة المرجعية');
    } else {
      state.saved.bookmarks.push(chNum);
      showToast('تم حفظ إشارة مرجعية للفصل');
    }
    persist();
    updateBookmarkUI();
    renderToc();
  }

  function updateBookmarkUI() {
    const btn = $('btnBookmarkInline');
    if (!btn || !state.currentChapter) return;
    const marked = isBookmarked(state.currentChapter);
    btn.classList.toggle('active', marked);
    btn.textContent = marked ? '★ مُشار إليه' : '☆ إشارة مرجعية';
  }

  function markChapterRead(chNum) {
    if (!state.saved.readChapters.includes(chNum)) {
      state.saved.readChapters.push(chNum);
      persist();
      renderToc();
    }
  }

  /* Overlays / Drawers */
  const OVERLAY_IDS = ['tocDrawer', 'glossaryDrawer', 'settingsDrawer', 'phoneModal'];

  function closeAllOverlays() {
    OVERLAY_IDS.forEach((id) => $(id).classList.add('hidden'));
    $('backdrop').classList.add('hidden');
  }

  function openOverlay(id) {
    OVERLAY_IDS.forEach((oid) => $(oid).classList.toggle('hidden', oid !== id));
    $('backdrop').classList.remove('hidden');
    if (id === 'phoneModal') loadLanInfo();
  }

  function setBarsHidden(hidden) {
    state.barsHidden = hidden;
    $('topBar').classList.toggle('bar-hidden', hidden && state.currentChapter !== null);
    $('bottomBar').classList.toggle('bar-hidden', hidden && state.currentChapter !== null);
  }

  /* Home View */
  function renderHome() {
    const m = state.manifest;
    if (!m) return;

    $('bookTitleAr').textContent = m.title_ar;
    $('bookTitleEn').textContent = m.title_en;
    $('bookAuthor').textContent = `تأليف: ${m.author_ar} (${m.author_en})`;
    $('bookSynopsis').textContent = m.synopsis_ar;
    $('coverImg').src = m.cover;

    const pct = Math.round((m.translated_count / m.total_chapters) * 100);
    $('statTranslated').textContent = `${m.translated_count} / ${m.total_chapters}`;
    $('statWords').textContent = m.total_words_ar.toLocaleString('en-US');
    $('statGlossary').textContent = state.glossary ? String(state.glossary.entries.length) : '—';
    $('translationPct').textContent = `${pct}%`;
    $('translationBarFill').style.width = `${Math.max(pct, 2)}%`;

    $('coverBadge').textContent = m.translated_count < m.total_chapters
      ? `عينة ${m.translated_count} فصول`
      : 'مكتملة';

    const startBtn = $('btnStartReading');
    const last = state.saved.lastChapter;
    if (last && m.translated_chapters.includes(last)) {
      startBtn.textContent = `أكمل من الفصل ${last}`;
      startBtn.onclick = () => navigateToChapter(last);
    } else {
      const first = m.translated_chapters[0] || 1;
      startBtn.textContent = 'ابدأ القراءة الآن';
      startBtn.onclick = () => navigateToChapter(first);
    }

    // Cards for translated chapters
    const grid = $('homeChapterCards');
    grid.innerHTML = '';
    m.chapters.filter((c) => c.translated).forEach((ch) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'chapter-card';
      const readBadge = state.saved.readChapters.includes(ch.number)
        ? '<span class="chapter-card-badge">مقروء</span>'
        : '<span class="chapter-card-badge">جاهز</span>';
      card.innerHTML = `
        <div class="chapter-card-top">
          <span class="chapter-card-num">الفصل ${ch.number}</span>
          ${readBadge}
        </div>
        <div class="chapter-card-title">${escapeHtml(ch.title_ar.replace(/^الفصل\s+\d+\s*:\s*/, ''))}</div>
        <div class="chapter-card-meta">${ch.word_count_ar} كلمة • نحو ${ch.read_minutes} د</div>
      `;
      card.addEventListener('click', () => navigateToChapter(ch.number));
      grid.appendChild(card);
    });
  }

  /* TOC Drawer */
  function renderToc() {
    const m = state.manifest;
    if (!m) return;

    const query = ($('tocSearch').value || '').trim().toLowerCase();
    const onlyTr = $('tocOnlyTranslated').checked;
    $('tocSummary').textContent = `${m.translated_count} مترجم من أصل ${m.total_chapters} فصلاً`;

    const list = $('tocList');
    list.innerHTML = '';
    const frag = document.createDocumentFragment();

    m.chapters.forEach((ch) => {
      if (onlyTr && !ch.translated) return;
      if (query) {
        const hay = `${ch.number} ${ch.title_ar} ${ch.title_en}`.toLowerCase();
        if (!hay.includes(query)) return;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toc-item' + (state.currentChapter === ch.number ? ' active' : '');
      btn.disabled = !ch.translated;

      const badges = [];
      if (ch.translated) {
        if (isBookmarked(ch.number)) badges.push('<span class="badge badge-mark">★</span>');
        if (state.saved.readChapters.includes(ch.number)) badges.push('<span class="badge badge-read">مقروء</span>');
      } else {
        badges.push('<span class="badge badge-soon">قريباً</span>');
      }

      btn.innerHTML = `
        <div class="toc-item-main">
          <span class="toc-item-title">${escapeHtml(ch.title_ar)}</span>
          <span class="toc-item-en">${escapeHtml(ch.title_en)}</span>
        </div>
        <div class="toc-badges">${badges.join('')}</div>
      `;

      if (ch.translated) {
        btn.addEventListener('click', () => {
          closeAllOverlays();
          navigateToChapter(ch.number);
        });
      }
      frag.appendChild(btn);
    });

    list.appendChild(frag);
    if (!list.children.length) {
      list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted)">لا توجد نتائج مطابقة</div>';
    }
  }

  /* Glossary Drawer */
  function renderGlossaryTabs() {
    const tabs = $('glossaryTabs');
    tabs.innerHTML = '';
    Object.entries(CATEGORY_LABELS).forEach(([key, label]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-tab' + (state.activeGlossaryCat === key ? ' active' : '');
      btn.textContent = label;
      btn.addEventListener('click', () => {
        state.activeGlossaryCat = key;
        renderGlossaryTabs();
        renderGlossaryList();
      });
      tabs.appendChild(btn);
    });
  }

  function renderGlossaryList() {
    const g = state.glossary;
    if (!g) return;

    const query = ($('glossarySearch').value || '').trim().toLowerCase();
    const cat = state.activeGlossaryCat;

    const items = g.entries.filter((e) => {
      if (cat !== 'all' && e.category !== cat) return false;
      if (!query) return true;
      return `${e.ar} ${e.en} ${e.note || ''}`.toLowerCase().includes(query);
    });

    $('glossarySummary').textContent = `${items.length} / ${g.entries.length} مصطلح مثبّت`;

    const list = $('glossaryList');
    list.innerHTML = '';
    const frag = document.createDocumentFragment();

    items.forEach((e) => {
      const card = document.createElement('div');
      card.className = 'glossary-card';
      card.innerHTML = `
        <div class="glossary-card-top">
          <span class="glossary-ar">${escapeHtml(e.ar)}</span>
          <span class="glossary-cat">${CATEGORY_LABELS[e.category] || e.category}</span>
        </div>
        <div class="glossary-en">${escapeHtml(e.en)} • أول ظهور: الفصل ${e.first_chapter}</div>
        ${e.note ? `<div class="glossary-note">${escapeHtml(e.note)}</div>` : ''}
      `;
      frag.appendChild(card);
    });

    list.appendChild(frag);
    if (!list.children.length) {
      list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted)">لا توجد مصطلحات مطابقة</div>';
    }
  }

  /* Chapter Loading & Rendering */
  async function fetchChapter(num) {
    if (state.chapterCache.has(num)) return state.chapterCache.get(num);
    const entry = state.manifest.chapters.find((c) => c.number === num && c.translated);
    if (!entry) return null;
    const volPath = entry.path;
    if (!state.volumePromises.has(volPath)) {
      const p = fetch(volPath).then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      }).then((volData) => {
        Object.entries(volData).forEach(([k, chData]) => {
          state.chapterCache.set(Number(k), chData);
        });
        return volData;
      }).catch((err) => {
        state.volumePromises.delete(volPath);
        throw err;
      });
      state.volumePromises.set(volPath, p);
    }
    await state.volumePromises.get(volPath);
    return state.chapterCache.get(num) || null;
  }

  function showHome() {
    state.currentChapter = null;
    setBarsHidden(false);
    $('homeView').classList.remove('hidden');
    $('readerView').classList.add('hidden');
    $('bottomBar').classList.add('hidden');
    $('barChapterName').textContent = 'النسخة العربية';
    $('progressFill').style.width = '0%';
    document.title = `${state.manifest.title_ar} — ${state.manifest.title_en}`;
    renderHome();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  async function openChapter(num) {
    const trList = state.manifest.translated_chapters;
    if (!trList.includes(num)) {
      showToast('هذا الفصل قيد الترجمة — قريباً إن شاء الله');
      return;
    }

    $('homeView').classList.add('hidden');
    $('readerView').classList.remove('hidden');
    $('bottomBar').classList.remove('hidden');
    setBarsHidden(false);

    state.currentChapter = num;
    state.saved.lastChapter = num;
    persist();

    try {
      const ch = await fetchChapter(num);
      if (!ch || state.currentChapter !== num) return;

      $('chapterKicker').textContent = `الفصل ${ch.number} من ${state.manifest.total_chapters}`;
      $('chapterTitle').textContent = ch.title_ar;
      $('chapterSubEn').textContent = ch.title_en;
      $('chapterReadTime').textContent = `قراءة نحو ${ch.read_minutes} د`;
      $('chapterWords').textContent = `${ch.word_count_ar} كلمة`;
      $('barChapterName').textContent = ch.title_ar;
      $('bottomChapterLabel').textContent = `الفصل ${ch.number}`;
      document.title = `${ch.title_ar} | ${state.manifest.title_ar}`;

      const body = $('chapterBody');
      body.innerHTML = '';
      const frag = document.createDocumentFragment();
      ch.paragraphs.forEach((p) => {
        if (p.trim() === '---') {
          const hr = document.createElement('hr');
          hr.className = 'scene-divider';
          hr.setAttribute('aria-hidden', 'true');
          frag.appendChild(hr);
        } else {
          const el = document.createElement('p');
          if (/^\[[٠-٩0-9]+\]/.test(p.trim())) {
            el.className = 'footnote-para';
          }
          el.textContent = p;
          frag.appendChild(el);
        }
      });
      body.appendChild(frag);

      // Prev/Next navigation
      const idx = trList.indexOf(num);
      const prevNum = idx > 0 ? trList[idx - 1] : null;
      const nextNum = idx < trList.length - 1 ? trList[idx + 1] : null;

      const prevCh = prevNum ? state.manifest.chapters.find((c) => c.number === prevNum) : null;
      const nextCh = nextNum ? state.manifest.chapters.find((c) => c.number === nextNum) : null;

      $('btnPrev').disabled = !prevNum;
      $('btnFooterPrev').disabled = !prevNum;
      $('footerPrevTitle').textContent = prevCh ? prevCh.title_ar : 'بداية الرواية';
      $('btnPrev').onclick = () => prevNum && navigateToChapter(prevNum);
      $('btnFooterPrev').onclick = () => prevNum && navigateToChapter(prevNum);

      $('btnNext').disabled = !nextNum;
      $('btnFooterNext').disabled = !nextNum;
      $('footerNextTitle').textContent = nextCh ? nextCh.title_ar : 'نهاية العينة الحالية (قريباً)';
      $('btnNext').onclick = () => nextNum && navigateToChapter(nextNum);
      $('btnFooterNext').onclick = () => nextNum && navigateToChapter(nextNum);

      $('chapterEndNote').textContent = nextNum
        ? `انتهى ${ch.title_ar}`
        : `انتهت عينة الفصول المترجمة (1–${trList[trList.length - 1]}). راجع الترجمة والقاموس لإطلاق الدفعة التالية!`;

      updateBookmarkUI();
      renderToc();

      // Restore saved scroll ratio
      const savedRatio = state.saved.scrollMap[num] || 0;
      requestAnimationFrame(() => {
        const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        if (savedRatio > 0.03 && savedRatio < 0.96) {
          window.scrollTo({ top: Math.round(maxScroll * savedRatio), behavior: 'auto' });
        } else {
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
        updateScrollProgress();
      });

      // Prefetch next chapter for instant turn
      if (nextNum) fetchChapter(nextNum).catch(() => {});
    } catch (err) {
      $('chapterTitle').textContent = 'تعذّر تحميل الفصل';
      $('chapterBody').innerHTML = `<p style="text-align:center;color:var(--text-muted)">حدث خطأ أثناء تحميل النص. تأكّد من اتصال الخادم أو التحديث.</p>`;
    }
  }

  function navigateToHome() {
    location.hash = '#home';
  }

  function navigateToChapter(num) {
    location.hash = `#chapter/${num}`;
  }

  function handleRoute() {
    if (!state.manifest) return;
    const hash = location.hash || '#home';
    const match = hash.match(/^#chapter\/(\d+)$/);
    if (match) {
      openChapter(Number(match[1]));
    } else {
      showHome();
    }
  }

  function updateScrollProgress() {
    if (state.currentChapter === null) return;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const ratio = Math.min(1, Math.max(0, window.scrollY / maxScroll));
    const pct = Math.round(ratio * 100);
    $('progressFill').style.width = `${pct}%`;
    $('readerPercent').textContent = `${pct}%`;

    state.saved.scrollMap[state.currentChapter] = Number(ratio.toFixed(3));
    if (ratio >= 0.9) markChapterRead(state.currentChapter);

    clearTimeout(updateScrollProgress._saveTimer);
    updateScrollProgress._saveTimer = setTimeout(persist, 400);
  }

  /* LAN Info / QR Modal */
  async function loadLanInfo() {
    const qrArea = $('qrArea');
    const urlText = $('phoneUrlText');
    const steps = $('phoneSteps');

    try {
      const res = await fetch('./api/lan-info', { cache: 'no-store' });
      if (!res.ok) throw new Error('no lan api');
      const info = await res.json();
      urlText.textContent = info.url;
      if (info.qr_svg) {
        qrArea.innerHTML = info.qr_svg;
      } else {
        qrArea.innerHTML = `<div class="qr-placeholder">افتح الرابط التالي على موبايلك:<br><strong dir="ltr">${escapeHtml(info.url)}</strong></div>`;
      }
      steps.innerHTML = `
        <li>تأكّد أن الموبايل واللابتوب متصلان بنفس شبكة الواي فاي.</li>
        <li>امسح رمز QR بكاميرا الموبايل (أو اكتب الرابط أعلاه في المتصفح).</li>
        <li>من قائمة المتصفح اختر <strong>«إضافة إلى الشاشة الرئيسية»</strong> ليفتح كتطبيق ويعمل أوفلاين.</li>
      `;
    } catch (_) {
      const currentUrl = location.href.split('#')[0];
      urlText.textContent = currentUrl;
      qrArea.innerHTML = `
        <div class="qr-placeholder">
          تعمل الواجهة الآن كنسخة ويب ثابتة (Static / PWA).<br>
          افتح نفس الرابط على موبايلك، أو شغّل <strong>start_reader.bat</strong> على اللابتوب للحصول على رمز QR للواي فاي المحلي.
        </div>
      `;
      steps.innerHTML = `
        <li>افتح الرابط أعلاه على متصفح موبايلك (Safari أو Chrome).</li>
        <li>اختر <strong>«إضافة إلى الشاشة الرئيسية»</strong> لتثبيت القارئ أوفلاين.</li>
        <li>يمكنك نقل مكان القراءة بين اللاب والموبايل عبر زر <strong>تصدير / استيراد التقدّم</strong> في الإعدادات.</li>
      `;
    }
  }

  /* Export / Import Progress */
  function exportProgress() {
    const blob = new Blob([JSON.stringify(state.saved, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'mirror-legacy-progress.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 500);
    showToast('تم تصدير ملف التقدّم');
  }

  function importProgress(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed !== 'object') throw new Error('invalid');
        state.saved = {
          lastChapter: parsed.lastChapter || null,
          readChapters: Array.isArray(parsed.readChapters) ? parsed.readChapters : [],
          bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
          scrollMap: parsed.scrollMap || {},
          settings: Object.assign({}, DEFAULT_SETTINGS, parsed.settings || {})
        };
        persist();
        applySettings();
        renderToc();
        renderHome();
        updateBookmarkUI();
        showToast('تم استيراد التقدّم بنجاح');
      } catch (_) {
        showToast('ملف غير صالح');
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function bindEvents() {
    $('btnHome').addEventListener('click', navigateToHome);
    $('btnToc').addEventListener('click', () => openOverlay('tocDrawer'));
    $('barTitleBtn').addEventListener('click', () => openOverlay('tocDrawer'));
    $('btnHomeToc').addEventListener('click', () => openOverlay('tocDrawer'));
    $('btnGlossary').addEventListener('click', () => openOverlay('glossaryDrawer'));
    $('btnHomeGlossary').addEventListener('click', () => openOverlay('glossaryDrawer'));
    $('btnSettings').addEventListener('click', () => openOverlay('settingsDrawer'));
    $('btnPhone').addEventListener('click', () => openOverlay('phoneModal'));
    $('btnHomePhone').addEventListener('click', () => openOverlay('phoneModal'));
    $('btnBookmarkInline').addEventListener('click', () => toggleBookmark(state.currentChapter));

    $('backdrop').addEventListener('click', closeAllOverlays);
    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', closeAllOverlays);
    });

    $('tocSearch').addEventListener('input', renderToc);
    $('tocOnlyTranslated').addEventListener('change', renderToc);
    $('glossarySearch').addEventListener('input', renderGlossaryList);

    // Settings
    document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.saved.settings.theme = btn.dataset.themeChoice;
        applySettings();
        persist();
      });
    });
    document.querySelectorAll('[data-font-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.saved.settings.font = btn.dataset.fontChoice;
        applySettings();
        persist();
      });
    });
    document.querySelectorAll('[data-width-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.saved.settings.width = btn.dataset.widthChoice;
        applySettings();
        persist();
      });
    });

    const setFontSize = (val) => {
      state.saved.settings.fontSize = Math.min(30, Math.max(16, Number(val)));
      applySettings();
      persist();
    };
    $('fontSizeRange').addEventListener('input', (e) => setFontSize(e.target.value));
    $('fontDec').addEventListener('click', () => setFontSize(state.saved.settings.fontSize - 1));
    $('fontInc').addEventListener('click', () => setFontSize(state.saved.settings.fontSize + 1));

    $('lineHeightRange').addEventListener('input', (e) => {
      state.saved.settings.lineHeight = Number(e.target.value);
      applySettings();
      persist();
    });

    $('btnExportProgress').addEventListener('click', exportProgress);
    $('importProgressInput').addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        importProgress(e.target.files[0]);
        e.target.value = '';
      }
    });

    $('btnCopyUrl').addEventListener('click', async () => {
      const txt = $('phoneUrlText').textContent;
      try {
        await navigator.clipboard.writeText(txt);
        showToast('تم نسخ الرابط');
      } catch (_) {
        showToast('انسخ الرابط يدوياً من المربع');
      }
    });

    // Scroll progress + gentle auto-hide bars on mobile/desktop reading
    window.addEventListener('scroll', () => {
      if (state.currentChapter === null) return;
      updateScrollProgress();

      const y = window.scrollY;
      const dy = y - state.lastScrollY;
      if (y < 80) {
        setBarsHidden(false);
      } else if (dy > 14 && y > 180) {
        setBarsHidden(true);
      } else if (dy < -18) {
        setBarsHidden(false);
      }
      state.lastScrollY = y;
    }, { passive: true });

    // Center tap toggles bars in reader view
    $('chapterBody').addEventListener('click', () => {
      if (window.getSelection && String(window.getSelection()).trim()) return;
      setBarsHidden(!state.barsHidden);
    });

    // Keyboard shortcuts (RTL-aware)
    window.addEventListener('keydown', (e) => {
      if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) {
        if (e.key === 'Escape') closeAllOverlays();
        return;
      }
      if (e.key === 'Escape') {
        closeAllOverlays();
        return;
      }
      const k = e.key.toLowerCase();
      if (k === 't') { openOverlay('tocDrawer'); return; }
      if (k === 'g') { openOverlay('glossaryDrawer'); return; }
      if (k === 's') { openOverlay('settingsDrawer'); return; }

      if (state.currentChapter !== null && state.manifest) {
        const list = state.manifest.translated_chapters;
        const idx = list.indexOf(state.currentChapter);
        if (e.key === 'ArrowLeft' && idx < list.length - 1) {
          navigateToChapter(list[idx + 1]);
        } else if (e.key === 'ArrowRight' && idx > 0) {
          navigateToChapter(list[idx - 1]);
        }
      }
    });

    window.addEventListener('hashchange', handleRoute);
  }

  async function init() {
    applySettings();
    bindEvents();

    try {
      const mRes = await fetch('./meta.json', { cache: 'no-cache' });
      if (!mRes.ok) throw new Error(`HTTP ${mRes.status}`);
      const bundle = await mRes.json();
      state.manifest = bundle.manifest;
      state.glossary = bundle.glossary;

      renderGlossaryTabs();
      renderGlossaryList();
      renderToc();
      renderHome();
      handleRoute();
    } catch (err) {
      $('bookSynopsis').textContent = 'تعذّر تحميل بيانات الرواية. تأكّد من فتح الصفحة عبر الخادم المحلي (start_reader.bat) وليس بفتح ملف HTML مباشرةً.';
    }

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
