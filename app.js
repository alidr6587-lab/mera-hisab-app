/* Mera Hisab — UI. Data lives only on this phone, in IndexedDB
   (10k+ transactions exceed localStorage limits). No server storage. */
(function () {
  'use strict';
  var C = window.MeraHisabCore;
  var LS_KEY = 'mera-hisab-v1'; /* legacy v1 storage, migrated on first load */
  var state = null; /* loaded async from IndexedDB before first render */
  var view = 'home';
  var editingTxId = null;
  var filters = { q: '', categoryId: '', accountId: '' };
  var historyLimit = 100;
  var historyAllMonths = false;
  var pendingImport = null;
  var selectedMonth = null; /* set to current month at init; shared by Money/History/Insight/Home */
  var insightKind = 'expense';

  /* ---------- IndexedDB persistence ---------- */
  var idbPromise = null;
  function openDB() {
    if (idbPromise) return idbPromise;
    idbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('no-idb')); return; }
      var req = indexedDB.open('mera-hisab-db', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return idbPromise;
  }
  function idbGet(key) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var req = db.transaction('kv', 'readonly').objectStore('kv').get(key);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }
  function idbPut(key, value) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(value, key);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error || new Error('aborted')); };
      });
    });
  }
  function loadState() {
    return idbGet('state-v1').then(function (saved) {
      if (saved && saved.accounts) return C.normalizeState(saved);
      /* Migrate legacy localStorage state, if any */
      try {
        var raw = localStorage.getItem(LS_KEY);
        if (raw) {
          var legacy = JSON.parse(raw);
          if (legacy && legacy.accounts) {
            var migrated = C.normalizeState(legacy);
            return idbPut('state-v1', migrated).then(function () {
              try { localStorage.removeItem(LS_KEY); } catch (e) {}
              return migrated;
            }).catch(function () { return migrated; });
          }
        }
      } catch (e) {}
      return C.emptyState();
    }).catch(function () {
      /* IndexedDB unavailable: fall back to localStorage */
      try {
        var raw2 = localStorage.getItem(LS_KEY);
        if (raw2) { var s = JSON.parse(raw2); if (s && s.accounts) return C.normalizeState(s); }
      } catch (e) {}
      return C.emptyState();
    });
  }
  var saveChain = Promise.resolve();
  function save() {
    var snapshot = state;
    saveChain = saveChain.then(function () {
      return idbPut('state-v1', snapshot);
    }).catch(function (err) {
      var quota = err && (err.name === 'QuotaExceededError' || /quota/i.test(String(err.message || err)));
      try { localStorage.setItem(LS_KEY, JSON.stringify(snapshot)); return; } catch (e) {}
      toast(quota
        ? 'Phone ki storage full hai — data save nahi ho saka. Foran Backup file nikaal lein aur phone mein jagah khali karein.'
        : 'Data save nahi ho saka. Foran Backup file nikaal lein taake hisab mehfooz rahe.');
    });
    return saveChain;
  }
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) {
    var neg = n < 0; n = Math.abs(Math.round(n));
    return (neg ? '- ' : '') + 'Rs. ' + n.toLocaleString('en-PK');
  }
  function todayISO() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function thisMonth() { return todayISO().slice(0, 7); }
  function fmtDate(iso) {
    if (!iso) return '';
    var p = iso.split('-'); var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return (+p[2]) + ' ' + months[+p[1] - 1] + ' ' + p[0];
  }
  function monthLabel(mk) {
    var p = mk.split('-'); var months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    return months[+p[1] - 1] + ' ' + p[0];
  }
  function monthShort(mk) {
    var p = mk.split('-'); var months = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
    return months[+p[1] - 1] + ' ' + p[0];
  }
  /* "23 Dec, Wed" — same style as the old app's transaction rows */
  function fmtDateShort(iso) {
    if (!iso) return '';
    var p = iso.split('-');
    var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    var days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return (+p[2]) + ' ' + months[+p[1] - 1] + ', ' + days[d.getDay()];
  }
  function pkr(n) {
    var neg = n < 0;
    return 'PKR ' + (neg ? '-' : '') + Math.abs(Math.round(n)).toLocaleString('en-PK');
  }
  function pkrSigned(n) {
    return 'PKR ' + (n < 0 ? '-' : '') + Math.abs(Math.round(n)).toLocaleString('en-PK');
  }
  var CAT_ICONS = [
    [/salary|pay/i, '💼'], [/clinic|medical|health|dawai|doctor|hospital/i, '🩺'],
    [/home visit/i, '🏠'], [/food|drink|dining|restaurant|khana/i, '🍔'],
    [/grocer|rashan/i, '🛒'], [/fuel|petrol/i, '⛽'], [/transport|travel|rickshaw|taxi/i, '🚗'],
    [/bill|utilit|bijli|gas|water/i, '🧾'], [/rent/i, '🏡'], [/shop/i, '🛍️'],
    [/cloth/i, '👕'], [/educat|school|fees|tuition/i, '🎓'], [/mobile|internet|phone/i, '📱'],
    [/family|kids|bach/i, '👨‍👩‍👧'], [/charit|zakat|donat/i, '🤲'], [/entertain/i, '🎬'],
    [/saving|invest/i, '💰'], [/business|profit|income/i, '📈'], [/committee|installment|loan/i, '📋'],
    [/fruit/i, '🍎'], [/vegetable|sabzi/i, '🥦'], [/electron/i, '🔌'], [/insur/i, '🛡️'],
    [/wedding|shadi/i, '💍'], [/personal/i, '👤'], [/office/i, '🏢'], [/home/i, '🏠']
  ];
  function catIcon(name) {
    for (var i = 0; i < CAT_ICONS.length; i++) if (CAT_ICONS[i][0].test(name || '')) return CAT_ICONS[i][1];
    return '•';
  }
  var DONUT_COLORS = ['#b7e39a', '#7fc8bc', '#f6c177', '#8ecae6', '#cdb4db', '#f4a6b8', '#a3d9b1', '#ffd6a5', '#90caf9', '#ce93d8', '#80cbc4', '#ffab91'];
  /* Own SVG donut: stroke-dasharray segments on a circle. */
  function donutSVG(items, totalLabel) {
    var segs = C.donutSegments(items);
    if (!segs.length) return '<p class="muted" style="text-align:center;padding:14px 0">Is mahine koi entry nahi hai.</p>';
    var r = 70, circ = 2 * Math.PI * r;
    var circles = segs.map(function (s, i) {
      var len = Math.max(0, (s.end - s.start) * circ - 2);
      return '<circle cx="100" cy="100" r="' + r + '" fill="none" stroke="' + DONUT_COLORS[i % DONUT_COLORS.length] +
        '" stroke-width="34" stroke-dasharray="' + len.toFixed(1) + ' ' + circ.toFixed(1) +
        '" stroke-dashoffset="' + (-s.start * circ).toFixed(1) + '" transform="rotate(-90 100 100)"></circle>';
    }).join('');
    var total = items.reduce(function (sum, i) { return sum + i.amount; }, 0);
    return '<div class="donut-wrap"><svg width="230" height="230" viewBox="0 0 200 200" role="img">' + circles +
      '<text x="100" y="94" text-anchor="middle" class="donut-centre">' + esc(totalLabel || 'Total') + '</text>' +
      '<text x="100" y="116" text-anchor="middle" class="donut-total">' + esc(pkr(total)) + '</text></svg></div>';
  }
  /* opts: {pct:true, icon:true} — Home shows dot + name + amount only;
     Insight keeps the percentage (and icon). */
  function breakdownDetails(items, opts) {
    opts = opts || {};
    var segs = C.donutSegments(items);
    if (!segs.length) return '';
    return segs.map(function (s, i) {
      return '<div class="detail-row"><span class="dot" style="background:' + DONUT_COLORS[i % DONUT_COLORS.length] + '"></span>' +
        (opts.icon ? '<span class="ico">' + catIcon(s.name) + '</span>' : '') +
        '<span class="nm">' + esc(s.name) +
        (opts.pct ? ' <span class="pct">' + s.pct + '%</span>' : '') + '</span>' +
        '<span class="amt">' + pkr(s.amount) + '</span></div>';
    }).join('');
  }
  /* Brand-coloured logo badge for bank/wallet accounts; person/cash icon
     otherwise. Auto-matches existing account names (JazzCash, JSK, BAHL…). */
  function bankLogoHTML(bank, big) {
    var logo = C.bankLogo(bank);
    if (logo) {
      return '<span class="bank-logo' + (big ? ' big' : '') + '">' +
        '<img src="' + logo + '" alt="' + esc(bank.name) + ' logo" ' +
        'onerror="this.parentNode.classList.add(\'no-logo\');this.remove()">' +
        '<span class="bank-badge' + (big ? ' big' : '') + '" style="background:' + bank.color + '">' +
        esc(bank.short) + '</span></span>';
    }
    return '<span class="bank-badge' + (big ? ' big' : '') + '" style="background:' + bank.color + '">' + esc(bank.short) + '</span>';
  }
  function bankBadgeHTML(account, big) {
    var bank = C.accountBank(account);
    if (bank) return bankLogoHTML(bank, big);
    return '<span style="font-size:' + (big ? '26px' : '20px') + '">' +
      (C.accountKind(account) === 'cash' ? '💵' : '👤') + '</span>';
  }
  /* Month selector shared by Money / History / Insight (old app style):
     prev month | CURRENT MONTH | next month | calendar jump. */
  function monthBarHTML() {
    return '<div class="monthbar">' +
      '<button data-month-shift="-1">' + monthShort(C.monthShift(selectedMonth, -1)) + '</button>' +
      '<button class="cur" data-month-today="1">' + monthShort(selectedMonth) + '</button>' +
      '<button data-month-shift="1">' + monthShort(C.monthShift(selectedMonth, 1)) + '</button>' +
      '<span class="cal"><span>📅</span><input type="month" data-month-jump="1" value="' + selectedMonth + '" aria-label="Month select karein"></span></div>';
  }
  function bindMonthBar(root) {
    root.querySelectorAll('[data-month-shift]').forEach(function (b) {
      b.addEventListener('click', function () {
        selectedMonth = C.monthShift(selectedMonth, +b.dataset.monthShift);
        historyLimit = 100; render();
      });
    });
    var todayBtn = root.querySelector('[data-month-today]');
    if (todayBtn) todayBtn.addEventListener('click', function () { selectedMonth = thisMonth(); historyLimit = 100; render(); });
    var jump = root.querySelector('[data-month-jump]');
    if (jump) jump.addEventListener('change', function () {
      if (jump.value) { selectedMonth = jump.value; historyLimit = 100; render(); }
    });
  }
  /* Account tiles (3-column grid, top balances first, + add tile) */
  function accountTilesHTML(balances, limit) {
    var visible = state.accounts.filter(function (a) { return !C.isHiddenAccount(a); })
      .slice().sort(function (x, y) { return (balances[y.id] || 0) - (balances[x.id] || 0); });
    var shown = limit ? visible.slice(0, limit) : visible;
    var html = '<div class="acc-grid">';
    shown.forEach(function (a) {
      var b = balances[a.id] || 0;
      html += '<div class="acc-card" data-acc="' + a.id + '">' + bankBadgeHTML(a) +
        '<div class="nm">' + esc(a.name) + '</div>' +
        '<div class="bal' + (b < 0 ? ' neg' : '') + '">' + pkr(b) + '</div></div>';
    });
    html += '<div class="acc-card add-tile" id="addTileBtn" title="Add Account">+</div></div>';
    if (limit && visible.length > limit) {
      html += '<p class="muted" style="margin:10px 0 0">Baqi ' + (visible.length - limit) + ' accounts All Accounts mein hain.</p>';
    }
    return html;
  }
  function bindAccountTiles(root) {
    root.querySelectorAll('[data-acc]').forEach(function (c) {
      c.addEventListener('click', function () {
        filters.accountId = c.dataset.acc; historyAllMonths = true; show('history');
      });
    });
    var add = root.querySelector('#addTileBtn');
    if (add) add.addEventListener('click', function () { accountModal(null); });
  }
  function accName(id) { var a = state.accounts.filter(function (x) { return x.id === id; })[0]; return a ? a.name : '—'; }
  function catName(id) { var c = state.categories.filter(function (x) { return x.id === id; })[0]; return c ? c.name : 'Other'; }
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(t._h); t._h = setTimeout(function () { t.classList.add('hidden'); }, 3400);
  }
  /* Most recent first: newest date on top, and within a date the
     last-entered transaction first (entry sequence). Never alphabetical. */
  function sortedTx() {
    return C.sortRecent(state.transactions);
  }

  /* ---------- Navigation ---------- */
  var VIEW_TITLES = {
    home: null, /* app name */
    money: 'Money', add: 'Add Transaction', savings: 'Savings',
    insight: 'Charts & Reports', history: 'History',
    accounts: 'All Accounts', more: 'Menu'
  };
  var TAB_FOR_VIEW = { home: 'home', money: 'money', add: 'add', savings: 'savings', insight: 'insight', history: 'money', accounts: 'home', more: 'home' };
  function show(v) {
    if (!state) return;
    view = v;
    ['home', 'money', 'add', 'savings', 'insight', 'history', 'accounts', 'more'].forEach(function (x) {
      $('view-' + x).classList.toggle('hidden', x !== v);
    });
    document.querySelectorAll('.tab').forEach(function (b) {
      b.classList.toggle('active', b.dataset.view === TAB_FOR_VIEW[v]);
    });
    $('appName').textContent = VIEW_TITLES[v] || C.APP_NAME;
    closeDrawer();
    window.scrollTo(0, 0);
    render();
  }
  function goMore(scrollId) {
    show('more');
    if (scrollId) setTimeout(function () {
      var el = $(scrollId);
      if (el) el.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  }
  document.querySelectorAll('.tab').forEach(function (b) {
    b.addEventListener('click', function () { if (b.dataset.view === 'add') editingTxId = null; show(b.dataset.view); });
  });
  function openDrawer() { $('drawer').classList.remove('hidden'); }
  function closeDrawer() { var d = $('drawer'); if (d) d.classList.add('hidden'); }
  $('menuBtn').addEventListener('click', openDrawer);
  $('drawer').addEventListener('click', function (e) { if (e.target === $('drawer')) closeDrawer(); });
  document.querySelectorAll('.drawer-item').forEach(function (b) {
    b.addEventListener('click', function () {
      if (!b.dataset.go) return; /* e.g. Update Check button, wired separately */
      if (b.dataset.go === 'more') goMore(b.dataset.scroll);
      else show(b.dataset.go);
    });
  });
  $('searchTopBtn').addEventListener('click', function () {
    historyAllMonths = true;
    show('history');
    setTimeout(function () { var i = $('fQ'); if (i) i.focus(); }, 80);
  });

  function render() {
    if (view === 'home') renderHome();
    else if (view === 'money') renderMoney();
    else if (view === 'add') renderAdd();
    else if (view === 'savings') renderSavings();
    else if (view === 'insight') renderInsight();
    else if (view === 'history') renderHistory();
    else if (view === 'accounts') renderAccounts();
    else if (view === 'more') renderMore();
  }

  function txRow(t) {
    var isTransfer = t.type === 'transfer';
    var title = isTransfer ? 'Transfer' : catName(t.categoryId);
    var meta = isTransfer
      ? (t.direction
        ? (t.direction === 'in' ? 'Aaya · ' : 'Gaya · ') + accName(t.accountId)
        : accName(t.accountId) + ' → ' + accName(t.toAccountId))
      : accName(t.accountId);
    if (t.description && t.description !== title) meta += ' · ' + t.description;
    if (t.tags && t.tags !== 'sample') meta += ' · ' + t.tags;
    if (t.events) meta += ' · ' + t.events;
    if (t.place) meta += ' · ' + t.place;
    var signed = t.type === 'expense' ? -t.amount
      : isTransfer && t.direction === 'out' ? -t.amount : t.amount;
    var amtText = (isTransfer && !t.direction ? '⇄ ' : '') + pkrSigned(signed);
    return '<div class="tx" data-tx="' + t.id + '">' +
      '<span class="ico">' + (isTransfer ? '⇄' : catIcon(title)) + '</span>' +
      '<div class="mid"><div class="desc">' + esc(title) + '</div>' +
      '<div class="meta">' + esc(meta) + '</div></div>' +
      '<div class="right"><div class="amt ' + t.type + '">' + amtText + '</div>' +
      '<div class="txdate">' + fmtDateShort(t.date) + '</div></div></div>';
  }
  function bindTxRows(root) {
    root.querySelectorAll('[data-tx]').forEach(function (el) {
      el.addEventListener('click', function () { editingTxId = el.dataset.tx; show('add'); });
    });
  }

  /* ---------- Home (old app layout: What You Have + tiles + monthly donut) ---------- */
  function renderHome() {
    var el = $('view-home');
    var mk = selectedMonth || thisMonth();
    var totals = C.monthTotals(state, mk);
    var byCat = C.expenseByCategory(state, mk);
    var recent = sortedTx().slice(0, 8);
    var isEmpty = state.transactions.length === 0;
    var balances = C.accountBalances(state);
    var total = C.totalBalance(state, balances);
    var archivedAccs = state.accounts.filter(function (a) { return C.isHiddenAccount(a); });

    var html = '';
    if (state.sampleData) html += '<div class="card" style="background:#fdf4e0;border-color:#ecd9a8"><b>Sample Data Chal Raha Hai</b><div class="muted">Ye sirf dekhne ke liye hai, apka asal hisab nahi. Menu mein ja kar sample clear kar sakte hain.</div></div>';
    if (!state.sampleData && C.backupDue(state)) {
      var lastB = state.settings.lastBackupAt;
      html += '<div class="card backup-banner"><b>Backup Ka Waqt Ho Gaya Hai</b>' +
        '<div class="muted">' + (lastB
          ? 'Aakhri backup ' + fmtDate(lastB.slice(0, 10)) + ' ko liya tha. '
          : 'Abhi tak koi backup nahi liya. ') +
        'Ek tap mein backup file nikaal kar Google Drive ya email mein rakh lein, taake hisab hamesha mehfooz rahe.</div>' +
        '<button class="btn primary" id="homeBackupBtn">Backup Now</button> ' +
        '<button class="btn" id="homeBackupShareBtn">Share Backup</button></div>';
    }

    if (isEmpty) {
      html += '<div class="card empty"><div class="glyph">🧾</div><h2>Apna Purana Hisab Le Aayein</h2>' +
        '<p class="muted">Hysab Kytab se <b>Export All</b> wali Excel file yahan import karein. Tamam purani transactions, accounts aur categories isi mein aa jayengi.</p>' +
        '<button class="btn primary big" id="homeImportBtn">Import Hysab Kytab File</button>' +
        '<button class="btn big" id="homeSampleBtn">Pehle Sample Dekh Lein</button>' +
        '<p class="muted" style="margin-top:12px">Ya neeche <b>+</b> se naya hisab shuru karein. Data sirf isi phone mein rehta hai.</p></div>';
    }

    html += '<div class="card"><div class="what-head"><span class="label">What You Have</span>' +
      '<button class="all-acc-link" id="allAccBtn">All Accounts &gt;</button></div>' +
      '<div class="big-amount' + (total < 0 ? ' neg' : '') + '">' + pkr(total) + '</div>' +
      '<div style="height:12px"></div>' + accountTilesHTML(balances, 6);
    if (archivedAccs.length) {
      html += '<p class="muted" style="margin:12px 0 0">' + archivedAccs.length +
        ' purane (band) accounts is total mein shamil nahi hain — un ki history mehfooz hai. All Accounts mein dekh sakte hain.</p>';
    }
    html += '</div>';

    html += '<div class="card"><h2>Your Monthly Expense</h2>' +
      '<div class="muted">' + monthLabel(mk) + ' · Income ' + pkr(totals.income) + ' · Expense ' + pkr(totals.expense) + '</div>' +
      donutSVG(byCat, 'Expense') +
      (byCat.length
        ? '<div class="muted" style="text-align:center;margin:4px 0 8px">Expense Details</div>' + breakdownDetails(byCat.slice(0, 8))
        : '') +
      (byCat.length ? '<p class="muted" style="text-align:center;margin:10px 0 0">Percentage dekhne ke liye neeche <b>Insight</b> tab kholein.</p>' : '') +
      '</div>';

    if (state.budgets.length) {
      var spentMap = C.spentByCategory(state, mk);
      html += '<div class="card"><h2>Your Budget</h2>';
      state.budgets.forEach(function (b) {
        var spent = spentMap[b.categoryId] || 0;
        var left = b.amount - spent;
        html += '<div class="bar-row"><div class="row"><span><b>' + esc(catName(b.categoryId)) + '</b><div class="muted">' + (left >= 0 ? 'Left: ' + money(left) : 'Over by ' + money(-left)) + '</div></span>' +
          '<span><b>' + money(spent) + '</b> <span class="muted">/ ' + money(b.amount).replace('Rs. ', '') + '</span></span></div>' +
          '<div class="bar' + (left < 0 ? ' over' : '') + '"><i style="width:' + Math.min(100, b.amount ? spent / b.amount * 100 : 0) + '%"></i></div></div>';
      });
      html += '</div>';
    }

    if (recent.length) {
      html += '<div class="card"><div class="row"><h2 style="margin:0">Recent Transactions</h2><button class="view-all" id="seeAllBtn">VIEW ALL</button></div>' +
        recent.map(txRow).join('') + '</div>';
    }

    el.innerHTML = html;
    bindTxRows(el);
    bindAccountTiles(el);
    var ib = $('homeImportBtn'); if (ib) ib.addEventListener('click', function () { goMore('importCard'); });
    var sb = $('homeSampleBtn'); if (sb) sb.addEventListener('click', loadSample);
    var sa = $('seeAllBtn'); if (sa) sa.addEventListener('click', function () { historyAllMonths = true; show('history'); });
    var aa = $('allAccBtn'); if (aa) aa.addEventListener('click', function () { show('accounts'); });
    var hb = $('homeBackupBtn'); if (hb) hb.addEventListener('click', function () { exportJSON(); renderHome(); });
    var hs = $('homeBackupShareBtn'); if (hs) hs.addEventListener('click', function () { shareBackup(); });
  }

  /* ---------- Money tab ---------- */
  function renderMoney() {
    var el = $('view-money');
    var mk = selectedMonth || thisMonth();
    var balances = C.accountBalances(state);
    var total = C.totalBalance(state, balances);
    var monthTx = sortedTx().filter(function (t) { return C.monthKey(t.date) === mk; });

    var html = monthBarHTML();
    html += '<div class="card"><div class="big-amount' + (total < 0 ? ' neg' : '') + '" style="margin-top:0">' + pkr(total) + '</div>' +
      '<div style="height:12px"></div>' + accountTilesHTML(balances, 6) + '</div>';

    html += '<div class="shortcuts">' +
      '<button class="shortcut" id="scHistory"><span class="circ">🕘</span>History</button>' +
      '<button class="shortcut" id="scBudget"><span class="circ">▤</span>Budget</button>' +
      '<button class="shortcut" id="scImport"><span class="circ">⤒</span>Import</button>' +
      '<button class="shortcut" id="scBackup"><span class="circ">⤓</span>Backup</button></div>';

    html += '<div class="card"><div class="row"><h2 style="margin:0">Transactions For ' + monthShort(mk) + '</h2>' +
      '<button class="view-all" id="moneyViewAll">VIEW ALL</button></div>' +
      (monthTx.length
        ? monthTx.slice(0, 15).map(txRow).join('')
        : '<p class="muted">Is mahine koi transaction nahi hai. Neeche <b>+</b> se pehli entry add karein.</p>') +
      '</div>';

    el.innerHTML = html;
    bindMonthBar(el);
    bindAccountTiles(el);
    bindTxRows(el);
    $('scHistory').addEventListener('click', function () { historyAllMonths = false; show('history'); });
    $('scBudget').addEventListener('click', function () { goMore('budgetsCard'); });
    $('scImport').addEventListener('click', function () { goMore('importCard'); });
    $('scBackup').addEventListener('click', function () { goMore('backupCard'); });
    $('moneyViewAll').addEventListener('click', function () { historyAllMonths = false; show('history'); });
  }

  /* ---------- Savings tab: goals ---------- */
  function renderSavings() {
    var el = $('view-savings');
    var goals = state.savingsGoals || [];
    var totals = C.savingsTotals(state);
    var html = '';
    if (!goals.length) {
      html += '<div class="card empty"><div class="glyph">⚑</div><h2>Saving Goal Banayein</h2>' +
        '<p class="muted">Maslan Umrah, bike, ya bachon ki fees — goal ka naam aur target likhein, phir jab jab bachat karein yahan add karte jayein. Progress khud banta rahega.</p>' +
        '<button class="btn primary big" id="addGoalBtn">Add Saving Goal</button></div>';
    } else {
      html += '<div class="card"><div class="label">Kul Bachat</div>' +
        '<div class="big-amount">' + pkr(totals.saved) + '</div>' +
        '<div class="muted">' + totals.count + ' goal(s) · Kul target ' + pkr(totals.target) + '</div></div>';
      goals.forEach(function (g) {
        var pr = C.goalProgress(g);
        html += '<div class="card"><div class="goal-head"><span class="goal-name">' + esc(g.name) +
          (pr.done ? ' <span class="pill">✓ Mukammal</span>' : '') + '</span>' +
          '<span class="goal-pct">' + pr.pct + '%</span></div>' +
          '<div class="muted" style="margin-top:4px">Saved <b>' + pkr(pr.saved) + '</b> of ' + pkr(pr.target) +
          (pr.done ? '' : ' · Left: ' + pkr(pr.left)) + '</div>' +
          '<div class="bar" style="margin-top:10px"><i style="width:' + pr.pct + '%"></i></div>' +
          '<div class="goal-actions">' +
          '<button class="btn primary" data-goal-add="' + g.id + '">+ Add Money</button>' +
          '<button class="btn" data-goal-out="' + g.id + '">− Withdraw</button>' +
          '<button class="btn" data-goal-edit="' + g.id + '">Edit</button></div></div>';
      });
      html += '<button class="btn primary big" id="addGoalBtn" style="margin-bottom:14px">Add Saving Goal</button>';
    }
    el.innerHTML = html;
    $('addGoalBtn').addEventListener('click', function () { goalModal(null); });
    el.querySelectorAll('[data-goal-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        goalModal(state.savingsGoals.filter(function (g) { return g.id === b.dataset.goalEdit; })[0]);
      });
    });
    el.querySelectorAll('[data-goal-add]').forEach(function (b) {
      b.addEventListener('click', function () { goalAmountModal(b.dataset.goalAdd, 1); });
    });
    el.querySelectorAll('[data-goal-out]').forEach(function (b) {
      b.addEventListener('click', function () { goalAmountModal(b.dataset.goalOut, -1); });
    });
  }
  function goalModal(g) {
    openModal('<h2>' + (g ? 'Edit Saving Goal' : 'Add Saving Goal') + '</h2>' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:12px 0 6px">Goal Name</label>' +
      '<input id="mGoalName" placeholder="Maslan: Umrah, Bike, Fees" value="' + esc(g ? g.name : '') + '">' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:12px 0 6px">Target Amount (Rs.)</label>' +
      '<input id="mGoalTarget" type="number" inputmode="decimal" min="0" step="any" value="' + (g ? g.target : '') + '" placeholder="Maslan: 300000">' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:12px 0 6px">Ab Tak Saved (Rs.)</label>' +
      '<input id="mGoalSaved" type="number" inputmode="decimal" min="0" step="any" value="' + (g ? g.saved : 0) + '">' +
      '<button class="btn primary big" id="mGoalSave">Save Goal</button>' +
      (g ? '<button class="btn danger big" id="mGoalDelete">Delete Goal</button>' : '') +
      '<button class="btn big" id="mCancel">Cancel</button>');
    $('mCancel').addEventListener('click', closeModal);
    $('mGoalSave').addEventListener('click', function () {
      var name = $('mGoalName').value.trim();
      var target = parseFloat($('mGoalTarget').value);
      var saved = parseFloat($('mGoalSaved').value) || 0;
      if (!name) { toast('Goal ka naam likhein.'); return; }
      if (!target || target <= 0) { toast('Target amount theek likhein.'); return; }
      if (saved < 0) saved = 0;
      if (!state.savingsGoals) state.savingsGoals = [];
      if (g) { g.name = name; g.target = target; g.saved = saved; }
      else state.savingsGoals.push({ id: C.uid(), name: name, target: target, saved: saved });
      save(); closeModal(); render(); toast('Goal save ho gaya.');
    });
    var d = $('mGoalDelete');
    if (d) d.addEventListener('click', function () {
      if (!confirm('Ye goal delete kar dein?')) return;
      state.savingsGoals = state.savingsGoals.filter(function (x) { return x.id !== g.id; });
      save(); closeModal(); render(); toast('Goal delete ho gaya.');
    });
  }
  function goalAmountModal(goalId, sign) {
    var g = (state.savingsGoals || []).filter(function (x) { return x.id === goalId; })[0];
    if (!g) return;
    openModal('<h2>' + (sign > 0 ? 'Add Money' : 'Withdraw') + ' — ' + esc(g.name) + '</h2>' +
      '<p class="muted">Ab tak saved: <b>' + pkr(g.saved) + '</b> · Target: ' + pkr(g.target) + '</p>' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:12px 0 6px">Amount (Rs.)</label>' +
      '<input id="mGoalAmt" type="number" inputmode="decimal" min="0" step="any" placeholder="Maslan: 10000">' +
      '<button class="btn primary big" id="mGoalAmtSave">' + (sign > 0 ? 'Add Kar Dein' : 'Withdraw Kar Dein') + '</button>' +
      '<button class="btn big" id="mCancel">Cancel</button>');
    $('mCancel').addEventListener('click', closeModal);
    $('mGoalAmtSave').addEventListener('click', function () {
      var amt = parseFloat($('mGoalAmt').value);
      if (!amt || amt <= 0) { toast('Amount theek likhein.'); return; }
      g.saved = Math.max(0, (g.saved || 0) + sign * amt);
      save(); closeModal(); render();
      toast(sign > 0 ? 'Bachat add ho gayi. Kul saved: ' + pkr(g.saved) : 'Withdraw ho gaya. Kul saved: ' + pkr(g.saved));
    });
  }

  /* ---------- Insight tab: Charts & Reports ---------- */
  function renderInsight() {
    var el = $('view-insight');
    var mk = selectedMonth || thisMonth();
    var totals = C.monthTotals(state, mk);
    var maxVs = Math.max(totals.income, totals.expense, 1);
    var isExp = insightKind === 'expense';
    var items = isExp ? C.expenseByCategory(state, mk) : C.incomeByCategory(state, mk);
    var kindTotal = isExp ? totals.expense : totals.income;

    var html = monthBarHTML();
    html += '<div class="card"><h2>Income Vs Expense</h2>' +
      '<div class="vs-row"><span class="vs-label">Out</span><div class="vs-track"><div class="vs-fill out" style="width:' +
        Math.max(1, totals.expense / maxVs * 100) + '%"></div></div><span class="vs-amt">' + Math.round(totals.expense).toLocaleString('en-PK') + '</span></div>' +
      '<div class="vs-row"><span class="vs-label">In</span><div class="vs-track"><div class="vs-fill in" style="width:' +
        Math.max(1, totals.income / maxVs * 100) + '%"></div></div><span class="vs-amt">' + Math.round(totals.income).toLocaleString('en-PK') + '</span></div>' +
      '<div class="muted">' + monthLabel(mk) + ' mein ' +
        (totals.net >= 0 ? 'bachat ' + pkr(totals.net) + ' hui.' : 'kharcha income se ' + pkr(-totals.net) + ' zyada hua.') + '</div></div>';

    html += '<div class="pill-toggle">' +
      '<button data-insight="expense" class="' + (isExp ? 'sel' : '') + '">Expense</button>' +
      '<button data-insight="income" class="' + (!isExp ? 'sel' : '') + '">Income</button></div>';

    html += '<div class="card"><span class="total-badge' + (isExp ? '' : ' in') + '">' +
      (isExp ? 'Expense: ' + pkrSigned(-kindTotal) : 'Income: ' + pkr(kindTotal)) + '</span>' +
      '<h2>' + (isExp ? 'Expenses Breakdown' : 'Income Breakdown') + '</h2>' +
      donutSVG(items, isExp ? 'Expense' : 'Income') +
      (items.length
        ? '<div class="muted" style="text-align:center;margin:4px 0 8px">' + (isExp ? 'Expense Details' : 'Income Details') + '</div>' + breakdownDetails(items, { pct: true, icon: true })
        : '<p class="muted" style="text-align:center">Is mahine koi ' + (isExp ? 'expense' : 'income') + ' entry nahi hai.</p>') +
      '</div>';

    el.innerHTML = html;
    bindMonthBar(el);
    el.querySelectorAll('[data-insight]').forEach(function (b) {
      b.addEventListener('click', function () { insightKind = b.dataset.insight; renderInsight(); });
    });
  }

  /* ---------- History ---------- */
  function renderHistory() {
    var el = $('view-history');
    var mk = selectedMonth || thisMonth();
    var catOpts = state.categories.map(function (c) {
      return '<option value="' + c.id + '"' + (filters.categoryId === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>';
    }).join('');
    /* Account filter as tiles in rows (no long list, no amounts). */
    var accTiles = '<button type="button" class="acc-tile' + (!filters.accountId ? ' sel' : '') +
      '" data-f-acc="" aria-pressed="' + (!filters.accountId) + '"><span class="an">All Accounts</span></button>' +
      state.accounts.filter(function (a) {
        return !C.isHiddenAccount(a) || filters.accountId === a.id;
      }).map(function (a) {
        var on = filters.accountId === a.id;
        return '<button type="button" class="acc-tile' + (on ? ' sel' : '') +
          '" data-f-acc="' + a.id + '" aria-pressed="' + on + '">' +
          bankBadgeHTML(a) + '<span class="an">' + esc(a.name) + '</span></button>';
      }).join('');

    var catNames = {}, accNames = {};
    state.categories.forEach(function (c) { catNames[c.id] = c.name; });
    state.accounts.forEach(function (a) { accNames[a.id] = a.name; });
    var q = filters.q.toLowerCase();
    var list = sortedTx().filter(function (t) {
      if (!historyAllMonths && C.monthKey(t.date) !== mk) return false;
      if (filters.categoryId && t.categoryId !== filters.categoryId) return false;
      if (filters.accountId && t.accountId !== filters.accountId && t.toAccountId !== filters.accountId) return false;
      if (q) {
        var hay = (t.description + ' ' + (catNames[t.categoryId] || '') + ' ' + (accNames[t.accountId] || '') +
          ' ' + (accNames[t.toAccountId] || '') + ' ' + (t.tags || '') + ' ' + (t.events || '') + ' ' + (t.place || '')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var inc = 0, exp = 0;
    list.forEach(function (t) { if (t.type === 'income') inc += t.amount; if (t.type === 'expense') exp += t.amount; });
    var net = inc - exp;

    el.innerHTML = monthBarHTML() +
      '<div class="card"><div class="sort-line"><span><b>Sort: Date (Descending)</b></span>' +
      '<button class="btn small" id="histAllBtn">' + (historyAllMonths ? monthShort(mk) + ' Sirf' : 'All Months') + '</button></div>' +
      '<input class="search" id="fQ" style="margin-top:12px" placeholder="Search karein — maslan petrol, salary" value="' + esc(filters.q) + '">' +
      '<div class="filters"><select id="fCat"><option value="">All Categories</option>' + catOpts + '</select></div>' +
      '<div class="acc-tiles filter-tiles" id="fAccTiles">' + accTiles + '</div>' +
      '<div class="row"><h2 style="margin:0">Transactions</h2>' +
      '<b style="color:' + (net < 0 ? 'var(--red)' : 'var(--green2)') + '">' + pkrSigned(net) + '</b></div>' +
      '<div class="muted">' + (historyAllMonths ? 'All Months' : 'Monthly') + ': ' + list.length + ' Transaction(s)' +
      ' · Income ' + pkr(inc) + ' · Expense ' + pkr(exp) + '</div>' +
      ((filters.q || filters.categoryId || filters.accountId)
        ? '<button class="btn big" id="fClear">Clear Filters</button>' : '') +
      '</div>' +
      '<div class="card">' + (list.length
        ? list.slice(0, historyLimit).map(txRow).join('') +
          (list.length > historyLimit
            ? '<button class="btn big" id="histMoreBtn">Aur Dikhaein (' + (list.length - historyLimit) + ' baqi)</button>'
            : '')
        : '<p class="muted">Koi transaction nahi mili.</p>') + '</div>';

    bindMonthBar(el);
    $('histAllBtn').addEventListener('click', function () {
      historyAllMonths = !historyAllMonths; historyLimit = 100; renderHistory();
    });
    var searchTimer = null;
    $('fQ').addEventListener('input', function (e) {
      filters.q = e.target.value; historyLimit = 100;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(renderHistoryKeepFocus, 180);
    });
    $('fCat').addEventListener('change', function (e) { filters.categoryId = e.target.value; historyLimit = 100; renderHistory(); });
    el.querySelectorAll('[data-f-acc]').forEach(function (tile) {
      tile.addEventListener('click', function () {
        filters.accountId = tile.dataset.fAcc; historyLimit = 100; renderHistory();
      });
    });
    var clearBtn = $('fClear');
    if (clearBtn) clearBtn.addEventListener('click', function () {
      filters = { q: '', categoryId: '', accountId: '' }; historyLimit = 100; renderHistory();
    });
    var moreBtn = $('histMoreBtn');
    if (moreBtn) moreBtn.addEventListener('click', function () { historyLimit += 200; renderHistory(); });
    bindTxRows(el);
  }
  function renderHistoryKeepFocus() {
    var v = filters.q; renderHistory();
    var i = $('fQ'); i.focus(); i.setSelectionRange(v.length, v.length);
  }

  /* ---------- Add / Edit Transaction ---------- */
  function renderAdd() {
    var el = $('view-add');
    var t = editingTxId ? state.transactions.filter(function (x) { return x.id === editingTxId; })[0] : null;
    var type = t ? t.type : 'expense';
    /* Category chips in wrapping rows (left-to-right), not a long list. */
    var selectedCategoryId = t && t.type !== 'transfer' ? t.categoryId : '';
    function catChips(kind) {
      var cats = state.categories.filter(function (c) { return c.kind === kind; });
      if (!cats.some(function (c) { return c.id === selectedCategoryId; })) {
        selectedCategoryId = cats.length ? cats[0].id : '';
      }
      return cats.map(function (c, i) {
        return '<button type="button" class="cat-chip' + (selectedCategoryId === c.id ? ' sel' : '') +
          '" data-cat-id="' + c.id + '" aria-pressed="' + (selectedCategoryId === c.id) + '">' +
          '<span class="ci">' + catIcon(c.name) + '</span><span class="cn">' + esc(c.name) + '</span></button>';
      }).join('') || '<p class="muted">Is type ki koi category nahi hai.</p>';
    }
    /* Privacy: account pickers show name + bank badge label ONLY.
       No balance / given-taken amounts in any selection list.
       Expense/Income: ONLY his own bank/cash accounts — people appear
       only in Transfer From/To. Editing an old entry keeps its original
       account selectable (keepId) even if it is a person. */
    /* Account tiles in wrapping rows (left-to-right), like category chips —
       never a long list. Tile = bank logo badge / person / cash icon + name. */
    var selectedAccountId = t ? t.accountId : '';
    var selectedToAccountId = t ? t.toAccountId || '' : '';
    function accTiles(sel, mode, keepId, attr) {
      var list = C.pickerAccounts(state, mode, keepId);
      if (!list.length) {
        return '<p class="muted">' + (mode === 'own'
          ? 'Pehle apna bank ya cash account banayein.' : 'Koi account nahi hai.') + '</p>';
      }
      return list.map(function (a) {
        var on = sel === a.id;
        return '<button type="button" class="acc-tile' + (on ? ' sel' : '') +
          '" ' + attr + '="' + a.id + '" aria-pressed="' + on + '">' +
          bankBadgeHTML(a) + '<span class="an">' + esc(a.name) + '</span></button>';
      }).join('');
    }
    function inPicker(id, mode, keepId) {
      return C.pickerAccounts(state, mode, keepId).some(function (a) { return a.id === id; });
    }
    function defaultAccId(mode, excludeId) {
      var list = C.pickerAccounts(state, mode, '');
      var pick = list.filter(function (a) { return a.id !== excludeId; })[0] || list[0];
      return pick ? pick.id : '';
    }
    var isLeg = !!(t && t.type === 'transfer' && t.direction);
    el.innerHTML = '<div class="card"><h2>' + (t ? 'Edit Transaction' : 'Add Transaction') + '</h2>' +
      '<form id="txForm"><div class="seg">' +
      ['expense', 'income', 'transfer'].map(function (x) {
        return '<button type="button" data-type="' + x + '" class="' + (type === x ? 'sel-' + x : '') + '">' + x.charAt(0).toUpperCase() + x.slice(1) + '</button>';
      }).join('') + '</div>' +
      '<label>Amount (Rs.)</label><div class="amount-row">' +
      '<input id="txAmount" type="text" inputmode="decimal" required placeholder="0" value="' + (t ? t.amount : '') + '">' +
      '<button type="button" id="calcToggle" class="calc-toggle" aria-label="Calculator">🧮</button></div>' +
      '<div id="calcPanel" class="calc-panel hidden">' +
      '<div id="calcExpr" class="calc-expr">0</div><div class="calc-keys">' +
      ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', '.', '⌫', '+', 'C', '(', ')', '='].map(function (k) {
        return '<button type="button" data-calc="' + k + '"' +
          ('÷×−+='.indexOf(k) !== -1 ? ' class="calc-op"' : '') + '>' + k + '</button>';
      }).join('') + '</div></div>' +
      '<div id="catWrap"><label>Category</label><div id="txCategoryChips" class="cat-chips"></div></div>' +
      '<label id="accLabel">Account</label><div id="txAccountTiles" class="acc-tiles"></div>' +
      '<div id="toWrap" class="hidden"><label>To Account</label><div id="txToAccountTiles" class="acc-tiles"></div></div>' +
      (isLeg ? '<p class="muted">Ye purani application ki transfer entry hai (' + (t.direction === 'in' ? 'is account mein aayi thi' : 'is account se gayi thi') + '). Amount ya date badal sakte hain, direction waisa hi rahega.</p>' : '') +
      '<label>Description</label><input id="txDesc" placeholder="Maslan: Petrol, Ghar ka rashan" value="' + esc(t ? t.description : '') + '">' +
      '<label>Tags (Optional)</label><input id="txTags" placeholder="Maslan: clinic, ghar" value="' + esc(t ? t.tags : '') + '">' +
      '<label>Place (Optional)</label><input id="txPlace" placeholder="Maslan: Lahore" value="' + esc(t ? t.place : '') + '">' +
      /* Small date corner at the bottom: Current Date (today) or Custom Date */
      '<div class="date-corner"><span class="dc-label">Date:</span>' +
      '<span class="date-toggle">' +
      '<button type="button" data-date-mode="current" class="' + (t ? '' : 'sel') + '">Current Date</button>' +
      '<button type="button" data-date-mode="custom" class="' + (t ? 'sel' : '') + '">Custom Date</button></span>' +
      '<input id="txDate" type="date" value="' + (t ? t.date : todayISO()) + '"' + (t ? '' : ' class="hidden"') + '></div>' +
      '<button class="btn primary big" type="submit">' + (t ? 'Save Changes' : 'Save Transaction') + '</button>' +
      (t ? '<button class="btn danger big" type="button" id="txDelete">Delete Transaction</button>' : '') +
      '</form></div>';

    function refillAccounts() {
      if (type === 'transfer' && !isLeg) {
        /* Transfer: people included on both sides, From/To independent. */
        if (!inPicker(selectedAccountId, 'all', t ? t.accountId : '')) {
          selectedAccountId = defaultAccId('own', '') || defaultAccId('all', '');
        }
        if (!inPicker(selectedToAccountId, 'all', t ? t.toAccountId : '') ||
            selectedToAccountId === selectedAccountId) {
          selectedToAccountId = defaultAccId('all', selectedAccountId);
        }
        $('txAccountTiles').innerHTML =
          accTiles(selectedAccountId, 'all', t ? t.accountId : '', 'data-acc-id');
        $('txToAccountTiles').innerHTML =
          accTiles(selectedToAccountId, 'all', t ? t.toAccountId : '', 'data-to-acc-id');
      } else {
        /* Expense/Income (and old transfer legs): own bank/cash only,
           plus the edited entry's original account if it is a person. */
        if (!inPicker(selectedAccountId, 'own', t ? t.accountId : '')) {
          selectedAccountId = (t && inPicker(t.accountId, 'own', t.accountId))
            ? t.accountId : defaultAccId('own', '');
        }
        $('txAccountTiles').innerHTML =
          accTiles(selectedAccountId, 'own', t ? t.accountId : '', 'data-acc-id');
      }
      bindAccTiles();
    }
    function bindAccTiles() {
      el.querySelectorAll('[data-acc-id]').forEach(function (tile) {
        tile.addEventListener('click', function () {
          selectedAccountId = tile.dataset.accId;
          el.querySelectorAll('[data-acc-id]').forEach(function (x) {
            var on = x.dataset.accId === selectedAccountId;
            x.classList.toggle('sel', on); x.setAttribute('aria-pressed', on);
          });
        });
      });
      el.querySelectorAll('[data-to-acc-id]').forEach(function (tile) {
        tile.addEventListener('click', function () {
          selectedToAccountId = tile.dataset.toAccId;
          el.querySelectorAll('[data-to-acc-id]').forEach(function (x) {
            var on = x.dataset.toAccId === selectedToAccountId;
            x.classList.toggle('sel', on); x.setAttribute('aria-pressed', on);
          });
        });
      });
    }
    function syncType() {
      el.querySelectorAll('[data-type]').forEach(function (b) { b.className = b.dataset.type === type ? 'sel-' + type : ''; });
      $('catWrap').classList.toggle('hidden', type === 'transfer');
      $('toWrap').classList.toggle('hidden', type !== 'transfer' || isLeg);
      $('accLabel').textContent = type === 'transfer' && !isLeg ? 'From Account' : 'Account';
      refillAccounts();
      if (type !== 'transfer') {
        $('txCategoryChips').innerHTML = catChips(type);
        $('txCategoryChips').querySelectorAll('[data-cat-id]').forEach(function (chip) {
          chip.addEventListener('click', function () {
            selectedCategoryId = chip.dataset.catId;
            $('txCategoryChips').querySelectorAll('[data-cat-id]').forEach(function (x) {
              var on = x.dataset.catId === selectedCategoryId;
              x.classList.toggle('sel', on);
              x.setAttribute('aria-pressed', on);
            });
          });
        });
      }
    }
    el.querySelectorAll('[data-type]').forEach(function (b) {
      b.addEventListener('click', function () { type = b.dataset.type; syncType(); });
    });
    syncType();
    /* Small calculator for plus/minus etc. while entering the amount. */
    var calcText = '';
    $('calcToggle').addEventListener('click', function () {
      var panel = $('calcPanel');
      panel.classList.toggle('hidden');
      if (!panel.classList.contains('hidden') && !calcText) {
        var cur = $('txAmount').value.trim();
        calcText = /^[0-9.]+$/.test(cur) ? cur : '';
        $('calcExpr').textContent = calcText || '0';
      }
    });
    el.querySelectorAll('[data-calc]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.dataset.calc;
        if (k === 'C') calcText = '';
        else if (k === '⌫') calcText = calcText.slice(0, -1);
        else if (k === '=') {
          var v = C.evalAmountExpression(calcText);
          if (v === null) { toast('Hisab theek likhein, maslan 5000+250'); return; }
          $('txAmount').value = v;
          calcText = String(v);
          $('calcPanel').classList.add('hidden');
        } else calcText += k;
        $('calcExpr').textContent = calcText || '0';
      });
    });
    var dateMode = t ? 'custom' : 'current';
    el.querySelectorAll('[data-date-mode]').forEach(function (b) {
      b.addEventListener('click', function () {
        dateMode = b.dataset.dateMode;
        el.querySelectorAll('[data-date-mode]').forEach(function (x) {
          x.classList.toggle('sel', x.dataset.dateMode === dateMode);
        });
        $('txDate').classList.toggle('hidden', dateMode === 'current');
        if (dateMode === 'current') $('txDate').value = todayISO();
      });
    });

    $('txForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var amount = C.evalAmountExpression($('txAmount').value);
      if (amount === null || amount <= 0) { toast('Amount theek likhein.'); return; }
      if (!selectedAccountId) { toast('Pehle apna bank ya cash account banayein, phir entry karein.'); return; }
      if (type === 'transfer' && !isLeg && !selectedToAccountId) { toast('To Account select karein.'); return; }
      if (type === 'transfer' && !isLeg && selectedAccountId === selectedToAccountId) { toast('From aur To account alag hone chahiye.'); return; }
      var chosenDate = dateMode === 'current' ? todayISO() : $('txDate').value;
      if (!chosenDate) { toast('Date select karein.'); return; }
      var data = {
        type: type, amount: amount, date: chosenDate,
        categoryId: type === 'transfer' ? (t ? t.categoryId || '' : '') : selectedCategoryId,
        accountId: selectedAccountId,
        toAccountId: type === 'transfer' && !isLeg ? selectedToAccountId : '',
        direction: type === 'transfer' && isLeg ? t.direction : '',
        description: $('txDesc').value.trim(), tags: $('txTags').value.trim(),
        events: t ? t.events || '' : '', place: $('txPlace').value.trim()
      };
      data.dedupeKey = C.dedupeKey({ date: data.date, type: data.type, direction: data.direction, amount: data.amount, description: data.description, categoryName: type === 'transfer' ? 'No Category' : catName(data.categoryId), accountName: accName(data.accountId), toAccountName: accName(data.toAccountId), tags: data.tags, events: data.events, place: data.place });
      if (t) { Object.assign(t, data); toast('Transaction update ho gayi.'); }
      else { data.id = C.uid(); data.seq = C.nextSeq(state); state.transactions.push(data); toast('Transaction save ho gayi.'); }
      save(); editingTxId = null; show('home');
    });
    var del = $('txDelete');
    if (del) del.addEventListener('click', function () {
      if (!confirm('Ye transaction delete kar dein?')) return;
      state.transactions = state.transactions.filter(function (x) { return x.id !== t.id; });
      save(); editingTxId = null; toast('Delete ho gayi.'); show('history');
    });
  }

  /* ---------- All Accounts ---------- */
  function renderAccounts() {
    var el = $('view-accounts');
    var balances = C.accountBalances(state);
    var total = C.totalBalance(state, balances);
    function accRow(a) {
      var b = balances[a.id] || 0;
      return '<div class="tx" data-edit-acc="' + a.id + '">' +
        '<span class="acc-ico">' + bankBadgeHTML(a) + '</span>' +
        '<div class="mid"><div class="desc">' + esc(a.name) +
        (a.includeInTotal === false ? ' <span class="pill warn">Total se bahar</span>' : '') + '</div>' +
        '<div class="meta">Opening: ' + pkr(a.opening || 0) + '</div></div>' +
        '<div class="right"><div class="amt ' + (b < 0 ? 'expense' : 'income') + '">' + pkr(b) + '</div>' +
        '<button type="button" class="btn small hide-btn" data-hide-acc="' + a.id + '">' +
        (C.isHiddenAccount(a) ? 'Show Karein' : 'Hide Karein') + '</button></div></div>';
    }
    var visible = state.accounts.filter(function (a) { return !C.isHiddenAccount(a); });
    var archived = state.accounts.filter(function (a) { return C.isHiddenAccount(a); });

    var html = '<div class="card"><div class="what-head"><span class="label">All Accounts</span>' +
      '<span class="muted">What You Have</span></div>' +
      '<div class="big-amount' + (total < 0 ? ' neg' : '') + '" style="text-align:right">' + pkr(total) + '</div>' +
      '<div class="muted">Band / chhupaye hue accounts is total mein shamil nahi hain.</div></div>';

    html += '<div class="card">' + visible.map(accRow).join('') +
      '<button class="btn primary big" id="addAccBtn">Add Account</button>' +
      '<p class="muted">Account par tap karke naam, opening balance aur doosray options badal sakte hain. Band ya delete kiye hue account ko Hide Karein se chhupa dein — woh Home, entry tiles aur total mein nahi aayega, history mehfooz rahegi.</p></div>';

    if (archived.length) {
      html += '<div class="card"><h2>Band / Chhupaye Hue Accounts (' + archived.length + ')</h2>' +
        '<p class="muted">Ye band ya chhupaye hue accounts hain. History aur balance mehfooz hai, aur ye Home, entry tiles aur kul total mein shamil nahi hain. Dobara istemal karna ho to Show Karein dabayein.</p>' +
        archived.map(accRow).join('') + '</div>';
    }
    el.innerHTML = html;
    $('addAccBtn').addEventListener('click', function () { accountModal(null); });
    el.querySelectorAll('[data-edit-acc]').forEach(function (x) {
      x.addEventListener('click', function () {
        accountModal(state.accounts.filter(function (a) { return a.id === x.dataset.editAcc; })[0]);
      });
    });
    el.querySelectorAll('[data-hide-acc]').forEach(function (x) {
      x.addEventListener('click', function (e) {
        e.stopPropagation();
        var acc = state.accounts.filter(function (a) { return a.id === x.dataset.hideAcc; })[0];
        if (!acc) return;
        if (C.isHiddenAccount(acc)) { acc.hidden = false; acc.archived = false; toast('Account dobara show ho gaya.'); }
        else { acc.hidden = true; toast('Account hide ho gaya. History mehfooz hai.'); }
        save(); render();
      });
    });
  }
  function openModal(html) { $('modalCard').innerHTML = html; $('modal').classList.remove('hidden'); }
  function closeModal() { $('modal').classList.add('hidden'); }
  $('modal').addEventListener('click', function (e) { if (e.target === $('modal')) closeModal(); });

  /* Add Account: first choose Add a Person or Add a Bank (searchable list
     of all Pakistani banks, wallets and e-banks). Editing keeps the form. */
  function accountModal(a) {
    if (a) { accountFormModal(a, null); return; }
    openModal('<h2>Add Account</h2>' +
      '<p class="muted">Pehle ye select karein ke account kis ka hai.</p>' +
      '<div class="choice-grid">' +
      '<button class="choice-card" id="addPersonBtn"><span class="glyph">👤</span>Add a Person<small>Kisi shakhs ke saath hisab — naam likh kar account banayein</small></button>' +
      '<button class="choice-card" id="addBankBtn"><span class="glyph">🏦</span>Add a Bank<small>Tamam Pakistani banks, JazzCash, EasyPaisa aur wallets ki list</small></button>' +
      '</div>' +
      '<button class="btn big" id="mCancel">Cancel</button>');
    $('mCancel').addEventListener('click', closeModal);
    $('addPersonBtn').addEventListener('click', function () { accountFormModal(null, { kind: 'person' }); });
    $('addBankBtn').addEventListener('click', bankPickerModal);
  }
  function bankPickerModal() {
    function listHTML(q) {
      q = (q || '').toLowerCase();
      var items = C.BANKS.filter(function (b) {
        return !q || b.name.toLowerCase().indexOf(q) !== -1 ||
          b.short.toLowerCase().indexOf(q) !== -1 ||
          b.aliases.join(' ').indexOf(q) !== -1;
      });
      if (!items.length) return '<p class="muted" style="padding:14px">Koi bank nahi mila. Naam dobara likh kar dekhein.</p>';
      return items.map(function (b) {
        return '<button type="button" class="acc-tile bank-tile" data-bank="' + b.id + '">' +
          bankLogoHTML(b) +
          '<span class="an">' + esc(b.name) + '</span></button>';
      }).join('');
    }
    openModal('<h2>Add a Bank</h2>' +
      '<p class="muted">Apna bank ya wallet select karein. Account par usi ka original logo lagega.</p>' +
      '<input id="bankSearch" placeholder="Bank search karein — maslan JazzCash, Meezan, HBL">' +
      '<div class="acc-tiles bank-tiles" id="bankList">' + listHTML('') + '</div>' +
      '<button class="btn big" id="mBack">Back</button>');
    function bind() {
      $('bankList').querySelectorAll('[data-bank]').forEach(function (b) {
        b.addEventListener('click', function () {
          var bank = C.bankById(b.dataset.bank);
          accountFormModal(null, { kind: 'bank', bank: bank });
        });
      });
    }
    bind();
    $('bankSearch').addEventListener('input', function (e) {
      $('bankList').innerHTML = listHTML(e.target.value.trim());
      bind();
    });
    $('mBack').addEventListener('click', function () { accountModal(null); });
  }
  function accountFormModal(a, choice) {
    var bank = a ? C.accountBank(a) : (choice && choice.bank ? choice.bank : null);
    var isPerson = a ? C.accountKind(a) === 'person' : !!(choice && choice.kind === 'person');
    var title = a ? 'Edit Account' : (bank ? 'Add a Bank' : 'Add a Person');
    openModal('<h2>' + title + '</h2>' +
      (bank ? '<p>' + bankBadgeHTML({ bankId: bank.id, name: bank.name }, true) +
        ' <b>' + esc(bank.name) + '</b></p>' : '') +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:12px 0 6px">' +
        (bank ? 'Account Name (Branch Ya Number Bhi Likh Sakte Hain)' : 'Person Name') + '</label>' +
      '<input id="mAccName" placeholder="' + (bank ? 'Maslan: ' + esc(bank.name) + ' — Main Branch' : 'Maslan: Ahmed Bhai') +
        '" value="' + esc(a ? a.name : (bank ? bank.name : '')) + '">' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:12px 0 6px">Account Type</label>' +
      '<select id="mAccKind">' +
      '<option value="own"' + (!isPerson ? ' selected' : '') + '>Own Account (Mera Bank / Cash)</option>' +
      '<option value="person"' + (isPerson ? ' selected' : '') + '>Person (Kisi Shakhs Ke Saath Hisab)</option>' +
      '</select>' +
      '<p class="muted">Own Account expense/income mein aayega. Person sirf Transfer mein aayega.</p>' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:12px 0 6px">Opening Balance (Rs.)</label>' +
      '<input id="mAccOpening" type="number" inputmode="decimal" step="any" value="' + (a ? a.opening || 0 : 0) + '">' +
      '<label class="check-row"><input type="checkbox" id="mAccInclude"' + (!a || a.includeInTotal !== false ? ' checked' : '') + '> Include in What You Have (kul total mein shamil karein)</label>' +
      '<label class="check-row"><input type="checkbox" id="mAccArchived"' + (a && C.isHiddenAccount(a) ? ' checked' : '') + '> Hide Account — Band / Delete Kiya Hua (Home, entry tiles aur total mein na aaye, history rahegi)</label>' +
      '<button class="btn primary big" id="mAccSave">Save Account</button>' +
      (a && state.accounts.length > 1 ? '<button class="btn danger big" id="mAccDelete">Delete Account</button>' : '') +
      '<button class="btn big" id="mCancel">Cancel</button>');
    $('mCancel').addEventListener('click', closeModal);
    $('mAccSave').addEventListener('click', function () {
      var name = $('mAccName').value.trim();
      if (!name) { toast('Account ka naam likhein.'); return; }
      var opening = parseFloat($('mAccOpening').value) || 0;
      var include = $('mAccInclude').checked;
      var archived = $('mAccArchived').checked;
      var hidden = archived;
      var wantPerson = $('mAccKind').value === 'person';
      if (a) {
        a.name = name; a.opening = opening; a.includeInTotal = include; a.hidden = hidden; if (!hidden) a.archived = false;
        if (wantPerson) {
          a.kind = 'person'; a.bankId = '';
        } else {
          var m = bank || (a.bankId ? C.bankById(a.bankId) : null) || C.matchBank(name);
          if (m) { a.bankId = m.id; a.kind = 'bank'; }
          else { a.bankId = ''; a.kind = 'cash'; }
        }
      } else if (wantPerson) {
        state.accounts.push({
          id: C.uid(), name: name, opening: opening, includeInTotal: include, archived: false, hidden: hidden,
          bankId: '', kind: 'person'
        });
      } else {
        var m2 = bank || C.matchBank(name);
        state.accounts.push({
          id: C.uid(), name: name, opening: opening, includeInTotal: include, archived: false, hidden: hidden,
          bankId: m2 ? m2.id : '', kind: m2 ? 'bank' : 'cash'
        });
      }
      save(); closeModal(); render(); toast('Account save ho gaya.');
    });
    var d = $('mAccDelete');
    if (d) d.addEventListener('click', function () {
      var chk = C.canDeleteAccount(state, a.id);
      if (!chk.ok) {
        if (confirm('Is account mein ' + chk.txCount + ' transactions hain, is liye delete karne se history kharab ho jayegi.\n\nIs ki jagah account ko Hide kar dein? Woh Home, entry tiles aur total mein nahi aayega, history mehfooz rahegi.')) {
          a.hidden = true; save(); closeModal(); render(); toast('Account hide ho gaya. History mehfooz hai.');
        }
        return;
      }
      if (!confirm('Ye account hamesha ke liye delete kar dein? Is mein koi transaction nahi hai.')) return;
      state.accounts = state.accounts.filter(function (x) { return x.id !== a.id; });
      save(); closeModal(); render(); toast('Account delete ho gaya.');
    });
  }

  /* ---------- More: categories, budgets, import, backup, PIN ---------- */
  function renderMore() {
    var el = $('view-more');
    var expCats = state.categories.filter(function (c) { return c.kind === 'expense'; });
    var incCats = state.categories.filter(function (c) { return c.kind === 'income'; });
    function catList(list) {
      return list.map(function (c) {
        return '<button class="menu-item" data-cat="' + c.id + '"><span>' + esc(c.name) + '</span><span class="muted">Edit</span></button>';
      }).join('');
    }
    var mk = thisMonth();
    var spentMapMore = C.spentByCategory(state, mk);
    var budgetRows = state.budgets.map(function (b) {
      var spent = spentMapMore[b.categoryId] || 0;
      return '<button class="menu-item" data-budget="' + b.id + '"><span>' + esc(catName(b.categoryId)) +
        '<small>Spent ' + money(spent) + ' of ' + money(b.amount) + ' this month</small></span><span class="muted">Edit</span></button>';
    }).join('');

    el.innerHTML =
      '<div class="card" id="importCard"><h2>Import Hysab Kytab Data</h2>' +
      '<p class="muted">Purani application ki <b>Export All</b> Excel file (.xls / .xlsx / .csv) yahan select karein. Pehle preview dikhega — accounts, balances aur transactions ki tadaad. Confirm karne par hi data add hoga, aur dobara import karne se duplicate nahi banega.</p>' +
      '<input type="file" id="importFile" accept=".xls,.xlsx,.csv">' +
      '<div id="importStatus" class="muted" style="margin-top:10px"></div></div>' +

      '<div class="card" id="backupCard"><h2>Backup — Data Kabhi Na Phanse</h2>' +
      '<p class="muted">Apka data sirf isi phone mein hai, kisi server par nahi. Backup file nikaal kar Google Drive ya apne email mein rakh lein. Phone badle ya app band bhi ho jaye, ye file apka hisab wapas le aayegi.</p>' +
      '<p class="muted"><b>App Version:</b> Version ' + C.APP_VERSION + '</p>' +
      '<p class="muted"><b>Last Backup:</b> ' + (state.settings.lastBackupAt
        ? fmtDate(state.settings.lastBackupAt.slice(0, 10)) : 'Abhi tak koi backup nahi liya') + '</p>' +
      '<button class="btn primary big" id="exportJsonBtn">Backup Now</button>' +
      '<button class="btn big" id="shareBackupBtn">Share Backup (Google Drive Mein Save Karein)</button>' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:16px 0 6px">Auto Backup Reminder</label>' +
      '<select id="backupReminderSel">' +
      '<option value="daily"' + (state.settings.backupReminder === 'daily' ? ' selected' : '') + '>Daily — Har Roz Yaad Dilayein</option>' +
      '<option value="weekly"' + (state.settings.backupReminder === 'weekly' ? ' selected' : '') + '>Weekly — Har Haftay Yaad Dilayein</option>' +
      '<option value="off"' + (state.settings.backupReminder === 'off' ? ' selected' : '') + '>Off — Yaad Na Dilayein</option></select>' +
      '<p class="muted">Reminder on ho to waqt aane par Home screen par backup ka banner aa jayega, ek tap mein backup ho jayega. Kisi bhi waqt yahan se Backup Now bhi kar sakte hain.</p>' +
      '<div style="background:#fdf4e0;border:1px solid #ecd9a8;border-radius:12px;padding:12px 14px;margin:12px 0">' +
      '<b>Google Drive Backup — Setup Baaki Hai</b>' +
      '<div class="muted">Google account se khud-ba-khud Drive par backup ke liye ek dafa Google ki taraf se setup karna hoga, woh abhi baaki hai — is liye woh option abhi kaam nahi karta. Tab tak <b>Share Backup</b> se file seedha Google Drive app mein save kar lein, yehi sab se mehfooz tareeqa hai.</div></div>' +
      '<button class="btn big" id="exportCsvBtn">Download Transactions (CSV / Excel)</button>' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:16px 0 6px">Restore From Backup File</label>' +
      '<input type="file" id="restoreFile" accept=".json">' +
      '<p class="muted">Restore karne se maujooda data backup walay data se badal jayega. Pehle confirm poochha jayega.</p></div>' +

      '<div class="card" id="budgetsCard"><h2>Monthly Budgets</h2>' + (budgetRows || '<p class="muted">Abhi koi budget nahi banaya.</p>') +
      '<button class="btn primary big" id="addBudgetBtn">Add Budget</button></div>' +

      '<div class="card" id="duplicateCategoriesCard"><h2>Duplicate Categories</h2>' +
      '<p class="muted">Purani application se aayi categories aur application ki apni categories aksar dohari ho jati hain, maslan Groceries aur Grocery. Ye button un ko pehchan kar pehle preview dikhayega — aap ke Confirm karne par hi merge hongi, transactions aur budgets mehfooz rahenge. "No Category" ko haath nahi lagaya jayega.</p>' +
      '<button class="btn primary big" id="dupCatBtn">Duplicate Categories Merge Karein' +
      (C.findDuplicateCategoryMerges(state).length
        ? ' (' + C.findDuplicateCategoryMerges(state).length + ' mili hain)' : '') + '</button></div>' +

      '<div class="card" id="categoriesCard"><h2>Expense Categories</h2>' + catList(expCats) +
      '<button class="btn big" id="addExpCatBtn">Add Expense Category</button></div>' +
      '<div class="card"><h2>Income Categories</h2>' + catList(incCats) +
      '<button class="btn big" id="addIncCatBtn">Add Income Category</button></div>' +

      '<div class="card" id="pinCard"><h2>PIN Lock</h2><p class="muted">' +
      (state.settings.pinHash ? 'PIN laga hua hai. App khulne par PIN mangega.' : 'Chahein to 4–8 hindsay ka PIN laga lein. App khulne par PIN mangega.') + '</p>' +
      '<button class="btn big" id="pinBtn">' + (state.settings.pinHash ? 'Change Or Remove PIN' : 'Set PIN') + '</button></div>' +

      '<div class="card" id="sampleCard"><h2>Sample And Reset</h2>' +
      '<button class="btn big" id="sampleBtn">Load Sample Data (Dekhne Ke Liye)</button>' +
      (state.sampleData ? '<button class="btn danger big" id="clearSampleBtn">Clear Sample Data</button>' : '') +
      '<button class="btn danger big" id="resetBtn">Delete All My Data</button>' +
      '<p class="muted">Delete se pehle backup lazmi nikaal lein — delete ke baad data wapas nahi aayega.</p></div>' +

      '<p class="muted" style="text-align:center">' + esc(C.APP_NAME) + ' · Data sirf isi phone mein rehta hai · Koi account ya login nahi</p>';

    $('importFile').addEventListener('change', handleImportFile);
    $('exportJsonBtn').addEventListener('click', function () { exportJSON(); renderMore(); });
    $('shareBackupBtn').addEventListener('click', shareBackup);
    $('backupReminderSel').addEventListener('change', function (e) {
      state.settings.backupReminder = e.target.value; save();
      toast(e.target.value === 'off' ? 'Backup reminder band ho gaya.' : 'Backup reminder lag gaya.');
    });
    $('exportCsvBtn').addEventListener('click', exportCSV);
    $('restoreFile').addEventListener('change', handleRestore);
    $('addBudgetBtn').addEventListener('click', function () { budgetModal(null); });
    $('dupCatBtn').addEventListener('click', duplicateCategoriesModal);
    $('addExpCatBtn').addEventListener('click', function () { categoryModal(null, 'expense'); });
    $('addIncCatBtn').addEventListener('click', function () { categoryModal(null, 'income'); });
    $('pinBtn').addEventListener('click', pinModal);
    $('sampleBtn').addEventListener('click', loadSample);
    var cs = $('clearSampleBtn'); if (cs) cs.addEventListener('click', clearSample);
    $('resetBtn').addEventListener('click', function () {
      if (!confirm('SARA data delete kar dein? Pehle backup nikaal liya hai?')) return;
      if (!confirm('Pakka? Ye wapas nahi aayega.')) return;
      state = C.emptyState(); save(); toast('Sara data delete ho gaya.'); show('home');
    });
    el.querySelectorAll('[data-cat]').forEach(function (b) {
      b.addEventListener('click', function () {
        var c = state.categories.filter(function (x) { return x.id === b.dataset.cat; })[0];
        categoryModal(c, c.kind);
      });
    });
    el.querySelectorAll('[data-budget]').forEach(function (b) {
      b.addEventListener('click', function () {
        budgetModal(state.budgets.filter(function (x) { return x.id === b.dataset.budget; })[0]);
      });
    });
  }

  /* Duplicate clean-up: preview first, merge only on his Confirm. */
  function duplicateCategoriesModal() {
    var merges = C.findDuplicateCategoryMerges(state);
    if (!merges.length) {
      openModal('<h2>Duplicate Categories Merge Karein</h2>' +
        '<p class="muted">Koi duplicate category nahi mili. Categories pehle hi saaf hain.</p>' +
        '<button class="btn big" id="mCancel">Band Karein</button>');
      $('mCancel').addEventListener('click', closeModal);
      return;
    }
    var rows = merges.map(function (m) {
      return '<div class="detail-row"><div class="nm"><b>' + esc(m.fromName) + '</b> (' +
        m.fromTxCount + ' transactions) → <b>' + esc(m.intoName) + '</b> (' + m.intoTxCount +
        ' transactions)<div class="muted">' + (m.kind === 'income' ? 'Income' : 'Expense') +
        ' category</div></div></div>';
    }).join('');
    openModal('<h2>Duplicate Categories Merge Karein</h2>' +
      '<p class="muted">Ye ' + merges.length + ' categories dohari lagti hain. Confirm karne par left wali category ki tamam transactions aur budget right wali category mein chale jayenge, aur left wali category khatam ho jayegi. "No Category" ko haath nahi lagaya jayega.</p>' +
      rows +
      '<button class="btn primary big" id="dupCatConfirm">Confirm — Merge Kar Dein</button>' +
      '<button class="btn big" id="mCancel">Cancel</button>');
    $('mCancel').addEventListener('click', closeModal);
    $('dupCatConfirm').addEventListener('click', function () {
      var r = C.mergeCategories(state, merges);
      save(); closeModal(); render();
      toast(r.merged + ' duplicate categories merge ho gayin.');
    });
  }

  /* Manual merge: this category → a target he picks himself. */
  function mergeCategoryModal(c) {
    var counts = C.categoryTxCounts(state);
    var targets = state.categories.filter(function (x) {
      return x.kind === c.kind && x.id !== c.id && !C.isNoCategory(x.name);
    });
    if (!targets.length) { toast('Merge karne ke liye doosri category nahi hai.'); return; }
    var opts = targets.map(function (x) {
      return '<option value="' + x.id + '">' + esc(x.name) + ' (' + (counts[x.id] || 0) + ' transactions)</option>';
    }).join('');
    openModal('<h2>Doosri Category Mein Merge Karein</h2>' +
      '<p class="muted"><b>' + esc(c.name) + '</b> (' + (counts[c.id] || 0) +
      ' transactions) ki tamam transactions aur budget neeche select ki hui category mein chale jayenge, aur <b>' +
      esc(c.name) + '</b> khatam ho jayegi.</p>' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:12px 0 6px">Kis Category Mein Merge Karein</label>' +
      '<select id="mMergeTarget">' + opts + '</select>' +
      '<button class="btn primary big" id="mMergeConfirm">Confirm — Merge Kar Dein</button>' +
      '<button class="btn big" id="mCancel">Cancel</button>');
    $('mCancel').addEventListener('click', closeModal);
    $('mMergeConfirm').addEventListener('click', function () {
      var r = C.mergeCategory(state, c.id, $('mMergeTarget').value);
      if (!r.ok) { toast('Merge nahi ho saka.'); return; }
      save(); closeModal(); render();
      toast('Category merge ho gayi. ' + r.movedTransactions + ' transactions doosri category mein chali gayin.');
    });
  }

  function categoryModal(c, kind) {
    openModal('<h2>' + (c ? 'Edit Category' : 'Add ' + (kind === 'income' ? 'Income' : 'Expense') + ' Category') + '</h2>' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:12px 0 6px">Category Name</label>' +
      '<input id="mCatName" value="' + esc(c ? c.name : '') + '" placeholder="Maslan: Petrol">' +
      '<button class="btn primary big" id="mCatSave">Save Category</button>' +
      (c && !C.isNoCategory(c.name)
        ? '<button class="btn big" id="mCatMerge">Doosri Category Mein Merge Karein</button>' : '') +
      (c ? '<button class="btn danger big" id="mCatDelete">Delete Category</button>' : '') +
      '<button class="btn big" id="mCancel">Cancel</button>');
    $('mCancel').addEventListener('click', closeModal);
    $('mCatSave').addEventListener('click', function () {
      var name = $('mCatName').value.trim();
      if (!name) { toast('Naam likhein.'); return; }
      if (c) c.name = name; else state.categories.push({ id: C.uid(), name: name, kind: kind });
      save(); closeModal(); render(); toast('Category save ho gayi.');
    });
    var mg = $('mCatMerge');
    if (mg) mg.addEventListener('click', function () { mergeCategoryModal(c); });
    var d = $('mCatDelete');
    if (d) d.addEventListener('click', function () {
      if (!confirm('Ye category delete kar dein? Is ki purani transactions "Other" mein dikhengi.')) return;
      state.categories = state.categories.filter(function (x) { return x.id !== c.id; });
      state.budgets = state.budgets.filter(function (b) { return b.categoryId !== c.id; });
      save(); closeModal(); render();
    });
  }

  function budgetModal(b) {
    var opts = state.categories.filter(function (c) { return c.kind === 'expense'; }).map(function (c) {
      return '<option value="' + c.id + '"' + (b && b.categoryId === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>';
    }).join('');
    openModal('<h2>' + (b ? 'Edit Budget' : 'Add Monthly Budget') + '</h2>' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:12px 0 6px">Category</label><select id="mBudCat">' + opts + '</select>' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:12px 0 6px">Monthly Budget (Rs.)</label>' +
      '<input id="mBudAmt" type="number" inputmode="decimal" min="0" step="any" value="' + (b ? b.amount : '') + '" placeholder="Maslan: 25000">' +
      '<button class="btn primary big" id="mBudSave">Save Budget</button>' +
      (b ? '<button class="btn danger big" id="mBudDelete">Delete Budget</button>' : '') +
      '<button class="btn big" id="mCancel">Cancel</button>');
    $('mCancel').addEventListener('click', closeModal);
    $('mBudSave').addEventListener('click', function () {
      var amt = parseFloat($('mBudAmt').value);
      if (!amt || amt <= 0) { toast('Budget amount theek likhein.'); return; }
      var catId = $('mBudCat').value;
      var existing = state.budgets.filter(function (x) { return x.categoryId === catId && (!b || x.id !== b.id); })[0];
      if (existing) existing.amount = amt;
      else if (b) { b.categoryId = catId; b.amount = amt; }
      else state.budgets.push({ id: C.uid(), categoryId: catId, amount: amt });
      save(); closeModal(); render(); toast('Budget save ho gaya.');
    });
    var d = $('mBudDelete');
    if (d) d.addEventListener('click', function () {
      state.budgets = state.budgets.filter(function (x) { return x.id !== b.id; });
      save(); closeModal(); render();
    });
  }

  /* ---------- Import ---------- */
  var sheetJsPromise = null;
  function loadSheetJS() {
    if (window.XLSX) return Promise.resolve();
    if (sheetJsPromise) return sheetJsPromise;
    var urls = [
      'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
      'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'
    ];
    sheetJsPromise = new Promise(function (resolve, reject) {
      var i = 0;
      function tryNext() {
        if (i >= urls.length) { reject(new Error('offline')); return; }
        var s = document.createElement('script');
        s.src = urls[i++];
        s.onload = function () { window.XLSX ? resolve() : tryNext(); };
        s.onerror = tryNext;
        document.head.appendChild(s);
      }
      tryNext();
    });
    return sheetJsPromise;
  }

  function handleImportFile(e) {
    var file = e.target.files[0];
    if (!file) return;
    var status = $('importStatus');
    status.textContent = 'File parhi ja rahi hai…';
    loadSheetJS().then(function () {
      return file.arrayBuffer();
    }).then(function (buf) {
      var wb = window.XLSX.read(buf, { type: 'array', cellDates: true });
      var sheets = {};
      wb.SheetNames.forEach(function (n) {
        sheets[n] = window.XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' });
      });
      var parsed = C.parseHysabWorkbook(sheets);
      if (!parsed.transactions.length) {
        status.innerHTML = '<span style="color:var(--red)">Is file mein transactions nahi milein. Kya ye Hysab Kytab ki Export All file hai?</span>';
        return;
      }
      pendingImport = parsed;
      status.textContent = '';
      importPreviewModal(parsed);
    }).catch(function (err) {
      status.innerHTML = '<span style="color:var(--red)">' +
        (err && err.message === 'offline'
          ? 'Import ke liye pehli dafa internet chahiye. Internet on karke dobara file select karein.'
          : 'File parhi nahi ja saki. Dobara Export All karke nayi file select karein.') + '</span>';
    });
    e.target.value = '';
  }

  function importPreviewModal(p) {
    var s = p.summary;
    var recon = s.reconciliation;
    var dupSkip = state.sampleData ? 0 : C.countDuplicates(state, p);
    var newCount = p.transactions.length - dupSkip;
    var rows = p.accounts.map(function (a) {
      var badge = a.reconciled === true ? ' <span class="pill">✓ Match</span>'
        : a.reconciled === false ? ' <span class="pill bad">Farq hai — File: ' + money(a.closing) + '</span>'
        : (a.archived ? ' <span class="pill">Band / Purana</span>' : '');
      return '<tr><td>' + esc(a.name) + badge + '</td><td>' + money(a.computedClosing) + '</td></tr>';
    }).join('');
    var reconLine = recon.checked
      ? (recon.failed.length === 0
        ? '<span class="pill">✓ PASS</span> ' + recon.passed + ' / ' + recon.checked + ' accounts ke balances file se bilkul match hain.'
        : '<span class="pill bad">FAIL</span> ' + recon.passed + ' / ' + recon.checked + ' match, ' + recon.failed.length + ' mein farq hai (neeche nishan laga hai). Confirm se pehle dekh lein.')
      : 'File mein closing balances nahi thay, is liye match check nahi ho saka.';
    openModal('<h2>Import Preview</h2>' +
      '<p class="muted">Ye data file se mila hai. <b>Abhi kuch add nahi hua</b> — Confirm karne par hi import hoga. Pehle balances purani application se mila lein.</p>' +
      '<table>' +
      '<tr><td>Expense Entries</td><td><b>' + s.counts.expense.toLocaleString('en-PK') + '</b></td></tr>' +
      '<tr><td>Income Entries</td><td><b>' + s.counts.income.toLocaleString('en-PK') + '</b></td></tr>' +
      '<tr><td>Transfers</td><td><b>' + s.counts.transfer.toLocaleString('en-PK') + '</b></td></tr>' +
      '<tr><td>Kul Transactions</td><td><b>' + p.transactions.length.toLocaleString('en-PK') + '</b></td></tr>' +
      '<tr><td>Date Range</td><td><b>' + fmtDate(s.dateFrom) + ' — ' + fmtDate(s.dateTo) + '</b></td></tr>' +
      '<tr><td>Accounts</td><td><b>' + s.accountCount + '</b>' +
        (s.autoCreatedAccounts ? ' <span class="muted">(' + s.autoCreatedAccounts + ' purane/band accounts history ke saath)</span>' : '') + '</td></tr>' +
      '<tr><td>Categories</td><td><b>' + s.categoryCount + '</b></td></tr>' +
      (p.skipped ? '<tr><td>Skipped Rows</td><td><b>' + p.skipped + '</b></td></tr>' : '') +
      '<tr><td>Nayi Transactions Add Hongi</td><td><b>' + newCount.toLocaleString('en-PK') + '</b></td></tr>' +
      '<tr><td>Duplicate Chhor Di Jayengi</td><td><b>' + dupSkip.toLocaleString('en-PK') + '</b></td></tr>' +
      '</table>' +
      '<p>' + reconLine + '</p>' +
      (p.warnings.length ? '<p class="muted">' + p.warnings.map(esc).join('<br>') + '</p>' : '') +
      '<details><summary>Account Balances Import Ke Baad (' + p.accounts.length + ')</summary><table>' + rows + '</table></details>' +
      '<p class="muted">Ek jaisi duplicate entries bhi mehfooz rahengi. Dobara wohi file import karne se kuch naya add nahi hoga.</p>' +
      '<button class="btn primary big" id="confirmImportBtn">Confirm Import</button>' +
      '<button class="btn big" id="mCancel">Cancel</button>');
    $('mCancel').addEventListener('click', function () { pendingImport = null; closeModal(); });
    $('confirmImportBtn').addEventListener('click', function () {
      if (state.sampleData) { /* importing real data replaces sample */
        state.transactions = []; state.budgets = []; state.sampleData = false;
        state.savingsGoals = (state.savingsGoals || []).filter(function (g) { return g.name.indexOf('Sample ') !== 0; });
        state.accounts = state.accounts.filter(function (a) { return a.name === 'Cash' && !a.sample; });
        state.accounts.forEach(function (a) { a.opening = 0; });
      }
      var added = C.applyImport(state, p);
      pendingImport = null; closeModal();
      toast('Import save ho raha hai…');
      save().then(function () {
        toast('Import ho gaya: ' + added.transactions.toLocaleString('en-PK') + ' transactions' +
          (added.duplicates ? ', ' + added.duplicates.toLocaleString('en-PK') + ' duplicate chhor diye' : '') +
          '. Ab Backup file nikaal lein.');
        show('home');
      });
    });
  }

  /* ---------- Backup / Restore ---------- */
  function download(name, content, type) {
    var blob = new Blob([content], { type: type });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 800);
  }
  function backupPayload() {
    return { app: C.APP_NAME, exportedAt: new Date().toISOString(), state: state };
  }
  function markBackupDone() {
    state.settings.lastBackupAt = new Date().toISOString();
    save();
  }
  function exportJSON() {
    download('mera-hisab-backup-' + todayISO() + '.json', JSON.stringify(backupPayload(), null, 2), 'application/json');
    markBackupDone();
    toast('Backup file download ho gayi. Ise Drive ya email mein rakh lein.');
  }
  /* Share the backup file (Google Drive app, email, WhatsApp…) when the
     phone supports it; otherwise fall back to a plain download. */
  function shareBackup() {
    var name = 'mera-hisab-backup-' + todayISO() + '.json';
    var text = JSON.stringify(backupPayload(), null, 2);
    try {
      var file = new File([text], name, { type: 'application/json' });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: C.APP_NAME + ' Backup' }).then(function () {
          markBackupDone();
          toast('Backup share ho gaya.');
          if (view === 'more') renderMore();
          if (view === 'home') renderHome();
        }).catch(function () { /* user cancelled the share sheet */ });
        return;
      }
    } catch (e) { /* fall through to download */ }
    exportJSON();
    toast('Share is phone par nahi chala, backup file download kar di hai. Ise Drive mein rakh lein.');
    if (view === 'more') renderMore();
  }
  function csvCell(v) { return '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"'; }
  function exportCSV() {
    var lines = [['Date', 'Type', 'Direction', 'Amount', 'Description', 'Category', 'Account', 'To Account', 'Tags', 'Events', 'Place'].join(',')];
    sortedTx().slice().reverse().forEach(function (t) {
      lines.push([t.date, t.type, t.direction || '', t.amount, t.description, catName(t.categoryId), accName(t.accountId), t.toAccountId ? accName(t.toAccountId) : '', t.tags || '', t.events || '', t.place || ''].map(csvCell).join(','));
    });
    download('mera-hisab-transactions-' + todayISO() + '.csv', '﻿' + lines.join('\n'), 'text/csv;charset=utf-8');
    toast('Transactions file download ho gayi.');
  }
  function handleRestore(e) {
    var file = e.target.files[0];
    if (!file) return;
    file.text().then(function (text) {
      var data = JSON.parse(text);
      var s = data.state || data;
      if (!s || !Array.isArray(s.accounts) || !Array.isArray(s.transactions)) throw new Error('bad');
      if (!confirm('Restore karne se maujooda data (' + state.transactions.length + ' transactions) backup walay data (' + s.transactions.length + ' transactions) se badal jayega. Theek hai?')) return;
      state = C.normalizeState(s); save(); toast('Backup restore ho gaya.'); show('home');
    }).catch(function () { toast('Ye backup file theek nahi lagi.'); });
    e.target.value = '';
  }

  /* ---------- Sample data ---------- */
  function loadSample() {
    if (state.transactions.length && !state.sampleData) {
      if (!confirm('Sample data apke asal data ke saath mil jayega. Behtar hai pehle backup nikaal lein. Phir bhi load karein?')) return;
    }
    var cash = state.accounts[0];
    function sampleAcc(name, opening, bankId) {
      var a = { id: C.uid(), name: name, opening: opening, archived: false, includeInTotal: true, bankId: bankId || '', sample: true };
      state.accounts.push(a); return a;
    }
    var bank = sampleAcc('Meezan Bank — Main Branch Lahore', 150000, 'meezan');
    var jazz = sampleAcc('JazzCash', 8500, 'jazzcash');
    var easy = sampleAcc('EasyPaisa', 4200, 'easypaisa');
    var hbl = sampleAcc('HBL', 64000, 'hbl');
    var person = sampleAcc('Ahmed Bhai (Sample)', -12000, '');
    person.kind = 'person';
    /* Cash opening comfortably covers sample cash expenses (balance stays positive) */
    cash.opening = (cash.opening || 0) + 45000;
    function cat(name, kind) { return state.categories.filter(function (c) { return c.name === name && c.kind === kind; })[0].id; }
    var mk = thisMonth();
    var todayDay = +todayISO().slice(8, 10);
    function d(day) { return mk + '-' + String(Math.min(day, todayDay, 28)).padStart(2, '0'); }
    var rows = [
      ['income', 1, 200000, 'Sample Salary', cat('Salary', 'income'), bank.id],
      ['expense', 1, 60000, 'Sample Rent Paid', cat('Rent', 'expense'), bank.id],
      ['income', 4, 35000, 'Sample Clinic Income', cat('Clinic Income', 'income'), bank.id],
      ['income', 8, 15000, 'Sample Other Income', cat('Other Income', 'income'), cash.id],
      ['expense', 2, 18500, 'Sample Ghar Ka Rashan', cat('Groceries', 'expense'), cash.id],
      ['expense', 3, 6000, 'Sample Petrol', cat('Fuel', 'expense'), cash.id],
      ['expense', 5, 12500, 'Sample Bijli Ka Bill', cat('Utilities', 'expense'), bank.id],
      ['expense', 7, 4500, 'Sample Dawai', cat('Medical', 'expense'), cash.id],
      ['expense', 9, 9000, 'Sample Shopping', cat('Shopping', 'expense'), bank.id],
      ['expense', 11, 7500, 'Sample Khana', cat('Food & Dining', 'expense'), cash.id],
      ['expense', 12, 1500, 'Sample Mobile Load', cat('Mobile & Internet', 'expense'), jazz.id],
      ['expense', 13, 2200, 'Sample Internet Bill', cat('Mobile & Internet', 'expense'), easy.id]
    ];
    rows.forEach(function (r) {
      state.transactions.push({ id: C.uid(), seq: C.nextSeq(state), type: r[0], date: d(r[1]), amount: r[2], description: r[3], categoryId: r[4], accountId: r[5], toAccountId: '', direction: '', tags: 'sample', events: '', place: '', dedupeKey: 'sample-' + r[3] });
    });
    state.budgets.push({ id: C.uid(), categoryId: cat('Shopping', 'expense'), amount: 25000 });
    if (!state.savingsGoals) state.savingsGoals = [];
    state.savingsGoals.push({ id: C.uid(), name: 'Sample Umrah Goal', target: 300000, saved: 90000 });
    state.sampleData = true;
    selectedMonth = mk;
    save(); toast('Sample data load ho gaya.'); show('home');
  }
  function clearSample() {
    state.transactions = state.transactions.filter(function (t) { return (t.tags || '').indexOf('sample') === -1; });
    state.accounts = state.accounts.filter(function (a) { return !a.sample && a.name !== 'Sample Bank'; });
    if (state.accounts[0]) state.accounts[0].opening = Math.max(0, (state.accounts[0].opening || 0) - 45000);
    state.budgets = [];
    state.savingsGoals = (state.savingsGoals || []).filter(function (g) { return g.name.indexOf('Sample ') !== 0; });
    state.sampleData = false;
    save(); toast('Sample data clear ho gaya.'); show('home');
  }

  /* ---------- PIN ---------- */
  function hashPin(pin) {
    var h = 5381;
    for (var i = 0; i < pin.length; i++) h = ((h << 5) + h + pin.charCodeAt(i)) >>> 0;
    return 'h' + h.toString(36) + '-' + pin.length;
  }
  function pinModal() {
    openModal('<h2>' + (state.settings.pinHash ? 'Change Or Remove PIN' : 'Set PIN') + '</h2>' +
      '<p class="muted">4–8 hindsay ka PIN likhein. PIN bhool jayein to app ka data sirf backup file se wapas aayega, is liye backup lazmi rakhein.</p>' +
      '<label style="display:block;font-weight:700;color:var(--muted);margin:12px 0 6px">New PIN</label>' +
      '<input id="mPin" type="password" inputmode="numeric" maxlength="8" placeholder="PIN">' +
      '<button class="btn primary big" id="mPinSave">Save PIN</button>' +
      (state.settings.pinHash ? '<button class="btn danger big" id="mPinRemove">Remove PIN</button>' : '') +
      '<button class="btn big" id="mCancel">Cancel</button>');
    $('mCancel').addEventListener('click', closeModal);
    $('mPinSave').addEventListener('click', function () {
      var pin = $('mPin').value.trim();
      if (!/^\d{4,8}$/.test(pin)) { toast('PIN 4 se 8 hindsay ka hona chahiye.'); return; }
      state.settings.pinHash = hashPin(pin); save(); closeModal(); render(); toast('PIN lag gaya.');
    });
    var r = $('mPinRemove');
    if (r) r.addEventListener('click', function () {
      state.settings.pinHash = ''; save(); closeModal(); render(); toast('PIN hat gaya.');
    });
  }
  function initLock() {
    if (!state.settings.pinHash) return;
    $('lock').classList.remove('hidden');
    $('lockTitle').textContent = C.APP_NAME;
    function tryUnlock() {
      if (hashPin($('pinInput').value.trim()) === state.settings.pinHash) {
        $('lock').classList.add('hidden'); $('pinInput').value = '';
      } else { $('pinError').textContent = 'PIN ghalat hai. Dobara likhein.'; }
    }
    $('unlockBtn').addEventListener('click', tryUnlock);
    $('pinInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') tryUnlock(); });
  }

  /* ---------- Init ---------- */
  document.title = C.APP_NAME;
  $('appName').textContent = C.APP_NAME;
  $('drawerAppName').textContent = C.APP_NAME;
  if ($('appVersion')) $('appVersion').textContent = 'Version ' + C.APP_VERSION;
  selectedMonth = thisMonth();
  $('view-home').innerHTML = '<div class="card empty"><div class="glyph">🧾</div><p class="muted">Hisab load ho raha hai…</p></div>';
  loadState().then(function (loaded) {
    state = loaded;
    initLock();
    show('home');
  });
  /* ---------- Auto-update ----------
     WebView/HTTP cache can pin an old shell, so: versioned SW URL,
     updateViaCache 'none', update check on load + focus/visibility,
     and one guarded reload when a new SW takes control. */
  var swRegistration = null;
  var updateReloading = false;
  function reloadOnceForUpdate() {
    if (updateReloading) return;
    try {
      var key = 'mh-update-reloaded-v' + C.APP_VERSION;
      if (sessionStorage.getItem(key)) return; /* loop guard */
      sessionStorage.setItem(key, '1');
    } catch (e) {}
    updateReloading = true;
    try { window.location.reload(); } catch (e) {}
  }
  function checkForUpdate(manual) {
    if (manual && !navigator.onLine) {
      toast('Internet band hai — update ke liye internet on karke dobara try karein.');
      return;
    }
    if (manual) toast('Update check ho raha hai…');
    var steps = [];
    if (swRegistration) steps.push(swRegistration.update().catch(function () {}));
    if (manual && window.caches) {
      /* Drop cached shell so reload must fetch the newest files.
         Hisab data (IndexedDB) is untouched. */
      steps.push(caches.keys().then(function (keys) {
        return Promise.all(keys.map(function (k) { return caches.delete(k); }));
      }).catch(function () {}));
    }
    Promise.all(steps).then(function () {
      if (swRegistration && swRegistration.waiting) {
        swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
      if (manual) {
        try { sessionStorage.removeItem('mh-update-reloaded-v' + C.APP_VERSION); } catch (e) {}
        setTimeout(reloadOnceForUpdate, 600);
      }
    });
  }
  var updateBtn = $('updateCheckBtn');
  if (updateBtn) updateBtn.addEventListener('click', function () { checkForUpdate(true); });
  if ('serviceWorker' in navigator) {
    var hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (hadController) reloadOnceForUpdate(); /* new version took over */
    });
    navigator.serviceWorker.register('sw.js?v=' + C.APP_VERSION, { updateViaCache: 'none' })
      .then(function (reg) {
        swRegistration = reg;
        reg.update().catch(function () {});
        document.addEventListener('visibilitychange', function () {
          if (!document.hidden) reg.update().catch(function () {});
        });
        window.addEventListener('focus', function () { reg.update().catch(function () {}); });
      }).catch(function () {});
  }
})();
