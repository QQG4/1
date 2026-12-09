/* ============================================================
   Qazaq Trainer - приложение (без фреймворков).
   Маршруты:  #/            хаб
              #/course/:level[/:topic/:tab]  курс по уровням (course.js)
              #/exam/:exam  экзамен: структура + уровни
              #/test/:id    мок-тест: разделы и результаты
              #/test/:id/:section  прохождение раздела
   Прогресс: localStorage 'kz-trainer:v1' + экспорт/импорт JSON.
   ============================================================ */
(function () {
  'use strict';
  var T = KZ.T, LK = KZ.LK;

  /* ---------------- статистика ----------------
     KZ.track(name, props) и trackPage(path) - единственная точка отправки. Работает только в публичной сборке
     (KZ.site.build === 'site'), чтобы лаборатория и локальные прогоны не пачкали цифры.
     Персональных данных не отправляем: идентификатор сессии случайный, живёт до закрытия вкладки и никуда не привязан.
     Два приёмника, оба необязательные: KZ.site.eventsUrl (свой endpoint - POST JSON, шлём sendBeacon,
     чтобы уход со страницы не терял событие) и счётчик из analyticsSnippet (GoatCounter / Umami / Plausible —
     что подключено, то и используется). Не настроено ничего → все вызовы молча ничего не делают. */
  /* «Не считать мой браузер»: адрес с ?me=1 ставит метку в localStorage, ?me=0 снимает. Роботы и автоматизированные браузеры тоже не считаются (13.11.2026) */
  var ME = false; try { var mm = /[?&]me=([01])/.exec(location.search); if (mm) localStorage.setItem('kz-trainer:me', mm[1]); ME = localStorage.getItem('kz-trainer:me') === '1'; } catch (e) {}
  var UA = navigator.userAgent || '', ROBOT = !!navigator.webdriver || /bot|crawl|spider|slurp|headless|lighthouse/i.test(UA);
  var DEVICE = /iPad|Tablet/.test(UA) || (/Android/.test(UA) && !/Mobile/.test(UA)) ? 'tablet' : /Mobi|iPhone|Android/.test(UA) ? 'mobile' : 'desktop';   // только класс устройства, строку браузера не храним
  var TRACK_ON = !!(KZ.site && KZ.site.build === 'site') && !ME && !ROBOT && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);   // локальный просмотр docs/ цифры не пачкает
  var SID = (function () {
    if (!TRACK_ON) return '';
    try {
      var k = 'kz-trainer:sid', v = sessionStorage.getItem(k);
      if (!v) { v = Date.now().toString(36) + Math.random().toString(36).slice(2, 10); sessionStorage.setItem(k, v); }
      return v;
    } catch (e) { return 'nostore'; }
  })();
  function sendEvent(name, props) {
    var url = KZ.site && KZ.site.eventsUrl; if (!url) return;
    var body = JSON.stringify({ e: name, sid: SID, lang: KZ.lang, ts: Date.now(), p: props || {} });
    /* тип тела - text/plain намеренно: это один из типов, не требующих предварительного запроса CORS.
       С application/json браузер шлёт preflight, а sendBeacon уходит с credentials, и ответ с '*' он не принимает —
       событие молча теряется. Приёмник разбирает тело как JSON независимо от заголовка. */
    try {
      if (navigator.sendBeacon) navigator.sendBeacon(url, new Blob([body], { type: 'text/plain;charset=UTF-8' }));
      else fetch(url, { method: 'POST', body: body, keepalive: true, headers: { 'Content-Type': 'text/plain;charset=UTF-8' } });
    } catch (e) {}
  }
  function track(name, props) {
    if (!TRACK_ON) return;
    sendEvent(name, props);
    try {
      if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: 'event/' + name, title: name, event: true });
      else if (window.umami && window.umami.track) window.umami.track(name, props || {});
      else if (window.plausible) window.plausible(name, { props: props || {} });
    } catch (e) {}
  }
  var lastPage = null;
  function trackPage(path) {
    if (!TRACK_ON || path === lastPage) return;
    var first = lastPage === null;
    lastPage = path;
    sendEvent('pageview', first ? landing(path) : { path: path });
    try {
      if (window.goatcounter && window.goatcounter.count) window.goatcounter.count({ path: '/' + path });
      else if (window.plausible) window.plausible('pageview', { u: location.origin + location.pathname + '#/' + path });
    } catch (e) {}   // Umami считает переходы по history сам
  }
  /* Откуда пришли - только при первом просмотре во вкладке: домен сайта-источника (без адреса страницы)
     и utm-метки из ссылки (?utm_source=telegram&utm_campaign=…). Нужны, чтобы понять, какой канал продвижения работает. */
  function landing(path) {
    var p = { path: path, ua: DEVICE }, ref = '';
    try { ref = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) {}
    if (ref && ref !== location.hostname) p.ref = ref.replace(/^www\./, '').slice(0, 80);
    try {
      var sp = new URLSearchParams(location.search);
      /* Посадочная страница (/ru/..., /kk/...) сама не приложение: переходя внутрь, она передаёт исходный источник
         параметром ?ref=, потому что document.referrer здесь уже наш собственный домен. */
      if (!p.ref && sp.get('ref')) p.ref = sp.get('ref').replace(/^www\./, '').slice(0, 80);
      var utm = ['utm_source', 'utm_medium', 'utm_campaign'].map(function (k) { return (sp.get(k) || '').slice(0, 40); });
      if (utm[0] || utm[1] || utm[2]) p.utm = utm.join('/');
    } catch (e) {}
    return p;
  }
  KZ.track = track;

  /* Ошибки JavaScript у посетителей: текст ошибки, файл и строка, страница и браузер. Не больше пяти разных за вкладку,
     повторы не шлём. Так поломки видны в статистике раньше, чем о них напишут. */
  var errSeen = {}, errCount = 0;
  function reportError(msg, where) {
    msg = String(msg || '');
    if (!TRACK_ON || !msg || msg === 'Script error.' || errCount >= 5 || errSeen[msg]) return;
    errSeen[msg] = 1; errCount++;
    sendEvent('js-error', { text: msg.slice(0, 300) + (where ? ' @ ' + where : ''), path: location.hash.replace(/^#\/?/, '').slice(0, 120), ua: navigator.userAgent.slice(0, 200) });
  }
  window.addEventListener('error', function (e) { if (e && e.message) reportError(e.message, (e.filename || '').split('/').pop() + ':' + e.lineno + ':' + e.colno); });
  window.addEventListener('unhandledrejection', function (e) { var r = e && e.reason; reportError('Promise: ' + (r && r.message ? r.message : r), ''); });
  /* Клик по напоминаниям считаем отдельным событием: иначе непонятно, работает ли призыв вообще. */
  document.addEventListener('click', function (ev) {
    var a = ev.target && ev.target.closest && ev.target.closest('a[data-remind]');
    if (a) track('remind', { where: a.getAttribute('data-remind') });
    var sh = ev.target && ev.target.closest && ev.target.closest('[data-share]');
    if (sh) {
      var how = sh.getAttribute('data-share'), m = /#\/test\/([^/]+)\/([^/?]+)/.exec(location.hash) || [];
      track('share', { where: how, test: m[1], section: m[2] });
      if (how === 'native' && navigator.share) {
        ev.preventDefault();
        navigator.share({ title: 'Qazaq Trainer', text: sh.getAttribute('data-share-text'), url: sh.getAttribute('data-share-url') }).catch(function () {});
      }
      if (how === 'image' && sh.getAttribute('data-soc')) { ev.preventDefault(); openStoryCard(sh, sh.getAttribute('data-soc')); return; }
      if (how === 'image') { ev.preventDefault(); shareImage(sh); }
    }
  });

  /* ---------------- store ---------------- */
  var STORE_KEY = (KZ.site && KZ.site.build === 'lab') ? 'kz-trainer:lab:v1' : 'kz-trainer:v1'; // лаборатория хранит прогресс отдельно от сайта
  function loadState() {
    try { var s = JSON.parse(localStorage.getItem(STORE_KEY)); if (s && s.tests) { if (!Array.isArray(s.history)) s.history = seedHistory(s); return s; } } catch (e) {}
    return { version: 1, tests: {}, history: [] };
  }
  /* История попыток для графика «Мой прогресс»: {t: testId, s: раздел, sc, tot, at, pr: тренировка}.
     До 17.09.2026 хранилась только последняя попытка раздела - старый прогресс превращается в историю из неё. */
  var HIST_MAX = 2000;
  function seedHistory(st) {
    var h = [];
    Object.keys(st.tests || {}).forEach(function (id) {
      var secs = (st.tests[id] && st.tests[id].sections) || {};
      Object.keys(secs).forEach(function (ty) { var r = secs[ty]; if (r && r.status === 'done' && +r.total > 0) h.push({ t: id, s: ty, sc: +r.score || 0, tot: +r.total, at: +r.finishedAt || +st.tests[id].updatedAt || 0, pr: !!r.practice }); });
    });
    return h.sort(function (a, b) { return a.at - b.at; });
  }
  function saveState() { try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {} }
  var state = loadState();
  /* другая вкладка изменила прогресс - перечитать, если здесь не идёт раздел */
  window.addEventListener('storage', function (e) { if (e.key === STORE_KEY && !(run && run.phase === 'run')) { state = loadState(); route(); } });
  /* импорт: оставляем только известные тесты, числовые поля приводим к числу (защита от мусора и разметки в JSON) */
  function cleanState(s) {
    var NUM = ['score', 'total', 'secondsUsed', 'finishedAt', 'startedAt', 'playsUsed', 'taskIdx'];
    var out = { version: 1, tests: {}, course: {} };
    if (typeof s.voice === 'string') out.voice = s.voice;
    Object.keys(s.tests).forEach(function (id) {
      var t = s.tests[id]; if (!findTest(id) || !t || typeof t.sections !== 'object') return;
      var o = { sections: {}, updatedAt: +t.updatedAt || 0 };
      Object.keys(t.sections).forEach(function (ty) {
        var r = t.sections[ty]; if (!r || typeof r !== 'object' || !KZ.sectionTypes[ty]) return;
        var c = {};
        Object.keys(r).forEach(function (k) { var v = r[k]; if (NUM.indexOf(k) >= 0) c[k] = +v || 0; else if (k === 'status') c[k] = v === 'done' ? 'done' : 'draft'; else if (typeof v === 'string' || typeof v === 'boolean' || (v && typeof v === 'object')) c[k] = v; });
        o.sections[ty] = c;
      });
      out.tests[id] = o;
    });
    if (s.course && typeof s.course === 'object' && !Array.isArray(s.course)) out.course = s.course;
    /* результат экспресс-теста (src/express.js): только уровень, числа и ступени известных экзаменов */
    if (s.express && typeof s.express === 'object') Object.keys(KZ.exams).forEach(function (eid) {
      var r = s.express[eid], L = KZ.exams[eid].examLevels || KZ.levelOrder; if (!r || typeof r !== 'object' || (r.level !== '' && L.indexOf(r.level) < 0)) return;
      var row = function (x) { return Array.isArray(x) && L.indexOf(x[0]) >= 0 ? [x[0], +x[1] || 0, +x[2] || 0] : null; };
      out.express = out.express || {};
      out.express[eid] = { level: r.level, at: +r.at || 0, ok: +r.ok || 0, n: +r.n || 0, seconds: +r.seconds || 0, steps: (Array.isArray(r.steps) ? r.steps : []).map(row).filter(Boolean).slice(0, 8), listen: row(r.listen) };
    });
    /* отправленные на проверку работы (пилот «проверка письма командой»): код, дата, тест и задание, отпечаток текста и начало условия */
    if (Array.isArray(s.writing)) out.writing = s.writing.filter(function (x) { return x && /^[2-9A-HJ-NP-Z]{8}$/.test(String(x.code)) && findTest(x.test) && typeof x.task === 'string'; })
      .map(function (x) { return { code: String(x.code), ts: +x.ts || 0, test: String(x.test), task: String(x.task).slice(0, 40), h: String(x.h || '').slice(0, 20), w: +x.w || 0, p: String(x.p || '').slice(0, 100) }; }).slice(-WR_KEEP);
    out.history = Array.isArray(s.history) ? s.history.filter(function (x) { return x && findTest(x.t) && KZ.sectionTypes[x.s] && +x.tot > 0; })
      .map(function (x) { return { t: String(x.t), s: String(x.s), sc: +x.sc || 0, tot: +x.tot, at: +x.at || 0, pr: !!x.pr }; }).slice(-HIST_MAX) : seedHistory(out);
    return out;
  }

  /* Импорт JSON и «Перенести сюда» заменяют прогресс целиком, но коды отправленных на проверку работ не теряем (решение 17.11.2026): код - единственное,
     чем человек открывает отчёт и удаляет работу, а сама работа остаётся у нас до года. Поэтому коды текущего прогресса, которых нет во входящем,
     вливаются в него (по коду, без повторов, не больше WR_KEEP свежих), а перед заменой человеку говорят, сколько кодов останется на этом устройстве.
     Сброс прогресса устроен иначе: там человек сам просит всё стереть, поэтому панель предупреждает (wrResetAsk). */
  function wrExtra(incoming) {   // работы текущего прогресса, которых нет в cleanState-версии входящего
    var have = {}; (incoming.writing || []).forEach(function (e) { have[e.code] = 1; });
    return (state.writing || []).filter(function (e) { return !have[e.code]; });
  }
  function wrMerge(incoming) {
    var extra = wrExtra(incoming);
    if (extra.length) incoming.writing = (incoming.writing || []).concat(extra).sort(function (a, b) { return (a.ts || 0) - (b.ts || 0); }).slice(-WR_KEEP);
    return incoming;
  }
  function wrKeepNote(incoming) {   // строка в подтверждение импорта; пусто, если сохранять нечего
    var n = wrExtra(incoming).length;
    return n ? '\n\n' + T('Коды отправленных на проверку работ останутся на этом устройстве:') + ' ' + n : '';
  }

  function tp(testId) { return state.tests[testId] || (state.tests[testId] = { sections: {} }); }
  function sp(testId, type) { return tp(testId).sections[type] || null; }
  function setSection(testId, type, data) {
    var t = tp(testId);
    t.sections[type] = Object.assign({}, t.sections[type] || {}, data);
    t.updatedAt = Date.now();
    var r = t.sections[type];
    if (data && data.status === 'done' && +r.total > 0) {   // каждая завершённая попытка - в историю (перезапись раздела её не стирает)
      if (!Array.isArray(state.history)) state.history = [];
      state.history.push({ t: testId, s: type, sc: +r.score || 0, tot: +r.total, at: +r.finishedAt || t.updatedAt, pr: !!r.practice });
      if (state.history.length > HIST_MAX) state.history.splice(0, state.history.length - HIST_MAX);
    }
    saveState();
    if (data && data.status === 'done') {   // завершение любого раздела - единая точка учёта
      var tt = findTest(testId);
      track('section-done', {
        test: testId, exam: tt && tt.exam, level: tt && tt.level, section: type,
        pct: r.total ? Math.round(100 * r.score / r.total) : null,
        seconds: r.secondsUsed || 0, practice: !!r.practice, timedOut: !!(run && run.timedOut),
        self: type === 'writing' || type === 'speaking'
      });
      var v = tt && verdict(tt);
      if (v && v.all && !doneFired[testId]) { doneFired[testId] = 1; track('test-done', { test: testId, exam: tt.exam, level: tt.level, pass: v.pass }); }
    }
  }
  var doneFired = {};
  function clearSection(testId, type) { var t = tp(testId); delete t.sections[type]; saveState(); }

  /* ---------------- настройки интерфейса: язык, размер текста, шрифт, подсказки, транскрипт ---------------- */
  var UI_KEY = 'kz-trainer:ui';
  var THEMES = ['light', 'soft', 'contrast', 'cb', 'dark'];   // оформление: по умолчанию светлое у всех, тёмное и особые схемы - только по выбору (16.11.2026)
  var a11yOpen = false;   // блок «Универсальный доступ» в настройках свёрнут, пока посетитель его не откроет
  var ui = { size: 'm', font: 'std', theme: 'light', lh: 'std', align: 'justify', rate: '1', hints: false, transcript: false, practice: false, motion: true, guide: 'off' };   // motion: 'auto' - как в системе («меньше движения»), true / false - выбор в настройках сильнее системы
  try { var u0 = JSON.parse(localStorage.getItem(UI_KEY)); if (u0) Object.keys(ui).forEach(function (k) { if (u0[k] != null) ui[k] = u0[k]; }); } catch (e) {}
  if (ui.motion !== false) ui.motion = true;   // анимация включена у всех, выключить можно только кнопкой в настройках (16.11.2026)
  if (THEMES.indexOf(ui.theme) < 0) ui.theme = 'light';
  if (ui.guide !== 'auto') ui.guide = 'off';   // голосовой гид по курсу: по умолчанию выключен, включается в настройках или карточкой с советом про наушники
  if (['std', 'wide'].indexOf(ui.lh) < 0) ui.lh = 'std';
  if (['justify', 'left'].indexOf(ui.align) < 0) ui.align = 'justify';
  if (['1', '0.85', '0.7'].indexOf(String(ui.rate)) < 0) ui.rate = '1';
  function saveUi() { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch (e) {} applyUi(); }
  function applyUi() { var h = document.documentElement; h.setAttribute('data-size', ui.size); h.setAttribute('data-font', ui.font); h.setAttribute('data-theme', ui.theme); h.setAttribute('data-lh', ui.lh); h.setAttribute('data-align', ui.align); var cs = document.querySelector('meta[name="color-scheme"]'); if (cs) cs.setAttribute('content', ui.theme === 'dark' ? 'dark' : 'only light'); h.classList.toggle('hints', !!ui.hints); h.setAttribute('data-motion', ui.motion === false ? 'off' : 'on'); h.lang = KZ.lang; }
  applyUi();
  function uiPanel() {
    function seg(act, key, vals, labels) { return '<span class="seg" role="group">' + vals.map(function (v, i) { return '<button class="cb' + (ui[key] === v ? ' on' : '') + '" data-act="' + act + '" data-v="' + v + '" aria-pressed="' + (ui[key] === v) + '">' + labels[i] + '</button>'; }).join('') + '</span>'; }
    return '<div class="uipanel" id="ui-panel" hidden><div class="row"><span class="lbl">' + T('Язык интерфейса') + '</span><span class="seg">' + ['ru', 'kk'].map(function (l) { return '<button class="cb' + (KZ.lang === l ? ' on' : '') + '" data-act="lang" data-v="' + l + '" aria-pressed="' + (KZ.lang === l) + '">' + l.toUpperCase() + '</button>'; }).join('') + '</span></div>' +
      '<div class="row"><span class="lbl">' + T('Подсказки') + '</span>' + seg('ui-hints', 'hints', [false, true], [T('скрыты'), T('показаны')]) + '</div>' +
      '<div class="row"><span class="lbl">' + T('Таймер') + '</span>' + seg('ui-practice', 'practice', [false, true], [T('как на экзамене'), T('тренировка')]) + '</div>' +
      (KZ.guide ? '<div class="row"><span class="lbl">' + T('Голосовой гид') + '</span>' + seg('ui-guide', 'guide', ['off', 'auto'], [T('выключен'), T('авто')]) + '</div>' : '') +
      '<div class="row"><span class="lbl">' + T('Анимация') + '</span>' + (function () { var on = ui.motion !== false; return '<span class="seg" role="group">' + [true, false].map(function (v) { return '<button class="cb' + (on === v ? ' on' : '') + '" data-act="ui-motion" data-v="' + v + '" aria-pressed="' + (on === v) + '">' + (v ? T('включена') : T('выключена')) + '</button>'; }).join('') + '</span>'; })() + '</div>' +
      '<div class="uigrp"><button class="uigrp-t uigrp-btn" data-act="ui-a11y" aria-expanded="' + a11yOpen + '">' + T('Универсальный доступ') + '<span class="uigrp-ar" aria-hidden="true">▾</span></button><div class="uigrp-body"' + (a11yOpen ? '' : ' hidden') + '>' +
      '<div class="row"><span class="lbl">' + T('Оформление') + '</span>' + seg('ui-theme', 'theme', THEMES, [T('Светлое'), T('Мягкое'), T('Контрастное'), T('Для дальтоников'), T('Тёмное')]) + '</div>' +
      '<div class="row"><span class="lbl">' + T('Размер текста') + '</span>' + seg('ui-size', 'size', ['s', 'm', 'l', 'xl'], ['A−', 'A', 'A+', 'A++']) + '</div>' +
      '<div class="row"><span class="lbl">' + T('Шрифт') + '</span>' + seg('ui-font', 'font', ['std', 'dys'], [T('обычный'), T('для дислексии')]) + '</div>' +
      '<div class="row"><span class="lbl">' + T('Интервалы') + '</span>' + seg('ui-lh', 'lh', ['std', 'wide'], [T('обычные'), T('увеличенные')]) + '</div>' +
      '<div class="row"><span class="lbl">' + T('Выравнивание текста') + '</span>' + seg('ui-align', 'align', ['justify', 'left'], [T('по ширине'), T('по левому краю')]) + '</div>' +
      '<div class="row"><span class="lbl">' + T('Транскрипт аудирования') + '</span>' + seg('ui-transcript', 'transcript', [false, true], [T('скрыт'), T('показан')]) + '</div>' +
      '<div class="row"><span class="lbl">' + T('Скорость аудио') + '</span>' + seg('ui-rate', 'rate', ['1', '0.85', '0.7'], ['1×', '0.85×', '0.7×']) + '</div></div></div>' +
      '<p class="small muted">' + T('Содержание заданий всегда на казахском языке; переключается только интерфейс.') + '</p></div>';
  }
  /* настройки - небольшое окно под шестерёнкой, а не панель на всю ширину (16.11.2026) */
  function placePanel() {
    var up = document.getElementById('ui-panel'), g = document.querySelector('[data-act="ui-panel"]'); if (!up || !g || up.hidden) return;
    var r = g.getBoundingClientRect();
    up.style.top = Math.round(r.bottom + 8) + 'px'; up.style.right = Math.max(8, Math.round(window.innerWidth - r.right)) + 'px';
  }
  window.addEventListener('resize', placePanel);
  document.addEventListener('click', function (e) {   // клик мимо окна настроек закрывает его
    var up = document.getElementById('ui-panel'); if (!up || up.hidden) return;
    if (e.target.closest && (e.target.closest('#ui-panel') || e.target.closest('[data-act="ui-panel"]'))) return;
    up.hidden = true; var g = document.querySelector('[data-act="ui-panel"]'); if (g) g.setAttribute('aria-expanded', 'false');
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return; var up = document.getElementById('ui-panel'); if (up && !up.hidden) { up.hidden = true; var g = document.querySelector('[data-act="ui-panel"]'); if (g) { g.setAttribute('aria-expanded', 'false'); g.focus(); } }
  });
  function uiButtons() {   // подсказки включаются только в настройках (решение владельца 16.11.2026)
    return '<button class="btn ghost small" data-act="lang" data-v="' + (KZ.lang === 'ru' ? 'kk' : 'ru') + '" aria-label="' + T('Язык интерфейса') + '">' + (KZ.lang === 'ru' ? 'KK' : 'RU') + '</button>' +
      '<button class="btn ghost small gear" data-act="ui-panel" aria-expanded="false" aria-controls="ui-panel" title="' + T('Настройки') + '">⚙<span class="sr">' + T('Настройки') + '</span></button>';
  }

  /* ---------------- helpers ---------------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function mmss(sec) { sec = Math.max(0, Math.round(sec)); var m = Math.floor(sec / 60), s = sec % 60; return m + ':' + (s < 10 ? '0' : '') + s; }
  function letter(i) { return String.fromCharCode(65 + i); }
  /* русская плюрализация: 1 тема / 2 темы / 5 тем; в казахском интерфейсе форма одна */
  function plural(n, one, few, many) { if (KZ.lang === 'kk') return many; n = Math.abs(n) % 100; var d = n % 10; if (n > 10 && n < 20) return many; if (d === 1) return one; if (d >= 2 && d <= 4) return few; return many; }
  KZ.plural = plural;
  /* Конкурс эссе (23.11.2026): отдельная страница #/konkurs без теста и таймера. Для блока отправки это «тест» из одного эссе,
     которого нет в KZ.tests (на хабе и в списках не виден), но findTest его находит: коды работ переживают cleanState и показываются в «Моём прогрессе». */
  var KONKURS = { id: 'konkurs-2026-11', exam: 'konkurs', level: '', title: 'Конкурс эссе', title_kk: 'Эссе байқауы',
    sections: [{ type: 'writing', tasks: [{ id: 'e1', kind: 'essay', title: 'Эссе', title_kk: 'Эссе',
      prompt: '«Кітап пен ғаламтор: білім көзі ретінде қайсысы маңыздырақ?» Өз ұстанымыңызды дәлелдер мен мысалдар арқылы негіздеңіз.' }] }] };
  var konkursText = '';
  try { konkursText = localStorage.getItem('kz-trainer:konkurs') || ''; } catch (e) {}
  function findTest(id) { if (id === KONKURS.id) return KONKURS; for (var i = 0; i < KZ.tests.length; i++) if (KZ.tests[i].id === id) return KZ.tests[i]; return null; }
  function examSection(exam, type) { for (var i = 0; i < exam.sections.length; i++) if (exam.sections[i].type === type) return exam.sections[i]; return null; }
  function testsFor(examId, level) { return KZ.tests.filter(function (t) { return t.exam === examId && !t.block && (!level || t.level === level); }); }
  function blocksFor(examId) { return KZ.tests.filter(function (t) { return t.exam === examId && t.block; }); }
  var LEVEL_ORDER5 = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
  function wordCount(s) { var m = (s || '').trim().match(/[^\s]+/g); return m ? m.length : 0; }
  function fmtDate(ts) { if (!ts) return ''; var d = new Date(ts); return d.toLocaleDateString('ru-RU') + ' ' + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); }

  /* Итог раздела для карточек: {label, cls} */
  function sectionResult(testId, sec) {
    var r = sp(testId, sec.type);
    if (!r || !r.status) return null;
    if (r.status === 'draft') return { label: T('черновик'), cls: 'mid', pct: null };
    var pct = r.total ? Math.round(100 * r.score / r.total) : null;
    var cls = pct == null ? 'good' : pct >= 80 ? 'good' : pct >= 50 ? 'mid' : 'bad';
    var sc = esc(r.score) + '/' + esc(r.total);
    var lbl = r.kind === 'points' ? sc + ' ' + T('баллов') : (sec.type === 'writing' || sec.type === 'speaking') ? T('чек-лист') + ' ' + sc : sc;
    return { label: lbl, cls: cls, pct: pct };
  }
  /* Вердикт по строгой шкале (KZ.strict): вывод об уровне считается ТОЛЬКО по разделам с автоматической проверкой
     (аудирование, чтение, лексика). Письмо и говорение оценивает сам пользователь - они показываются в списке,
     но на вывод не влияют: обещать точность там, где оценку ставит себе сам сдающий, нельзя. */
  /* Полный блок ҚАЗТЕСТ (уровень «A1–C1»): как на экзамене, уровень определяется по проценту за блок - берём высший
     уровень, порог которого пройден по нашей строгой шкале KZ.strict (на полуровень выше официальной). */
  function blockVerdict(t) {
    var sec = t.sections[0], r = sp(t.id, sec.type);
    if (!r || r.status !== 'done' || !r.total) return { block: true, done: 0, all: false, pass: false, rows: [], need: 0, autoTotal: 1 };
    var pct = Math.round(100 * r.score / r.total), lvl = null;
    LEVEL_ORDER5.forEach(function (lv) { var need = KZ.strict.pct[lv]; if (need && lv !== 'C2' && pct >= need) lvl = lv; });
    var off = 0, rows = (sec.parts || []).map(function (pt) {
      var ok = pt.questions.filter(function (q) { return (r.answers || {})[q.id] === q.answer; }).length;
      off += pt.questions.length; return { name: pt.label + ' · ' + pt.script.title, pct: Math.round(100 * ok / pt.questions.length), score: ok, total: pt.questions.length };
    });
    return { block: true, pct: pct, level: lvl, rows: rows, done: 1, all: true, pass: !!lvl && !r.practice, practice: !!r.practice, autoTotal: 1 };
  }
  function verdict(t) {
    if (t.block && !(KZ.strict && KZ.strict.pct && KZ.strict.pct[t.level])) return KZ.strict && KZ.strict.pct ? blockVerdict(t) : null;
    var need = KZ.strict && KZ.strict.pct && KZ.strict.pct[t.level]; if (!need || !t.sections.length) return null;
    var ex = KZ.exams[t.exam], rows = [], done = 0, autoTotal = 0, pass = true;
    t.sections.forEach(function (s) {
      var r = sp(t.id, s.type), es = examSection(ex, s.type) || {};
      var name = (KZ.lang === 'kk' && es.kk) || es.title || LK(KZ.sectionTypes[s.type], 'label');
      var self = s.type === 'writing' || s.type === 'speaking';
      if (!self) autoTotal++;
      if (r && r.status === 'done' && r.total) {
        var pct = Math.round(100 * r.score / r.total), ok = pct >= need && !r.practice;
        if (!self) { done++; if (!ok) pass = false; }
        rows.push({ name: name, pct: pct, ok: ok, self: self, practice: !!r.practice });
      } else { if (!self) pass = false; rows.push({ name: name, pct: null, ok: false, self: self }); }
    });
    var all = autoTotal > 0 && done === autoTotal;
    return { need: need, rows: rows, done: done, autoTotal: autoTotal, all: all, pass: pass && all };
  }
  function verdictCard(t) {
    var v = verdict(t); if (!v) return '';
    if (v.block) {
      if (!v.all) return '<div class="notice info"><b class="t">' + T('Результат') + '</b><p>' + T('Пройдите блок целиком, чтобы увидеть уровень по аудированию.') + '</p></div>';
      var hd = v.level ? T('Ваш уровень по аудированию:') + ' ' + v.level + ' (' + v.pct + ' %)' : T('Результат') + ' ' + v.pct + ' % - ' + T('ниже порога уровня A1.');
      return '<div class="notice ' + (v.pass ? 'good' : '') + '"><b class="t">' + T('Результат') + ' · ' + T('блок аудирования') + '</b><p><b>' + hd + '</b></p>' +
        (v.practice ? '<p class="small muted">' + T('тренировка без таймера - для подтверждения пройдите как на экзамене') + '</p>' : '') +
        '<ul>' + v.rows.map(function (r) { return '<li>' + esc(r.name) + ': ' + r.score + '/' + r.total + '</li>'; }).join('') + '</ul></div>' + nextSteps([variantStep(t), levelStep(t, v.pct)]);
    }
    var failed = v.rows.filter(function (r) { return r.pct != null && !r.ok && !r.self; }).map(function (r) { return r.name; }).join(', ');
    var head = v.pass ? (t.block ? T('Ваш уровень по аудированию:') : T('Ваш уровень по чтению и аудированию:')) + ' ' + t.level : v.all ? t.level + ' ' + T('— баллов не хватило в разделах:') + ' ' + failed + '.' : T('Пройдите разделы с автоматической проверкой, чтобы увидеть результат по уровню.');
    var selfNote = v.rows.some(function (r) { return r.self; }) ? '<p class="small muted">' + T('Письмо и говорение вы оцениваете сами, поэтому в вывод об уровне они не входят.') + '</p>' : '';
    return '<div class="notice ' + (v.pass ? 'good' : v.all ? '' : 'info') + '"><b class="t">' + T('Результат') + ' · ' + t.level + '</b><p><b>' + head + '</b></p>' + selfNote + '<ul>' +
      v.rows.map(function (r) { return '<li>' + esc(r.name) + ': ' + (r.pct == null ? T('не пройден') : r.pct + ' %' + (r.self ? '' : ' ' + (r.ok ? '✓' : '✗'))) + (r.self ? ' <span class="muted">· ' + T('самооценка, в вывод не входит') + '</span>' : '') + (r.practice ? ' <span class="muted">· ' + T('тренировка без таймера - для подтверждения пройдите как на экзамене') + '</span>' : '') + '</li>'; }).join('') +
      '</ul></div>' + (v.all ? nextSteps([variantStep(t), levelStep(t, Math.min.apply(null, v.rows.filter(function (r) { return !r.self; }).map(function (r) { return r.pct; })))]) : '');
  }
  function testStatus(test) {
    if (test.status === 'draft') return { label: T('в разработке'), cls: 'muted' };
    var done = 0, any = false;
    test.sections.forEach(function (s) { var r = sp(test.id, s.type); if (r && r.status === 'done') done++; if (r) any = true; });
    var v = verdict(test);
    // итог виден, как только пройдены разделы с автопроверкой: письмо и говорение - самооценка, их можно не проходить (29.10.2026)
    if (done === test.sections.length || (v && v.all)) { if (v) return { label: v.pass ? '✓ ' + (v.block ? v.level : test.level) : T('баллов не хватило'), cls: v.pass ? 'ok' : 'bad', done: done }; return { label: T('пройден'), cls: 'ok', done: done }; }
    if (any || done) return { label: done + '/' + test.sections.length + ' ' + T('разделов'), cls: 'warn', done: done };
    return { label: T('не начат'), cls: 'muted', done: 0 };
  }

  /* ---------------- что дальше: варианты, блоки аудирования, уровень выше, итог без письма ----------------
     Статистика 15.09–29.10.2026: проходят почти только вариант 1, блоки аудирования открыли один раз, письмо и говорение
     бросают чаще всего (28 и 34 %), A1 и QRT B1 сдают на 90 %+. Поэтому после раздела и на странице теста - подсказки,
     куда идти дальше. «Пройден» здесь - пройдены все разделы с автопроверкой (как в verdict). */
  function isSelf(type) { return type === 'writing' || type === 'speaking'; }
  function readyOnly(list) { return list.filter(function (x) { return x.status !== 'draft' && x.sections.length; }); }
  function autoDone(x) { var v = verdict(x); return v ? !!v.all : testStatus(x).done === x.sections.length; }
  function firstOpen(list) { return list.filter(function (x) { return !autoDone(x); })[0] || null; }
  /* тесты той же «полки»: варианты уровня или моки аудирования того же уровня */
  function pool(t, lv) { return readyOnly(t.block ? blocksFor(t.exam).filter(function (x) { return x.level === lv; }) : testsFor(t.exam, lv)); }
  /* следующий непройденный вариант: сначала идущие после текущего, потом с начала */
  function nextVariant(t) {
    var vs = pool(t, t.level), i = vs.indexOf(t); if (i < 0) return null;
    var n = firstOpen(vs.slice(i + 1).concat(vs.slice(0, i)));
    return n ? { t: n, n: vs.indexOf(n) + 1 } : null;
  }
  /* первый непройденный тест следующего уровня того же экзамена (у полного блока ҚАЗТЕСТ «A1–C1» уровня выше нет) */
  function nextLevel(t) {
    var lv = KZ.exams[t.exam].examLevels || KZ.levelOrder, i = lv.indexOf(t.level);
    for (var j = i + 1; i >= 0 && j < lv.length; j++) { var vs = pool(t, lv[j]); if (vs.length) return firstOpen(vs) || vs[0]; }
    return null;
  }
  function step(text, href, label, ghost) {
    return '<div class="nstep"><p>' + text + '</p><a class="btn small' + (ghost ? ' ghost' : '') + '" href="' + href + '">' + label + '</a></div>';
  }
  function variantStep(t) {
    var nx = nextVariant(t); if (!nx) return '';
    var kk = KZ.lang === 'kk';
    if (t.block && t.exam === 'kaztest') return step(T('Следующий блок: другие тексты и вопросы в том же формате.'), '#/test/' + nx.t.id, kk ? nx.n + '-блокқа өту' : 'Пройти блок ' + nx.n);
    if (t.block) return step(T('Следующая запись того же уровня.'), '#/test/' + nx.t.id, (kk ? 'Тыңдалым ' : 'Аудирование ') + t.level + ' · №' + nx.n);
    return step(T('Другие тексты и вопросы того же уровня: по двум-трём вариантам результат надёжнее, чем по одному.'), '#/test/' + nx.t.id, kk ? nx.n + '-нұсқаға өту' : 'Пройти вариант ' + nx.n);
  }
  /* выше 90 % в разделе с автопроверкой - уровень, похоже, лёгкий: предлагаем следующий */
  function levelStep(t, pct) {
    if (pct == null || pct <= 90) return '';
    var up = nextLevel(t); if (!up) return '';
    var kk = KZ.lang === 'kk';
    return step(T('Больше 90 % - похоже, этот уровень для вас лёгкий. Попробуйте уровень выше.'), '#/test/' + up.id, kk ? up.level + ' деңгейіне өту' : 'Перейти на ' + up.level);
  }
  /* после аудирования - блоки аудирования ҚАЗТЕСТ или записи QazResmiTest того же уровня */
  function blocksStep(t) {
    if (t.block) return '';
    var kk = KZ.lang === 'kk', bl = readyOnly(blocksFor(t.exam)); if (!bl.length) return '';
    if (t.exam === 'kaztest') {
      var o = firstOpen(bl) || bl[0], k = bl.indexOf(o) + 1;
      return step(kk ? 'Тағы ' + bl.length + ' тыңдалым блогы - емтихандағыдай: A1–A2-ден C1-ге дейін төрт мәтін, 20 тапсырма, 20 минут.'
                     : 'Ещё ' + bl.length + ' ' + plural(bl.length, 'блок', 'блока', 'блоков') + ' аудирования, как на экзамене: четыре текста от A1–A2 до C1, 20 заданий, 20 минут.',
        '#/test/' + o.id, kk ? k + '-блокты бастау' : 'Начать блок ' + k);
    }
    var ls = pool({ exam: t.exam, block: 'listening' }, t.level); if (!ls.length) return '';
    var o2 = firstOpen(ls) || ls[0];
    return step(kk ? t.level + ' деңгейінде тағы ' + ls.length + ' тыңдалым жазбасы: бір жазба, 5 тапсырма, 10 минут.'
                   : 'Ещё ' + ls.length + ' ' + plural(ls.length, 'запись', 'записи', 'записей') + ' аудирования уровня ' + t.level + ': одна запись, 5 заданий, 10 минут.',
      '#/test/' + o2.id, (kk ? 'Тыңдалым ' : 'Аудирование ') + t.level + ' · №' + (ls.indexOf(o2) + 1));
  }
  /* итог без письма и говорения: они здесь - самооценка и в вывод об уровне не входят */
  function selfLeft(t) { return t.sections.some(function (s) { var r = sp(t.id, s.type); return isSelf(s.type) && !(r && r.status === 'done'); }); }
  function resultsStep(t) {
    var v = verdict(t); if (!v || v.block || !v.all || !selfLeft(t)) return '';
    return step(T('Итог по чтению и аудированию готов. Письмо и говорение здесь - самооценка по критериям: в вывод об уровне они не входят, их можно пройти сейчас, позже или пропустить.'), '#/test/' + t.id, T('Посмотреть итог'));
  }
  function nextSteps(parts, title) {
    var h = parts.filter(Boolean).join(''); if (!h) return '';
    return '<div class="notice info nsteps"><b class="t">' + T(title || 'Что дальше') + '</b>' + h + '</div>';
  }
  /* «Насколько трудно?» - один раз на раздел теста, ответ в одно касание уходит событием difficulty (поле why).
     Что уже спросили - в localStorage, отдельно от прогресса: сброс теста вопрос не возвращает. */
  var DIFF_KEY = 'kz-trainer:diff', diffSeen = {};
  try { diffSeen = JSON.parse(localStorage.getItem(DIFF_KEY)) || {}; } catch (e) {}
  function diffAsk(t, sec, saved) {
    if (!KZ.site || !KZ.site.eventsUrl || diffSeen[t.id + '/' + sec.type]) return '';
    var pct = saved && saved.total ? Math.round(100 * saved.score / saved.total) : '';
    return '<div class="diff row" data-test="' + esc(t.id) + '" data-section="' + esc(sec.type) + '" data-pct="' + pct + '"><span class="small muted">' + T('Насколько трудно?') + '</span><span class="seg" role="group" aria-label="' + T('Насколько трудно?') + '">' +
      [['easy', T('Легко')], ['ok', T('В самый раз')], ['hard', T('Сложно')]].map(function (o) { return '<button class="cb" data-act="diff" data-v="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</span></div>';
  }

  /* ---------------- timer ---------------- */
  var timer = { iv: null, start: 0, limit: 0, el: null, onTick: null, warned: false };
  function stopTimer() { if (timer.iv) clearInterval(timer.iv); timer.iv = null; }
  function startTimer(limitSec, onTick) {
    stopTimer();
    timer.start = Date.now(); timer.limit = limitSec; timer.onTick = onTick; timer.warned = false;
    timer.iv = setInterval(tick, 500); tick();
  }
  /* объявление для скринридера (aria-live), не видно на экране */
  function announce(msg) {
    var el = document.getElementById('live'); if (!el) { el = document.createElement('div'); el.id = 'live'; el.className = 'sr'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'assertive'); document.body.appendChild(el); }
    el.textContent = ''; setTimeout(function () { el.textContent = msg; }, 50);
  }
  /* Уход из раздела до его завершения: сколько секунд провёл и сколько заданий сделал (13.11.2026). Событие section-exit:
     seconds, pct (доля заданий с ответом) и why вида «7/10»; для письма «слов N», для говорения «отвечено k/m». Раз на заход в раздел. */
  function sendExit() {
    var r = run; if (!r || r.phase !== 'run' || r.exitSent) return;
    var t = findTest(r.testId); if (!t) return;
    var sec = (t.sections || []).filter(function (x) { return x.type === r.type; })[0]; if (!sec) return;
    var total = sec.questions ? sec.questions.length : 0, ans = r.answers ? Object.keys(r.answers).length : 0, why = '';
    if (total) why = ans + '/' + total;
    else if (r.type === 'writing') why = 'слов ' + wordCount(r.text || '');
    else if (r.type === 'speaking') why = 'отвечено ' + Object.keys(r.qdone || {}).length;
    r.exitSent = true;
    track('section-exit', { test: t.id, exam: t.exam, level: t.level, section: r.type, seconds: Math.round(elapsed()), pct: total ? Math.round(100 * ans / total) : null, why: why });
  }
  addEventListener('pagehide', sendExit);
  function elapsed() { return timer.start ? (Date.now() - timer.start) / 1000 : 0; }
  function tick() {
    var el = document.getElementById('clock'); if (!el) return;
    var left = timer.limit - elapsed();
    el.textContent = left >= 0 ? mmss(left) : '−' + mmss(-left);
    el.className = 'clock' + (left < 0 ? ' over' : left < 60 ? ' warn' : '');
    el.setAttribute('aria-label', (left >= 0 ? T('осталось') : T('сверх лимита')) + ' ' + el.textContent);
    if (left < 60 && left > 0 && !timer.warned) { timer.warned = true; announce(T('Осталась одна минута.')); }
    if (timer.onTick) timer.onTick(elapsed());
    if (left <= 0 && run && run.phase === 'run' && !run.timedOut) { if (ui.practice) { if (!timer.overNoted) { timer.overNoted = true; announce(T('Время вышло. Режим тренировки: раздел остаётся открытым.')); } } else timeUp(); }
  }
  /* Время раздела вышло - раздел закрывается, как на экзамене: ответы фиксируются, письмо/говорение переходят к самопроверке */
  function timeUp() {
    var t = findTest(run.testId); if (!t) return;
    var sec = null; t.sections.forEach(function (x) { if (x.type === run.type) sec = x; }); if (!sec) return;
    run.timedOut = true; run.secondsUsed = Math.round(elapsed()); stopTimer(); stopSpeak(); stopRec(); announce(T('Время вышло') + '. ' + T('Раздел закрыт по таймеру, как на экзамене: ответы зафиксированы, оцените то, что успели.'));
    var au = document.getElementById('au'); if (au) { try { au.pause(); } catch (e) {} }
    if (qTimer) clearInterval(qTimer); if (tkTimer) clearInterval(tkTimer);
    var ta = document.getElementById('essay'); if (ta) { if (ta.getAttribute('data-task')) { run.texts = run.texts || {}; run.texts[ta.getAttribute('data-task')] = ta.value; } else run.text = ta.value; }
    if (sec.questions) { run.confirmSkip = true; submitQuiz(t, sec); return; }
    if (run.type === 'writing' && !sec.tasks && !run.promptId) { run.promptId = sec.prompts[0].id; run.text = run.text || ''; }
    if (run.type === 'speaking' && !sec.tasks && !run.setId) run.setId = sec.sets[0].id;
    run.sub = 'check'; route();
  }
  function timeUpNotice() {
    return run && run.timedOut ? '<div class="notice" role="alert"><b class="t">' + T('Время вышло') + '</b><p>' + T('Раздел закрыт по таймеру, как на экзамене: ответы зафиксированы, оцените то, что успели.') + '</p></div>' : '';
  }

  /* ---------------- TTS ---------------- */
  function kkVoices() {
    if (!window.speechSynthesis) return [];
    return speechSynthesis.getVoices().filter(function (v) { return /^kk/i.test(v.lang) || /kazakh|қазақ/i.test(v.name); });
  }
  function kkVoice() {
    var vs = kkVoices(); if (!vs.length) return null;
    var pref = state.voice; for (var i = 0; i < vs.length; i++) if (vs[i].name === pref) return vs[i];
    for (var j = 0; j < vs.length; j++) if (/natural|neural|online/i.test(vs[j].name)) return vs[j];
    return vs[0];
  }
  var ttsUtter = null;
  function speak(text, onEnd) {
    var v = kkVoice(); if (!v) return false;
    speechSynthesis.cancel();
    // Кусками по абзацам/репликам - длинные фразы некоторые движки обрывают.
    var parts = text.split(/\n+/).filter(function (x) { return x.trim(); });
    var i = 0;
    function next() {
      if (i >= parts.length) { ttsUtter = null; if (onEnd) onEnd(true); return; }
      var u = new SpeechSynthesisUtterance(parts[i++]); u.voice = v; u.lang = v.lang || 'kk-KZ'; u.rate = 0.92;
      u.onend = next; u.onerror = function () { ttsUtter = null; if (onEnd) onEnd(false); };
      ttsUtter = u; speechSynthesis.speak(u);
    }
    next(); return true;
  }
  function stopSpeak() { if (window.speechSynthesis) speechSynthesis.cancel(); ttsUtter = null; }
  if (window.speechSynthesis) speechSynthesis.onvoiceschanged = function () { if (run && run.type === 'listening' && run.phase === 'run' && !run.playing) route(); };
  var isEdge = /Edg\//.test(navigator.userAgent);

  /* ---------------- перемешивание вариантов ответа ----------------
     В данных ключ часто стоит первым. Один раз при загрузке переставляем варианты детерминированно
     (сид = id теста + id вопроса), чтобы порядок был стабилен между сессиями и разбор совпадал с сохранёнными ответами. */
  function seedOf(str) { var h = 2166136261; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function seededPerm(n, seed) { var a = []; for (var i = 0; i < n; i++) a.push(i); var x = seed || 1; for (var j = n - 1; j > 0; j--) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; var k = (x >>> 0) % (j + 1); var t = a[j]; a[j] = a[k]; a[k] = t; } return a; }
  function shuffleQuestion(q, key) {
    if (!q || q.kind === 'tf' || !q.options || q.options.length < 2 || q._shuffled) return;
    var perm = seededPerm(q.options.length, seedOf(key));
    q.options = perm.map(function (i) { return q.options[i]; });
    q.answer = perm.indexOf(q.answer); q._shuffled = true;
    q._perm = perm;   // позиция на экране → индекс в исходных данных теста (нужно статистике по дистракторам)
  }
  KZ.shuffleQuestion = shuffleQuestion;
  /* Полный блок аудирования (t.block, 10.10.2026): в разделе несколько текстов - sec.parts[{label, script, questions}].
     Для подсчёта, разбора и статистики вопросы частей собираются в общий sec.questions (те же объекты, нумерация 1…N). */
  function prepTest(t) {
    t.sections.forEach(function (sec) {
      if (sec.parts && !sec.questions) { sec.questions = []; sec.parts.forEach(function (pt) { pt.questions.forEach(function (q) { sec.questions.push(q); }); }); }
      if (!t._lite) (sec.questions || []).forEach(function (q) { shuffleQuestion(q, t.id + '/' + sec.type + '/' + q.id); });
    });
  }
  KZ.tests.forEach(prepTest);
  /* Подгрузка заданий по требованию (12.11.2026). На публичном сайте KZ.tests несёт каркасы тестов (_lite: true, tools/dump_lite.js):
     их хватает главной, странице теста и прогрессу. Полный файл tests/<id>.js вызывает KZ.testLoaded и подменяет каркас
     в том же объекте, поэтому ссылки на тест остаются верными. В лаборатории и автономной сборке каркасов нет. */
  KZ.testLoaded = function (full) {
    prepTest(full);
    var old = findTest(full.id);
    if (!old) { KZ.tests.push(full); return; }
    Object.keys(old).forEach(function (k) { delete old[k]; });
    Object.keys(full).forEach(function (k) { old[k] = full[k]; });
  };
  function loadTests(ids, cb) {
    ids = ids.filter(function (id) { var t = findTest(id); return t && t._lite; });
    var left = ids.length, ok = true;
    if (!left) return cb(true);
    function done() { if (--left === 0) cb(ok); }
    ids.forEach(function (id) {
      var s = document.createElement('script');
      s.src = 'tests/' + id + '.js?v=' + (KZ.testsRev || '');
      s.onload = function () { var t = findTest(id); if (!t || t._lite) ok = false; done(); };
      s.onerror = function () { ok = false; done(); };
      document.head.appendChild(s);
    });
  }
  KZ.loadTests = loadTests;
  /* что нужно загрузить для страницы: раздел теста - сам тест, экспресс-тест - варианты 04-05 экзамена (из них он берёт вопросы) */
  function lazyNeed(p) {
    var t = p[0] === 'test' && p[2] ? findTest(p[1]) : null;
    if (t) return t._lite ? [t.id] : [];
    if (p[0] === 'express' && KZ.exams[p[1]]) return KZ.tests.filter(function (x) { return x._lite && x.exam === p[1] && !x.block && /-0[45]$/.test(x.id); }).map(function (x) { return x.id; });
    return [];
  }
  var lazyFail = null;
  if (KZ.courses) Object.keys(KZ.courses).forEach(function (lv) { KZ.courses[lv].topics.forEach(function (tp) {
    tp.grammar.forEach(function (g) { g.tasks.forEach(function (x, i) { shuffleQuestion(x, lv + '/' + g.id + '/' + i); }); });
    tp.texts.forEach(function (tx) { tx.questions.forEach(function (x, i) { shuffleQuestion(x, lv + '/' + tx.id + '/' + i); }); });
  }); });

  /* ---------------- router ---------------- */
  var run = null; // runtime state of the open section
  var qTimer = null; // per-question timer in speaking
  var tkTimer = null; // per-task timer in speaking (tasks)
  var extRoutes = [];
  KZ.registerRoute = function (fn) { extRoutes.push(fn); };
  var extRun = {};
  KZ.run = function () { return extRun; };
  KZ.resetRun = function (init) { extRun = init || {}; return extRun; };
  KZ.route = function () { route(); };
  KZ.speak = function (text) { return speak(text); };
  KZ.getUi = function () { return ui; };   // настройки интерфейса для голосового гида (src/guide.js)
  KZ.setUi = function (k, v) { ui[k] = v; saveUi(); };
  var lastHash = null;
  /* селектор, по которому вернуть фокус после перерисовки той же страницы */
  function focusKey(el) {
    if (!el || el === document.body) return null;
    if (el.tagName === 'INPUT' && el.name) return 'input[name="' + el.name + '"][value="' + el.value + '"]';
    if (el.id) return '#' + el.id;
    var b = el.closest('[data-act]'); if (!b) return null;
    var s = '[data-act="' + b.getAttribute('data-act') + '"]', s2 = s;
    ['data-v', 'data-i', 'data-task', 'data-q', 'data-test', 'data-href', 'data-name', 'data-key', 'data-check'].forEach(function (a) { if (b.hasAttribute(a)) s += '[' + a + '="' + b.getAttribute(a).replace(/"/g, '') + '"]'; });
    return s + ',' + s2;
  }
  function route() {
    var h = location.hash.replace(/^#\/?/, '');
    var p = h.split('/').filter(Boolean);
    var samePage = lastHash === h; lastHash = h;
    var sameSection = run && p[0] === 'test' && p[1] === run.testId && p[2] === run.type;
    if (!sameSection) { sendExit(); stopTimer(); if (qTimer) clearInterval(qTimer); if (tkTimer) clearInterval(tkTimer); run = null; stopSpeak(); stopRec(); }
    var need = lazyNeed(p);
    if (need.length) {
      var box = document.getElementById('app'), bar = topbar([{ label: T('Хаб'), href: '#/' }]);
      if (lazyFail === h) box.innerHTML = bar + '<h1>' + T('Не удалось загрузить задания') + '</h1><p class="lede">' + T('Проверьте соединение и попробуйте ещё раз.') + '</p><div class="actions"><button class="btn" data-act="lazy-retry">' + T('Повторить') + '</button></div>';
      else { box.innerHTML = bar + '<p class="lede" role="status">' + T('Загружаем задания…') + '</p>'; loadTests(need, function (ok) { lazyFail = ok ? null : h; if (lastHash === h) route(); }); }
      if (!samePage) window.scrollTo(0, 0);
      return;
    }
    var app = document.getElementById('app');
    var html;
    var extHtml = null;
    for (var ei = 0; ei < extRoutes.length && extHtml == null; ei++) extHtml = extRoutes[ei](p);
    if (extHtml != null) { run = null; html = extHtml; }
    else if (p[0] === 'sources') html = viewSources();
    else if (p[0] === 'progress' && !p[1]) html = viewProgress();
    else if (p[0] === 'konkurs' && !p[1]) html = viewKonkurs();
    else if (p[0] === 'exam' && KZ.exams[p[1]]) html = viewExam(KZ.exams[p[1]]);
    else if (p[0] === 'test' && findTest(p[1]) && !p[2]) html = viewTest(findTest(p[1]));
    else if (p[0] === 'test' && findTest(p[1]) && p[2]) html = viewSection(findTest(p[1]), p[2]);
    else if (p.length && p[0] !== 'main') html = viewNotFound(h);
    else html = viewHub();
    var auId = run && run.playing ? (run.playing === true ? 'au' : 'au' + String(run.playing).slice(1)) : null;
    var keepAu = sameSection && auId ? document.getElementById(auId) : null; // не прерывать звучащее аудио при перерисовке (язык, настройки, транскрипт)
    var fk = samePage ? focusKey(document.activeElement) : null, sy = window.scrollY;
    app.innerHTML = html;
    if (keepAu) { var na = document.getElementById(auId); if (na && na !== keepAu) na.parentNode.replaceChild(keepAu, na); }
    if (samePage) { window.scrollTo(0, sy); if (fk) { var fe = null; try { fe = document.querySelector(fk); } catch (e) {} if (fe) try { fe.focus({ preventScroll: true }); } catch (e2) {} } }
    else window.scrollTo(0, 0);
    if (run && run.afterRender) run.afterRender();
    fillRecSlots();
    if (p[0] === 'progress') wrFill();
    pageTitle(p);
    trackPage(h || '');
  }
  /* заголовок вкладки по странице (12.11.2026): в истории и закладках страницы различаются; на главной остаётся заголовок из <head> */
  var baseTitle = document.title;
  function pageTitle(p) {
    var h1 = document.querySelector('#app h1'), t = h1 && h1.textContent.trim();
    document.title = p.length && p[0] !== 'main' && t ? t + ' · Qazaq Trainer' : baseTitle;
  }
  window.addEventListener('hashchange', function () { if (location.hash === '#main') return; route(); });
  /* ссылка «К содержимому»: фокус на начало контента без смены маршрута (иначе роутер перерисовал бы хаб и сбросил раздел) */
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a.skip'); if (!a) return;
    e.preventDefault(); var m = document.getElementById('main'); if (m) { m.setAttribute('tabindex', '-1'); m.focus(); m.scrollIntoView(); }
  });
  function viewNotFound(h) {
    return topbar([{ label: T('Хаб'), href: '#/' }, { label: T('Страница не найдена') }]) +
      '<div class="kicker">404</div><h1>' + T('Страница не найдена') + '</h1><p class="lede">' + T('Такого адреса нет:') + ' <code>#/' + esc(h) + '</code></p>' +
      '<div class="actions"><a class="btn" href="#/">' + T('На хаб') + '</a></div>';
  }

  function crumbs(items) {
    var out = [];
    items.forEach(function (it, i) {
      if (i) out.push('<span class="sep">/</span>');
      out.push(it.href ? '<a href="' + it.href + '">' + esc(it.label) + '</a>' : '<b>' + esc(it.label) + '</b>');
    });
    return '<div class="crumbs">' + out.join('') + '</div>';
  }
  /* Обратная связь: кнопка в углу на каждой странице. Свободный текст - на случай, когда дело не в конкретном
     вопросе: съехала вёрстка, не играет аудио, опечатка в диалоге, предложение. Вместе с текстом уходит адрес
     страницы и строка браузера - без них «у меня не открывается» невозможно разобрать. */
  // ссылка на страницу «Какие данные мы собираем» (docs/privacy/) - только там, где сайт опубликован; в автономном dist её нет
  function privacyLink() {
    return KZ.site && KZ.site.siteUrl && KZ.site.build !== 'inline' ? ' <a href="' + esc(KZ.site.siteUrl) + 'privacy/" target="_blank" rel="noopener">' + T('Какие данные мы собираем') + '</a>' : '';
  }
  var fbCtx = null;   // если форму открыли из жалобы на вопрос - сюда кладётся его контекст
  function feedbackWidget() {
    if (!(KZ.site && KZ.site.eventsUrl)) return '';
    return '<div class="fb" id="fb">' +
      '<button class="btn small fb-tab" data-act="fb-open">' + T('Сообщить об ошибке') + '</button>' +
      '<div class="fb-panel" hidden>' +
        '<div class="row spread"><b>' + T('Ошибка или предложение') + '</b>' +
        '<button class="btn ghost small" data-act="fb-close" aria-label="' + T('Закрыть') + '">✕</button></div>' +
        '<p class="small muted" id="fb-ctx"></p>' +
        '<textarea id="fb-text" rows="4" placeholder="' + T('Что не так или что улучшить? Чем конкретнее, тем быстрее починим.') + '"></textarea>' +
        '<div class="actions"><button class="btn small" data-act="fb-send">' + T('Отправить') + '</button>' +
        '<span class="hint" id="fb-msg" role="status"></span></div>' +
        '<p class="small muted">' + T('Отправляется текст, адрес страницы и название браузера. Имени и почты не спрашиваем - ответить не сможем, но прочитаем всё.') + privacyLink() + '</p>' +
      '</div></div>';
  }
  function topbar(items, right) {
    return '<a class="skip" href="#main">' + T('К содержимому') + '</a><div class="topbar"><nav aria-label="' + T('Навигация') + '">' + crumbs(items) + '</nav><div class="row">' + (right || '') + uiButtons() + '</div></div>' + uiPanel() + feedbackWidget() + '<div id="main"></div>';
  }

  /* ---------------- views: hub ---------------- */
  function viewHub() {
    var cards = KZ.examOrder.map(function (eid) {
      var ex = KZ.exams[eid];
      var rows = (ex.examLevels || KZ.levelOrder).map(function (lv) {
        var tests = testsFor(eid, lv);
        var t = firstOpen(readyOnly(tests)) || tests[0], ti = tests.indexOf(t);   // строка ведёт на первый непройденный вариант
        var st = t ? testStatus(t) : { label: T('нет теста'), cls: 'muted' };
        var href = t && t.status !== 'draft' ? '#/test/' + t.id : '#/exam/' + eid;
        // несколько вариантов уровня: чипы «1 · 2 · 3» со статусом каждого
        var chips = tests.length > 1 ? '<span class="variants">' + tests.map(function (x, i) { var sx = testStatus(x); return '<span class="vchip ' + sx.cls + '" role="link" tabindex="0" data-act="go" data-href="#/test/' + x.id + '" title="' + esc(LK(x, 'title')) + ' · ' + esc(sx.label) + '">' + (i + 1) + '</span>'; }).join('') + '</span>' : '';
        return '<a class="level-row' + (t && t.status === 'draft' ? ' draft' : '') + '" href="' + href + '">' +
          '<span class="lvl">' + lv + '</span>' +
          // 19.09.2026: статус - в строке с названием, номера вариантов - столбиком справа, чтобы описанию оставалась ширина
          '<span><div class="nm hub-nm"><span>' + esc(LK(KZ.levels[lv], 'name')) + (tests.length > 1 ? ' <span class="muted small">· ' + tests.length + ' ' + plural(tests.length, T('вариант'), T('варианта'), T('вариантов')) + '</span>' : '') + '</span><span class="badge ' + st.cls + '">' + st.label + '</span></div><div class="dsc">' + (ti > 0 ? '<b>' + (KZ.lang === 'kk' ? (ti + 1) + '-нұсқа' : 'Вариант ' + (ti + 1)) + ':</b> ' : '') + esc(t ? LK(t, 'summary') : '') + '</div></span>' +
          '<span class="st hub-st">' + chips + '</span></a>';
      }).join('');
      return '<div class="exam-card-wrap"><a class="exam-card" href="#/exam/' + eid + '">' +
        '<div class="row spread"><span class="badge exam">' + esc(ex.kicker) + '</span>' +
        (ex.verified ? '<span class="badge ok">' + T('структура подтверждена') + '</span>' : '<span class="badge warn">' + T('структура не подтверждена') + '</span>') + '</div>' +
        '<div class="name">' + esc(ex.name) + '</div><p class="tag">' + esc(LK(ex, 'tagline')) + '</p></a>' +
        '<div class="levels" style="margin-top:10px">' + rows + blockRow(eid) + '</div></div>';
    }).join('');

    return topbar([{ label: T('Хаб') }], '<a class="btn ghost small" href="#/progress">' + T('Мой прогресс') + '</a>') +
      '<div class="kicker">' + T('Qazaq trainer · тренажёр') + '</div>' +
      '<h1>' + T('Подготовка к государственным экзаменам по казахскому языку') + '</h1>' +
      '<p class="lede">' + T('Два экзамена, уровни от A1 до C2, варианты пробного теста на каждый уровень.') + socialLine() + '</p>' +
      (KZ.expressCard ? KZ.expressCard('hub') : '') +   // экспресс-тест «Узнать уровень за 10 минут» - первой карточкой (src/express.js)
      courseCards() +
      '<section><div class="kicker" style="margin-bottom:8px">' + T('Экзамены') + '</div><h2>' + T('Мок-тесты по уровням') + '</h2><p class="sub">' + T('Варианты мок-теста на каждую пару «экзамен × уровень», формат и хронометраж - по официальным документам.') + '</p><div class="grid2">' + cards + '</div></section>' +
      '<section><div class="kicker" style="margin-bottom:8px">' + T('Шкала') + '</div><h2>' + T('Как отличаются уровни в тренажёре') + '</h2>' +
      '<p class="sub">' + T('Объём лексики - по методике ҚАЗТЕСТ (testcenter.kz). Остальное - рабочие критерии дифференциации заданий, а не официальные требования.') + '</p>' +
      '<div class="ladder">' + KZ.levelOrder.map(function (lv) { var L = KZ.levels[lv]; return '<div class="rung"><div class="rung-head"><span class="rung-level">' + lv + '</span><span><span class="rung-name">' + esc(LK(L, 'name')) + '</span><span class="rung-units">' + esc(LK(L, 'units')) + '</span></span></div><p class="rung-focus">' + esc(LK(L, 'focus')) + '</p></div>'; }).join('') + '</div></section>' +
      '<footer><p><a href="#/sources">' + T('Литература и источники') + '</a>' + (KZ.site && KZ.site.feedbackTelegram ? ' · <a href="https://t.me/' + esc(KZ.site.feedbackTelegram) + '" target="_blank" rel="noopener">' + T('Написать в Telegram') + '</a>' : '') + remindCta('footer') + (KZ.site && KZ.site.supportEmail ? ' · ' + T('Почта:') + ' <a href="mailto:' + esc(KZ.site.supportEmail) + '">' + esc(KZ.site.supportEmail) + '</a>' : '') + legalLinks() + (KZ.site && KZ.site.siteUrl && location.protocol !== 'https:' && location.hostname !== 'localhost' ? ' · <a href="' + esc(KZ.site.siteUrl) + '" target="_blank" rel="noopener">' + T('Открыть сайт отдельной вкладкой') + '</a>' : '') + '</p>' + T('Форматы заданий везде - рабочая реконструкция по опубликованной структуре тестов, а не копия реального интерфейса. Подтверждённые и неподтверждённые факты помечены на странице каждого экзамена.') + '<p class="small muted">' + T('Qazaq Trainer - независимый тренажёр. Он не связан с Национальным центром тестирования и организаторами ҚАЗТЕСТ и QazResmiTest; названия экзаменов указаны только для того, чтобы описать, к чему готовят задания.') + '</p>' + (KZ.site && (KZ.site.eventsUrl || KZ.site.analyticsSnippet) ? '<p class="small muted">' + T('Мы считаем обезличенную статистику: какие разделы открывают и какие ответы выбирают. Без cookies, без регистрации, без личных данных - ответы нужны, чтобы находить неудачные вопросы и чинить их.') + privacyLink() + '</p>' : '') + '</footer>';
  }
  /* документы сайта: конфиденциальность и условия лежат статическими страницами рядом с сайтом (01.11.2026) */
  function legalLinks() {
    if (!(KZ.site && KZ.site.siteUrl) || KZ.site.build === 'inline') return '';
    var base = '/';   // страницы лежат в корне и сайта, и лаборатории (в виде «сайт» лаборатория отдаёт их из /_site)
    return ' · <a href="' + base + 'privacy/">' + T('Конфиденциальность') + '</a> · <a href="' + base + 'terms/">' + T('Условия и авторские права') + '</a> · © 2026 Qazaq Trainer';
  }
  /* Строка «Блоки аудирования» на хабе: отдельные моки только аудирования в формате экзамена. */
  function blockRow(eid) {
    var bl = blocksFor(eid); if (!bl.length) return '';
    var full = eid === 'kaztest';
    var chips;
    /* ҚАЗТЕСТ: 30 номеров сеткой выглядели тяжело рядом с соседними строками (29.10.2026) - показываем пятёрки «1–5» … «26–30»
       сеткой 3×2, как уровни QazResmiTest. Кнопка ведёт на первый непройденный блок пятёрки, цвет - сколько пройдено. */
    var group = function (label, ts) {
      var done = ts.filter(function (x) { var r = sp(x.id, 'listening'); return r && r.status === 'done'; });
      var next = ts.filter(function (x) { return done.indexOf(x) < 0; })[0] || ts[0];
      var cls = done.length === ts.length ? 'ok' : done.length ? 'warn' : 'muted';
      return '<span class="vchip vchip-lv ' + cls + '" role="link" tabindex="0" data-act="go" data-href="#/test/' + next.id + '" title="' + label + ' · ' + T('пройдено') + ' ' + done.length + ' ' + T('из') + ' ' + ts.length + '">' + label + '</span>';
    };
    if (full) {
      var packs = [];
      for (var k = 0; k < bl.length; k += 5) packs.push(group((k + 1) + '–' + Math.min(k + 5, bl.length), bl.slice(k, k + 5)));
      chips = '<span class="variants v-grid v-lv">' + packs.join('') + '</span>';
    } else {
      /* QazResmiTest: по моку на уровень было бы 36 кнопок - показываем уровни (11.10.2026). Кнопка ведёт на первый
         непройденный мок уровня, цвет - сколько пройдено: ничего / часть / все. */
      chips = '<span class="variants v-grid v-lv">' + LEVEL_ORDER5.map(function (lv) {
        var ts = bl.filter(function (x) { return x.level === lv; }); return ts.length ? group(lv, ts) : '';
      }).join('') + '</span>';
    }
    return '<a class="level-row" href="#/exam/' + eid + '"><span class="lvl lvl-au">' + T('Ауд.') + '</span><span><div class="nm hub-nm"><span>' + T('Блоки аудирования') + ' <span class="muted small">· ' + bl.length + '</span></span></div><div class="dsc">' +
      (full ? T('Как на экзамене: четыре текста от A1–A2 до C1, 20 заданий, 20 минут. Уровень - по проценту за блок.') : T('Раздел аудирования в формате экзамена по уровням: одна запись, 5 заданий, 10 минут.')) +
      '</div></span><span class="st hub-st">' + chips + '</span></a>';
  }
  function courseCards() {
    if (!KZ.courses) return '';
    var keys = Object.keys(KZ.courses); if (!keys.length) return '';
    return '<section><div class="kicker" style="margin-bottom:8px">' + T('Курс') + '</div><h2>' + T('Учебная программа по уровням') + '</h2><p class="sub">' + T('Программа построена на нашей методологии, разработанной с опорой на официальный лексический минимум ҰТО и типовые учебники уровней; по каждой теме - карточки слов, грамматика с заданиями, тексты с вопросами и итоговый тест.') + '</p><div class="grid2">' + keys.map(function (k) {
      var c = KZ.courses[k], pr = KZ.courseProgress ? KZ.courseProgress(c) : null;
      return '<a class="exam-card" href="#/course/' + k + '"><div class="row spread"><span class="badge level">' + k + '</span>' + (pr ? '<span class="badge ' + (pr.done ? 'ok' : 'muted') + '">' + pr.done + ' / ' + pr.topics + ' ' + T('тем') + '</span>' : '') + '</div><div class="name">' + esc(c.title) + ' · ' + esc(c.kk) + '</div><p class="tag">' + c.topics.length + ' ' + T('тем') + ' · ' + (c.stats.uniqueWords || c.stats.words) + ' ' + T('слов') + (c.coverage ? ' (' + LK(c, 'coverage') + ')' : '') + ' · ' + c.stats.grammar + ' ' + plural(c.stats.grammar, T('грамматическая тема'), T('грамматические темы'), T('грамматических тем')) + ' · ' + c.stats.texts + ' ' + T('текстов') + (c.stats.textsWithQuestions != null ? ', ' + T('с вопросами') + ' ' + c.stats.textsWithQuestions : '') + (pr && pr.known ? ' · ' + T('выучено') + ' ' + pr.known : '') + '</p></a>';
    }).join('') + '</div></section>';
  }
  /* Перенос прогресса по коду: сайт кладёт текущий прогресс в приёмник статистики и показывает код из 8 знаков,
     на другом устройстве код вводят - прогресс переезжает. Аккаунта не нужно, личных данных в прогрессе нет,
     запись живёт сутки. Без настроенного eventsUrl блок не показывается: складывать некуда. */
  function syncPanel() {
    if (!KZ.site || !KZ.site.eventsUrl) return '';
    return '<div class="block io"><h3>' + T('Код переноса') + '</h3>' +
      '<p class="small muted">' + T('Получите код на этом устройстве и введите его на другом - прогресс переедет. Код действует 24 часа, входить никуда не нужно.') + '</p>' +
      '<div class="actions"><button class="btn small" data-act="sync-make">' + T('Получить код') + '</button>' +
      '<input id="sync-code" class="code-in" maxlength="9" autocomplete="off" spellcheck="false" placeholder="' + T('Код с другого устройства') + '" aria-label="' + T('Код с другого устройства') + '">' +
      '<button class="btn secondary small" data-act="sync-use">' + T('Перенести сюда') + '</button>' +
      '<span class="hint" id="sync-msg" role="status" aria-live="polite"></span></div></div>';
  }
  function ioPanel() {
    return '<div class="block io"><h3>' + T('Экспорт и импорт прогресса') + '</h3>' +
      '<p class="small muted">' + T('Скопируйте JSON и сохраните где удобно; на другом устройстве вставьте его в поле и нажмите «Импортировать». Импорт заменяет текущий прогресс.') + '</p>' +
      '<textarea id="io-text">' + esc(JSON.stringify(state)) + '</textarea>' +
      '<div class="actions"><button class="btn small" data-act="io-copy">' + T('Скопировать') + '</button><button class="btn secondary small" data-act="io-import">' + T('Импортировать из поля') + '</button><button class="btn danger small" data-act="io-reset">' + T('Сбросить весь прогресс') + '</button><span class="hint" id="io-msg" role="status" aria-live="polite"></span></div>' + (WR_ON ? '<div id="io-ask"></div>' : '') + '</div>';
  }

  /* ---------------- views: exam ---------------- */
  function viewExam(ex) {
    var stages = ex.sections.map(function (s) {
      return '<div class="stage' + (s.hypothetical ? ' locked' : '') + '"><div class="stage-num">' + s.num + '</div><div><p class="stage-name">' + esc(KZ.lang === 'kk' ? s.kk : s.title) + (KZ.lang === 'kk' ? '' : ' <span class="muted small">' + esc(s.kk) + '</span>') + (s.hypothetical ? ' <span class="badge warn">' + T('гипотеза') + '</span>' : '') + '</p><p class="stage-desc">' + esc(LK(s, 'desc')) + '</p>' + tipsInline(s) + '</div>' +
        '<div class="stage-meta"><div class="stage-time">' + (s.minutes == null ? '—' : esc(s.minutes) + ' ' + T('мин')) + '</div><div class="stage-tasks">' + esc(LK(s, 'tasks')) + '</div></div></div>';
    }).join('');
    var levels = (ex.examLevels || KZ.levelOrder).map(function (lv) {
      var tests = testsFor(ex.id, lv);
      return tests.map(function (t) {
        var st = testStatus(t);
        var href = t.status === 'draft' ? '#/exam/' + ex.id : '#/test/' + t.id;
        return '<a class="level-row' + (t.status === 'draft' ? ' draft' : '') + '" href="' + href + '"><span class="lvl">' + lv + '</span><span><div class="nm">' + esc(LK(t, 'title')) + ' · ' + esc(LK(KZ.levels[lv], 'name')) + '</div><div class="dsc">' + esc(LK(t, 'summary')) + '</div></span><span class="st"><span class="badge ' + st.cls + '">' + st.label + '</span></span></a>';
      }).join('');
    }).join('');
    return topbar([{ label: T('Хаб'), href: '#/' }, { label: ex.short }]) +
      '<div class="kicker">' + esc(ex.kicker) + '</div><h1>' + esc(ex.name) + '</h1><p class="lede">' + esc(LK(ex, 'tagline')) + '</p>' +
      '<div class="notice ' + (ex.verified ? 'good' : '') + '"><b class="t">' + (ex.verified ? T('Подтверждено') : T('Не подтверждено')) + '</b><p>' + esc(LK(ex, 'verifiedNote')) + '</p></div>' +
      (KZ.expressCard ? KZ.expressCard('exam', ex.id) : '') + blocksCallout(ex) +
      '<section><h2>' + T('Структура теста') + '</h2><p class="sub">' + (ex.verified ? T('По официальному описанию.') : T('Рабочая гипотеза по вторичным источникам - звёздочкой помечены цифры, требующие сверки.')) + '</p>' +
      '<div class="stages">' + stages + (ex.totalMinutes ? '<div class="stages-total"><span>' + T('Итого') + '</span><b>' + ex.totalMinutes + ' ' + T('минут') + ' · ' + ex.sections.length + ' ' + (ex.sections.length === 4 ? T('блока') : T('разделов')) + (ex.totalTasks ? ' · ' + ex.totalTasks + ' ' + T('задания') : '') + '</b></div>' : '') + '</div>' +
      (ex.mockNote ? '<p class="small muted mt">' + esc(LK(ex, 'mockNote')) + '</p>' : '') + '</section>' +
      (ex.scoring ? scoringTable(ex) : '') +
      ('<section><h2>' + T('Что официально не опубликовано') + '</h2><div class="notice"><b class="t">' + T('Рабочая реконструкция') + '</b><ul>' + ((KZ.lang === 'kk' && ex.unverified_kk) || ex.unverified).map(function (u) { return '<li>' + esc(u) + '</li>'; }).join('') + '</ul></div></section>') +
      '<section><h2>' + T('Мок-тесты') + '</h2><div class="levels">' + levels + '</div></section>' +
      (blocksFor(ex.id).length ? '<section id="blocks"><h2>' + T('Блоки аудирования') + '</h2><div class="levels">' + blocksFor(ex.id).map(function (t) {
        var st = testStatus(t);
        return '<a class="level-row" href="#/test/' + t.id + '"><span class="lvl">' + esc(t.level === 'A1–C1' ? T('Ауд.') : t.level) + '</span><span><div class="nm">' + esc(LK(t, 'title')) + '</div><div class="dsc">' + esc(LK(t, 'summary')) + '</div></span><span class="st"><span class="badge ' + st.cls + '">' + st.label + '</span></span></a>';
      }).join('') + '</div></section>' : '') +
      '<footer>' + T('Источники:') + '<ul class="srclist">' + ex.sources.map(function (s) { return '<li><a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(LK(s, 'title')) + '</a></li>'; }).join('') + '</ul></footer>';
  }

  /* Блоки аудирования на странице экзамена - сразу под заголовком, а не в самом низу (29.10.2026: их не находили) */
  function blocksCallout(ex) {
    var bl = readyOnly(blocksFor(ex.id)); if (!bl.length) return '';
    var kk = KZ.lang === 'kk', full = ex.id === 'kaztest', o = firstOpen(bl) || bl[0];
    var txt = full ? (kk ? bl.length + ' тыңдалым блогы - емтихандағыдай: A1–A2-ден C1-ге дейін төрт мәтін, 20 тапсырма, 20 минут. Деңгей блок бойынша пайызбен анықталады.'
                         : bl.length + ' ' + plural(bl.length, 'блок', 'блока', 'блоков') + ' аудирования, как на экзамене: четыре текста от A1–A2 до C1, 20 заданий, 20 минут. Уровень - по проценту за блок.')
                   : (kk ? 'Деңгейлер бойынша ' + bl.length + ' тыңдалым жазбасы: бір жазба, 5 тапсырма, 10 минут.'
                         : bl.length + ' ' + plural(bl.length, 'запись', 'записи', 'записей') + ' аудирования по уровням: одна запись, 5 заданий, 10 минут.');
    return '<div class="notice info"><b class="t">' + T('Блоки аудирования') + '</b><p>' + txt + '</p><p class="row">' +
      (full ? '<a class="btn small" href="#/test/' + o.id + '">' + (kk ? (bl.indexOf(o) + 1) + '-блокты бастау' : 'Начать блок ' + (bl.indexOf(o) + 1)) + '</a>' : '') +
      '</p></div>';
  }

  /* ---------------- views: test ---------------- */
  /* Объём раздела на странице теста: у разделов с вопросами показываем, сколько их в этом моке, а официальный объём
     экзамена - справкой. Раньше показывался только официальный («20 заданий · 20 баллов»), и мок из 5 вопросов
     выглядел недогрузившимся. */
  function stageTasks(s, es) {
    var official = LK(es, 'tasks') || '';
    if (!s.questions) return esc(official);
    var n = s.questions.length;
    var mine = n + ' ' + T('заданий') + (s.pointsPerTask ? ' · ' + n * s.pointsPerTask + ' ' + T('баллов') : '');
    return esc(mine) + (official && official.indexOf(String(n) + ' ') !== 0 ? '<br><span class="muted">' + T('на экзамене:') + ' ' + esc(official) + '</span>' : '');
  }
  function viewTest(t) {
    var ex = KZ.exams[t.exam];
    var st = testStatus(t);
    var stages = t.sections.map(function (s, i) {
      var es = examSection(ex, s.type) || {};
      var r = sectionResult(t.id, s);
      var meta = es.num || ('0' + (i + 1));
      return '<a class="stage" href="#/test/' + t.id + '/' + s.type + '"><div class="stage-num">' + meta + '</div><div><p class="stage-name">' + esc((KZ.lang === 'kk' && es.kk) || es.title || LK(KZ.sectionTypes[s.type], 'label')) + '</p><p class="stage-desc">' + esc(LK(s, 'intro')).slice(0, 140) + '…</p></div>' +
        '<div class="stage-meta"><div class="stage-time">' + s.minutes + ' ' + T('мин') + '</div><div class="stage-tasks">' + stageTasks(s, es) + '</div>' +
        (r ? '<div class="stage-score ' + r.cls + '">' + esc(r.label) + '</div>' : '<div class="stage-score muted">' + T('не пройден') + '</div>') + '</div></a>';
    }).join('');
    var total = t.sections.reduce(function (a, s) { return a + (s.minutes || 0); }, 0);
    return topbar([{ label: T('Хаб'), href: '#/' }, { label: ex.short, href: '#/exam/' + ex.id }, { label: t.level + ' · ' + LK(t, 'title') }],
        '<span class="badge level">' + t.level + '</span><span class="badge ' + st.cls + '">' + st.label + '</span>') +
      '<div class="kicker">' + esc(ex.kicker) + ' · ' + (t.block ? T('блок аудирования') + ' · ' : '') + T('уровень') + ' ' + t.level + '</div><h1>' + esc(LK(t, 'title')) + (KZ.levels[t.level] ? ' - ' + esc(LK(KZ.levels[t.level], 'name')) : '') + '</h1>' +
      verdictCard(t) +
      '<div class="stages">' + stages + '<div class="stages-total"><span>' + T('Итого') + '</span><b>' + total + ' ' + T('минут') + ' · ' + t.sections.length + (t.sections.length === 4 ? ' ' + T('блока') : ' ' + T('разделов')) + '</b></div></div>' +
      '<div class="actions"><button class="btn danger small" data-act="reset-test" data-test="' + t.id + '">' + T('Сбросить результаты этого теста') + '</button>' +
      (tp(t.id).updatedAt ? '<span class="hint">' + T('последнее изменение:') + ' ' + fmtDate(tp(t.id).updatedAt) + '</span>' : '') + '</div>';
  }

  /* ---------------- views: section ---------------- */
  function viewSection(t, type) {
    var sec = null; t.sections.forEach(function (s) { if (s.type === type) sec = s; });
    if (!sec) return viewTest(t);
    var ex = KZ.exams[t.exam];
    var es = examSection(ex, type) || {};
    var saved = sp(t.id, type);
    if (run && run.phase === 'review' && !(saved && saved.status === 'done')) run.phase = 'ready';   // результат стёрли в другой вкладке
    if (!run || run.testId !== t.id || run.type !== type) {
      run = { testId: t.id, type: type, phase: saved && saved.status === 'done' ? 'review' : 'ready', answers: {}, sub: 'script' };
      if (saved && saved.status === 'draft') { run.phase = 'run'; run.resume = true; if (saved.answers) run.answers = Object.assign({}, saved.answers); if (saved.playsUsed != null) run.playsUsed = saved.playsUsed; }
    }
    var head = topbar([{ label: T('Хаб'), href: '#/' }, { label: ex.short, href: '#/exam/' + ex.id }, { label: t.level + ' · ' + LK(t, 'title'), href: '#/test/' + t.id }, { label: (KZ.lang === 'kk' && es.kk) || es.title || type }],
      '<span class="badge level">' + t.level + '</span>' + sectionDots(t, type));
    var title = '<div class="kicker">' + T('Раздел') + ' ' + (es.num || '') + ' · ' + es.kk + '</div><h1>' + esc((KZ.lang === 'kk' && es.kk) || es.title || LK(KZ.sectionTypes[type], 'label')) + '</h1>' +
      '<p class="lede' + (run.phase === 'ready' ? '' : ' hintx') + '">' + esc(LK(sec, 'intro')) + '</p>';
    title += timeUpNotice();
    var body;
    if (run.phase === 'ready') body = viewReady(t, sec, es);
    else if (run.phase === 'review') body = viewReview(t, sec, es, saved);
    else body = ({ listening: runListening, lexis: runQuiz, reading: runQuiz, writing: runWriting, speaking: runSpeaking })[type](t, sec, es);
    return head + title + body;
  }
  function sectionDots(t, cur) {
    return '<span class="progress-dots">' + t.sections.map(function (s) { var r = sp(t.id, s.type); return '<i class="' + (r && r.status === 'done' ? 'done' : r ? 'part' : '') + (s.type === cur ? ' cur' : '') + '" title="' + esc(LK(KZ.sectionTypes[s.type], 'label')) + '"></i>'; }).join('') + '</span>';
  }
  /* Банк лайфхаков по разделам (01.11.2026): перед каждым подходом показывается один, при следующем заходе в раздел - следующий.
     Счётчик по разделам лежит в localStorage отдельно от прогресса. Казахские строки ждут носителя: tools/kk-review-lifehacks-2026-11-01.md */
  var HACKS = {
    lexis: [
      ['Не знаете слово: отбросьте варианты, которые не подходят по окончанию или по смыслу, и выберите из оставшихся. На одно задание не больше минуты.', 'Сөзді білмесеңіз: жалғауы не мағынасы сай келмейтін нұсқаларды алып тастап, қалғанынан таңдаңыз. Бір тапсырмаға бір минуттан артық жұмсамаңыз.'],
      ['Читайте предложение целиком, а не только слово с пропуском: окончание часто подсказывает соседнее слово.', 'Сөйлемді түгел оқыңыз, тек бос орыны бар сөзді емес: жалғауды көбіне көрші сөз айтып тұрады.'],
      ['Окончание проверяйте по гармонии гласных: суффикс подбирается под последнюю гласную корня.', 'Жалғауды дыбыстар үндестігі бойынша тексеріңіз: жалғау түбірдің соңғы дауыстысына қарай таңдалады.'],
      ['Сомневаетесь между двумя вариантами: отметьте один и идите дальше. Вернуться можно, пока идёт время.', 'Екі нұсқаның арасында тұрсаңыз: біреуін белгілеп, әрі қарай жүріңіз. Уақыт бар кезде оралуға болады.'],
      ['Дойдя до конца, пробегите ответы ещё раз: в лексике часто ошибаются по невнимательности, а не от незнания.', 'Соңына жеткенде жауаптарды тағы бір шолып шығыңыз: лексикада білмегеннен гөрі зейінсіздіктен қателесіп жатады.'],
      ['Новое слово из разбора записывайте вместе с примером предложения, а не отдельно: так его легче вспомнить.', 'Талдаудағы жаңа сөзді жеке емес, мысал сөйлеммен бірге жазыңыз: сонда оны еске түсіру оңай.'],
      ['Сначала быстро ответьте на то, что знаете точно. Трудные задания оставьте на конец.', 'Алдымен нақты білетіндеріңізге тез жауап беріңіз. Қиын тапсырмаларды соңына қалдырыңыз.'],
      ['Обращайте внимание на отрицание и вопросительное слово в задании: в спешке их легко пропустить.', 'Тапсырмадағы болымсыздық пен сұраулы сөзге назар аударыңыз: асыққанда оларды оңай аттап кетесіз.']
    ],
    reading: [
      ['Сначала прочитайте вопросы, потом текст: так вы читаете, чтобы найти ответ, а не всё подряд. Ответ ищите в самом тексте, а не по памяти.', 'Алдымен сұрақтарды, сонан соң мәтінді оқыңыз: сонда жауап іздеп оқисыз, бәрін қатарынан емес. Жауапты есте қалғанынан емес, мәтіннен іздеңіз.'],
      ['Выделите в вопросе ключевое слово и найдите его в тексте. Ответ обычно рядом.', 'Сұрақтағы негізгі сөзді белгілеп, мәтіннен табыңыз. Жауап көбіне сол маңда болады.'],
      ['Слова «всегда», «никогда», «только» делают утверждение жёстче: найдите в тексте подтверждение именно этому слову.', '«Әрқашан», «ешқашан», «тек» сөздері пікірді қатаң етеді: мәтіннен дәл осы сөзге дәлел іздеңіз.'],
      ['В заданиях «верно или неверно» ищите в тексте то же самое утверждение, а не просто слова на ту же тему.', '«Дұрыс немесе бұрыс» тапсырмаларында мәтіннен дәл сол пікірді іздеңіз, тек сол тақырыптағы сөздерді емес.'],
      ['Не знаете слово в тексте: догадайтесь по корню и по соседним словам. Остановка на одном слове стоит минуты.', 'Мәтіндегі сөзді білмесеңіз: түбірі мен көрші сөздерге қарап болжаңыз. Бір сөзге тоқтау бір минутқа тұрады.'],
      ['На одно задание по чтению около минуты с небольшим. Если застряли, отметьте вариант и идите дальше.', 'Оқылымда бір тапсырмаға бір минуттан сәл артық уақыт кетеді. Тығырыққа тірелсеңіз, нұсқаны белгілеп, әрі қарай өтіңіз.'],
      ['Главную мысль чаще всего несут первое и последнее предложение текста: начните с них.', 'Негізгі ойды көбіне мәтіннің бірінші және соңғы сөйлемі береді: солардан бастаңыз.'],
      ['Синонимы и антонимы выбирайте по тексту, а не по памяти: здесь слово может значить не то, что вы ожидали.', 'Синоним мен антонимді мәтін бойынша таңдаңыз, есіңізде барымен емес: мұнда сөз күткеніңізден басқа мағына беруі мүмкін.']
    ],
    listening: [
      ['Пока идёт пауза, прочитайте вопросы и варианты. Во время записи отмечайте ключевые слова, а не пытайтесь записать всё.', 'Үзіліс кезінде сұрақтар мен нұсқаларды оқып алыңыз. Жазба кезінде бәрін жазуға тырыспай, негізгі сөздерді белгілеңіз.'],
      ['Слушайте главное, а не каждое слово: числа, имена, места и причины - то, о чём спрашивают чаще всего.', 'Әр сөзді емес, негізгісін тыңдаңыз: сандар, есімдер, орындар мен себептер - көбіне сол туралы сұрайды.'],
      ['Пропустили ответ: не возвращайтесь к нему мыслями. Запись можно прослушать ещё раз, пока идёт время раздела.', 'Жауапты өткізіп алсаңыз: ойыңызбен оған оралмаңыз. Бөлімнің уақыты бар кезде жазбаны қайта тыңдауға болады.'],
      ['Перед запуском прочитайте варианты ответов: они подскажут, какие слова ждать в записи.', 'Бастамас бұрын жауап нұсқаларын оқыңыз: олар жазбада қандай сөздерді күту керектігін айтады.'],
      ['Обращайте внимание на слова-связки (бірақ, сондықтан, себебі): после них часто идёт то, о чём спрашивают.', 'Байланыстырушы сөздерге (бірақ, сондықтан, себебі) назар аударыңыз: олардан кейін көбіне сұралатын ой айтылады.'],
      ['Тренируйтесь слушать без перемотки, как на экзамене: так вы привыкнете к темпу диктора.', 'Емтиханда сияқты, кері айналдырмай тыңдап жаттығыңыз: сонда диктордың қарқынына үйренесіз.'],
      ['После разбора прослушайте запись ещё раз вместе с текстом: услышите, какие слова вы пропустили.', 'Талдаудан кейін жазбаны мәтінімен бірге қайта тыңдаңыз: қандай сөздерді өткізіп алғаныңызды естисіз.'],
      ['Не переводите в голове: отвечайте по смыслу сразу на казахском.', 'Ішіңізден аудармаңыз: мағынасына қарап, бірден қазақша жауап беріңіз.']
    ],
    writing: [
      ['Потратьте две минуты на план: вступление, основная часть, вывод. Последние две минуты оставьте на проверку окончаний и запятых.', 'Екі минутты жоспарға жұмсаңыз: кіріспе, негізгі бөлім, қорытынды. Соңғы екі минутты жалғаулар мен үтірді тексеруге қалдырыңыз.'],
      ['Берите тему, по которой знаете слова: простой текст без ошибок лучше сложного с ошибками.', 'Сөздерін білетін тақырыпты алыңыз: қатесіз қарапайым мәтін қатесі көп күрделі мәтіннен жақсы.'],
      ['Используйте связки: себебі, сондықтан, бірақ, мысалы. Они делают текст связным.', 'Байланыстырушы сөздерді қолданыңыз: себебі, сондықтан, бірақ, мысалы. Олар мәтінді жүйелі етеді.'],
      ['Пишите короткими предложениями, которые уверенно строите: так меньше ошибок в окончаниях.', 'Сенімді құра алатын қысқа сөйлемдермен жазыңыз: сонда жалғауда қате аз болады.'],
      ['Следите за объёмом: слов должно быть не меньше ориентира уровня. Счётчик слов внизу поля.', 'Көлемді қадағалаңыз: сөз саны деңгейдің бағдарынан кем болмауы керек. Сөз санағышы жолақтың астында.'],
      ['Не смешивайте казахский с русским: это первое, что снижает оценку за культуру речи.', 'Қазақшаны орысшамен араластырмаңыз: сөйлеу мәдениеті бағасын бірінші болып түсіретіні осы.'],
      ['В конце проверьте падежные окончания и согласование слов: это частые ошибки в письме.', 'Соңында септік жалғауларын және сөздердің үйлесімін тексеріңіз: жазбаша жұмыста жиі қателесетін жері осы.'],
      ['Первым предложением назовите главную мысль, дальше объясняйте её: так проще не потерять тему.', 'Бірінші сөйлемде негізгі ойды айтыңыз, әрі қарай соны түсіндіріңіз: сонда тақырыптан ауытқымайсыз.']
    ],
    speaking: [
      ['Отвечайте по схеме: прямой ответ, причина с примером, короткий вывод. Не знаете слово, объясните другими словами, но не замолкайте.', 'Мына ретпен жауап беріңіз: тікелей жауап, себебі мен мысал, қысқа қорытынды. Сөзді білмесеңіз, басқа сөзбен түсіндіріңіз, бірақ үнсіз қалмаңыз.'],
      ['Начните ответ с вопроса своими словами: это даёт пару секунд на мысль.', 'Жауапты сұрақты өз сөзіңізбен қайталаудан бастаңыз: ой жинауға бірнеше секунд болады.'],
      ['Приведите один конкретный пример из жизни: он делает ответ убедительнее и проще для речи.', 'Өмірден бір нақты мысал келтіріңіз: ол жауапты сенімді әрі айтуға жеңіл етеді.'],
      ['Говорите в своём темпе: медленная и ясная речь лучше быстрой с ошибками.', 'Өз қарқыныңызбен сөйлеңіз: баяу әрі анық сөйлеу қатесі көп жылдам сөйлеуден жақсы.'],
      ['Запишите ответ на телефон и прослушайте на следующий день: ошибки слышны лучше, чем в момент речи.', 'Жауабыңызды телефонға жазып, келесі күні тыңдаңыз: қатені сөйлеп тұрғаннан гөрі жақсы естисіз.'],
      ['Готовьте опорные слова, а не текст целиком: заученный ответ звучит неестественно и ломается при первой заминке.', 'Мәтінді түгел емес, тірек сөздерді дайындаңыз: жаттап алған жауап табиғи естілмейді және алғашқы бөгелісте бұзылады.'],
      ['Следите за временем: на вопрос около полутора минут. Заканчивайте коротким выводом, а не обрывом.', 'Уақытты қадағалаңыз: бір сұраққа шамамен бір жарым минут. Жауапты үзіп емес, қысқа қорытындымен аяқтаңыз.'],
      ['Говорите полными предложениями, а не отдельными словами: так оцениваются связность и грамматика.', 'Жеке сөзбен емес, толық сөйлеммен сөйлеңіз: байланыс пен грамматика осылай бағаланады.']
    ]
  };
  var HACK_KEY = 'kz-trainer:hacks';
  function lifehack(type) {
    var bank = HACKS[type]; if (!bank || !run) return '';
    if (run.hackIdx == null) {
      var st = {}; try { st = JSON.parse(localStorage.getItem(HACK_KEY)) || {}; } catch (e) {}
      var n = st[type] == null ? Math.floor(Math.random() * bank.length) : st[type];
      run.hackIdx = n % bank.length; st[type] = n + 1;
      try { localStorage.setItem(HACK_KEY, JSON.stringify(st)); } catch (e) {}
    }
    var h = bank[run.hackIdx];
    return '<div class="notice mt dz-hack" style="margin-bottom:0"><b class="t">' + T('Лайфхак') + '</b><p>' + esc(KZ.lang === 'kk' ? h[1] : h[0]) + '</p></div>';
  }
  /* соцсети в шапке главной: пустой адрес прячет значок */
  var SOC_ICONS = {
    telegram: '<path d="M21 4 3 11l5.5 2L10 19l3-4 5 4z"/><path d="m8.5 13 9-6.5"/>',
    instagram: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r="1" fill="currentColor"/>',
    tiktok: '<path d="M14 4v10.5a3.5 3.5 0 1 1-3.5-3.5"/><path d="M14 4c.4 2.6 2 4.2 5 4.5"/>',
    mail: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="m3.5 7 8.5 6.5L20.5 7"/>',
    share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6"/>'
  };
  function socIcon(n) { return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + SOC_ICONS[n] + '</svg>'; }
  function socialLine() {
    var S = KZ.site || {}, links = [];
    if (S.telegramChannel) links.push(['telegram', 'Telegram', 'https://t.me/' + S.telegramChannel]);
    if (S.tiktok) links.push(['tiktok', 'TikTok', 'https://www.tiktok.com/@' + S.tiktok]);
    if (S.instagram) links.push(['instagram', 'Instagram', 'https://www.instagram.com/' + S.instagram + '/']);
    if (!links.length) return '';
    return '<span class="soc-line"><span class="soc-text">' + T('Ежедневные мини-задания в наших соцсетях') + '</span><span class="soc">' +
      links.map(function (l) { return '<a class="soc-link" href="' + esc(l[2]) + '" target="_blank" rel="noopener" aria-label="' + l[1] + '" title="' + l[1] + '" data-soc="' + l[0] + '">' + socIcon(l[0]) + '</a>'; }).join('') + '</span></span>';
  }
  function viewReady(t, sec, es) {
    var n = sec.questions ? sec.questions.length + ' ' + T('заданий') : sec.tasks ? sec.tasks.length + ' ' + T('задания') : sec.prompts ? sec.prompts.length + ' ' + T('темы на выбор') : sec.sets ? sec.sets.length + ' ' + T('комплекта × 3 вопроса') : '';
    var pts = sec.tasks ? sec.tasks.reduce(function (a, x) { return a + (x.points || 0); }, 0) : sec.pointsPerTask && sec.questions ? sec.questions.length * sec.pointsPerTask : 0;
    var tasks = sec.tasks ? '<ol class="prompt-list mt">' + sec.tasks.map(function (x) { return '<li><span><b>' + esc(LK(x, 'title')) + '</b><br><span class="small muted">' + (x.minutes ? '~' + x.minutes + ' ' + T('мин') + ' · ' : '') + x.points + ' ' + T('баллов') + (x.minWords ? ' · ' + T('от') + ' ' + x.minWords + ' ' + T('слов') : '') + (x.questions ? ' · ' + x.questions.length + ' ' + T('вопросов') : '') + '</span></span></li>'; }).join('') + '</ol>' : '';
    return '<div class="block"><div class="row spread"><div><span class="badge exam">' + sec.minutes + ' ' + T('мин') + '</span> <span class="badge muted">' + n + '</span>' + (pts ? ' <span class="badge muted">' + pts + ' ' + T('баллов') + '</span>' : '') + '</div></div>' + tasks +
      selfNote(t, sec) + lifehack(sec.type) +
      '<div class="actions"><button class="btn" data-act="start">' + T('Начать раздел - таймер') + ' ' + sec.minutes + ' ' + T('мин') + '</button></div></div>' +
      tipsBlock(es);
  }
  /* перед письмом и говорением: это самооценка, итог по уровню без них уже можно посмотреть */
  function selfNote(t, sec) {
    if (!isSelf(sec.type)) return '';
    var v = verdict(t), ready = v && !v.block && v.all;
    return '<div class="notice info mt" style="margin-bottom:0"><b class="t">' + T('Самооценка') + '</b><p>' + T('Письмо и говорение здесь вы оцениваете сами по официальным критериям. В вывод об уровне они не входят: раздел можно пройти сейчас, позже или пропустить.') + '</p>' +
      (ready ? '<p><a class="btn small ghost" href="#/test/' + t.id + '">' + T('Посмотреть итог без письма и говорения') + '</a></p>' : '') + '</div>';
  }
  function tipsInline(es) {
    if (!tipsOf(es) || !tipsOf(es).length) return '';
    return '<p class="tip"><span class="tip-tag">' + T('по опыту сдававших') + '</span>' + esc(tipsOf(es)[0]) + (tipsOf(es).length > 1 ? ' <span class="muted">(+' + (tipsOf(es).length - 1) + ')</span>' : '') + '</p>';
  }
  function tipsBlock(es) {
    if (!tipsOf(es) || !tipsOf(es).length) return '';
    return '<div class="notice info hintx"><b class="t">' + T('По опыту сдававших') + '</b><ul>' + tipsOf(es).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul><p class="small muted" style="margin-top:8px">' + esc((KZ.lang === 'kk' && KZ.tipsSource_kk) || KZ.tipsSource) + '</p></div>';
  }
  function scoringTable(ex) {
    var sc = ex.scoring;
    var head = '<tr><th>' + T('Блок') + '</th><th>' + T('Макс.') + '</th>' + sc.levels.map(function (l, i) { return '<th>' + l + '<br><span class="muted">' + sc.pct[i] + ' %</span></th>'; }).join('') + '</tr>';
    var rows = sc.blocks.map(function (b) { return '<tr><td>' + esc(b.title) + '</td><td>' + b.max + '</td>' + b.min.map(function (m) { return '<td>' + m + '</td>'; }).join('') + '</tr>'; }).join('');
    return '<section><h2>' + T('Баллы и пороги уровней') + '</h2><p class="sub">' + esc(LK(sc, 'note')) + '</p><div class="tablewrap"><table class="scoring"><thead>' + head + '</thead><tbody>' + rows + '</tbody></table></div>' +
      (ex.certificateNote ? '<p class="small muted mt">' + esc(LK(ex, 'certificateNote')) + '</p>' : '') + '</section>';
  }
  function timerBar(sec, extra) {
    return '<div class="timerbar"><span class="lbl">' + esc(LK(KZ.sectionTypes[sec.type], 'label')) + ' · ' + T('лимит') + ' ' + sec.minutes + ' ' + T('мин') + (ui.practice ? ' · ' + T('тренировка') : '') + '</span><div class="right">' + (extra || '') + '<span id="clock" class="clock">' + mmss(sec.minutes * 60) + '</span></div></div>';
  }

  /* --- вопросы с выбором (общие для listening / lexis / reading) --- */
  /* Жалоба на вопрос: показывается в разборе, отправляется тем же маяком, что и статистика.
     Ни почты, ни модерации - в базе сразу видно, на какие вопросы жалуются и на что именно. */
  var REASONS = [
    { id: 'key', label: 'Неверный правильный ответ' },
    { id: 'ambiguous', label: 'Подходят два варианта' },
    { id: 'typo', label: 'Опечатка в тексте' },
    { id: 'unclear', label: 'Непонятно, что спрашивают' },
    { id: 'other', label: 'Другое' }
  ];
  function reportBox(ctx, q, chosen) {
    if (!ctx || !(KZ.site && KZ.site.eventsUrl)) return '';   // приёмник не настроен - кнопку не показываем
    return '<div class="report" data-test="' + esc(ctx.test) + '" data-section="' + esc(ctx.section) + '" data-qid="' + esc(q.id) + '"' +
      ' data-a="' + (chosen == null ? -1 : (q._perm ? q._perm[chosen] : chosen)) + '" data-ok="' + (chosen === q.answer ? 1 : 0) + '">' +
      '<button class="btn ghost small" data-act="report-open" title="' + T('Сообщить об ошибке') + '">' + T('Ошибка?') + '</button>' +
      '<span class="rep-why" hidden><span class="small muted">' + T('Что не так?') + '</span> ' +
      REASONS.map(function (r) { return '<button class="cb" data-act="report-send" data-why="' + r.id + '">' + T(r.label) + '</button>'; }).join(' ') +
      '</span></div>';
  }
  function renderQuestions(sec, answers, locked, startNum, ctx) {
    return sec.questions.map(function (q, i) {
      var num = startNum ? startNum : (ctx && ctx.offset || 0) + i + 1;
      var opts = q.kind === 'tf' ? ['Дұрыс', 'Бұрыс'] : q.options;
      var chosen = answers[q.id];
      var html = '<div class="q"><p class="q-text"><span class="qn">' + num + '.</span>' + '<span lang="kk">' + esc(q.text) + '</span>' +
        (locked ? (chosen === q.answer ? '<span class="verdict ok">✓ ' + T('верно') + '</span>' : '<span class="verdict no">✗ ' + T('неверно') + '</span>') : '') + '</p><ul class="opts" lang="kk">';
      opts.forEach(function (o, j) {
        var cls = 'opt';
        if (locked) { cls += ' locked'; if (j === q.answer) cls += ' correct'; else if (j === chosen) cls += ' wrong'; }
        else if (j === chosen) cls += ' selected';
        html += '<li><label class="' + cls + '"><input type="radio" name="' + q.id + '" value="' + j + '"' + (j === chosen ? ' checked' : '') + (locked ? ' disabled' : '') + '><span class="k">' + letter(j) + '</span><span>' + esc(o) + '</span></label></li>';
      });
      html += '</ul>';
      if (locked) html += '<div class="explain' + (chosen === q.answer ? '' : ' bad') + '"><b>' + letter(q.answer) + '.</b> ' + esc(LK(q, 'explain')) + '</div>' + reportBox(ctx, q, chosen);
      return html + '</div>';
    }).join('');
  }
  function runQuiz(t, sec, es) {
    var body = '';
    if (sec.passage) {
      body += '<div class="block"><div class="passage-title">Мәтін · ' + esc(sec.passage.title) + '</div><div class="passage">' + sec.passage.paragraphs.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div></div>';  // passage.note - служебная пометка о калибровке, в интерфейс не выводится
    }
    body += '<div class="block"><span class="setlabel">' + T('Задания') + '</span>' + renderQuestions(sec, run.answers, false) +
      '<div class="actions"><button class="btn" data-act="submit">' + T('Зафиксировать ответы') + '</button><span class="hint" id="submit-msg" role="status" aria-live="polite"></span></div></div>';
    run.afterRender = function () { quizTimer(t, sec); };
    return timerBar(sec) + body;
  }
  /* черновик раздела с выбором ответов: ответы и момент старта таймера переживают перезагрузку и уход со страницы */
  function quizDraft() {
    if (!run || run.phase !== 'run' || !timer.start) return;
    var t = findTest(run.testId), sec = null; if (t) t.sections.forEach(function (s) { if (s.type === run.type) sec = s; });
    if (!sec || !sec.questions) return;
    setSection(run.testId, run.type, { status: 'draft', answers: run.answers, startedAt: timer.start, playsUsed: run.playsUsed || 0 });
  }
  function quizTimer(t, sec) {
    if (timer.iv) { tick(); return; }
    startTimer(sec.minutes * 60);
    var d = sp(t.id, sec.type);
    if (run.resume && d && d.startedAt) { timer.start = d.startedAt; tick(); } else quizDraft();
  }
  /* Блок аудирования: свой плеер и свои вопросы у каждого текста, таймер общий. Звучать может только один текст за раз:
     run.playing = 'p<i>' (у обычного раздела - true). */
  function runListeningParts(t, sec) {
    if (run.playsUsed == null) run.playsUsed = 0;
    var off = 0;
    var parts = sec.parts.map(function (pt, i) {
      var au = KZ.audio && KZ.audio[t.id + '-p' + (i + 1)], me = run.playing === 'p' + i;
      var player = au
        ? '<div class="row"><button class="btn" data-act="au-play" data-part="' + i + '"' + (me ? ' disabled' : '') + '>▶ ' + (me ? T('Звучит…') : T('Воспроизвести')) + '</button>' +
          '<button class="btn ghost small" data-act="au-pause" data-part="' + i + '" id="au-pause' + i + '"' + (me ? '' : ' hidden') + '>⏸ ' + T('Пауза') + '</button>' +
          '<span class="hint" id="tts-msg' + i + '" role="status" aria-live="polite">' + mmss(au.seconds) + ' · ' + (/[,\/+]/.test(String(au.voices)) ? T('голоса') : T('голос:')) + ' ' + esc(au.voices) + '</span></div>' +
          '<div class="aubar" aria-hidden="true"><i id="aubar' + i + '"></i></div><audio id="au' + i + '" preload="none" src="' + au.src + '"></audio>'
        : '<p class="small muted">' + T('Запись этого текста пока не готова.') + '</p>';
      var qs = renderQuestions({ questions: pt.questions }, run.answers, false, null, { offset: off });
      off += pt.questions.length;
      return '<div class="block player"><span class="setlabel">' + T('Текст') + ' ' + (i + 1) + ' · ' + esc(pt.label) + '</span>' + player +
        (ui.transcript ? '<div class="script" lang="kk" aria-live="off">' + esc(pt.script.text) + '</div>' : '') + '</div>' +
        '<div class="block">' + qs + '</div>';
    }).join('');
    var top = '<div class="block"><p class="small muted hintx">' + T('Тексты скрыты, как на экзамене. Включайте запись, читайте вопросы и отмечайте ответы по ходу. Каждый текст можно повторить, пока идёт общее время блока.') + '</p>' +
      '<div class="row mt"><button class="btn ghost small" data-act="ui-transcript" data-v="' + (!ui.transcript) + '" aria-pressed="' + (!!ui.transcript) + '">' + (ui.transcript ? T('Скрыть транскрипт') : T('Показать транскрипт (для слабослышащих)')) + '</button></div></div>';
    var submit = '<div class="block"><div class="actions"><button class="btn" data-act="submit">' + T('Зафиксировать ответы') + '</button><span class="hint" id="submit-msg" role="status" aria-live="polite"></span></div></div>';
    run.afterRender = function () { quizTimer(t, sec); };
    return timerBar(sec) + top + parts + submit;
  }
  function runListening(t, sec, es) {
    if (sec.parts) return runListeningParts(t, sec);
    var plays = sec.plays || Infinity; // повтор не ограничен, пока идёт время раздела (ҚАЗТЕСТ: «мәтін бірнеше рет тыңдалады»; QRT: видео в пределах 10 минут)
    if (run.playsUsed == null) run.playsUsed = 0;
    var voice = kkVoice(), left = plays - run.playsUsed;
    var head;
    var au = KZ.audio && KZ.audio[t.id];
    if (au) {
      head = '<div class="block player"><span class="setlabel">' + T('Аудио') + ' · ' + esc(sec.script.title) + '</span>' +
        '<div class="row"><button class="btn" data-act="au-play"' + (left <= 0 || run.playing ? ' disabled' : '') + '>▶ ' + (run.playing ? T('Звучит…') : T('Воспроизвести')) + '</button>' +
        '<button class="btn ghost small" data-act="au-pause" id="au-pause"' + (run.playing ? '' : ' hidden') + '>⏸ ' + T('Пауза') + '</button>' +
        '<span class="hint" id="tts-msg" role="status" aria-live="polite">' + (left > 0 ? (plays === Infinity ? T('повтор доступен, пока идёт время раздела') : T('прослушиваний осталось:') + ' ' + left + ' ' + T('из') + ' ' + plays) : T('прослушивания исчерпаны - зафиксируйте ответы')) + ' · ' + mmss(au.seconds) + ' · ' + (/[,\/+]/.test(String(au.voices)) ? T('голоса') : T('голос:')) + ' ' + esc(au.voices) + '</span></div>' +
        '<div class="aubar" aria-hidden="true"><i id="aubar"></i></div><audio id="au" preload="auto" src="' + au.src + '"></audio>' + transcriptBlock(sec) +
        '<p class="small muted mt hintx">' + T('Текст скрыт, как на экзамене: читайте вопросы и отмечайте ответы по ходу звучания. Паузу поставить можно, перемотки нет; прослушивание засчитывается, когда запись дозвучала до конца.') + (plays === Infinity ? ' ' + T('Повторять запись можно, пока идёт время раздела.') : plays > 1 ? ' ' + T('Прослушиваний:') + ' ' + plays + '.' : ' ' + T('Запись звучит один раз.')) + '</p></div>';
    } else if (voice) {
      head = '<div class="block player"><span class="setlabel">' + T('Аудио') + ' · ' + esc(sec.script.title) + '</span>' +
        '<div class="row"><button class="btn" data-act="tts"' + (left <= 0 || run.playing ? ' disabled' : '') + '>▶ ' + (run.playing ? T('Звучит…') : T('Воспроизвести')) + '</button>' +
        (run.playing ? '<button class="btn ghost small" data-act="tts-pause">' + (window.speechSynthesis && speechSynthesis.paused ? '▶ ' + T('Продолжить') : '⏸ ' + T('Пауза')) + '</button><button class="btn ghost small" data-act="tts-stop">■ ' + T('Остановить') + '</button>' : '') +
        '<span class="hint" id="tts-msg" role="status" aria-live="polite">' + (left > 0 ? (plays === Infinity ? T('повтор доступен, пока идёт время раздела') : T('прослушиваний осталось:') + ' ' + left + ' ' + T('из') + ' ' + plays) : T('прослушивания исчерпаны - зафиксируйте ответы')) + ' · ' + T('голос:') + ' ' + esc(voice.name) + '</span></div>' +
        transcriptBlock(sec) +
        (kkVoices().length > 1 ? '<div class="row mt small"><span class="muted">' + T('Голос:') + '</span>' + kkVoices().map(function (v) { return '<button class="cb' + (v === voice ? ' on' : '') + '" data-act="voice" data-name="' + esc(v.name) + '">' + esc(v.name.replace(/Microsoft |Online |\(Natural\)| - Kazakh.*$/g, '').trim()) + '</button>'; }).join('') + '</div>' : '') +
        '<p class="small muted mt hintx">' + T('Текст скрыт, как на экзамене. Читайте вопросы во время звучания и отмечайте ответы сразу.') + (plays === Infinity ? ' ' + T('Повторять запись можно, пока идёт время раздела.') : plays > 1 ? ' ' + T('Прослушиваний:') + ' ' + plays + '.' : ' ' + T('Запись звучит один раз.')) + '</p></div>';
    } else {
      head = '<div class="notice"><b class="t">' + T('Казахский голос не найден') + '</b><p>' + T('В этом браузере нет голоса для казахского языка, кнопка воспроизведения отключена. Бесплатно работает в') + ' <b>Microsoft Edge</b> ' + T('(голоса Aigul и Daulet, Windows и macOS): откройте эту же ссылку в Edge.') + (isEdge ? ' ' + T('Похоже, это Edge - подождите пару секунд, голоса подгружаются, или проверьте, что в системе включён «Kazakh» в языках речи.') : '') + '</p>' +
        '<p>' + T('Запасной режим без голоса: текст покажется на') + ' ' + (sec.script.readSeconds || 90) + ' ' + T('секунд, читайте его вслух в темпе диктора и отвечайте по ходу - это слабая замена, но лучше, чем запоминать текст целиком.') + '</p>' +
        '<div class="actions"><button class="btn secondary small" data-act="show-script"' + (left <= 0 || run.scriptVisible ? ' disabled' : '') + '>' + T('Показать текст на') + ' ' + (sec.script.readSeconds || 90) + ' ' + T('с') + '</button><span class="hint" role="status">' + (plays === Infinity ? T('повтор доступен, пока идёт время раздела') : T('показов осталось:') + ' ' + left + ' ' + T('из') + ' ' + plays) + '</span></div></div>' +
        (run.scriptVisible ? '<div class="block"><span class="setlabel">' + T('Скрипт') + ' · <span id="script-left"></span></span><div class="script">' + esc(sec.script.text) + '</div></div>' : '');
    }
    var body = '<div class="block"><span class="setlabel">' + T('Задания') + '</span>' + renderQuestions(sec, run.answers, false) +
      '<div class="actions"><button class="btn" data-act="submit">' + T('Зафиксировать ответы') + '</button><span class="hint" id="submit-msg" role="status" aria-live="polite"></span></div></div>';
    run.afterRender = function () { quizTimer(t, sec); };
    return timerBar(sec) + head + body;
  }
  function transcriptBlock(sec) {
    return '<div class="row mt"><button class="btn ghost small" data-act="ui-transcript" data-v="' + (!ui.transcript) + '" aria-pressed="' + (!!ui.transcript) + '">' + (ui.transcript ? T('Скрыть транскрипт') : T('Показать транскрипт (для слабослышащих)')) + '</button></div>' +
      (ui.transcript ? '<div class="script" lang="kk" aria-live="off">' + esc(sec.script.text) + '</div>' : '');
  }
  function playAudio(t, sec, btn, part) {
    var plays = sec.plays || Infinity; // повтор не ограничен, пока идёт время раздела (ҚАЗТЕСТ: «мәтін бірнеше рет тыңдалады»; QRT: видео в пределах 10 минут)
    var sfx = part == null ? '' : String(part);   // у блока аудирования у каждого текста свои au<i>, aubar<i>, tts-msg<i>
    // блок: включили другой текст - звучащий (или стоящий на паузе) останавливаем, как в обычном плеере
    if (part != null && typeof run.playing === 'string' && run.playing !== 'p' + part) {
      var prev = run.playing.slice(1), pa = document.getElementById('au' + prev);
      if (pa) { pa.onended = pa.onpause = null; pa.pause(); }
      var pp = document.getElementById('au-pause' + prev); if (pp) pp.hidden = true;
      var pbn = document.querySelector('[data-act="au-play"][data-part="' + prev + '"]'); if (pbn) { pbn.disabled = false; pbn.textContent = '▶ ' + T('Воспроизвести'); }
      run.playing = false;
    }
    if (run.playsUsed >= plays || run.playing) return;
    var a = document.getElementById('au' + sfx); if (!a) return;
    run.playing = part == null ? true : 'p' + part; btn.disabled = true; btn.textContent = '▶ ' + T('Звучит…');
    var pb = document.getElementById('au-pause' + sfx); if (pb) { pb.hidden = false; pb.textContent = '⏸ ' + T('Пауза'); }
    a.currentTime = 0; a.playbackRate = parseFloat(ui.rate) || 1;   // скорость из настроек доступа
    a.ontimeupdate = function () { var bar = document.getElementById('aubar' + sfx); if (bar && a.duration) bar.style.width = (100 * a.currentTime / a.duration) + '%'; };
    var finished = false, r0 = run;   // колбэки плеера могут сработать, когда посетитель уже ушёл из раздела и run обнулён
    function finish() { if (finished || run !== r0) return; finished = true; run.playing = false; run.playsUsed++; quizDraft(); route(); }
    a.onended = finish;
    a.onpause = function () { if (!finished && a.duration && a.currentTime >= a.duration - 0.75) finish(); };
    a.onerror = function () { if (run !== r0) return; run.playing = false; var m = document.getElementById('tts-msg' + sfx); if (m) m.textContent = T('Не удалось воспроизвести аудио.'); btn.disabled = false; btn.textContent = '▶ ' + T('Воспроизвести'); };
    var pr = a.play(); if (pr && pr.catch) pr.catch(function (e) {
      if (run !== r0) return;
      run.playing = false; btn.disabled = false; btn.textContent = '▶ ' + T('Воспроизвести');
      if (!run.audioRetried) { // вторая попытка с абсолютным адресом и явной загрузкой (Safari иногда отвечает NotSupportedError на первый play())
        run.audioRetried = true; try { a.src = new URL(a.getAttribute('src'), location.href).href; a.load(); } catch (x) {}
        setTimeout(function () { playAudio(t, sec, btn, part); }, 400); return;
      }
      var m = document.getElementById('tts-msg' + sfx); if (m) m.innerHTML = esc((e && e.name === 'NotSupportedError') || (a.error && a.error.code === 4) ? T('Аудиофайл не найден или не поддерживается браузером.') : T('Браузер заблокировал воспроизведение:') + ' ' + (e && e.name ? e.name : e)) + ' <a href="' + esc(a.currentSrc || a.src) + '" target="_blank" rel="noopener">' + T('Открыть аудио отдельной вкладкой') + '</a>';
    });
  }
  function playScript(t, sec) {
    var plays = sec.plays || Infinity; // повтор не ограничен, пока идёт время раздела (ҚАЗТЕСТ: «мәтін бірнеше рет тыңдалады»; QRT: видео в пределах 10 минут)
    if (run.playsUsed >= plays || run.playing) return;
    run.playing = true;
    var r1 = run;
    var ok = speak(sec.script.text, function () { if (run !== r1) return; run.playing = false; run.playsUsed++; route(); });
    if (!ok) { run.playing = false; route(); return; }
    route();
  }
  function showScriptTimed(t, sec) {
    var plays = sec.plays || Infinity; // повтор не ограничен, пока идёт время раздела (ҚАЗТЕСТ: «мәтін бірнеше рет тыңдалады»; QRT: видео в пределах 10 минут)
    if (run.playsUsed >= plays || run.scriptVisible) return;
    run.scriptVisible = true; route();
    var secs = sec.script.readSeconds || 90, t0 = Date.now();
    var iv = setInterval(function () {
      var el = document.getElementById('script-left');
      var leftS = secs - (Date.now() - t0) / 1000;
      if (!el || !run || run.type !== 'listening') { clearInterval(iv); return; }
      if (leftS <= 0) { clearInterval(iv); run.scriptVisible = false; run.playsUsed++; route(); return; }
      el.textContent = T('скроется через') + ' ' + mmss(leftS);
    }, 500);
  }
  function submitQuiz(t, sec) {
    var missing = sec.questions.filter(function (q) { return run.answers[q.id] == null; }).length;
    var msg = document.getElementById('submit-msg');
    if (missing && !run.confirmSkip) { run.confirmSkip = true; if (msg) msg.textContent = T('Без ответа:') + ' ' + missing + '. ' + T('Нажмите ещё раз, чтобы зафиксировать как есть.'); return; }
    var score = 0; sec.questions.forEach(function (q) { if (run.answers[q.id] === q.answer) score++; });
    setSection(t.id, sec.type, { status: 'done', score: score, total: sec.questions.length, answers: run.answers, secondsUsed: Math.round(elapsed()), finishedAt: Date.now(), practice: !!ui.practice, startedAt: undefined });
    /* подробность по вопросам - ради неё всё и затевалось: видно, какой дистрактор выбирают и какой не выбирает никто */
    sendEvent('answers', { test: t.id, section: sec.type, level: t.level, exam: t.exam,
      q: sec.questions.map(function (q) {
        var a = run.answers[q.id];
        return { id: q.id, a: a == null ? -1 : (q._perm ? q._perm[a] : a), ok: a === q.answer ? 1 : 0 };   // a - индекс в исходных данных, не на экране
      }) });
    run.phase = 'review'; route();
  }

  /* --- письмо --- */
  function runWriting(t, sec, es) {
    if (sec.tasks) return runWritingTasks(t, sec, es);
    var saved = sp(t.id, 'writing') || {};
    if (run.promptId == null) run.promptId = saved.promptId || null;
    if (run.text == null) run.text = saved.text || '';
    if (run.checks == null) run.checks = saved.checks || [];
    if (run.sub === 'script' && run.promptId) run.sub = 'write'; // возврат к черновику: иначе автосохранение (sub === 'write') не работало
    var body = '';
    if (run.sub === 'script' && !run.promptId) {
      body = '<div class="block"><span class="setlabel">' + T('Выберите тему') + '</span><div class="prompt-pick">' + sec.prompts.map(function (p, i) { return '<label class="opt"><input type="radio" name="prompt" value="' + p.id + '"><span class="k">' + (i + 1) + '</span><span>' + esc(p.text) + '</span></label>'; }).join('') + '</div>' +
        '<p class="small muted mt">' + esc(LK(sec, 'targetNote') || '') + '</p><div class="actions"><button class="btn" data-act="pick-prompt">' + T('Начать писать') + '</button><span class="hint" id="submit-msg" role="status" aria-live="polite"></span></div></div>';
      run.afterRender = function () { if (!timer.iv) startTimer(sec.minutes * 60); else tick(); };
      return timerBar(sec) + body;
    }
    var prompt = sec.prompts.filter(function (p) { return p.id === run.promptId; })[0];
    if (run.sub !== 'check') {
      var acc = 0;
      var skel = sec.scaffold.map(function (s) { var from = acc; acc += s.minutes; return '<div class="skel" data-from="' + from * 60 + '" data-to="' + acc * 60 + '"><span class="tag">' + esc(LK(s, 'label')) + '<br>~' + s.minutes + ' ' + T('мин') + '</span><span><b>' + esc(LK(s, 'label')) + '.</b> <span class="hint hintx">' + esc(LK(s, 'hint')) + '</span></span></div>'; }).join('');
      body = '<div class="block"><span class="setlabel">' + T('Тема') + '</span><p style="font-size:16.5px;font-weight:600">' + esc(prompt.text) + '</p>' +
        '<div class="skeleton hintx" id="skel">' + skel + '</div>' +
        '<div class="tags hintx">' + sec.connectors.map(function (c) { return '<span class="tag-chip">' + esc(c) + '</span>'; }).join('') + '</div>' +
        (sec.sample ? '<details class="sample hintx"><summary>' + T('Образец текста (структура, не копируйте)') + '</summary><div lang="kk" class="script">' + esc(sec.sample) + '</div></details>' : '') +
        '<textarea class="essay" id="essay" lang="kk" spellcheck="false" placeholder="Жазыңыз…">' + esc(run.text) + '</textarea><div class="wc" id="wc">' + wordCount(run.text) + ' ' + T('слов') + '</div>' + kbdBox(run.text) +
        '<div class="actions"><button class="btn" data-act="finish-writing">' + T('Завершить и перейти к самопроверке') + '</button><span class="hint">' + T('Черновик сохраняется автоматически.') + '</span></div></div>';
      run.afterRender = function () {
        var startAt = run.secondsUsed || saved.secondsUsed || 0;
        if (!timer.iv) { startTimer(sec.minutes * 60, updateSkel); timer.start -= startAt * 1000; } else { timer.onTick = updateSkel; tick(); }
      };
      return timerBar(sec) + body;
    }
    body = '<div class="block"><span class="setlabel">' + T('Ваш текст') + '</span><p class="small muted">' + esc(prompt.text) + '</p><div class="essay-view">' + esc(run.text) + '</div><div class="wc">' + wordCount(run.text) + ' ' + T('слов') + ' · ' + mmss(run.secondsUsed || 0) + '</div>' + wrBox(t, wrTask(t, run.promptId)) + '</div>' +
      '<div class="block"><span class="setlabel">' + T('Самопроверка') + '</span>' + (wordCount(run.text) === 0 ? '<p class="small cap-note">' + T('Текст пустой - чек-лист не засчитывается, результат будет 0.') + '</p>' : '') + '<ul class="checklist">' + checklistOf(sec).map(function (c, i) { return '<li><label><input type="checkbox" data-check="' + i + '"' + (run.checks[i] ? ' checked' : '') + '><span>' + esc(c) + '</span></label></li>'; }).join('') + '</ul>' +
      '<div class="actions"><button class="btn" data-act="save-writing">' + T('Сохранить результат') + '</button>' + (run.timedOut ? '' : '<button class="btn ghost" data-act="back-writing">' + T('Вернуться к тексту') + '</button>') + '</div></div>';
    run.afterRender = null;
    return body;
  }
  function updateSkel(sec) {
    var e = elapsed();
    var items = document.querySelectorAll('#skel .skel');
    for (var i = 0; i < items.length; i++) {
      var from = +items[i].getAttribute('data-from'), to = +items[i].getAttribute('data-to');
      items[i].className = 'skel' + (e >= to ? ' past' : e >= from ? ' now' : '');
    }
  }

  /* --- интервью --- */
  function runSpeaking(t, sec, es) {
    if (sec.tasks) return runSpeakingTasks(t, sec, es);
    var saved = sp(t.id, 'speaking') || {};
    if (run.setId == null) run.setId = saved.setId || null;
    if (run.checks == null) run.checks = saved.checks || [];
    if (run.qdone == null) run.qdone = {};
    var body;
    if (!run.setId) {
      body = '<div class="block"><span class="setlabel">' + T('Выберите комплект') + '</span><div class="prompt-pick">' + sec.sets.map(function (s, i) { return '<label class="opt' + (i === 0 ? ' selected' : '') + '"><input type="radio" name="set" value="' + s.id + '"' + (i === 0 ? ' checked' : '') + '><span class="k">' + (i + 1) + '</span><span>' + esc(LK(s, 'title')) + (s.main ? ' <span class="badge level">' + T('основной') + '</span>' : '') + '</span></label>'; }).join('') + '</div>' +
        '<div class="actions"><button class="btn" data-act="pick-set">' + T('Начать интервью') + '</button></div></div>';
      run.afterRender = function () { if (!timer.iv) startTimer(sec.minutes * 60); else tick(); };
      return timerBar(sec) + body;
    }
    var set = sec.sets.filter(function (s) { return s.id === run.setId; })[0];
    var totalF = sec.answerFrame.reduce(function (a, f) { return a + f.seconds; }, 0);
    if (run.sub !== 'check') {
      var bar = '<div class="timebar">' + sec.answerFrame.map(function (f) { return '<span style="flex:' + f.seconds + '">~' + f.seconds + T('с') + '</span>'; }).join('') + '</div><div class="timebar-labels">' + sec.answerFrame.map(function (f) { return '<span>' + esc(LK(f, 'label')) + '</span>'; }).join('') + '</div>';
      body = micNotice() + '<div class="block"><span class="setlabel">' + esc(LK(set, 'title')) + '</span><div class="hintx"><p class="small muted">' + T('Каркас одного ответа (') + mmss(totalF) + '):</p>' + bar + '</div>' +
        '<div class="mt">' + set.questions.map(function (q, i) {
          return '<div class="sq' + (run.qdone[i] ? ' done' : '') + '" id="sq' + i + '"><p class="qt"><span class="qn">' + (i + 1) + '.</span>' + esc(q) + '</p><div class="row">' +
            (run.qdone[i] ? '<span class="badge ok">' + T('отвечен') + ' · ' + mmss(run.qdone[i]) + '</span>' :
              '<button class="btn secondary small" data-act="q-start" data-q="' + i + '">' + T('Старт таймера') + '</button><span class="clock" id="qclock' + i + '"></span><span class="phase" id="qphase' + i + '"></span>') + ' ' + recButton(set.id + '-' + i) + '</div></div>';
        }).join('') + '</div>' +
        '<div class="actions"><button class="btn" data-act="finish-speaking">' + T('Завершить интервью → самопроверка') + '</button><span class="hint">' + T('Записывайте ответы на телефон - переслушать на следующий день.') + '</span></div></div>';
      run.afterRender = function () { if (!timer.iv) startTimer(sec.minutes * 60); else tick(); };
      return timerBar(sec) + body;
    }
    body = '<div class="block"><span class="setlabel">' + esc(LK(set, 'title')) + '</span><ol class="prompt-list">' + set.questions.map(function (q, i) { return '<li><span>' + esc(q) + '<div class="row mt"><span class="rec-slot" data-rec-key="' + esc(recKey(set.id + '-' + i)) + '"></span></div></span></li>'; }).join('') + '</ol></div>' +
      '<div class="block"><span class="setlabel">' + T('Самопроверка') + '</span><ul class="checklist">' + checklistOf(sec).map(function (c, i) { return '<li><label><input type="checkbox" data-check="' + i + '"' + (run.checks[i] ? ' checked' : '') + '><span>' + esc(c) + '</span></label></li>'; }).join('') + '</ul>' +
      '<div class="actions"><button class="btn" data-act="save-speaking">' + T('Сохранить результат') + '</button></div></div>';
    run.afterRender = null;
    return body;
  }
  function startQuestionTimer(sec, i) {
    if (qTimer) clearInterval(qTimer);
    var frames = sec.answerFrame, total = frames.reduce(function (a, f) { return a + f.seconds; }, 0);
    var t0 = Date.now();
    var btn = document.querySelector('[data-act="q-start"][data-q="' + i + '"]');
    if (btn) { btn.textContent = T('Ответ завершён'); btn.setAttribute('data-act', 'q-stop'); }
    qTimer = setInterval(function () {
      var e = (Date.now() - t0) / 1000;
      var c = document.getElementById('qclock' + i), p = document.getElementById('qphase' + i);
      if (!c) { clearInterval(qTimer); return; }
      c.textContent = mmss(e); c.className = 'clock' + (e > total ? ' over' : '');
      var acc = 0, label = T('время вышло');
      for (var k = 0; k < frames.length; k++) { acc += frames[k].seconds; if (e < acc) { label = LK(frames[k], 'label'); break; } }
      p.textContent = '→ ' + label;
      run.qElapsed = e;
    }, 250);
  }


  /* ---------- многозадачные разделы (ҚАЗТЕСТ: письмо 2 задания, говорение 2 задания) ---------- */
  function taskTabs(sec, idx) {
    return '<div class="tasktabs">' + sec.tasks.map(function (x, i) { return '<span class="ttab' + (i === idx ? ' now' : i < idx ? ' past' : '') + '">' + (i + 1) + '. ' + esc(x.title.split(' · ')[1] || x.title) + '</span>'; }).join('') + '</div>';
  }
  /* Лимиты самооценки письма по объёму текста. Пустой текст не оценивается; при недоборе слов максимум по критерию
     «Сөздік қорды пайдалануы» ограничивается пропорционально - именно там официальный дескриптор требует объём
     («50 сөзден артық», «шамамен 250 сөз»). Без этого эссе из одного слова можно было оценить на 50/50. */
  function critCaps(task, text) {
    var w = wordCount(text);
    return task.criteria.map(function (c) {
      if (w === 0) return 0;
      if (task.minWords && w < task.minWords && /сөздік қор/i.test(c.name)) return Math.round(c.max * w / task.minWords);
      return c.max;
    });
  }
  function capNote(task, text) {
    var w = wordCount(text);
    if (w === 0) return '<p class="small cap-note">' + T('Текст пустой - оценивать нечего, все критерии - 0.') + '</p>';
    if (task.minWords && w < task.minWords) return '<p class="small cap-note">' + T('В тексте') + ' ' + w + ' ' + T('слов при ориентире') + ' ' + task.minWords + ': ' + T('по критерию «Сөздік қорды пайдалануы» максимум снижен пропорционально объёму.') + '</p>';
    return '';
  }
  function critScorer(taskId, criteria, values, caps) {
    var max = 0, sum = 0;
    var rows = criteria.map(function (c, i) {
      var cap = caps ? caps[i] : c.max;
      if (values[i] != null && values[i] > cap) values[i] = cap;
      max += c.max; if (values[i] != null) sum += values[i];
      var btns = ''; for (var v = 0; v <= c.max; v++) btns += '<button type="button" class="cb' + (values[i] === v ? ' on' : '') + '" data-act="crit" data-task="' + taskId + '" data-i="' + i + '" data-v="' + v + '"' + (v > cap ? ' disabled aria-disabled="true"' : '') + '>' + v + '</button>';
      return '<div class="crit-row"><div class="crit-name"><b>' + esc(c.name) + '</b><span>' + esc(LK(c, 'top')) + '</span></div><div class="crit-btns">' + btns + '</div></div>';
    }).join('');
    return '<div class="crit"><div class="crit-head">' + T('Самооценка по официальным критериям') + ' <span class="muted">' + T('(верхний дескриптор = максимум)') + '</span></div>' + rows + '<div class="crit-sum">' + T('Итого за задание:') + ' <b>' + sum + '</b> / ' + max + '</div></div>';
  }
  function critView(criteria, values) {
    var sum = 0, max = 0;
    var rows = criteria.map(function (c, i) { var v = values && values[i] != null ? values[i] : 0; sum += v; max += c.max; return '<div class="crit-row view"><div class="crit-name"><b>' + esc(c.name) + '</b></div><div class="crit-val">' + v + ' / ' + c.max + '</div></div>'; }).join('');
    return '<div class="crit">' + rows + '<div class="crit-sum">' + T('Итого:') + ' <b>' + sum + '</b> / ' + max + '</div></div>';
  }
  var SCENES = {
    park: '<rect width="640" height="340" fill="#d7e6ee"/><circle cx="560" cy="60" r="28" fill="#f2d47a"/>' +
      '<rect y="230" width="640" height="110" fill="#b7c48a"/><path d="M0 250 Q160 236 320 250 T640 250 V340 H0Z" fill="#a9b87a"/>' +
      '<rect x="0" y="292" width="640" height="22" fill="#d9cfb2"/>' +
      '<rect x="92" y="150" width="20" height="120" fill="#7a5230"/><circle cx="102" cy="120" r="52" fill="#d9902a"/><circle cx="70" cy="150" r="34" fill="#c8651f"/><circle cx="136" cy="152" r="34" fill="#e6b13a"/>' +
      '<rect x="500" y="170" width="16" height="100" fill="#7a5230"/><circle cx="508" cy="150" r="44" fill="#e0a23a"/><circle cx="480" cy="176" r="28" fill="#c8651f"/>' +
      '<ellipse cx="180" cy="200" rx="7" ry="4" fill="#d9902a" transform="rotate(-20 180 200)"/><ellipse cx="230" cy="120" rx="7" ry="4" fill="#c8651f" transform="rotate(30 230 120)"/><ellipse cx="420" cy="150" rx="7" ry="4" fill="#e6b13a" transform="rotate(-40 420 150)"/>' +
      '<rect x="236" y="206" width="170" height="10" rx="2" fill="#8b5a2b"/><rect x="236" y="232" width="170" height="12" rx="2" fill="#8b5a2b"/><rect x="244" y="244" width="8" height="34" fill="#5e3b1c"/><rect x="390" y="244" width="8" height="34" fill="#5e3b1c"/>' +
      '<circle cx="288" cy="192" r="15" fill="#f1c9a5"/><path d="M273 190 Q288 168 303 190 Z" fill="#dcdcdc"/><rect x="270" y="207" width="36" height="42" rx="8" fill="#7b5aa6"/><rect x="266" y="246" width="44" height="22" rx="4" fill="#5a3f82"/>' +
      '<circle cx="338" cy="203" r="12" fill="#f1c9a5"/><path d="M326 200 Q338 186 350 200 Z" fill="#3b2a1a"/><rect x="325" y="215" width="26" height="34" rx="7" fill="#3b7dd8"/><rect x="323" y="247" width="30" height="20" rx="4" fill="#2b4f8f"/>' +
      '<rect x="300" y="222" width="30" height="18" rx="2" fill="#fffaf0" stroke="#7a5230" stroke-width="2"/><line x1="315" y1="222" x2="315" y2="240" stroke="#7a5230" stroke-width="2"/>' +
      '<ellipse cx="446" cy="270" rx="30" ry="13" fill="#b98a5a"/><circle cx="478" cy="262" r="11" fill="#b98a5a"/><ellipse cx="486" cy="256" rx="5" ry="8" fill="#8f6a44"/><circle cx="481" cy="261" r="1.6" fill="#222"/><path d="M416 268 q-14 -10 -8 -18" stroke="#b98a5a" stroke-width="5" fill="none" stroke-linecap="round"/>' +
      '<circle cx="556" cy="214" r="8" fill="#f1c9a5"/><rect x="549" y="222" width="14" height="22" rx="4" fill="#d94f3d"/><rect x="549" y="243" width="14" height="14" fill="#333"/>' +
      '<circle cx="598" cy="218" r="8" fill="#f1c9a5"/><rect x="591" y="226" width="14" height="22" rx="4" fill="#3f8f5a"/><rect x="591" y="247" width="14" height="14" fill="#333"/>' +
      '<circle cx="577" cy="252" r="7" fill="#d94f3d"/><path d="M571 250 q6 -5 12 0" stroke="#fff" stroke-width="2" fill="none"/>',
    market: '<rect width="640" height="340" fill="#e9e2d2"/><rect y="250" width="640" height="90" fill="#c9bfa8"/>' +
      '<rect x="20" y="120" width="120" height="130" fill="#d8cdb6" stroke="#a89c84" stroke-width="2"/><rect x="40" y="150" width="30" height="40" fill="#8fb3c9"/><rect x="90" y="150" width="30" height="40" fill="#8fb3c9"/>' +
      '<rect x="500" y="130" width="120" height="120" fill="#d8cdb6" stroke="#a89c84" stroke-width="2"/><rect x="520" y="160" width="80" height="34" fill="#8fb3c9"/>' +
      '<path d="M150 110 H490 L470 140 H170 Z" fill="#c8453a"/><path d="M170 110 h40 l-8 30 h-40Z M250 110 h40 l-8 30 h-40Z M330 110 h40 l-8 30 h-40Z M410 110 h40 l-8 30 h-40Z" fill="#f4efe6"/>' +
      '<rect x="180" y="140" width="6" height="110" fill="#8b5a2b"/><rect x="454" y="140" width="6" height="110" fill="#8b5a2b"/>' +
      '<rect x="170" y="210" width="300" height="14" fill="#8b5a2b"/><rect x="176" y="224" width="288" height="40" fill="#a86f3c"/>' +
      '<rect x="190" y="186" width="70" height="26" fill="#c9a36a"/><circle cx="205" cy="186" r="8" fill="#d94f3d"/><circle cx="222" cy="184" r="8" fill="#d94f3d"/><circle cx="240" cy="186" r="8" fill="#d94f3d"/><circle cx="214" cy="176" r="8" fill="#e05a4a"/>' +
      '<rect x="270" y="186" width="70" height="26" fill="#c9a36a"/><circle cx="285" cy="186" r="8" fill="#f0a22c"/><circle cx="302" cy="184" r="8" fill="#f0a22c"/><circle cx="320" cy="186" r="8" fill="#f0a22c"/><circle cx="294" cy="176" r="8" fill="#f5b13f"/>' +
      '<rect x="350" y="186" width="70" height="26" fill="#c9a36a"/><ellipse cx="368" cy="186" rx="9" ry="6" fill="#6aa84f"/><ellipse cx="388" cy="184" rx="9" ry="6" fill="#6aa84f"/><ellipse cx="405" cy="187" rx="9" ry="6" fill="#5c9642"/>' +
      '<rect x="428" y="176" width="26" height="34" fill="#6d6d6d"/><rect x="433" y="180" width="16" height="10" fill="#cfe6d8"/>' +
      '<circle cx="320" cy="152" r="14" fill="#f1c9a5"/><path d="M304 150 Q320 130 336 150 Z" fill="#c8453a"/><rect x="302" y="166" width="36" height="34" rx="7" fill="#e8b74a"/>' +
      '<circle cx="120" cy="196" r="14" fill="#f1c9a5"/><path d="M107 194 Q120 176 133 194 Z" fill="#3b2a1a"/><rect x="104" y="210" width="32" height="46" rx="8" fill="#3b6ea5"/><rect x="104" y="255" width="32" height="30" fill="#4a4a4a"/><rect x="138" y="228" width="22" height="30" rx="3" fill="#8b5a2b"/><path d="M142 228 q7 -14 14 0" stroke="#8b5a2b" stroke-width="3" fill="none"/>' +
      '<circle cx="80" cy="226" r="10" fill="#f1c9a5"/><path d="M70 224 Q80 210 90 224 Z" fill="#3b2a1a"/><rect x="69" y="236" width="22" height="30" rx="6" fill="#d94f3d"/><rect x="69" y="265" width="22" height="18" fill="#4a4a4a"/><circle cx="96" cy="240" r="5" fill="#d94f3d"/>',
    office: '<rect width="640" height="340" fill="#eef1f4"/><rect x="380" y="30" width="230" height="140" fill="#cfe0ee" stroke="#b7c6d2" stroke-width="3"/>' +
      '<rect x="395" y="110" width="30" height="60" fill="#8fa3b5"/><rect x="430" y="80" width="40" height="90" fill="#7d93a6"/><rect x="478" y="100" width="26" height="70" fill="#8fa3b5"/><rect x="510" y="70" width="44" height="100" fill="#6f8699"/><rect x="560" y="120" width="34" height="50" fill="#8fa3b5"/>' +
      '<rect x="40" y="50" width="220" height="130" rx="4" fill="#1f2a36"/><rect x="50" y="60" width="200" height="110" fill="#ffffff"/>' +
      '<polyline points="65,150 100,135 135,140 170,110 205,100 240,75" fill="none" stroke="#0e6e86" stroke-width="4" stroke-linecap="round"/><line x1="65" y1="155" x2="240" y2="155" stroke="#bbb" stroke-width="2"/><line x1="65" y1="70" x2="65" y2="155" stroke="#bbb" stroke-width="2"/>' +
      '<rect x="140" y="180" width="20" height="24" fill="#4a5560"/><rect x="120" y="204" width="60" height="6" rx="2" fill="#4a5560"/>' +
      '<ellipse cx="400" cy="262" rx="190" ry="44" fill="#c9b08a"/><ellipse cx="400" cy="256" rx="190" ry="44" fill="#e0c9a1"/>' +
      '<circle cx="300" cy="180" r="15" fill="#f1c9a5"/><path d="M285 178 Q300 158 315 178 Z" fill="#3b2a1a"/><rect x="282" y="196" width="36" height="46" rx="8" fill="#2f5f8f"/><rect x="298" y="236" width="40" height="24" rx="3" fill="#333"/><rect x="300" y="238" width="36" height="16" fill="#9fc4de"/>' +
      '<circle cx="400" cy="172" r="15" fill="#f1c9a5"/><path d="M386 170 Q400 150 414 170 Z" fill="#6b3f2a"/><rect x="382" y="188" width="36" height="46" rx="8" fill="#7b5aa6"/><rect x="380" y="232" width="40" height="24" rx="3" fill="#333"/><rect x="382" y="234" width="36" height="16" fill="#9fc4de"/>' +
      '<circle cx="500" cy="180" r="15" fill="#f1c9a5"/><path d="M485 178 Q500 158 515 178 Z" fill="#1f1f1f"/><rect x="482" y="196" width="36" height="46" rx="8" fill="#3f8f5a"/><rect x="462" y="236" width="40" height="24" rx="3" fill="#333"/><rect x="464" y="238" width="36" height="16" fill="#9fc4de"/>' +
      '<circle cx="190" cy="215" r="15" fill="#f1c9a5"/><path d="M175 213 Q190 193 205 213 Z" fill="#3b2a1a"/><rect x="172" y="231" width="36" height="56" rx="8" fill="#c8453a"/><rect x="176" y="286" width="12" height="40" fill="#2a2a2a"/><rect x="192" y="286" width="12" height="40" fill="#2a2a2a"/><line x1="205" y1="240" x2="245" y2="200" stroke="#f1c9a5" stroke-width="7" stroke-linecap="round"/><line x1="245" y1="200" x2="256" y2="160" stroke="#555" stroke-width="3" stroke-linecap="round"/>' +
      '<rect x="0" y="300" width="640" height="40" fill="#d7d2c8"/>',
    dastarkhan: '<rect width="640" height="340" fill="#efe4d2"/><rect y="238" width="640" height="102" fill="#c9a57a"/><rect y="238" width="640" height="6" fill="#b08a5e"/>' +
      '<rect x="56" y="34" width="200" height="140" rx="4" fill="#b8453a"/><rect x="68" y="46" width="176" height="116" fill="none" stroke="#e8c46a" stroke-width="5"/><path d="M156 62 L196 104 L156 146 L116 104Z" fill="#e8c46a"/><path d="M156 82 L176 104 L156 126 L136 104Z" fill="#7a2a24"/><path d="M92 70 l12 12 -12 12 -12 -12Z M220 70 l12 12 -12 12 -12 -12Z M92 114 l12 12 -12 12 -12 -12Z M220 114 l12 12 -12 12 -12 -12Z" fill="#f2d98f"/>' +
      '<rect x="440" y="36" width="160" height="132" fill="#cfe3ee" stroke="#8b5a2b" stroke-width="6"/><line x1="520" y1="36" x2="520" y2="168" stroke="#8b5a2b" stroke-width="5"/><line x1="440" y1="102" x2="600" y2="102" stroke="#8b5a2b" stroke-width="5"/><circle cx="572" cy="66" r="14" fill="#f2d47a"/>' +
      '<path d="M146 176 Q142 124 170 124 Q198 124 194 176Z" fill="#f4f4f4"/><circle cx="170" cy="152" r="13" fill="#f1c9a5"/><rect x="146" y="170" width="48" height="70" rx="10" fill="#7b5aa6"/>' +
      '<circle cx="270" cy="166" r="12" fill="#f1c9a5"/><path d="M258 163 Q270 148 282 163 Z" fill="#3b2a1a"/><rect x="254" y="180" width="32" height="56" rx="8" fill="#d94f3d"/>' +
      '<path d="M358 176 Q354 124 380 124 Q406 124 402 176Z" fill="#3b2a1a"/><circle cx="380" cy="150" r="13" fill="#f1c9a5"/><rect x="356" y="168" width="48" height="70" rx="10" fill="#3b7dd8"/><ellipse cx="404" cy="196" rx="10" ry="6" fill="#ffffff" stroke="#2b6cb0" stroke-width="2"/>' +
      '<circle cx="480" cy="146" r="17" fill="#f1c9a5"/><path d="M462 144 Q480 122 498 144 Z" fill="#1f1f1f"/><rect x="454" y="165" width="52" height="74" rx="10" fill="#3f8f5a"/>' +
      '<ellipse cx="320" cy="262" rx="200" ry="40" fill="#8b5a2b"/><ellipse cx="320" cy="254" rx="200" ry="40" fill="#f6efe0"/><ellipse cx="320" cy="254" rx="186" ry="33" fill="none" stroke="#c8453a" stroke-width="3" stroke-dasharray="10 6"/>' +
      '<ellipse cx="320" cy="244" rx="26" ry="20" fill="#2f6fb5"/><rect x="310" y="218" width="20" height="8" rx="3" fill="#2f6fb5"/><circle cx="320" cy="215" r="4" fill="#2f6fb5"/><path d="M344 240 q18 -4 20 -16" stroke="#2f6fb5" stroke-width="6" fill="none" stroke-linecap="round"/><path d="M296 236 q-14 2 -12 14" stroke="#2f6fb5" stroke-width="5" fill="none"/><path d="M306 246 q14 8 28 0" stroke="#ffffff" stroke-width="3" fill="none"/>' +
      '<ellipse cx="220" cy="262" rx="34" ry="12" fill="#e9dcc2" stroke="#b08a5e" stroke-width="2"/><circle cx="208" cy="258" r="7" fill="#d9a441"/><circle cx="222" cy="262" r="7" fill="#c98f2e"/><circle cx="234" cy="257" r="7" fill="#d9a441"/><circle cx="216" cy="250" r="7" fill="#e3b457"/>' +
      '<ellipse cx="420" cy="262" rx="12" ry="7" fill="#ffffff" stroke="#2b6cb0" stroke-width="2"/><ellipse cx="460" cy="250" rx="12" ry="7" fill="#ffffff" stroke="#2b6cb0" stroke-width="2"/><ellipse cx="170" cy="244" rx="12" ry="7" fill="#ffffff" stroke="#2b6cb0" stroke-width="2"/><ellipse cx="270" cy="276" rx="12" ry="7" fill="#ffffff" stroke="#2b6cb0" stroke-width="2"/>' +
      '<ellipse cx="380" cy="282" rx="26" ry="9" fill="#e9dcc2" stroke="#b08a5e" stroke-width="2"/><circle cx="370" cy="279" r="6" fill="#d94f3d"/><circle cx="386" cy="281" r="6" fill="#6aa84f"/><circle cx="378" cy="273" r="6" fill="#f0a22c"/>' +
      '<ellipse cx="566" cy="306" rx="34" ry="14" fill="#8a8a8a"/><circle cx="598" cy="296" r="13" fill="#8a8a8a"/><path d="M590 286 l3 -10 6 8Z M604 286 l3 -10 4 10Z" fill="#8a8a8a"/><circle cx="602" cy="295" r="1.8" fill="#222"/><path d="M534 306 q-22 4 -18 -14" stroke="#8a8a8a" stroke-width="6" fill="none" stroke-linecap="round"/>',
    busstop: '<rect width="640" height="340" fill="#dbe6ee"/><rect x="0" y="60" width="110" height="170" fill="#b9c4cf"/><rect x="120" y="30" width="130" height="200" fill="#a7b4c0"/><rect x="470" y="50" width="170" height="180" fill="#b9c4cf"/>' +
      '<path d="M14 80 h20 v22 h-20Z M50 80 h20 v22 h-20Z M14 120 h20 v22 h-20Z M50 120 h20 v22 h-20Z M140 50 h22 v24 h-22Z M180 50 h22 v24 h-22Z M140 94 h22 v24 h-22Z M180 94 h22 v24 h-22Z M140 138 h22 v24 h-22Z M180 138 h22 v24 h-22Z M490 70 h24 v24 h-24Z M530 70 h24 v24 h-24Z M570 70 h24 v24 h-24Z M490 114 h24 v24 h-24Z M530 114 h24 v24 h-24Z M570 114 h24 v24 h-24Z" fill="#f2d98f"/>' +
      '<path d="M0 64 h110 v-6 h-110Z M120 34 h130 v-6 h-130Z M470 54 h170 v-6 h-170Z" fill="#ffffff"/>' +
      '<rect y="226" width="640" height="114" fill="#8d97a0"/><rect y="226" width="640" height="10" fill="#f4f7fa"/><rect y="290" width="640" height="50" fill="#eef3f7"/><path d="M40 262 h60 M160 262 h60 M280 262 h60 M400 262 h60 M520 262 h60" stroke="#f4f7fa" stroke-width="4"/>' +
      '<rect x="20" y="172" width="230" height="84" rx="14" fill="#e8b233"/><rect x="20" y="236" width="230" height="10" fill="#c98f1f"/><rect x="36" y="184" width="40" height="34" rx="4" fill="#cfe3ee"/><rect x="84" y="184" width="40" height="34" rx="4" fill="#cfe3ee"/><rect x="132" y="184" width="40" height="34" rx="4" fill="#cfe3ee"/><rect x="180" y="184" width="40" height="34" rx="4" fill="#cfe3ee"/><rect x="226" y="184" width="18" height="50" rx="3" fill="#cfe3ee"/><rect x="100" y="162" width="70" height="14" rx="3" fill="#333"/><circle cx="64" cy="258" r="16" fill="#333"/><circle cx="64" cy="258" r="6" fill="#999"/><circle cx="206" cy="258" r="16" fill="#333"/><circle cx="206" cy="258" r="6" fill="#999"/><circle cx="246" cy="224" r="5" fill="#fff6c8"/>' +
      '<rect x="320" y="150" width="6" height="140" fill="#5a6570"/><rect x="460" y="150" width="6" height="140" fill="#5a6570"/><rect x="310" y="140" width="166" height="14" rx="3" fill="#3f6f8f"/><rect x="330" y="160" width="126" height="90" fill="#cfe3ee" opacity="0.55"/><rect x="316" y="136" width="154" height="6" rx="3" fill="#ffffff"/><rect x="336" y="258" width="112" height="8" rx="2" fill="#6b4a2b"/><rect x="342" y="266" width="6" height="22" fill="#4a3a2a"/><rect x="436" y="266" width="6" height="22" fill="#4a3a2a"/>' +
      '<rect x="500" y="130" width="5" height="160" fill="#5a6570"/><rect x="488" y="112" width="30" height="30" rx="15" fill="#2f7a5a"/><rect x="495" y="120" width="16" height="11" rx="2" fill="#ffffff"/><circle cx="498" cy="133" r="2" fill="#ffffff"/><circle cx="508" cy="133" r="2" fill="#ffffff"/>' +
      '<circle cx="372" cy="208" r="13" fill="#f1c9a5"/><path d="M358 206 Q372 184 386 206Z" fill="#c8453a"/><rect x="356" y="222" width="32" height="50" rx="8" fill="#7b5aa6"/><rect x="358" y="270" width="12" height="20" fill="#333"/><rect x="374" y="270" width="12" height="20" fill="#333"/><rect x="388" y="238" width="20" height="24" rx="3" fill="#8b5a2b"/>' +
      '<circle cx="428" cy="204" r="13" fill="#f1c9a5"/><rect x="414" y="186" width="28" height="12" rx="4" fill="#333"/><rect x="412" y="218" width="32" height="56" rx="8" fill="#2b4f8f"/><rect x="412" y="226" width="32" height="6" fill="#d94f3d"/><rect x="414" y="272" width="12" height="18" fill="#333"/><rect x="430" y="272" width="12" height="18" fill="#333"/>' +
      '<circle cx="560" cy="232" r="10" fill="#f1c9a5"/><path d="M549 230 Q560 214 571 230Z" fill="#3f8f5a"/><rect x="548" y="242" width="24" height="32" rx="6" fill="#3f8f5a"/><rect x="550" y="272" width="9" height="16" fill="#333"/><rect x="561" y="272" width="9" height="16" fill="#333"/><rect x="578" y="286" width="44" height="6" rx="3" fill="#c8453a"/><path d="M572 256 L584 284" stroke="#6b4a2b" stroke-width="3"/>' +
      '<g fill="#ffffff"><circle cx="40" cy="30" r="3"/><circle cx="90" cy="20" r="2.5"/><circle cx="280" cy="40" r="3"/><circle cx="330" cy="90" r="2.5"/><circle cx="400" cy="30" r="3"/><circle cx="440" cy="100" r="2.5"/><circle cx="600" cy="30" r="3"/><circle cx="270" cy="120" r="2.5"/><circle cx="560" cy="170" r="3"/><circle cx="300" cy="190" r="2.5"/><circle cx="620" cy="200" r="2.5"/><circle cx="200" cy="20" r="2.5"/></g>'
  };
  function pictureSvg(pic) {
    var scene = SCENES[pic.scene] || SCENES.park;
    var svg = '<svg viewBox="0 0 640 340" role="img" aria-label="' + esc(pic.alt) + '"><title>' + esc(pic.alt) + '</title>' + scene + '</svg>';
    return '<figure class="picture">' + svg + '<figcaption>' + esc(LK(pic, 'note') || '') + '</figcaption></figure>';
  }
  function taskSkeleton(task) {
    var acc = 0;
    return '<div class="skeleton hintx" id="skel">' + (task.scaffold || []).map(function (st) { var from = acc; acc += st.minutes; return '<div class="skel" data-from="' + from * 60 + '" data-to="' + acc * 60 + '"><span class="tag">' + esc(LK(st, 'label')) + '<br>~' + st.minutes + ' ' + T('мин') + '</span><span><b>' + esc(LK(st, 'label')) + '.</b> <span class="hint hintx">' + esc(LK(st, 'hint')) + '</span></span></div>'; }).join('') + '</div>';
  }
  function taskElapsed() { return run.taskStart == null ? 0 : elapsed() - run.taskStart; }
  function updateTask(task) {
    var e = taskElapsed();
    var tc = document.getElementById('tclock');
    if (tc) { var left = task.minutes * 60 - e; tc.textContent = T('задание') + ' ' + (left >= 0 ? mmss(left) : '−' + mmss(-left)); tc.className = 'tclock' + (left < 0 ? ' over' : ''); }
    var items = document.querySelectorAll('#skel .skel');
    for (var i = 0; i < items.length; i++) { var from = +items[i].getAttribute('data-from'), to = +items[i].getAttribute('data-to'); items[i].className = 'skel' + (e >= to ? ' past' : e >= from ? ' now' : ''); }
  }
  function runWritingTasks(t, sec, es) {
    var saved = sp(t.id, 'writing') || {};
    if (run.texts == null) run.texts = saved.texts || {};
    if (run.crit == null) run.crit = saved.crit || {};
    if (run.taskIdx == null) run.taskIdx = saved.taskIdx || 0;
    if (run.taskSec == null) run.taskSec = saved.taskSec || {};
    var body;
    if (run.sub !== 'check') {
      var task = sec.tasks[run.taskIdx], last = run.taskIdx === sec.tasks.length - 1;
      var txt = run.texts[task.id] || '';
      body = '<div class="block">' + taskTabs(sec, run.taskIdx) +
        '<span class="setlabel">' + esc(task.title) + ' · ' + task.points + ' ' + T('баллов · ~') + task.minutes + ' ' + T('мин') + '</span>' +
        (task.picture ? pictureSvg(task.picture) : '') +
        '<p class="prompt-text">' + esc(task.prompt) + '</p>' + (task.targetNote ? '<p class="small muted">' + esc(LK(task, 'targetNote')) + '</p>' : '') +
        taskSkeleton(task) +
        (task.connectors ? '<div class="tags hintx">' + task.connectors.map(function (c) { return '<span class="tag-chip">' + esc(c) + '</span>'; }).join('') + '</div>' : '') +
        '<textarea class="essay" id="essay" data-task="' + task.id + '" lang="kk" spellcheck="false" placeholder="Жазыңыз…">' + esc(txt) + '</textarea><div class="wc" id="wc">' + wordCount(txt) + ' ' + T('слов · для максимума от') + ' ' + task.minWords + '</div>' + kbdBox(txt) +
        '<div class="actions"><button class="btn" data-act="next-task">' + (last ? T('Завершить письмо → самооценка') : T('Завершить задание →') + ' ' + esc(sec.tasks[run.taskIdx + 1].title)) + '</button><span class="hint">' + T('Черновик сохраняется автоматически.') + '</span></div></div>';
      run.afterRender = function () {
        var onTick = function () { updateTask(task); };
        if (!timer.iv) { startTimer(sec.minutes * 60, onTick); timer.start -= (saved.secondsUsed || 0) * 1000; } else timer.onTick = onTick;
        if (run.taskStart == null) run.taskStart = elapsed() - (run.taskSec[task.id] || 0);
        tick();
      };
      return timerBar(sec, '<span class="tclock" id="tclock"></span>') + body;
    }
    body = sec.tasks.map(function (task) {
      return '<div class="block"><span class="setlabel">' + esc(task.title) + ' · ' + task.points + ' ' + T('баллов') + '</span><p class="small muted">' + esc(task.prompt) + '</p><div class="essay-view">' + esc(run.texts[task.id] || '') + '</div><div class="wc">' + wordCount(run.texts[task.id]) + ' ' + T('слов') + ' · ' + mmss(run.taskSec[task.id] || 0) + '</div>' + capNote(task, run.texts[task.id]) + critScorer(task.id, task.criteria, run.crit[task.id] = run.crit[task.id] || [], critCaps(task, run.texts[task.id])) + wrBox(t, task) + '</div>';
    }).join('') + '<div class="actions"><button class="btn" data-act="save-tasks">' + T('Сохранить результат') + '</button>' + (run.timedOut ? '' : '<button class="btn ghost" data-act="back-tasks">' + T('Вернуться к тексту') + '</button>') + '</div>';
    run.afterRender = null;
    return body;
  }
  function speakTaskHtml(task) {
    if (task.questions) return '<ol class="prompt-list">' + task.questions.map(function (q) { return '<li><span><span class="badge level" style="margin-right:8px">' + q.level + '</span>' + esc(q.text) + '</span></li>'; }).join('') + '</ol>';
    return '<p class="prompt-text">' + esc(task.topic) + '</p><p class="small muted">Тірек сөздер:</p><div class="tags">' + task.keywords.map(function (k) { return '<span class="tag-chip">' + esc(k) + '</span>'; }).join('') + '</div>';
  }
  function runSpeakingTasks(t, sec, es) {
    var saved = sp(t.id, 'speaking') || {};
    if (run.crit == null) run.crit = saved.crit || {};
    if (run.tdone == null) run.tdone = {};
    if (run.sub === 'script') run.sub = 'prep';
    var body, clockLbl;
    if (run.sub === 'prep') {
      body = '<div class="block"><span class="setlabel">Дайындық · ' + sec.prepMinutes + ' ' + T('мин') + '</span><p class="small muted">' + T('Прочитайте оба задания и набросайте план: по одному тезису на вопрос и 3–4 опорных слова для темы. Бумагу на реальном тесте не дают - держите план в голове или на экране.') + '</p>' +
        sec.tasks.map(function (x) { return '<h3 class="mt">' + esc(LK(x, 'title')) + ' <span class="muted small">· ' + x.points + ' ' + T('баллов') + '</span></h3>' + speakTaskHtml(x); }).join('') +
        '<div class="actions"><button class="btn" data-act="prep-done">' + T('Подготовка окончена → отвечать (') + sec.answerMinutes + ' ' + T('мин)') + '</button></div></div>';
      clockLbl = T('подготовка');
    } else if (run.sub === 'answer') {
      body = micNotice() + '<div class="block"><span class="setlabel">' + T('Жауап беру') + ' · ' + sec.answerMinutes + ' ' + T('мин на оба задания') + '</span>' +
        sec.tasks.map(function (x, i) {
          return '<div class="sq" id="sq' + i + '"><h3>' + esc(LK(x, 'title')) + ' <span class="muted small">· ~' + x.minutes + ' ' + T('мин') + '</span></h3>' + speakTaskHtml(x) +
            '<div class="row mt">' + (run.tdone[x.id] != null ? '<span class="badge ok">' + T('отвечено') + ' · ' + mmss(run.tdone[x.id]) + '</span>' :
              '<button class="btn secondary small" data-act="task-start" data-task="' + x.id + '" data-min="' + x.minutes + '">' + T('Старт таймера') + '</button><span class="clock" id="tk-' + x.id + '"></span>') + ' ' + recButton(x.id) + '</div></div>';
        }).join('') +
        '<div class="actions"><button class="btn" data-act="finish-speaking-tasks">' + T('Завершить говорение → самооценка') + '</button><span class="hint">' + T('Запишите ответ на телефон, оценивать будете по записи.') + '</span></div></div>';
      clockLbl = T('ответ');
    } else {
      body = sec.tasks.map(function (x) { return '<div class="block"><span class="setlabel">' + esc(LK(x, 'title')) + ' · ' + x.points + ' ' + T('баллов') + '</span>' + speakTaskHtml(x) + '<div class="row mt"><span class="rec-slot" data-rec-key="' + esc(recKey(x.id)) + '"></span><span class="small muted">' + T('таймер:') + ' ' + mmss(run.tdone[x.id] || 0) + '</span></div>' + critScorer(x.id, sec.criteria, run.crit[x.id] || []) + '</div>'; }).join('') +
        '<div class="actions"><button class="btn" data-act="save-speaking-tasks">' + T('Сохранить результат') + '</button></div>';
      run.afterRender = null;
      return body;
    }
    run.afterRender = function () {
      var onTick = function () {
        var tc = document.getElementById('tclock'); if (!tc) return;
        var left = run.sub === 'prep' ? sec.prepMinutes * 60 - elapsed() : sec.answerMinutes * 60 - (elapsed() - (run.answerStart || 0));
        tc.textContent = clockLbl + ' ' + (left >= 0 ? mmss(left) : '−' + mmss(-left)); tc.className = 'tclock' + (left < 0 ? ' over' : '');
      };
      if (!timer.iv) startTimer(sec.minutes * 60, onTick); else timer.onTick = onTick;
      tick();
    };
    return timerBar(sec, '<span class="tclock" id="tclock"></span>') + body;
  }
  function startTaskTimer(taskId, minutes) {
    if (tkTimer) clearInterval(tkTimer);
    var t0 = Date.now();
    var btn = document.querySelector('[data-act="task-start"][data-task="' + taskId + '"]');
    if (btn) { btn.textContent = T('Ответ завершён'); btn.setAttribute('data-act', 'task-stop'); }
    tkTimer = setInterval(function () {
      var e = (Date.now() - t0) / 1000, c = document.getElementById('tk-' + taskId);
      if (!c) { clearInterval(tkTimer); return; }
      c.textContent = mmss(e); c.className = 'clock' + (e > minutes * 60 ? ' over' : '');
      run.tkElapsed = e;
    }, 250);
  }
  function tasksTotal(sec) { return sec.tasks.reduce(function (a, x) { return a + x.points; }, 0); }
  function critSum(obj) { var s = 0; Object.keys(obj || {}).forEach(function (k) { (obj[k] || []).forEach(function (v) { s += v || 0; }); }); return s; }


  /* ---------- запись ответов интервью: MediaRecorder + IndexedDB ---------- */
  var rec = { mr: null, chunks: [], key: null, stream: null, t0: 0, iv: null };
  function idb() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(new Error('no idb'));
      var r = indexedDB.open('kz-trainer', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('recs'); };
      r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); };
    });
  }
  function recPut(key, blob) { return idb().then(function (db) { return new Promise(function (res, rej) { var tx = db.transaction('recs', 'readwrite'); tx.objectStore('recs').put({ blob: blob, at: Date.now() }, key); tx.oncomplete = function () { res(); }; tx.onerror = function () { rej(tx.error); }; }); }); }
  function recGet(key) { return idb().then(function (db) { return new Promise(function (res) { var q = db.transaction('recs').objectStore('recs').get(key); q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); }; }); }).catch(function () { return null; }); }
  function recDel(key) { return idb().then(function (db) { db.transaction('recs', 'readwrite').objectStore('recs').delete(key); }).catch(function () {}); }
  function recKey(qkey) { return run.testId + '/' + run.type + '/' + qkey; }
  function micBlocked() {
    // Только реальная невозможность записи. featurePolicy внутри iframe часто отвечает «нельзя», хотя браузер доступ даёт,
    // поэтому по нему кнопку не отключаем - пробуем getUserMedia и показываем причину отказа.
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) return 'unsupported';
    if (!window.isSecureContext) return 'insecure';
    return null;
  }
  function micHint() {
    try { if (document.featurePolicy && !document.featurePolicy.allowsFeature('microphone')) return T('если браузер откажет - откройте тренажёр отдельной вкладкой'); } catch (e) {}
    return '';
  }
  function micNotice() {
    var b = micBlocked(); if (!b) return '';
    var why = b === 'insecure' ? T('Страница открыта не по https, браузер не даёт доступ к микрофону.') : T('Этот браузер не поддерживает запись с микрофона.');
    return '<div class="notice"><b class="t">' + T('Запись с микрофона недоступна') + '</b><p>' + why + ' ' + T('Кнопки записи отключены. Записывайте ответ на диктофон телефона или откройте тренажёр как отдельный сайт (локальная версия или GitHub Pages) - там запись работает.') + '</p></div>';
  }
  function recButton(qkey) {
    var full = recKey(qkey);
    if (rec.key === full) return '<button class="btn danger small" data-act="rec-stop">■ ' + T('Остановить запись') + ' <span class="mono" id="rec-clock">0:00</span></button>';
    var blocked = micBlocked();
    return '<button class="btn secondary small" data-act="rec-start" data-key="' + esc(full) + '"' + (rec.key || blocked ? ' disabled' : '') + '>● ' + T('Записать ответ') + '</button><span class="rec-slot" data-rec-key="' + esc(full) + '"></span><span class="hint rec-msg" data-rec-msg="' + esc(full) + '">' + (blocked ? T('микрофон недоступен в этом окне') : micHint()) + '</span>';
  }
  function recMsg(key, text) { var el = document.querySelector('[data-rec-msg="' + key + '"]'); if (el) el.textContent = text; }
  function startRec(key, btn) {
    var blocked = micBlocked();
    if (blocked) { recMsg(key, T('Запись недоступна:') + ' ' + (blocked === 'insecure' ? T('нужен https') : T('браузер не поддерживает'))); return; }
    recMsg(key, T('Запрашиваю доступ к микрофону… разрешите его во всплывающем окне браузера.'));
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      rec.stream = stream; rec.chunks = []; rec.key = key; rec.t0 = Date.now();
      var mr = new MediaRecorder(stream); rec.mr = mr;
      mr.ondataavailable = function (e) { if (e.data && e.data.size) rec.chunks.push(e.data); };
      mr.onstop = function () {
        var blob = new Blob(rec.chunks, { type: mr.mimeType || 'audio/webm' });
        stream.getTracks().forEach(function (tr) { tr.stop(); });
        var k = rec.key; rec.key = null; rec.mr = null; rec.stream = null; clearInterval(rec.iv);
        recPut(k, blob).catch(function () {}).then(function () { route(); });
      };
      mr.start(); route();
      rec.iv = setInterval(function () { var c = document.getElementById('rec-clock'); if (c) c.textContent = mmss((Date.now() - rec.t0) / 1000); }, 500);
    }).catch(function (err) {
      var name = err && err.name ? err.name : String(err);
      var policy = false; try { policy = !!(document.featurePolicy && !document.featurePolicy.allowsFeature('microphone')); } catch (x) {}
      var msg = /NotAllowed|Permission|Security/i.test(name) ? (policy ? T('Это окно встроено в другую страницу, и она не пропускает микрофон внутрь. Откройте тренажёр отдельной вкладкой (кнопка «открыть в новой вкладке» у артефакта или локальный dist/index.html) - там запись работает.') : T('Доступ к микрофону запрещён. Нажмите на значок замка или камеры в адресной строке и разрешите микрофон, затем повторите.')) :
        /NotFound|Devices/i.test(name) ? T('Микрофон не найден: проверьте, что он подключён и выбран в системе.') : T('Не удалось включить микрофон:') + ' ' + name;
      recMsg(key, msg);
    });
  }
  function stopRec() { if (rec.mr && rec.mr.state !== 'inactive') rec.mr.stop(); else if (rec.stream) { rec.stream.getTracks().forEach(function (tr) { tr.stop(); }); rec.key = null; } }
  function fillRecSlots() {
    var slots = document.querySelectorAll('[data-rec-key]');
    Array.prototype.forEach.call(slots, function (el) {
      var key = el.getAttribute('data-rec-key');
      recGet(key).then(function (r) {
        if (!r || !el.isConnected) return;
        var url = URL.createObjectURL(r.blob);
        el.innerHTML = '<audio controls src="' + url + '"></audio><span class="hint">' + fmtDate(r.at) + '</span>';
      });
    });
  }
  /* --- разбор / результат --- */
  function viewReview(t, sec, es, saved) {
    var head, body;
    if (sec.questions) {
      var pct = Math.round(100 * saved.score / saved.total);
      head = '<div class="score-card"><div class="score-big">' + saved.score + '<small>/' + saved.total + '</small></div><div><b>' + (pct >= 80 ? T('Уверенно.') : pct >= 50 ? T('Есть пробелы - смотрите разбор.') : T('Слабо - раздел стоит пройти заново после разбора.')) + '</b><div class="m">' + T('Время:') + ' ' + mmss(saved.secondsUsed || 0) + ' ' + T('из') + ' ' + sec.minutes + ':00 · ' + fmtDate(saved.finishedAt) + '</div></div></div>';
      if (sec.parts) {
        var offR = 0;
        body = sec.parts.map(function (pt, i) {
          var au = KZ.audio && KZ.audio[t.id + '-p' + (i + 1)];
          var html = '<div class="block"><span class="setlabel">' + T('Текст') + ' ' + (i + 1) + ' · ' + esc(pt.label) + '</span><h3>' + esc(pt.script.title) + '</h3>' +
            (au ? '<audio controls preload="none" src="' + au.src + '" style="width:100%;margin-bottom:10px"></audio>' : '') + '<div class="script" lang="kk">' + esc(pt.script.text) + '</div></div>' +
            '<div class="block"><span class="setlabel">' + T('Разбор') + '</span>' + renderQuestions({ questions: pt.questions }, saved.answers || {}, true, null, { test: t.id, section: sec.type, offset: offR }) + '</div>';
          offR += pt.questions.length; return html;
        }).join('');
      } else
      body = (sec.script ? '<div class="block"><span class="setlabel">' + T('Скрипт') + '</span><h3>' + esc(sec.script.title) + '</h3>' + (KZ.audio && KZ.audio[t.id] ? '<audio controls preload="none" src="' + KZ.audio[t.id].src + '" style="width:100%;margin-bottom:10px"></audio>' : '') + '<div class="script" lang="kk">' + esc(sec.script.text) + '</div></div>' : '') +
        (sec.passage ? '<div class="block"><div class="passage-title">Мәтін · ' + esc(sec.passage.title) + '</div><div class="passage">' + sec.passage.paragraphs.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div></div>' : '') +
        '<div class="block"><span class="setlabel">' + T('Разбор') + '</span>' + renderQuestions(sec, saved.answers || {}, true, null, { test: t.id, section: sec.type }) + '</div>';
    } else if (sec.tasks) {
      var pct2 = Math.round(100 * saved.score / saved.total);
      head = '<div class="score-card"><div class="score-big">' + saved.score + '<small>/' + saved.total + '</small></div><div><b>' + T('Самооценка по официальным критериям') + (pct2 >= 80 ? ' - ' + T('уровень C1.') : pct2 >= 60 ? ' - ' + T('уровень B2.') : pct2 >= 50 ? ' - ' + T('уровень B1.') : pct2 >= 40 ? ' - ' + T('уровень A2.') : pct2 >= 30 ? ' - ' + T('уровень A1.') : ' - ' + T('ниже порога A1.')) + '</b><div class="m">' + T('Пороги блока: A1 от 30 %, A2 от 40 %, B1 от 50 %, B2 от 60 %, C1 от 80 %') + ' · ' + mmss(saved.secondsUsed || 0) + ' · ' + fmtDate(saved.finishedAt) + '</div></div></div>';
      body = sec.tasks.map(function (x) {
        var crit = x.criteria || sec.criteria;
        return '<div class="block"><span class="setlabel">' + esc(LK(x, 'title')) + ' · ' + x.points + ' ' + T('баллов') + '</span>' +
          (sec.type === 'writing' ? '<p class="small muted">' + esc(x.prompt) + '</p><div class="essay-view">' + esc((saved.texts || {})[x.id] || '') + '</div><div class="wc">' + wordCount((saved.texts || {})[x.id]) + ' ' + T('слов') + '</div>' : speakTaskHtml(x) + '<div class="row mt"><span class="rec-slot" data-rec-key="' + esc(t.id + '/speaking/' + x.id) + '"></span></div>') +
          critView(crit, (saved.crit || {})[x.id]) + (sec.type === 'writing' ? wrBox(t, x) : '') + '</div>';
      }).join('');
    } else if (sec.type === 'writing') {
      var prompt = sec.prompts.filter(function (p) { return p.id === saved.promptId; })[0] || {};
      head = '<div class="score-card"><div class="score-big">' + saved.score + '<small>/' + saved.total + '</small></div><div><b>' + T('Чек-лист самопроверки.') + '</b><div class="m">' + wordCount(saved.text) + ' ' + T('слов') + ' · ' + mmss(saved.secondsUsed || 0) + ' ' + T('из') + ' ' + sec.minutes + ':00 · ' + fmtDate(saved.finishedAt) + '</div></div></div>';
      body = '<div class="block"><span class="setlabel">' + T('Тема') + '</span><p>' + esc(prompt.text) + '</p><div class="essay-view">' + esc(saved.text) + '</div>' + wrBox(t, wrTask(t, saved.promptId)) + '</div>' +
        '<div class="block"><span class="setlabel">' + T('Самопроверка') + '</span><ul class="checklist">' + checklistOf(sec).map(function (c, i) { return '<li class="static" style="' + (saved.checks && saved.checks[i] ? 'color:var(--good)' : '') + '">' + esc(c) + (saved.checks && saved.checks[i] ? ' ✓' : '') + '</li>'; }).join('') + '</ul></div>';
    } else {
      var set = sec.sets.filter(function (s) { return s.id === saved.setId; })[0] || { title: '', questions: [] };
      head = '<div class="score-card"><div class="score-big">' + saved.score + '<small>/' + saved.total + '</small></div><div><b>' + T('Чек-лист самопроверки.') + '</b><div class="m">' + esc(LK(set, 'title')) + ' · ' + mmss(saved.secondsUsed || 0) + ' · ' + fmtDate(saved.finishedAt) + '</div></div></div>';
      body = '<div class="block"><span class="setlabel">' + T('Вопросы и записи') + '</span><ol class="prompt-list">' + set.questions.map(function (q, i) { return '<li><span>' + esc(q) + '<div class="row mt"><span class="rec-slot" data-rec-key="' + esc(t.id + '/speaking/' + set.id + '-' + i) + '"></span></div></span></li>'; }).join('') + '</ol></div>' +
        '<div class="block"><span class="setlabel">' + T('Самопроверка') + '</span><ul class="checklist">' + checklistOf(sec).map(function (c, i) { return '<li class="static" style="' + (saved.checks && saved.checks[i] ? 'color:var(--good)' : '') + '">' + esc(c) + (saved.checks && saved.checks[i] ? ' ✓' : '') + '</li>'; }).join('') + '</ul></div>';
    }
    var next = nextSection(t, sec.type), auto = !isSelf(sec.type), vv = verdict(t);
    /* две группы, чтобы не путать: идти дальше по тесту или ещё потренировать этот раздел (просьба владельца 01.11.2026) */
    var nextBtn = next ? '<a class="btn small" href="#/test/' + t.id + '/' + next.type + '">' + T('Следующий раздел:') + ' ' + esc(LK(KZ.sectionTypes[next.type], 'label')) + '</a>' : '<a class="btn small" href="#/test/' + t.id + '">' + T('К итогам теста') + '</a>';
    var order = nextSteps(['<div class="nstep">' + nextBtn + '</div>', auto ? resultsStep(t) : ''], 'По порядку теста');
    var more = nextSteps(['<div class="nstep"><button class="btn small ghost" data-act="retry">' + T('Пройти заново') + '</button></div>', feedbackLink(t, sec, saved) ? '<div class="nstep">' + feedbackLink(t, sec, saved) + '</div>' : '',
      sec.type === 'listening' ? blocksStep(t) : '', auto && saved.total ? levelStep(t, Math.round(100 * saved.score / saved.total)) : '', vv && vv.all ? variantStep(t) : ''], 'Потренироваться ещё');
    run.afterRender = null;
    return head + diffAsk(t, sec, saved) + body + order + more + endBar(t, sec, saved);
  }
  /* Сроки апелляции сверены 18.09.2026: правила системы «ҚАЗТЕСТ» (adilet.zan.kz/kaz/docs/V2400035109) - заявление
     в течение 2 рабочих дней после результата; страница апелляции НЦТ (testcenter.kz) - по тыңдалым/оқылым
     в день тестирования сразу после выдачи результата. По QazResmiTest официальных сроков мы не нашли, поэтому не пишем.
     Ссылка на канал (KZ.site.telegramChannel) - в подвале, см. remindCta(). */
  /* «Поделиться результатом» - после разделов с автоматической проверкой. Ссылка ведёт на посадочную страницу
     уровня на языке интерфейса с метками utm_source=share, чтобы в статистике было видно такие переходы.
     Telegram - прямой ссылкой t.me/share; на телефонах, где есть системное меню «Поделиться», - ещё и оно. */
  function shareCta(t, sec, saved) {
    if (!sec.questions || !saved || !saved.total || !KZ.site || !KZ.site.siteUrl || KZ.site.build === 'inline') return '';
    var kk = KZ.lang === 'kk', exam = t.exam === 'kaztest' ? 'ҚАЗТЕСТ' : 'QazResmiTest', label = LK(KZ.sectionTypes[sec.type], 'label');
    var url = KZ.site.siteUrl + (kk ? 'kk/' : 'ru/') + t.exam + '/' + t.level.toLowerCase() + '/?utm_source=share&utm_medium=';
    var text = kk
      ? exam + ' ' + t.level + ' сынақ тесті, Qazaq Trainer: ' + label.toLowerCase() + ' - ' + saved.score + '/' + saved.total + '. Тегін, тіркеусіз:'
      : 'Пробный ' + exam + ' ' + t.level + ' на Qazaq Trainer: ' + label.toLowerCase() + ' - ' + saved.score + ' из ' + saved.total + '. Бесплатно и без регистрации:';
    var tg = 'https://t.me/share/url?url=' + encodeURIComponent(url + 'telegram') + '&text=' + encodeURIComponent(text);
    var card = ' data-exam="' + esc(exam) + '" data-level="' + esc(t.level) + '" data-label="' + esc(label) + '" data-score="' + saved.score + '" data-total="' + saved.total + '"' +
      ' data-share-text="' + esc(text) + '" data-share-url="' + esc(url + 'image') + '"';
    var mail = 'mailto:?subject=' + encodeURIComponent('Qazaq Trainer') + '&body=' + encodeURIComponent(text + ' ' + url + 'email');
    function ib(n, label) { return '<button class="btn ghost icon" data-share="image" data-soc="' + n + '"' + card + ' aria-label="' + label + '" title="' + label + '">' + socIcon(n) + '</button>'; }
    return '<span class="share-icons" hidden>' + ib('instagram', 'Instagram') + ib('tiktok', 'TikTok') +
      '<a class="btn ghost icon" href="' + esc(tg) + '" target="_blank" rel="noopener" data-share="telegram" aria-label="Telegram" title="Telegram">' + socIcon('telegram') + '</a>' +
      '<a class="btn ghost icon" href="' + esc(mail) + '" data-share="email" aria-label="Email" title="Email">' + socIcon('mail') + '</a></span>';
  }
  /* низ раздела: значок «Поделиться» раскрывает значки площадок (без слов), рядом кнопка «К результатам» (просьба владельца 01.11.2026) */
  function endBar(t, sec, saved) {
    var sh = shareCta(t, sec, saved);
    return '<div class="actions share dz-end">' + (sh ? '<button class="btn ghost icon" data-act="share-toggle" aria-expanded="false" aria-label="' + T('Поделиться') + '" title="' + T('Поделиться') + '">' + socIcon('share') + '</button>' + sh : '') +
      '<button class="btn ghost small" data-act="to-top">↑ ' + T('К результатам') + '</button></div>';
  }
  /* Картинка результата 1080×1920 для сторис (26.10.2026): за месяц ссылкой «Поделиться» не воспользовался никто,
     а результат картинкой выкладывают охотнее. Рисуется на canvas прямо в браузере, никуда не отправляется.
     На телефоне уходит в системное меню «Поделиться» файлом (если браузер умеет делиться файлами), иначе скачивается. */
  /* Instagram и TikTok не принимают ссылку «поделиться»: даём две кнопки подряд - сохранить картинку и открыть приложение (01.11.2026) */
  function openStoryCard(src, soc) {
    var old = document.getElementById('story-card'); if (old) old.remove();
    var name = soc === 'tiktok' ? 'TikTok' : 'Instagram', url = soc === 'tiktok' ? 'https://www.tiktok.com/' : 'https://www.instagram.com/';
    var box = document.createElement('div'); box.id = 'story-card'; box.className = 'story-card'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', name);
    var attrs = ['exam', 'level', 'label', 'score', 'total', 'share-text', 'share-url'].map(function (k) { return ' data-' + k + '="' + esc(src.getAttribute('data-' + k) || '') + '"'; }).join('');
    box.innerHTML = '<div class="story-panel"><button class="btn ghost small story-x" data-act="story-close" aria-label="' + T('Закрыть') + '">✕</button>' +
      '<p class="story-t">' + T('Результат в сторис за два шага') + '</p>' +
      '<ol class="story-steps"><li><button class="btn" data-share="image"' + attrs + '>' + T('Сохранить картинку') + '</button></li>' +
      '<li><a class="btn ghost" href="' + url + '" target="_blank" rel="noopener" data-share="app-' + soc + '">' + T('Открыть') + ' ' + name + '</a></li></ol></div>';
    box.addEventListener('click', function (e) { if (e.target === box) box.remove(); });
    document.body.appendChild(box);
    var f = box.querySelector('button.btn[data-share]'); if (f) f.focus();
  }
  function shareImage(btn) {
    var d = function (k) { return btn.getAttribute('data-' + k) || ''; };
    var kk = KZ.lang === 'kk', W = 1080, H = 1920;
    var score = +d('score'), total = +d('total'), pct = total ? Math.round(100 * score / total) : 0;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d');
    var ready = document.fonts && document.fonts.load
      ? Promise.all(['800 150px Geologica', '600 64px "Golos Text"', '500 40px "Golos Text"'].map(function (f) { return document.fonts.load(f).catch(function () {}); }))
      : Promise.resolve();
    ready.then(function () {
      /* макет 01.11.2026: синий фон с узором қошқар мүйіз, шапка и плашка-призыв как в жёлтом варианте, счёт одной крупной цифрой */
      var NAVY = '#34497a', SUN = '#f0d48a', ONSUN = '#232d45', GF = 'Geologica, system-ui, sans-serif', PF = '"Golos Text", system-ui, sans-serif';
      g.fillStyle = NAVY; g.fillRect(0, 0, W, H);
      var horn = ['M50 92V60C50 36 60 12 79 12c13 0 20 12 15 23-5 10-20 9-22-1-1-8 8-12 13-6', 'M50 60C50 36 40 12 21 12 8 12 1 24 6 35c5 10 20 9 22-1 1-8-8-12-13-6',
        'M50 74c7 2 16 1 20-6 3-6-3-11-8-8', 'M50 74c-7 2-16 1-20-6-3-6 3-11 8-8', 'M36 92h28'].map(function (q) { return new Path2D(q); });
      function mark(x, y, size, color) {
        g.save(); g.translate(x, y); g.scale(size / 100, size / 100); g.strokeStyle = color; g.lineWidth = 7.5; g.lineCap = 'round'; g.lineJoin = 'round';
        horn.forEach(function (q) { g.stroke(q); }); g.restore();
      }
      for (var row = 0, yy = -40; yy < H; yy += 240, row++) for (var xx = (row % 2 ? -120 : 0); xx < W; xx += 240) mark(xx, yy, 150, 'rgba(240,212,138,0.10)');
      g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      var head = d('head') || d('exam'), fs = 84;
      do { g.font = '800 ' + fs + 'px ' + GF; fs -= 4; } while (g.measureText(head).width > W - 160 && fs > 48);
      g.fillStyle = '#ffffff'; g.fillText(head, W / 2, 270);
      var sub = d('big') ? (d('foot') || '') : (d('label') ? (kk ? d('level') + ' деңгейі · ' : 'уровень ' + d('level') + ' · ') + d('label') : '');
      g.font = '600 46px ' + PF; g.fillStyle = '#e4e8f0';
      var sf = 46; while (g.measureText(sub).width > W - 140 && sf > 30) { sf -= 2; g.font = '600 ' + sf + 'px ' + PF; }
      if (sub) g.fillText(sub, W / 2, 360);
      if (d('big')) {   // экспресс-тест: вместо счёта крупно уровень, без полосы процента
        g.fillStyle = SUN; g.font = '800 300px ' + GF; g.fillText(d('big'), W / 2, 960);
      } else {
        g.fillStyle = SUN; g.font = '800 560px ' + GF; g.fillText(String(score), W / 2, 1010);
        g.fillStyle = '#ffffff'; g.font = '700 84px ' + GF; g.fillText(kk ? '/ ' + total : 'из ' + total, W / 2, 1130);
        var bx = 140, bw = W - 280, by = 1210;
        g.fillStyle = 'rgba(255,255,255,0.18)'; roundRect(g, bx, by, bw, 36, 18); g.fill();
        g.fillStyle = SUN; roundRect(g, bx, by, Math.max(36, bw * pct / 100), 36, 18); g.fill();
      }
      g.fillStyle = SUN; roundRect(g, 140, 1330, W - 280, 230, 14); g.fill();
      g.fillStyle = ONSUN; g.font = '800 62px ' + GF; g.fillText(kk ? 'Деңгейіңізді тексеріңіз' : 'Проверь свой уровень', W / 2, 1425);
      g.font = '600 44px ' + PF; g.fillText(kk ? 'Тегін. Тіркеусіз.' : 'Бесплатно. Без регистрации.', W / 2, 1500);
      g.fillStyle = '#ffffff'; g.font = '800 68px ' + GF; g.fillText('qazaqtrainer.com', W / 2, 1720);
      g.fillStyle = '#c8d0e0'; g.font = '600 38px ' + PF; g.fillText('Telegram · TikTok · Instagram: @qazaq.trainer', W / 2, 1800);
      c.toBlob(function (blob) {
        if (!blob) return;
        var name = 'qazaq-trainer-' + d('level').toLowerCase() + '.png';
        var file = typeof File === 'function' ? new File([blob], name, { type: 'image/png' }) : null;
        if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
          navigator.share({ files: [file], text: d('share-text') + ' ' + d('share-url') }).catch(function () {});
          return;
        }
        var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      }, 'image/png');
    });
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  /* Ссылка на канал в подвале. Напоминания о сессиях ҚАЗТЕСТ убраны 23.11.2026, канал остаётся ради «задания дня».
     Клик по-прежнему уходит событием remind, чтобы статистика не рвалась. */
  function remindCta(where) {
    if (!KZ.site || !KZ.site.telegramChannel || where !== 'footer') return '';
    return " · <a href='https://t.me/" + esc(KZ.site.telegramChannel) + "' target='_blank' rel='noopener' data-remind='footer'>" + T('Задание дня - в Telegram') + '</a>';
  }
  function feedbackLink(t, sec, saved) {
    if (!KZ.site || !KZ.site.feedbackTelegram) return '';
    var ctx = (t ? t.id : '') + (sec ? '/' + sec.type : '') + (saved && saved.total ? ' ' + saved.score + '/' + saved.total : '');
    return '<a class="btn ghost" target="_blank" rel="noopener" href="https://t.me/' + esc(KZ.site.feedbackTelegram) + '" data-ctx="' + esc(ctx) + '">' + T('Написать в Telegram') + '</a><span class="hint">' + T('Отзыв о тесте') + ': ' + esc(ctx) + '</span>';
  }
  /* ---------------- проверка письма командой (пилот, 15.11.2026) ----------------
     Кнопка «Отправить на проверку команде» у эссе ҚАЗТЕСТ (kind: 'essay') после того, как текст зафиксирован: на экране самооценки и в разборе.
     Где включено, решает KZ.site.writingReview (src/data/site.js): 'lab' - только лаборатория (build === 'lab'), 'all' - ещё и публичный сайт
     (в том числе «Новый сайт» внутри лаборатории), false - нигде. Без включения блока нет, запросов нет и в sessionStorage ничего не пишется.
     Текст уходит POST на /api/writing/submit (tools/writing-api.js) телом text/plain: в лаборатории на тот же origin (воркер лаборатории,
     вход уже пройден), на публичном сайте - на KZ.site.eventsUrl (публичный воркер, CORS пускает только наши домены); ответ - код работы из 8 знаков
     (алфавит как у кода переноса), который сохраняется в state.writing и переживает экспорт/импорт и код переноса через cleanState.
     Имени, почты и идентификаторов не передаётся. Перед отправкой обязательна галочка согласия. */
  var WR_FLAG = KZ.site && KZ.site.writingReview, WR_BUILD = KZ.site && KZ.site.build;
  var WR_LABHOST = WR_BUILD === 'lab' || /^lab\./i.test(location.hostname);   // лаборатория (и её «Новый сайт»): запросы на свой origin, за Cloudflare Access
  var WR_API = WR_LABHOST ? '' : String((KZ.site && KZ.site.eventsUrl) || '').replace(/\/$/, '');   // публичный сайт: eventsUrl; пусто - отправлять некуда
  var WR_ON = (WR_FLAG === 'all' && (WR_BUILD === 'lab' || (WR_BUILD === 'site' && (WR_LABHOST || !!WR_API)))) || (WR_FLAG === 'lab' && WR_BUILD === 'lab');
  /* Раскладка (16.11.2026, решение владельца): буква не та - это ошибка, поэтому предупреждаем заранее, прямо под полем.
     Срабатывает от 12 слов: казахских букв нет совсем или текст в основном латиницей. Отправке не мешает. Показывается там же, где блок отправки (WR_ON). */
  function kbdWarn(text) {
    if (!WR_ON) return '';
    text = String(text || '');
    if (wordCount(text) < 12) return '';
    var lat = (text.match(/[A-Za-z]/g) || []).length, cyr = (text.match(/[\u0400-\u04FF]/g) || []).length;
    if (lat > cyr) return T('Текст набран латиницей. Пишите казахской кириллицей, иначе слова будут считаться ошибками.');
    if (!/[әғқңөұүһіӘҒҚҢӨҰҮҺІ]/.test(text)) return T('В тексте нет казахских букв: ә, ғ, қ, ң, ө, ұ, ү, і. При проверке каждое такое слово считается ошибкой. Включите казахскую раскладку.');
    return '';
  }
  function kbdBox(text) { var w = kbdWarn(text); return '<div class="kbd-warn" id="kbd-warn" role="status" aria-live="polite"' + (w ? '' : ' hidden') + '>' + esc(w) + '</div>'; }
  function kbdSync(text) { var el = document.getElementById('kbd-warn'); if (!el) return; var w = kbdWarn(text); el.textContent = w; el.hidden = !w; }
  var WR_MIN = 50, WR_MAX = 8000, WR_KEEP = 50;   // слов не меньше, знаков не больше (как на сервере), сколько работ помним
  var WR_WAIT = 20;   // секунд над заданием до отправки (как WR_LIMITS.minSeconds на сервере); считаем здесь, сервер проверяет присланное t
  var wrUi = {};     // по ключу «тест|задание»: consent (галочка), busy, msg, t0 (когда блок впервые показан) - живёт до перезагрузки, галочку каждый раз ставят заново
  var wrStat = {};   // код → {status: 'new' | 'ready' | 'none' | 'err', at, busy} - ответы /api/writing/status
  /* utm и источник первого просмотра вкладки: в лаборатории статистика выключена, поэтому считаем сами и запоминаем на вкладку */
  var WR_LAND = (function () {
    if (!WR_ON) return { ref: '', utm: '' };
    try {
      var k = 'kz-trainer:land', v = sessionStorage.getItem(k);
      if (v) return JSON.parse(v);
      var l = landing(''), o = { ref: l.ref || '', utm: l.utm || '' };
      sessionStorage.setItem(k, JSON.stringify(o)); return o;
    } catch (e) { return { ref: '', utm: '' }; }
  })();
  function wrKey(tid, taskId) { return tid + '|' + taskId; }
  function wrTask(t, taskId) {   // задание раздела письма по id: в разделе говорения тоже есть t1/t2, поэтому только writing
    var r = null;
    (t ? t.sections : []).forEach(function (s) {
      if (s.type !== 'writing') return;
      (s.tasks || []).forEach(function (x) { if (x.id === taskId) r = x; });
      // QazResmiTest (23.11.2026): у письма нет tasks, есть темы prompts; работа = выбранная тема, id задания = id темы
      (s.prompts || []).forEach(function (x) { if (x.id === taskId) r = { id: x.id, kind: 'essay', prompt: x.text, qrt: true }; });
    });
    return r;
  }
  function wrText(t, taskId) {
    if (t.id === KONKURS.id) return konkursText;
    var saved = sp(t.id, 'writing') || {};
    if (run && run.testId === t.id && run.promptId === taskId && !run.texts) return String(run.text || '');   // QazResmiTest: один текст на выбранную тему
    if (!saved.texts && saved.promptId === taskId) return String(saved.text || '');
    var v = run && run.testId === t.id && run.texts && run.texts[taskId] != null ? run.texts[taskId] : (saved.texts || {})[taskId];
    return String(v || '');
  }
  function wrHash(t, taskId, text) {   // cyrb53: короткий отпечаток «тест + задание + текст», чтобы узнать повторную отправку без хранения текста
    var s = t.id + '\n' + taskId + '\n' + text.replace(/\s+/g, ' ').trim(), h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0, ch; i < s.length; i++) { ch = s.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  function wrFind(tid, taskId, h) {
    var l = state.writing || [];
    for (var i = l.length - 1; i >= 0; i--) if (l[i].test === tid && l[i].task === taskId && l[i].h === h) return l[i];
    return null;
  }
  function wrLabel(code) { return 'QT-' + code.slice(0, 4) + '-' + code.slice(4); }
  /* подсказка под кнопкой и признак «можно отправлять» считаются в одном месте: и для вёрстки, и для обновления на месте */
  function wrHint(n, text, ui) {
    if (ui.msg) return ui.msg;
    if (!n) return T('Текст пустой: сначала напишите его.');
    if (n < WR_MIN) return T('Для проверки нужно не меньше 50 слов, сейчас:') + ' ' + n;
    if (Array.from(text).length > WR_MAX) return T('Текст слишком длинный: допустимо до 8000 знаков.');
    return '';
  }
  function wrCan(n, text, ui) { return !!ui.consent && !ui.busy && n >= WR_MIN && Array.from(text).length <= WR_MAX; }
  /* Сколько секунд человек провёл над этим заданием: время письма из прогресса (taskSec, пишется при переходе к самопроверке) или время с тех пор,
     как блок отправки впервые показан на этой странице, смотря что больше. Так тот, кто писал текст в тренажёре, не ждёт ни секунды, а тот, кто
     вставил готовый текст и сразу нажал, ждёт WR_WAIT секунд. Число уходит на сервер в t; сервер сам отказывает, если t меньше своего минимума. */
  function wrSpent(t, taskId, ui) {
    var saved = sp(t.id, 'writing') || {}, ts = (run && run.testId === t.id && run.taskSec) ? run.taskSec : (saved.taskSec || {});
    var here = ui.t0 ? (Date.now() - ui.t0) / 1000 : 0;
    var qrt = (run && run.testId === t.id && run.promptId === taskId ? run.secondsUsed : 0) || (saved.promptId === taskId ? saved.secondsUsed : 0) || 0;   // QazResmiTest: время письма раздела
    return Math.floor(Math.max(+ts[taskId] || 0, +qrt, here));
  }
  function wrBox(t, task) {
    if (!WR_ON || !task || task.kind !== 'essay') return '';
    var key = wrKey(t.id, task.id), text = wrText(t, task.id), n = wordCount(text), ui = wrUi[key] || (wrUi[key] = {});
    if (!ui.t0) ui.t0 = Date.now();
    var at = ' data-wr="' + esc(key) + '" data-test="' + esc(t.id) + '" data-task="' + esc(task.id) + '"';
    var sent = wrFind(t.id, task.id, wrHash(t, task.id, text));
    if (sent) {
      var bot = (KZ.site && KZ.site.writingBot) || 'qzqtrainer_bot';
      wrWatch(sent.code, key);   // узнать, не готов ли отчёт: тогда блок перерисуется со ссылкой «Открыть отчёт»
      if ((wrStat[sent.code] || {}).status === 'ready') {
        return '<div class="wr ok" tabindex="-1"' + at + '><b class="t">' + T('Проверка письма командой') + '</b>' +
          '<p role="status">' + T('Отчёт готов.') + '</p>' +
          '<p>' + T('Код работы:') + ' <b class="code-out">' + esc(wrLabel(sent.code)) + '</b></p>' +
          '<p class="row">' + wrOpenLink(sent.code, 'btn small') + '</p>' +
          '<p class="small muted">' + T('Отправленные работы можно найти и удалить на странице «Мой прогресс».') + ' <a href="#/progress">' + T('Мой прогресс') + '</a></p></div>';
      }
      return '<div class="wr ok" tabindex="-1"' + at + '><b class="t">' + T('Проверка письма командой') + '</b>' +
        '<p role="status">' + T('Текст получен. Наша команда проверит его в течение суток, отчёт появится на этой странице.') + '</p>' +
        '<p>' + T('Код работы:') + ' <b class="code-out">' + esc(wrLabel(sent.code)) + '</b></p>' +
        '<p class="row"><a class="btn small" href="https://t.me/' + esc(bot) + '?start=w_' + esc(sent.code) + '" target="_blank" rel="noopener">' + T('Получить уведомление в Telegram') + '</a></p>' +
        '<p class="small muted">' + T('Отправленные работы можно найти и удалить на странице «Мой прогресс».') + ' <a href="#/progress">' + T('Мой прогресс') + '</a></p></div>';
    }
    return '<div class="wr"' + at + '><b class="t">' + T('Проверка письма командой') + '</b>' +
      '<p>' + T('Отправьте этот текст нашей команде: мы прочитаем его и подготовим отчёт.') + '</p>' +
      /* поле-ловушка: человек его не видит (скрыто со всех сторон, в порядок Tab не входит), бот, заполняющий все поля, заполнит - тогда работа не сохранится */
      '<div class="wr-hp" aria-hidden="true"><input type="text" name="wr_extra" data-wr-hp tabindex="-1" autocomplete="off" value=""></div>' +
      '<div class="wr-consent"><label><input type="checkbox" data-wr-consent' + (ui.consent ? ' checked' : '') + '><span>' + T('Я даю согласие на отправку и хранение текста.') + '</span></label>' + (privacyLink() ? '<span class="small">' + privacyLink() + '</span>' : '') + '</div>' +
      '<div class="actions"><button class="btn small" data-act="wr-send" data-test="' + esc(t.id) + '" data-task="' + esc(task.id) + '"' + (wrCan(n, text, ui) ? '' : ' disabled') + '>' + T('Отправить на проверку команде') + '</button>' +
      '<span class="hint" role="status" aria-live="polite">' + esc(wrHint(n, text, ui)) + '</span></div></div>';
  }
  /* обновить кнопку и подсказку на месте, не пересобирая блок: иначе при клике по галочке с клавиатуры пропадает фокус */
  function wrSync(box) {
    var t = findTest(box.getAttribute('data-test')), taskId = box.getAttribute('data-task'), ui = wrUi[box.getAttribute('data-wr')] || {};
    if (!t) return;
    var text = wrText(t, taskId), n = wordCount(text), btn = box.querySelector('[data-act="wr-send"]'), hint = box.querySelector('.hint');
    if (btn) btn.disabled = !wrCan(n, text, ui);
    if (hint) hint.textContent = wrHint(n, text, ui);
  }
  function wrReplace(key, focus) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-wr]'), function (el) {
      if (el.getAttribute('data-wr') !== key) return;
      var t = findTest(el.getAttribute('data-test')), task = wrTask(t, el.getAttribute('data-task'));
      if (!t || !task) return;
      var d = document.createElement('div'); d.innerHTML = wrBox(t, task);
      var nb = d.firstChild; if (!nb) return;
      el.parentNode.replaceChild(nb, el);
      if (focus) try { nb.focus(); } catch (e) {}
    });
  }
  function wrSend(b) {
    var tid = b.getAttribute('data-test'), taskId = b.getAttribute('data-task'), t = findTest(tid), key = wrKey(tid, taskId), ui = wrUi[key] || (wrUi[key] = {});
    if (!WR_ON || !t || ui.busy) return;
    var task = wrTask(t, taskId);
    if (!task || task.kind !== 'essay') return;
    var text = wrText(t, taskId), n = wordCount(text), h = wrHash(t, taskId, text);
    if (wrFind(tid, taskId, h)) { wrReplace(key, true); return; }   // тот же текст того же задания: второй работы не создаём, показываем прежний код
    ui.msg = '';
    if (!wrCan(n, text, ui)) { var box0 = b.closest('[data-wr]'); if (box0) wrSync(box0); return; }
    var box = b.closest('[data-wr]');
    var fail = function (m) { ui.busy = false; ui.msg = m || T('Не удалось отправить, попробуйте ещё раз.'); var bx = document.querySelector('[data-wr="' + key.replace(/"/g, '') + '"]'); if (bx) wrSync(bx); };
    var spent = wrSpent(t, taskId, ui);
    if (spent < WR_WAIT) {   // слишком рано: без запроса (сервер всё равно проверит присланное t); подсказка сама исчезнет, когда можно будет отправлять
      var early = T('Слишком быстро. Подождите несколько секунд и нажмите ещё раз.');
      fail(early);
      setTimeout(function () { if (ui.msg === early) { ui.msg = ''; var bx = document.querySelector('[data-wr="' + key.replace(/"/g, '') + '"]'); if (bx) wrSync(bx); } }, (WR_WAIT - spent) * 1000);
      return;
    }
    ui.busy = true; ui.msg = T('Отправляем…');
    if (box) wrSync(box);
    var hpEl = box && box.querySelector('[data-wr-hp]');
    fetch(WR_API + '/api/writing/submit', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify({
      text: text, prompt: task.prompt || '', test: t.id, task: taskId, level: t.level, lang: KZ.lang, words: n, utm: WR_LAND.utm || undefined, ref: WR_LAND.ref || undefined,
      t: spent, hp: hpEl ? hpEl.value : '' }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d || {} }; }); })
      .then(function (x) {
        var code = String(x.d.code || '');
        if (!x.ok || !/^[2-9A-HJ-NP-Z]{8}$/.test(code)) return fail(x.d.error === 'too_long' ? T('Текст слишком длинный: допустимо до 8000 знаков.') : x.d.error === 'too_short' ? T('Для проверки нужно не меньше 50 слов, сейчас:') + ' ' + n
          : x.d.error === 'too_fast' ? T('Слишком быстро. Подождите несколько секунд и нажмите ещё раз.') : x.d.error === 'busy' ? T('Сейчас мы получаем очень много работ. Попробуйте отправить текст чуть позже.')
          : x.d.error === 'closed' ? (konkursSlots = null, T(x.d.why === 'full' ? 'Приём работ на проверку закрыт: все 30 мест конкурса заняты.' : 'Приём работ на проверку сейчас закрыт.')) : '');
        ui.busy = false; ui.msg = '';
        state.writing = (state.writing || []).filter(function (e) { return e.code !== code; });
        state.writing.push({ code: code, ts: Date.now(), test: t.id, task: taskId, h: h, w: n, p: String(task.prompt || '').replace(/\s+/g, ' ').slice(0, 100) });
        if (state.writing.length > WR_KEEP) state.writing.splice(0, state.writing.length - WR_KEEP);
        saveState();
        wrReplace(key, true);
      })
      .catch(function () { fail(); });
  }
  /* страница «Мой прогресс»: блок «Мои работы на проверке» - код, тема, дата, статус (получен / готов) */
  function wrOpenLink(code, cls) {   // страница листа на том же сайте, где человек работает (/sheet/ есть и в лаборатории, и в docs/); код в адресе, поэтому в новой вкладке и без реферера (страница сама ставит no-referrer)
    return '<a class="' + (cls || '') + '" href="/sheet/?c=' + esc(code) + '" target="_blank" rel="noopener noreferrer">' + T('Открыть отчёт') + '</a>';
  }
  function wrBadge(code) {
    var s = wrStat[code] || {}, st = s.status;
    var cls = st === 'ready' ? 'ok' : 'muted', txt = st === 'ready' ? T('готов') : st === 'new' ? T('получен') : st === 'none' ? T('не найден') : st === 'err' ? T('статус неизвестен') : '…';
    return '<span class="wr-st" data-wr-st><span class="badge ' + cls + '">' + txt + '</span>' + (st === 'ready' ? wrOpenLink(code, 'wr-open small') : '') + '</span>';
  }
  /* Конкурс 2 «100 подписчиков» (09.12.2026): первые 30 работ с 10 по 16 декабря. Сколько мест осталось и открыт ли приём, знает воркер
     (GET /api/writing/slots, WR_CAMPAIGN в tools/writing-api.js); ответ держим минуту, страница дорисовывает строку мест и закрывает форму. */
  var konkursSlots = null;   // {at, d: ответ slots} | {at, busy: true}
  function konkursSlotsLine(d) {
    if (!d || !d.on) return '';
    if (!d.open) return T(d.why === 'ended' ? 'Конкурс закончился 16 декабря, приём закрыт. Следите за новостями в нашем Telegram-канале.'
      : 'Все 30 мест заняты, приём закрыт. Спасибо всем, кто прислал работы! Следите за новостями в нашем Telegram-канале.');
    return T('Свободных мест: {n} из {max}.').replace('{n}', d.left).replace('{max}', d.max);
  }
  function konkursSlotsFetch() {
    var s = konkursSlots;
    if (!WR_ON || (s && (s.busy || Date.now() - s.at < 60000))) return;
    konkursSlots = { at: Date.now(), busy: true, d: s && s.d };
    fetch(WR_API + '/api/writing/slots').then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { konkursSlots = { at: Date.now(), d: d && typeof d === 'object' ? d : null }; })
      .catch(function () { konkursSlots = { at: Date.now(), d: null }; })
      .then(function () {
        var el = document.getElementById('konkurs-slots'), d = konkursSlots.d;
        if (!el || !d || !d.on) return;
        el.textContent = konkursSlotsLine(d);
        if (!d.open) { var f = document.getElementById('konkurs-form'); if (f) f.parentNode.removeChild(f); el.className = 'block'; }
      });
  }
  function viewKonkurs() {
    var task = KONKURS.sections[0].tasks[0], n = wordCount(konkursText), d = konkursSlots && konkursSlots.d;
    var body = '<h1>' + T('Конкурс эссе') + '</h1>' +
      '<p class="lede">' + T('В нашем Telegram-канале уже 100 подписчиков. В честь этого наша команда бесплатно проверит первые 30 работ, отправленные с 10 декабря: балл по каждому критерию ҚАЗТЕСТ, ваш текст с пометками и три шага до следующей работы.') + '</p>' +
      '<p>' + T('Приём до среды, 16 декабря, или пока не наберём 30 работ. Отчёт придёт в течение суток после отправки.') + ' ' +
      T('Подпишитесь на наш Telegram-канал, Instagram и TikTok.') + '</p>';
    if (!WR_ON) return topbar([{ label: T('Хаб'), href: '#/' }]) + body + '<p class="small muted">' + T('Приём работ сейчас закрыт.') + '</p>';
    setTimeout(konkursSlotsFetch, 0);
    var closed = d && d.on && !d.open;
    var slots = '<p id="konkurs-slots" class="' + (closed ? 'block' : 'small muted') + '" role="status">' + esc(konkursSlotsLine(d)) + '</p>';
    if (closed) return topbar([{ label: T('Хаб'), href: '#/' }]) + body + slots;
    return topbar([{ label: T('Хаб'), href: '#/' }]) + body + slots +
      '<div class="block" id="konkurs-form"><span class="setlabel">' + T('Тема') + '</span><p lang="kk">' + esc(task.prompt) + '</p>' +
      '<p class="small muted">' + T('Напишите эссе на эту тему, от 50 слов. Писать можно сразу здесь.') + ' ' +
      T('Можно отправить и текст из раздела письма любого теста ҚАЗТЕСТ или QazResmiTest.') + '</p>' +
      '<textarea class="essay" id="konkurs-text" lang="kk" spellcheck="false" placeholder="Жазыңыз…">' + esc(konkursText) + '</textarea>' +
      '<div class="wc" id="konkurs-wc">' + n + ' ' + T('слов') + '</div>' + kbdBox(konkursText) + wrBox(KONKURS, task) + '</div>';
  }
  function wrProgress() {
    var list = WR_ON ? (state.writing || []).slice().sort(function (a, b) { return b.ts - a.ts; }) : [];
    if (!list.length) return '';
    var rows = list.map(function (e) {
      var t = findTest(e.test), task = wrTask(t, e.task);
      var prompt = e.p || (task && task.prompt) || '';
      return '<li class="wr-row" data-wr-code="' + esc(e.code) + '"><b class="code-out wr-code">' + esc(wrLabel(e.code)) + '</b>' +
        '<span class="wr-topic"><span lang="kk">' + esc(prompt.length > 90 ? prompt.slice(0, 90).replace(/\s+\S*$/, '') + '…' : prompt) + '</span><br><span class="small muted">' + esc(t ? testName(t) : e.test) + (task ? ' · ' + esc(LK(task, 'title')) : '') + '</span></span>' +
        '<span class="wr-date small muted"><span>' + esc(e.ts ? new Date(e.ts).toLocaleDateString('ru-RU') : '') + '</span>' +
        '<button type="button" class="wr-link" data-act="wr-del" data-code="' + esc(e.code) + '">' + T('Удалить работу') + '</button></span>' + wrBadge(e.code) + '</li>';
    }).join('');
    return '<section id="wr-works"><h2 tabindex="-1">' + T('Мои работы на проверке') + '</h2><p class="sub">' + T('Код нужен, чтобы найти работу. Отчёт появится здесь, когда будет готов. Работу можно удалить в любой момент.') + '</p><div class="block"><ul class="wr-list">' + rows + '</ul></div></section>';
  }
  /* статус работы по коду: свежий ответ (60 с) не перезапрашиваем, параллельный запрос не дублируем; after(status) вызывается по ответу */
  function wrQuery(code, after) {
    var s = wrStat[code];
    if (s && (s.busy || Date.now() - s.at < 60000)) return false;
    wrStat[code] = { status: s && s.status, at: s ? s.at : 0, busy: true };
    var done = function (st) { wrStat[code] = { status: st, at: Date.now() }; if (after) after(st); };
    fetch(WR_API + '/api/writing/status?code=' + encodeURIComponent(code))
      .then(function (r) { return r.status === 404 ? { status: 'none' } : r.ok ? r.json() : Promise.reject(r.status); })
      .then(function (d) { done(d.status === 'ready' ? 'ready' : d.status === 'none' ? 'none' : 'new'); })
      .catch(function () { done('err'); });
    return true;
  }
  function wrFill() {
    if (!WR_ON) return;
    Array.prototype.forEach.call(document.querySelectorAll('[data-wr-code]'), function (row) {
      var code = row.getAttribute('data-wr-code');
      wrQuery(code, function () {
        Array.prototype.forEach.call(document.querySelectorAll('[data-wr-code="' + code + '"] [data-wr-st]'), function (el) { el.outerHTML = wrBadge(code); });
      });
    });
  }
  /* блок под эссе (wrBox): после отправки спрашиваем статус и, когда он «готов», перерисовываем блок со ссылкой на отчёт */
  function wrWatch(code, key) {
    if (wrStat[code] && wrStat[code].status === 'ready') return;
    setTimeout(function () { wrQuery(code, function (st) { if (st === 'ready') wrReplace(key, false); }); }, 0);
  }

  /* Удаление работы самим человеком (часть 4). Ссылка «Удалить работу» в строке → подтверждение в самой строке (не window.confirm: нужны
     понятный текст и фокус) → POST /api/writing/delete {code} телом text/plain. 200 и 404 («работы у нас уже нет») убирают запись из прогресса;
     сбой сети или сервера - сообщение, запись остаётся. Код в прогрессе - единственное, чем человек доказывает, что работа его. */
  var wrDelBusy = {};
  function wrDelAsk(btn) {
    var row = btn.closest('.wr-row'); if (!row || row.querySelector('.wr-confirm')) return;
    var code = btn.getAttribute('data-code');
    var box = document.createElement('div'); box.className = 'wr-confirm'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', T('Удалить работу') + ' ' + wrLabel(code));
    box.innerHTML = '<p>' + T('Удалить эту работу? Текст и отчёт сотрутся у нас, вернуть их будет нельзя.') + '</p>' +
      '<div class="actions"><button type="button" class="btn danger small" data-act="wr-del-yes" data-code="' + esc(code) + '">' + T('Да, удалить') + '</button>' +
      '<button type="button" class="btn ghost small" data-act="wr-del-no" data-code="' + esc(code) + '">' + T('Отмена') + '</button>' +
      '<span class="hint" role="status" aria-live="polite"></span></div>';
    row.appendChild(box);
    var no = box.querySelector('[data-act="wr-del-no"]'); if (no) no.focus();
  }
  function wrDelCancel(btn) {
    var row = btn.closest('.wr-row'); if (!row) return;
    var box = row.querySelector('.wr-confirm'); if (box) box.remove();
    var del = row.querySelector('[data-act="wr-del"]'); if (del) del.focus();
  }
  function wrDelDone(code) {
    state.writing = (state.writing || []).filter(function (e) { return e.code !== code; });
    delete wrStat[code];
    saveState();
    var ta = document.getElementById('io-text'); if (ta) ta.value = JSON.stringify(state);   // экспорт ниже на странице не должен хранить код удалённой работы
    var row = document.querySelector('.wr-row[data-wr-code="' + code + '"]'), sec = row && row.closest('section');
    if (row) row.remove();
    var left = sec ? sec.querySelector('.wr-row') : null;
    if (sec && !left) { var h1 = document.querySelector('h1'); sec.remove(); if (h1) { h1.setAttribute('tabindex', '-1'); h1.focus(); } }
    else if (left) { var h2 = sec.querySelector('h2'); if (h2) h2.focus(); }
    announce(T('Работа удалена.'));
  }
  function wrDelGo(btn) {
    var code = btn.getAttribute('data-code'), box = btn.closest('.wr-confirm');
    if (!code || wrDelBusy[code]) return;
    var hint = box && box.querySelector('.hint'), btns = box ? box.querySelectorAll('button') : [];
    var lock = function (on) { Array.prototype.forEach.call(btns, function (x) { x.disabled = on; }); };
    wrDelBusy[code] = true; lock(true); if (hint) hint.textContent = T('Удаляем…');
    var fail = function () { wrDelBusy[code] = false; lock(false); if (hint) hint.textContent = T('Не удалось удалить, проверьте связь и попробуйте ещё раз.'); };
    fetch(WR_API + '/api/writing/delete', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify({ code: code }) })
      .then(function (r) {
        wrDelBusy[code] = false;
        if (r.ok || r.status === 404) wrDelDone(code);   // 404: работы у нас уже нет (стёрта по сроку или удалена в боте) - из списка тоже убираем
        else fail();
      })
      .catch(fail);
  }
  /* «Сбросить весь прогресс», когда в прогрессе есть отправленные работы: сброс стирает и коды, а сами работы остаются у нас на проверке.
     Поэтому вместо window.confirm - своё подтверждение с предупреждением и кнопкой «Сначала удалить работы», которая ведёт к блоку работ.
     Работы на сервере сброс не трогает. */
  function wrResetAsk() {
    var host = document.getElementById('io-ask'); if (!host) return false;
    host.innerHTML = '<div class="wr-confirm wr-reset" role="group" aria-label="' + T('Сбросить весь прогресс') + '">' +
      '<p>' + T('Удалить весь сохранённый прогресс?') + '</p>' +
      '<p>' + T('При сбросе прогресса сотрутся и коды отправленных работ с этого устройства.') + ' ' + T('Без кода отчёт не открыть и работу не удалить, а сами работы останутся у нас на проверке.') + '</p>' +
      '<div class="actions"><button type="button" class="btn small" data-act="io-reset-works">' + T('Сначала удалить работы') + '</button>' +
      '<button type="button" class="btn danger small" data-act="io-reset-go">' + T('Всё равно сбросить') + '</button>' +
      '<button type="button" class="btn ghost small" data-act="io-reset-no">' + T('Отмена') + '</button></div></div>';
    var no = host.querySelector('[data-act="io-reset-no"]'); if (no) no.focus();
    return true;
  }
  function wrGoWorks() {
    var host = document.getElementById('io-ask'); if (host) host.innerHTML = '';
    var sec = document.getElementById('wr-works'); if (!sec) return;
    var h = sec.querySelector('h2'); sec.scrollIntoView({ block: 'start' }); if (h) h.focus();
  }

  /* ---------------- views: мой прогресс ---------------- */
  var progLv = null;   // фильтр графика: 'all' или 'exam:level'; null - пара последней попытки
  var AUTO_TYPES = ['listening', 'reading', 'lexis'];   // порядок = цвет и форма маркера на графике; цвет закреплён за разделом, не за рангом
  var SEC_ORDER = ['listening', 'lexis', 'reading', 'writing', 'speaking'];
  function secShort(ty) { return ty === 'lexis' ? T('Лексика') : LK(KZ.sectionTypes[ty], 'label'); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function dm(ts) { var d = new Date(ts); return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1); }
  function hPct(x) { return Math.round(100 * x.sc / x.tot); }
  function testName(t) { return KZ.exams[t.exam] ? KZ.exams[t.exam].short + ' ' + t.level + ' · ' + LK(t, 'title') : LK(t, 'title'); }
  function pgMark(ty, x, y, hollow) {
    var k = AUTO_TYPES.indexOf(ty), c = 'mk s' + (k + 1) + (hollow ? ' hollow' : '');
    if (k === 0) return '<circle class="' + c + '" cx="' + x + '" cy="' + y + '" r="4.5"/>';
    if (k === 1) return '<rect class="' + c + '" x="' + (x - 4.5) + '" y="' + (y - 4.5) + '" width="9" height="9" rx="1.5"/>';
    return '<path class="' + c + '" d="M' + x + ' ' + (y - 6) + 'L' + (x + 6) + ' ' + y + 'L' + x + ' ' + (y + 6) + 'L' + (x - 6) + ' ' + y + 'Z"/>';
  }
  /* линейный график: по оси X - попытки по порядку (подписи - даты), по Y - процент; линия на раздел */
  function progressChart(pts) {
    if (!pts.length) return '<p class="muted small">' + T('График появится, когда вы пройдёте аудирование, чтение или лексику.') + '</p>';
    var W = Math.round(Math.max(280, Math.min(750, (window.innerWidth || 800) - 80))), narrow = W < 520;
    var H = narrow ? 220 : 260, L = 42, R = narrow ? 14 : 110, TOP = 14, B = 30, pw = W - L - R, ph = H - TOP - B, n = pts.length;
    function X(i) { return Math.round(10 * (L + (n === 1 ? pw / 2 : i * pw / (n - 1)))) / 10; }
    function Y(p) { return Math.round(10 * (TOP + (1 - p / 100) * ph)) / 10; }
    var g = '';
    [0, 25, 50, 75, 100].forEach(function (v) { g += '<line class="' + (v ? 'grid' : 'base') + '" x1="' + L + '" x2="' + (L + pw) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/><text class="ax" x="' + (L - 8) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + v + '%</text>'; });
    var maxT = narrow ? 3 : 6, step = Math.max(1, Math.ceil((n - 1) / (maxT - 1))), ticks = [], lastLbl = null;
    for (var i = 0; i < n; i += step) ticks.push(i);
    if (n > 1 && ticks[ticks.length - 1] !== n - 1) { if (n - 1 - ticks[ticks.length - 1] < step / 2) ticks.pop(); ticks.push(n - 1); }
    ticks.forEach(function (i) {
      var lbl = dm(pts[i].at); if (lbl === lastLbl) return; lastLbl = lbl;
      var anchor = n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle';
      g += '<text class="ax" x="' + X(i) + '" y="' + (H - 8) + '" text-anchor="' + anchor + '">' + lbl + '</text>';
    });
    var lines = '', marks = '', hits = '', ends = [];
    AUTO_TYPES.forEach(function (ty, k) {
      var idx = []; pts.forEach(function (x, i) { if (x.s === ty) idx.push(i); });
      if (!idx.length) return;
      if (idx.length > 1) lines += '<path class="ln s' + (k + 1) + '" d="' + idx.map(function (i, j) { return (j ? 'L' : 'M') + X(i) + ' ' + Y(hPct(pts[i])); }).join('') + '"/>';
      var last = idx[idx.length - 1]; ends.push({ ty: ty, y: Y(hPct(pts[last])) });
    });
    pts.forEach(function (x, i) {
      var t = findTest(x.t), p = hPct(x), d = new Date(x.at);
      marks += pgMark(x.s, X(i), Y(p), x.pr);
      var tip = '<b>' + esc(secShort(x.s)) + ': ' + p + ' %</b> <span class="muted">(' + x.sc + '/' + x.tot + ')</span><br>' + esc(testName(t)) + '<br><span class="muted">' + dm(x.at) + '.' + d.getFullYear() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + (x.pr ? ' · ' + T('тренировка') : '') + '</span>';
      hits += '<circle class="pg-hit" cx="' + X(i) + '" cy="' + Y(p) + '" r="12" data-tip="' + esc(tip) + '"/>';
    });
    var labels = '';
    if (!narrow) {   // подписи линий справа, раздвинутые, чтобы не наезжали друг на друга
      ends.sort(function (a, b) { return a.y - b.y; });
      ends.forEach(function (e, j) { e.ly = Math.max(e.y, TOP + 4, j ? ends[j - 1].ly + 16 : 0); });
      for (var j = ends.length - 1; j >= 0; j--) ends[j].ly = Math.min(ends[j].ly, j < ends.length - 1 ? ends[j + 1].ly - 16 : TOP + ph);
      ends.forEach(function (e) { labels += '<text class="dl-lbl" x="' + (L + pw + 12) + '" y="' + (e.ly + 4) + '">' + esc(secShort(e.ty)) + '</text>'; });
    }
    return '<div class="chart"><svg data-w="' + W + '" viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + T('График результатов по попыткам; те же данные - в таблице ниже.') + '">' + g +
      '<line class="xh" x1="0" x2="0" y1="' + TOP + '" y2="' + (TOP + ph) + '" visibility="hidden"/>' + lines + marks + labels + '<g class="hits">' + hits + '</g></svg><div class="pg-tip" hidden></div></div>';
  }
  function pgTip(chart, hit) {
    var tip = chart.querySelector('.pg-tip'), svg = chart.querySelector('svg'), xh = svg.querySelector('.xh');
    if (!hit) { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); return; }
    var k = svg.getBoundingClientRect().width / +svg.getAttribute('data-w'), sr = svg.getBoundingClientRect(), br = chart.getBoundingClientRect();
    var cx = +hit.getAttribute('cx'), cy = +hit.getAttribute('cy'), px = sr.left - br.left + cx * k, py = sr.top - br.top + cy * k;
    xh.setAttribute('x1', cx); xh.setAttribute('x2', cx); xh.setAttribute('visibility', 'visible');
    tip.innerHTML = hit.getAttribute('data-tip'); tip.hidden = false;
    var tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.max(4, Math.min(px - tw / 2, chart.clientWidth - tw - 4)) + 'px';
    tip.style.top = (py - th - 14 >= 0 ? py - th - 14 : py + 16) + 'px';
  }
  /* наведение: ближайшая по X попытка - перекрестие и подсказка; на телефоне то же по касанию */
  function pgNearest(e) {
    var chart = e.target.closest && e.target.closest('.chart'); if (!chart) return;
    var svg = chart.querySelector('svg'), sr = svg.getBoundingClientRect(), k = sr.width / +svg.getAttribute('data-w');
    var x = (e.clientX - sr.left) / k, best = null, bd = 1e9;
    Array.prototype.forEach.call(svg.querySelectorAll('.pg-hit'), function (h) { var d = Math.abs(+h.getAttribute('cx') - x); if (d < bd) { bd = d; best = h; } });
    pgTip(chart, best);
  }
  document.addEventListener('mousemove', pgNearest);
  document.addEventListener('click', pgNearest);
  document.addEventListener('mouseout', function (e) { var chart = e.target.closest && e.target.closest('.chart'); if (chart && !(e.relatedTarget && chart.contains(e.relatedTarget))) pgTip(chart, null); });
  var pgResizeTO = null;
  window.addEventListener('resize', function () { if (!/^#\/progress/.test(location.hash)) return; clearTimeout(pgResizeTO); pgResizeTO = setTimeout(route, 200); });

  function viewProgress() {
    var hist = Array.isArray(state.history) ? state.history : [];
    var tests = KZ.tests.filter(function (t) { var st = state.tests[t.id]; return st && st.sections && Object.keys(st.sections).length; })
      .sort(function (a, b) { return (KZ.examOrder.indexOf(a.exam) - KZ.examOrder.indexOf(b.exam)) || (KZ.levelOrder.indexOf(a.level) - KZ.levelOrder.indexOf(b.level)) || (a.id < b.id ? -1 : 1); });
    var doneN = 0, autoSum = 0, autoN = 0, best = null;
    tests.forEach(function (t) {
      t.sections.forEach(function (s) { var r = sp(t.id, s.type); if (r && r.status === 'done') { doneN++; if (AUTO_TYPES.indexOf(s.type) >= 0 && r.total) { autoSum += 100 * r.score / r.total; autoN++; } } });
      var v = verdict(t); if (v && v.pass && (!best || KZ.levelOrder.indexOf(t.level) > KZ.levelOrder.indexOf(best.level))) best = t;
    });
    function tile(big, small) { return '<div class="tile"><div class="tile-big">' + big + '</div><div class="tile-lbl">' + small + '</div></div>'; }
    var head = topbar([{ label: T('Хаб'), href: '#/' }, { label: T('Мой прогресс') }]) +
      '<div class="kicker">' + T('Прогресс') + '</div><h1>' + T('Мой прогресс') + '</h1>' +
      '<p class="lede">' + T('Результаты хранятся только в этом браузере. Каждая завершённая попытка попадает в историю, поэтому рост виден, даже если раздел пройден заново.') + '</p>';
    var wrs = wrProgress();
    var io = '<section><details class="io-details"><summary>' + T('Перенести прогресс на другое устройство') + '</summary>' + syncPanel() + ioPanel() + '</details></section>';
    if (!tests.length && !hist.length) return head + '<div class="notice info"><b class="t">' + T('Пока пусто') + '</b><p>' + T('Пройдите любой раздел мок-теста - здесь появятся таблица результатов и график.') + ' <a href="#/">' + T('На хаб') + '</a></p></div>' + wrs + io;

    var tiles = '<div class="tiles">' +
      tile(tests.length, plural(tests.length, T('тест начат'), T('теста начато'), T('тестов начато'))) +
      tile(doneN, plural(doneN, T('раздел пройден'), T('раздела пройдено'), T('разделов пройдено'))) +
      tile(autoN ? Math.round(autoSum / autoN) + ' %' : '—', T('средний результат: аудирование, чтение, лексика')) +
      tile(best ? '✓ ' + best.level : '—', best ? T('подтверждённый уровень') + ' · ' + esc(KZ.exams[best.exam].short) : T('уровень пока не подтверждён')) + '</div>';

    var autoHist = hist.filter(function (x) { return AUTO_TYPES.indexOf(x.s) >= 0 && findTest(x.t); });
    // линия внутри одной пары «экзамен + уровень»: смешивать QRT A1 и ҚАЗТЕСТ B2 на одной линии бессмысленно
    function grp(x) { var t = findTest(x.t); return t.exam + ':' + t.level; }
    var groups = [];
    KZ.examOrder.forEach(function (eid) { KZ.levelOrder.forEach(function (lv) { var g = eid + ':' + lv; if (autoHist.some(function (x) { return grp(x) === g; })) groups.push(g); }); });
    var latest = autoHist.reduce(function (m, x) { return !m || x.at > m.at ? x : m; }, null);
    if (progLv !== 'all' && groups.indexOf(progLv) < 0) progLv = latest ? grp(latest) : 'all';
    if (groups.length < 2) progLv = 'all';
    var pts = autoHist.filter(function (x) { return progLv === 'all' || grp(x) === progLv; }).slice().sort(function (a, b) { return a.at - b.at; });
    var chips = groups.length > 1 ? '<div class="seg pg-filter" role="group" aria-label="' + T('Уровень') + '">' + groups.concat(['all']).map(function (v) { var q = v.split(':'); return '<button class="cb' + (progLv === v ? ' on' : '') + '" data-act="pg-lv" data-v="' + v + '" aria-pressed="' + (progLv === v) + '">' + (v === 'all' ? T('все вместе') : esc(KZ.exams[q[0]].short) + ' ' + q[1]) + '</button>'; }).join('') + '</div>' : '';
    var legend = '<div class="legend">' + AUTO_TYPES.map(function (ty) {
      var s = pts.filter(function (x) { return x.s === ty; }); if (!s.length) return '';
      var a = hPct(s[0]), z = hPct(s[s.length - 1]);
      return '<span class="lg"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">' + pgMark(ty, 7, 7) + '</svg>' + esc(secShort(ty)) + ' <span class="muted">' + (s.length > 1 && progLv !== 'all' ? a + ' → ' + z + ' % · ' + s.length + ' ' + plural(s.length, T('попытка'), T('попытки'), T('попыток')) : progLv === 'all' ? s.length + ' ' + plural(s.length, T('попытка'), T('попытки'), T('попыток')) : z + ' %') + '</span></span>';
    }).join('') + (pts.some(function (x) { return x.pr; }) ? '<span class="lg muted">' + T('пустой маркер - тренировка') + '</span>' : '') + '</div>';
    var chart = '<section><h2>' + T('Результаты по попыткам') + '</h2><p class="sub">' + T('Разделы с автоматической проверкой. Письмо и интервью оцениваете вы сами, поэтому они только в таблице.') + '</p>' +
      '<div class="block pg-chart">' + chips + (pts.length ? legend : '') + progressChart(pts) + '</div></section>';

    var cols = SEC_ORDER.filter(function (ty) { return tests.some(function (t) { return t.sections.some(function (s) { return s.type === ty; }); }); });
    var rows = tests.map(function (t) {
      var cells = cols.map(function (ty) {
        if (!t.sections.some(function (s) { return s.type === ty; })) return '<td class="na" title="' + T('нет в этом экзамене') + '"></td>';
        var r = sp(t.id, ty);
        if (!r || !r.status) return '<td class="muted">—</td>';
        if (r.status !== 'done' || !r.total) return '<td class="muted small">' + (r.status === 'done' ? T('пройден') : T('черновик')) + '</td>';
        var p = Math.round(100 * r.score / r.total), att = hist.filter(function (x) { return x.t === t.id && x.s === ty; }), dl = '';
        if (att.length > 1) { var d = hPct(att[att.length - 1]) - hPct(att[att.length - 2]); if (d) dl = ' <span class="delta ' + (d > 0 ? 'up' : 'down') + '" title="' + T('к прошлой попытке') + '">' + (d > 0 ? '↑' : '↓') + Math.abs(d) + '</span>'; }
        return '<td' + (att.length > 1 ? ' title="' + T('попыток') + ': ' + att.length + '"' : '') + '><b class="pc ' + (p >= 80 ? 'good' : p >= 50 ? 'mid' : 'bad') + '">' + p + ' %</b><span class="sc">' + r.score + '/' + r.total + dl + (r.practice ? ' · ' + T('тренировка') : '') + '</span></td>';
      }).join('');
      var st = testStatus(t), upd = state.tests[t.id].updatedAt;
      return '<tr><td><a href="#/test/' + t.id + '">' + esc(testName(t)) + '</a></td>' + cells + '<td><span class="badge ' + st.cls + '">' + st.label + '</span></td><td class="muted small">' + (upd ? new Date(upd).toLocaleDateString('ru-RU') : '') + '</td></tr>';
    }).join('');
    var table = tests.length ? '<section><h2>' + T('Таблица результатов') + '</h2><p class="sub">' + T('Последняя попытка каждого раздела; стрелка - изменение к прошлой попытке.') + '</p>' +
      '<div class="tablewrap"><table class="prog"><thead><tr><th>' + T('Тест') + '</th>' + cols.map(function (ty) { return '<th>' + esc(secShort(ty)) + (ty === 'writing' || ty === 'speaking' ? '*' : '') + '</th>'; }).join('') + '<th>' + T('Итог') + '</th><th>' + T('Дата') + '</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      (cols.indexOf('writing') >= 0 || cols.indexOf('speaking') >= 0 ? '<p class="small muted">* ' + T('самооценка, в вывод не входит') + '</p>' : '') + '</section>' : '';

    var course = '';
    if (KZ.courses && KZ.courseProgress && Object.keys(KZ.courses).length) {
      course = '<section><h2>' + T('Курс') + '</h2><div class="levels">' + Object.keys(KZ.courses).map(function (k) {
        var c = KZ.courses[k], pr = KZ.courseProgress(c), w = pr.topics ? Math.round(100 * pr.done / pr.topics) : 0;
        return '<a class="level-row" href="#/course/' + k + '"><span class="lvl">' + k + '</span><span><div class="nm">' + esc(c.title) + '</div><div class="meter" aria-hidden="true"><i style="width:' + w + '%"></i></div></span><span class="st">' + pr.done + ' / ' + pr.topics + ' ' + T('тем') + (pr.known ? ' · ' + T('выучено') + ' ' + pr.known : '') + '</span></a>';
      }).join('') + '</div></section>';
    }
    return head + tiles + chart + table + wrs + course + io;
  }

  function viewSources() {
    var tiers = { 1: T('Ключевые пособия - рекомендуем'), 2: T('Дополнительная литература'), 3: T('Словари и справочники') };
    var groups = {};
    (KZ.sources || []).forEach(function (x) { (groups[x.tier || 9] = groups[x.tier || 9] || []).push(x); });
    var html = Object.keys(groups).sort().map(function (tk) {
      return '<section><h2>' + esc(tiers[tk] || T('Прочее')) + '</h2><ol class="prompt-list">' + groups[tk].map(function (x) {
        return '<li><span><b lang="kk">' + esc(LK(x, 'title')) + '</b><br><span class="small muted">' + esc(x.author || '') + (x.year ? ', ' + x.year : '') + (x.kind ? ' · ' + esc(T(x.kind)) : '') + (x.level ? ' · ' + esc(x.level) : '') + (x.source ? ' · ' + esc(x.source) : '') + '</span></span></li>';
      }).join('') + '</ol></section>';
    }).join('');
    var official = KZ.examOrder.map(function (eid) { var ex = KZ.exams[eid]; return '<h3>' + esc(ex.name) + '</h3><ul class="srclist">' + ex.sources.map(function (x) { return '<li><a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(LK(x, 'title')) + '</a></li>'; }).join('') + '</ul>'; }).join('');
    return topbar([{ label: T('Хаб'), href: '#/' }, { label: T('Источники') }]) +
      '<div class="kicker">' + T('Литература и источники') + '</div><h1>' + T('Рекомендуем почитать') + '</h1>' +
      '<p class="lede">' + T('Пособия и словари для самостоятельной подготовки. Авторы не участвовали в создании тренажёра.') + '</p>' +
      html + '<section><h2>' + T('Официальные документы экзаменов') + '</h2>' + official + '</section>';
  }
  function checklistOf(sec) { return (KZ.lang === 'kk' && sec.checklist_kk) || sec.checklist; }
  function tipsOf(es) { return (KZ.lang === 'kk' && es.tips_kk) || es.tips; }
  function nextSection(t, type) { for (var i = 0; i < t.sections.length - 1; i++) if (t.sections[i].type === type) return t.sections[i + 1]; return null; }

  /* ---------------- events ---------------- */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    var act = b.getAttribute('data-act');
    var t = run && findTest(run.testId), sec = null;
    if (t) t.sections.forEach(function (s) { if (s.type === run.type) sec = s; });

    if (act === 'lazy-retry') { lazyFail = null; route(); return; }
    if (act === 'wr-send') { wrSend(b); return; }
    if (act === 'wr-del') { wrDelAsk(b); return; }
    if (act === 'wr-del-no') { wrDelCancel(b); return; }
    if (act === 'wr-del-yes') { wrDelGo(b); return; }
    if (act === 'fb-open' || act === 'fb-close') {
      var fb = document.getElementById('fb'); if (!fb) return;
      var panel = fb.querySelector('.fb-panel'), tab = fb.querySelector('.fb-tab'), open = act === 'fb-open';
      panel.hidden = !open; tab.hidden = open;
      if (open) {
        var c = document.getElementById('fb-ctx');
        if (c) c.textContent = fbCtx ? T('Вопрос:') + ' ' + fbCtx.test + ' · ' + fbCtx.section + ' · ' + fbCtx.qid : '';
        var ta = document.getElementById('fb-text'); if (ta) ta.focus();
      } else fbCtx = null;
      return;
    }
    if (act === 'fb-send') {
      var ta2 = document.getElementById('fb-text'), msg = document.getElementById('fb-msg');
      var txt = (ta2 && ta2.value || '').trim();
      if (txt.length < 5) { if (msg) msg.textContent = T('Напишите хотя бы пару слов.'); return; }
      sendEvent('feedback', { text: txt.slice(0, 1000), path: location.hash.replace(/^#\/?/, ''), ua: navigator.userAgent,
        test: fbCtx && fbCtx.test, section: fbCtx && fbCtx.section, qid: fbCtx && fbCtx.qid });
      fbCtx = null;
      var panel2 = document.getElementById('fb').querySelector('.fb-panel');
      panel2.innerHTML = '<p role="status"><b>' + T('Спасибо - прочитаем.') + '</b></p>' +
        '<div class="actions"><button class="btn ghost small" data-act="fb-close">' + T('Закрыть') + '</button></div>';
      return;
    }
    if (act === 'report-open') { var box = b.closest('.report'); if (box) { b.hidden = true; var w = box.querySelector('.rep-why'); if (w) w.hidden = false; } return; }
    if (act === 'report-send') {
      var box2 = b.closest('.report'); if (!box2) return;
      if (b.getAttribute('data-why') === 'other') {   // «Другое» - просим написать словами, иначе жалоба бесполезна
        fbCtx = { test: box2.getAttribute('data-test'), section: box2.getAttribute('data-section'), qid: box2.getAttribute('data-qid') };
        var ob = document.querySelector('.fb-tab'); if (ob) ob.click();
        return;
      }
      sendEvent('report', { test: box2.getAttribute('data-test'), section: box2.getAttribute('data-section'), qid: box2.getAttribute('data-qid'),
        why: b.getAttribute('data-why'), a: +box2.getAttribute('data-a'), ok: +box2.getAttribute('data-ok') });
      box2.innerHTML = '<span class="small good-text" role="status">' + T('Спасибо - отметили, проверим этот вопрос.') + '</span>';
      return;
    }
    if (act === 'pg-lv') { progLv = b.getAttribute('data-v'); route(); return; }
    if (act === 'scroll') { var to = document.getElementById(b.getAttribute('data-to')); if (to) to.scrollIntoView({ block: 'start' }); return; }
    if (act === 'diff') {
      var db = b.closest('.diff'); if (!db) return;
      var dt = findTest(db.getAttribute('data-test')), ds = db.getAttribute('data-section'), dp = db.getAttribute('data-pct');
      diffSeen[db.getAttribute('data-test') + '/' + ds] = b.getAttribute('data-v');
      try { localStorage.setItem(DIFF_KEY, JSON.stringify(diffSeen)); } catch (x) {}
      track('difficulty', { test: dt && dt.id, exam: dt && dt.exam, level: dt && dt.level, section: ds, pct: dp === '' ? null : +dp, why: b.getAttribute('data-v') });
      db.innerHTML = '<span class="small good-text" role="status">' + T('Спасибо, учтём.') + '</span>';
      return;
    }
    if (act === 'go') { e.preventDefault(); location.hash = b.getAttribute('data-href'); return; }
    if (act === 'lang') { KZ.setLang(b.getAttribute('data-v')); track('lang', { to: KZ.lang }); saveUi(); route(); return; }
    else if (act === 'share-toggle') { var si = b.parentNode.querySelector('.share-icons'); if (si) { si.hidden = !si.hidden; b.setAttribute('aria-expanded', String(!si.hidden)); } return; }
    else if (act === 'story-close') { var sc = document.getElementById('story-card'); if (sc) sc.remove(); return; }
    else if (act === 'to-top') { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    else if (act === 'ui-a11y') { a11yOpen = !a11yOpen; b.setAttribute('aria-expanded', String(a11yOpen)); var gb = b.parentNode.querySelector('.uigrp-body'); if (gb) gb.hidden = !a11yOpen; return; }
    else if (act === 'ui-panel') { a11yOpen = false; var up = document.getElementById('ui-panel'); if (up) { var gb2 = up.querySelector('.uigrp-body'); if (gb2) gb2.hidden = true; var ab = up.querySelector('.uigrp-btn'); if (ab) ab.setAttribute('aria-expanded', 'false'); up.hidden = !up.hidden; placePanel(); b.setAttribute('aria-expanded', String(!up.hidden)); } return; }
    else if (act === 'ui-size' || act === 'ui-guide' || act === 'ui-theme' || act === 'ui-lh' || act === 'ui-align' || act === 'ui-rate' || act === 'ui-font' || act === 'ui-hints' || act === 'ui-transcript' || act === 'ui-practice' || act === 'ui-motion') { var v = b.getAttribute('data-v'); ui[act.slice(3)] = v === 'true' ? true : v === 'false' ? false : v; saveUi(); track('setting', { name: act.slice(3), value: String(v) }); var keep = document.getElementById('ui-panel') && !document.getElementById('ui-panel').hidden; route(); if (keep) { var up2 = document.getElementById('ui-panel'); if (up2) { up2.hidden = false; placePanel(); } } return; }
    if (act === 'sync-make' || act === 'sync-use') {
      var sm = document.getElementById('sync-msg'), url = KZ.site && KZ.site.eventsUrl;
      if (!url) return;
      var base = url.replace(/\/$/, '');
      if (act === 'sync-make') {
        sm.textContent = T('Готовим код…');
        track('sync', { where: 'make' });
        fetch(base + '/sync/put', { method: 'POST', body: JSON.stringify(state) })
          .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
          .then(function (d) { sm.innerHTML = T('Код на 24 часа:') + ' <b class="code-out">' + esc(d.code.slice(0, 4) + '-' + d.code.slice(4)) + '</b>'; })
          .catch(function () { sm.textContent = T('Не удалось получить код, попробуйте ещё раз.'); });
      } else {
        var code = (document.getElementById('sync-code').value || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
        if (code.length !== 8) { sm.textContent = T('Код состоит из 8 знаков.'); return; }
        sm.textContent = T('Переносим…');
        fetch(base + '/sync/get?code=' + code)
          .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
          .then(function (s) {
            if (!s || typeof s.tests !== 'object') return Promise.reject('bad');
            var nT = Object.keys(s.tests).length, inc = cleanState(s);
            if (!confirm(T('Заменить текущий прогресс перенесённым?') + ' (' + T('тестов') + ': ' + nT + ')' + wrKeepNote(inc))) { sm.textContent = ''; return; }
            track('sync', { where: 'use' });
            state = wrMerge(inc); saveState(); route();
          })
          .catch(function (e) { sm.textContent = e === 404 ? T('Код не найден или устарел.') : T('Не удалось перенести, попробуйте ещё раз.'); });
      }
      return;
    }
    if (act === 'io-copy') {
      var ta = document.getElementById('io-text'), im = document.getElementById('io-msg');
      function copyFallback() { try { ta.select(); if (document.execCommand('copy')) { im.textContent = T('Скопировано.'); return; } } catch (x) {} im.textContent = T('Не удалось скопировать - выделите текст и скопируйте вручную.'); }
      var pr = null; try { pr = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(ta.value) : null; } catch (x) {}
      if (pr && pr.then) pr.then(function () { im.textContent = T('Скопировано.'); }, copyFallback); else copyFallback();
    }
    else if (act === 'io-import') { try { var s = JSON.parse(document.getElementById('io-text').value); if (!s || typeof s !== 'object' || typeof s.tests !== 'object' || Array.isArray(s.tests)) throw 0; var nT = Object.keys(s.tests).length, nC = s.course ? Object.keys(s.course).length : 0, inc = cleanState(s); if (!confirm(T('Заменить текущий прогресс импортированным?') + ' (' + T('тестов') + ': ' + nT + ', ' + T('курсов') + ': ' + nC + ')' + wrKeepNote(inc))) return; state = wrMerge(inc); saveState(); route(); } catch (x) { document.getElementById('io-msg').textContent = T('Не удалось прочитать JSON.'); } }
    else if (act === 'io-reset') {
      if (WR_ON && (state.writing || []).length && wrResetAsk()) return;   // есть отправленные работы: подтверждение с предупреждением про коды
      if (confirm(T('Удалить весь сохранённый прогресс?'))) { state = { version: 1, tests: {}, history: [] }; saveState(); route(); }
    }
    else if (act === 'io-reset-go') { state = { version: 1, tests: {}, history: [] }; wrStat = {}; saveState(); route(); }   // работы на сервере остаются: стираются только коды на этом устройстве
    else if (act === 'io-reset-no') { var ak = document.getElementById('io-ask'); if (ak) ak.innerHTML = ''; var rb = document.querySelector('[data-act="io-reset"]'); if (rb) rb.focus(); }
    else if (act === 'io-reset-works') { wrGoWorks(); }
    else if (act === 'reset-test') { if (confirm(T('Сбросить результаты этого теста?'))) { var rid = b.getAttribute('data-test'); delete state.tests[rid]; if (Array.isArray(state.history)) state.history = state.history.filter(function (x) { return x.t !== rid; }); saveState(); route(); } }
    else if (act === 'start') { run.phase = 'run'; track('section-start', { test: t.id, exam: t.exam, level: t.level, section: sec.type, practice: !!ui.practice }); route(); }
    else if (act === 'tts') { playScript(t, sec); }
    else if (act === 'au-play') { var prt = b.getAttribute('data-part'); track('audio-play', { test: t.id, section: sec.type, n: (run.playsUsed || 0) + 1, part: prt }); playAudio(t, sec, b, prt == null ? null : +prt); }
    else if (act === 'tts-stop') { stopSpeak(); run.playing = false; run.playsUsed++; route(); }
    else if (act === 'tts-pause') { if (window.speechSynthesis) { if (speechSynthesis.paused) { speechSynthesis.resume(); b.textContent = '⏸ ' + T('Пауза'); } else { speechSynthesis.pause(); b.textContent = '▶ ' + T('Продолжить'); } } }
    else if (act === 'au-pause') { var au = document.getElementById('au' + (b.getAttribute('data-part') || '')); if (au) { if (au.paused) { au.play(); b.textContent = '⏸ ' + T('Пауза'); } else { au.pause(); b.textContent = '▶ ' + T('Продолжить'); } } }
    else if (act === 'voice') { state.voice = b.getAttribute('data-name'); saveState(); route(); }
    else if (act === 'show-script') { showScriptTimed(t, sec); }
    else if (act === 'rec-start') { startRec(b.getAttribute('data-key'), b); }
    else if (act === 'rec-stop') { stopRec(); }
    else if (act === 'submit') { submitQuiz(t, sec); }
    else if (act === 'retry') { clearSection(t.id, sec.type); if (sec.type === 'speaking') { var pref = t.id + '/speaking/'; idb().then(function (db) { var st = db.transaction('recs', 'readwrite').objectStore('recs'); var q = st.openCursor(); q.onsuccess = function () { var c = q.result; if (c) { if (String(c.key).indexOf(pref) === 0) c.delete(); c.continue(); } }; }).catch(function () {}); } run = null; route(); }
    else if (act === 'pick-prompt') { var r = document.querySelector('input[name="prompt"]:checked'); if (!r) { document.getElementById('submit-msg').textContent = T('Выберите тему.'); return; } run.promptId = r.value; run.sub = 'write'; setSection(t.id, 'writing', { status: 'draft', promptId: run.promptId, text: '' }); route(); }
    else if (act === 'finish-writing') { clearTimeout(draftTO); run.secondsUsed = Math.round(elapsed()); setSection(t.id, 'writing', { status: 'draft', promptId: run.promptId, text: run.text, secondsUsed: run.secondsUsed }); stopTimer(); run.sub = 'check'; route(); }
    else if (act === 'back-writing') { run.sub = 'write'; run.resume = true; route(); }
    else if (act === 'save-writing') { clearTimeout(draftTO); var n = wordCount(run.text) === 0 ? 0 : run.checks.filter(Boolean).length; setSection(t.id, 'writing', { status: 'done', promptId: run.promptId, text: run.text, checks: run.checks, score: n, total: sec.checklist.length, secondsUsed: run.secondsUsed || 0, finishedAt: Date.now(), practice: !!ui.practice }); run.phase = 'review'; route(); }
    else if (act === 'next-task') {
      var cur = sec.tasks[run.taskIdx]; run.taskSec[cur.id] = Math.round(taskElapsed()); run.taskStart = null; clearTimeout(draftTO);
      if (run.taskIdx < sec.tasks.length - 1) { run.taskIdx++; setSection(t.id, 'writing', { status: 'draft', texts: run.texts, taskIdx: run.taskIdx, taskSec: run.taskSec, secondsUsed: Math.round(elapsed()) }); }
      else { run.secondsUsed = Math.round(elapsed()); setSection(t.id, 'writing', { status: 'draft', texts: run.texts, taskIdx: run.taskIdx, taskSec: run.taskSec, secondsUsed: run.secondsUsed }); stopTimer(); run.sub = 'check'; }
      route();
    }
    else if (act === 'back-tasks') { run.sub = 'write'; run.taskIdx = 0; run.taskStart = null; route(); }
    else if (act === 'crit') { if (b.disabled) return; var tid = b.getAttribute('data-task'); run.crit[tid] = run.crit[tid] || []; run.crit[tid][+b.getAttribute('data-i')] = +b.getAttribute('data-v'); route(); }
    else if (act === 'save-tasks') { clearTimeout(draftTO); setSection(t.id, 'writing', { status: 'done', kind: 'points', texts: run.texts, crit: run.crit, taskSec: run.taskSec, score: critSum(run.crit), total: tasksTotal(sec), secondsUsed: run.secondsUsed || 0, finishedAt: Date.now(), practice: !!ui.practice }); run.phase = 'review'; route(); }
    else if (act === 'prep-done') { run.answerStart = elapsed(); run.sub = 'answer'; route(); }
    else if (act === 'task-start') { startTaskTimer(b.getAttribute('data-task'), +b.getAttribute('data-min')); }
    else if (act === 'task-stop') { if (tkTimer) clearInterval(tkTimer); run.tdone[b.getAttribute('data-task')] = Math.round(run.tkElapsed || 0); route(); }
    else if (act === 'finish-speaking-tasks') { if (tkTimer) clearInterval(tkTimer); run.secondsUsed = Math.round(elapsed()); stopTimer(); run.sub = 'check'; route(); }
    else if (act === 'save-speaking-tasks') { setSection(t.id, 'speaking', { status: 'done', kind: 'points', crit: run.crit, tdone: run.tdone, score: critSum(run.crit), total: tasksTotal(sec), secondsUsed: run.secondsUsed || 0, finishedAt: Date.now() }); run.phase = 'review'; route(); }
    else if (act === 'pick-set') { var rs = document.querySelector('input[name="set"]:checked'); run.setId = rs ? rs.value : sec.sets[0].id; run.sub = 'ask'; route(); }
    else if (act === 'q-start') { startQuestionTimer(sec, +b.getAttribute('data-q')); }
    else if (act === 'q-stop') { if (qTimer) clearInterval(qTimer); run.qdone[+b.getAttribute('data-q')] = Math.round(run.qElapsed || 0); route(); }
    else if (act === 'finish-speaking') { if (qTimer) clearInterval(qTimer); run.secondsUsed = Math.round(elapsed()); stopTimer(); run.sub = 'check'; route(); }
    else if (act === 'save-speaking') { var m = run.checks.filter(Boolean).length; setSection(t.id, 'speaking', { status: 'done', setId: run.setId, checks: run.checks, score: m, total: sec.checklist.length, secondsUsed: run.secondsUsed || 0, finishedAt: Date.now() }); run.phase = 'review'; route(); }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var el = e.target; if (!el || el.tagName === 'BUTTON' || el.tagName === 'A' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return;
    var b = el.closest('[data-act]'); if (!b) return;
    e.preventDefault(); b.click();
  });
  document.addEventListener('change', function (e) {
    var el = e.target;
    if (el.type === 'radio' && el.closest && el.closest('.prompt-pick')) {   // выбор темы письма и комплекта интервью: подсветка выбранного
      Array.prototype.forEach.call(el.closest('.prompt-pick').querySelectorAll('.opt'), function (o) { o.classList.remove('selected'); });
      el.closest('.opt').classList.add('selected');
    }
    if (el.type === 'checkbox' && el.hasAttribute('data-wr-consent')) { var wb = el.closest('[data-wr]'); if (wb) { (wrUi[wb.getAttribute('data-wr')] = wrUi[wb.getAttribute('data-wr')] || {}).consent = el.checked; wrSync(wb); } return; }
    if (!run) return;
    if (el.type === 'radio' && el.name && el.closest('.opts')) {
      run.answers[el.name] = +el.value;
      var ul = el.closest('.opts'); Array.prototype.forEach.call(ul.querySelectorAll('.opt'), function (o) { o.classList.remove('selected'); });
      el.closest('.opt').classList.add('selected');
      quizDraft();
    }
    if (el.type === 'checkbox' && el.hasAttribute('data-check')) run.checks[+el.getAttribute('data-check')] = el.checked;
  });
  var draftTO = null;
  document.addEventListener('input', function (e) {
    if (e.target.id === 'konkurs-text') {   // страница конкурса: текст в памяти и черновиком в localStorage, счётчик, раскладка, кнопка
      konkursText = e.target.value;
      try { localStorage.setItem('kz-trainer:konkurs', konkursText); } catch (er) {}
      var wc = document.getElementById('konkurs-wc'); if (wc) wc.textContent = wordCount(konkursText) + ' ' + T('слов');
      kbdSync(konkursText);
      var kb = document.querySelector('[data-wr="' + wrKey(KONKURS.id, 'e1') + '"]'); if (kb) wrSync(kb);
      return;
    }
    if (e.target.id === 'essay' && run) {
      var tid = e.target.getAttribute('data-task');
      if (tid) {
        run.texts[tid] = e.target.value;
        var tk = null; findTest(run.testId).sections.forEach(function (s) { if (s.type === 'writing') s.tasks.forEach(function (x) { if (x.id === tid) tk = x; }); });
        document.getElementById('wc').textContent = wordCount(run.texts[tid]) + ' ' + T('слов · для максимума от') + ' ' + (tk ? tk.minWords : '');
        kbdSync(run.texts[tid]);
        clearTimeout(draftTO); draftTO = setTimeout(function () { if (run && run.type === 'writing' && run.sub !== 'check') setSection(run.testId, 'writing', { status: 'draft', texts: run.texts, taskIdx: run.taskIdx, taskSec: run.taskSec, secondsUsed: Math.round(elapsed()) }); }, 800);
        return;
      }
      run.text = e.target.value;
      document.getElementById('wc').textContent = wordCount(run.text) + ' ' + T('слов');
      kbdSync(run.text);
      clearTimeout(draftTO); draftTO = setTimeout(function () { if (run && run.type === 'writing' && run.sub === 'write') setSection(run.testId, 'writing', { status: 'draft', promptId: run.promptId, text: run.text, secondsUsed: Math.round(elapsed()) }); }, 800);
    }
  });

  KZ.util = { esc: esc, topbar: topbar, renderQuestions: renderQuestions, state: function () { return state; }, save: saveState, mmss: mmss,
    testsFor: testsFor, readyOnly: readyOnly, firstOpen: firstOpen };
  route();
})();
