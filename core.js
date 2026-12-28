/* Mera Hisab — core logic (pure functions, testable in Node and browser) */
(function (root) {
  'use strict';

  var APP_NAME = 'Mera Hisab'; /* <-- RENAME HERE: one constant changes the app name everywhere */
  var APP_VERSION = 11; /* bump together with sw.js cache + ?v= asset URLs in index.html */

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  }

  function parseAmount(v) {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return v;
    var s = String(v).replace(/rs\.?/gi, '').replace(/pkr/gi, '').replace(/,/g, '').trim();
    var neg = /^\(.*\)$/.test(s);
    s = s.replace(/[()]/g, '');
    var n = parseFloat(s);
    if (isNaN(n)) return 0;
    return neg ? -Math.abs(n) : n;
  }
  function isBlank(v) { return v === null || v === undefined || v === ''; }

  /* Tiny safe calculator parser for amount entry: digits, decimals,
     + - * / (also × ÷ −), parentheses, unary minus. NO eval.
     Returns a number rounded to 2 decimals, or null if invalid. */
  function evalAmountExpression(expr) {
    if (expr === null || expr === undefined) return null;
    var s = String(expr).replace(/,/g, '').replace(/×/g, '*').replace(/÷/g, '/')
      .replace(/[−–]/g, '-').replace(/\s+/g, '');
    if (!s) return null;
    var pos = 0;
    function peek() { return s.charAt(pos); }
    function parseExpr() {
      var v = parseTerm();
      if (v === null) return null;
      while (peek() === '+' || peek() === '-') {
        var op = s.charAt(pos++);
        var rhs = parseTerm();
        if (rhs === null) return null;
        v = op === '+' ? v + rhs : v - rhs;
      }
      return v;
    }
    function parseTerm() {
      var v = parseFactor();
      if (v === null) return null;
      while (peek() === '*' || peek() === '/') {
        var op = s.charAt(pos++);
        var rhs = parseFactor();
        if (rhs === null) return null;
        if (op === '/' && rhs === 0) return null;
        v = op === '*' ? v * rhs : v / rhs;
      }
      return v;
    }
    function parseFactor() {
      if (peek() === '-') { pos++; var n = parseFactor(); return n === null ? null : -n; }
      if (peek() === '+') { pos++; return parseFactor(); }
      if (peek() === '(') {
        pos++;
        var v = parseExpr();
        if (v === null || peek() !== ')') return null;
        pos++;
        return v;
      }
      var m = s.slice(pos).match(/^(?:\d+(?:\.\d*)?|\.\d+)/);
      if (!m) return null;
      pos += m[0].length;
      return parseFloat(m[0]);
    }
    var result = parseExpr();
    if (result === null || pos !== s.length || !isFinite(result)) return null;
    return Math.round(result * 100) / 100;
  }

  /* Dates: accepts d/m/y, d-m-y, d.m.y, y-m-d, Excel serial, Date, "23 Dec 2026" */
  function parseDate(v) {
    if (isBlank(v)) return null;
    if (v instanceof Date && !isNaN(v)) return toISO(v.getFullYear(), v.getMonth() + 1, v.getDate());
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      var d = new Date(Math.round((v - 25569) * 86400 * 1000));
      return toISO(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
    var s = String(v).trim();
    var m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (m) return toISO(+m[1], +m[2], +m[3]);
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
    if (m) {
      var y = +m[3]; if (y < 100) y += 2000;
      return toISO(y, +m[2], +m[1]); /* day/month/year, as Hysab Kytab exports */
    }
    var months = {jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
    m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s-](\d{2,4})/);
    if (m && months[m[2].slice(0,3).toLowerCase()]) {
      var y2 = +m[3]; if (y2 < 100) y2 += 2000;
      return toISO(y2, months[m[2].slice(0,3).toLowerCase()], +m[1]);
    }
    m = s.match(/^([A-Za-z]{3,9})[\s-](\d{1,2}),?\s+(\d{4})/);
    if (m && months[m[1].slice(0,3).toLowerCase()]) return toISO(+m[3], months[m[1].slice(0,3).toLowerCase()], +m[2]);
    return null;
  }
  function toISO(y, mo, d) {
    if (!y || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  function normHeader(h) {
    return String(h === null || h === undefined ? '' : h).toLowerCase().replace(/[^a-z]/g, '');
  }

  /* Alias lists are in PRIORITY order: earlier aliases win regardless of
     column order (real ACCOUNT sheet has Balance Amount BEFORE Closing
     Balance, and Closing must not be stolen by the movement column).
     Real Hysab Kytab Export All headers:
       ACTIVITIES: Voucher Type, Voucher Date, Voucher Amount, Description,
         Category Name, Account Name, Tags, Events, Place, Travel Currency
         Rate, Travel Currency Symbol, Travel Currency Amount,
         Travel Location, Travel Date
       ACCOUNT:  Title, Opening Balance, Balance Amount, Closing Balance
       CATEGORY: Title, Balance Amount, Category Type */
  var HEADER_MAP = {
    type: ['vouchertype', 'type', 'activitytype', 'transactiontype', 'kind', 'activity'],
    date: ['voucherdate', 'date', 'transactiondate', 'day'],
    amount: ['voucheramount', 'amount', 'value', 'rs', 'pkr', 'money'],
    description: ['description', 'narration', 'details', 'note', 'notes', 'particulars', 'remarks'],
    category: ['categoryname', 'category', 'head'],
    account: ['accountname', 'account', 'fromaccount', 'from', 'wallet', 'bank'],
    toAccount: ['toaccountname', 'toaccount', 'destinationaccount', 'transferto', 'to'],
    tags: ['tags', 'tag'],
    events: ['events', 'event'],
    place: ['place', 'location'],
    travelRate: ['travelcurrencyrate'],
    travelSymbol: ['travelcurrencysymbol'],
    travelAmount: ['travelcurrencyamount'],
    travelLocation: ['travellocation'],
    travelDate: ['traveldate'],
    name: ['title', 'name', 'accountname', 'account', 'categoryname', 'category'],
    opening: ['openingbalance', 'opening', 'initialbalance', 'startingbalance'],
    balanceAmount: ['balanceamount', 'balancemovement', 'movement'],
    closing: ['closingbalance', 'closing', 'currentbalance', 'availablebalance', 'balance'],
    kind: ['categorytype', 'type', 'kind']
  };

  function mapHeaders(row) {
    var normed = (row || []).map(normHeader);
    var map = {};
    Object.keys(HEADER_MAP).forEach(function (field) {
      var aliases = HEADER_MAP[field];
      for (var a = 0; a < aliases.length; a++) {
        var idx = normed.indexOf(aliases[a]);
        if (idx !== -1) { map[field] = idx; break; }
      }
    });
    return map;
  }

  function findHeaderRow(rows, mustHave) {
    for (var i = 0; i < Math.min(rows.length, 10); i++) {
      var map = mapHeaders(rows[i]);
      var ok = mustHave.every(function (f) { return map[f] !== undefined; });
      if (ok) return { index: i, map: map };
    }
    return null;
  }

  function normType(v, amount) {
    var s = String(v || '').toLowerCase();
    if (/transfer|move/.test(s)) return 'transfer';
    if (/income|credit|received|earning|deposit/.test(s)) return 'income';
    if (/expense|debit|spent|payment|withdraw/.test(s)) return 'expense';
    if (amount > 0) return 'income';
    return 'expense';
  }

  /* Occurrence-aware (multiset) dedupe: identical rows are legitimate and
     are all kept on first import; re-importing the same file adds 0 because
     applyImport counts how many copies of each key already exist. */
  function dedupeKey(t) {
    return [t.date, t.type, t.direction || '', Math.abs(t.amount).toFixed(2),
      String(t.description || '').trim().toLowerCase(),
      String(t.categoryName || '').trim().toLowerCase(),
      String(t.accountName || '').trim().toLowerCase(),
      String(t.toAccountName || '').trim().toLowerCase(),
      String(t.tags || '').trim().toLowerCase(),
      String(t.events || '').trim().toLowerCase(),
      String(t.place || '').trim().toLowerCase()].join('|');
  }

  function eq(a, b) { return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase(); }
  function keyOf(name) { return String(name || '').trim().toLowerCase(); }

  /* Signed effect of a parsed/stored transaction on an account NAME. */
  function signedForName(t, name) {
    if (t.type === 'income') return eq(t.accountName, name) ? t.amount : 0;
    if (t.type === 'expense') return eq(t.accountName, name) ? -t.amount : 0;
    if (t.type === 'transfer') {
      if (t.direction === 'in') return eq(t.accountName, name) ? t.amount : 0;
      if (t.direction === 'out') return eq(t.accountName, name) ? -t.amount : 0;
      var s = 0;
      if (eq(t.accountName, name)) s -= t.amount;
      if (eq(t.toAccountName, name)) s += t.amount;
      return s;
    }
    return 0;
  }

  /*
   * Parse a Hysab Kytab Export All workbook.
   * sheets: { sheetName: [ [cell,...], ... ] }
   * Transfer rows in the real export are DOUBLE-LEG: a negative leg on the
   * source account and a positive leg on the destination, same date+amount.
   * Legs are paired (FIFO within date+amount+description+tags+events+place)
   * into single transfer records; any unpaired leg keeps its direction
   * ('out'/'in') so balances still reconcile exactly.
   */
  function parseHysabWorkbook(sheets) {
    var names = Object.keys(sheets || {});
    function pick(patterns) {
      for (var i = 0; i < patterns.length; i++) {
        for (var j = 0; j < names.length; j++) {
          if (patterns[i].test(names[j])) return sheets[names[j]];
        }
      }
      return null;
    }
    var actRows = pick([/activit/i, /transaction/i, /entries/i]) || (names.length === 1 ? sheets[names[0]] : null);
    var accRows = pick([/^account/i, /accounts/i, /wallet/i]);
    var catRows = pick([/categor/i]);
    var warnings = [];
    var accounts = [], categories = [], transactions = [], skipped = 0;
    var rawCounts = { income: 0, expense: 0, transferLegs: 0 };

    if (accRows) {
      var ah = findHeaderRow(accRows, ['name']);
      if (ah) {
        for (var i = ah.index + 1; i < accRows.length; i++) {
          var r = accRows[i]; if (!r) continue;
          var nm = String(r[ah.map.name] || '').trim();
          if (!nm) continue;
          accounts.push({
            name: nm,
            opening: (ah.map.opening !== undefined && !isBlank(r[ah.map.opening])) ? parseAmount(r[ah.map.opening]) : null,
            balanceAmount: (ah.map.balanceAmount !== undefined && !isBlank(r[ah.map.balanceAmount])) ? parseAmount(r[ah.map.balanceAmount]) : null,
            closing: (ah.map.closing !== undefined && !isBlank(r[ah.map.closing])) ? parseAmount(r[ah.map.closing]) : null,
            fromSheet: true, archived: false, includeInTotal: true
          });
        }
      }
    }
    var hasAccountSheet = accounts.length > 0;

    if (catRows) {
      var ch = findHeaderRow(catRows, ['name']);
      if (ch) {
        for (var j = ch.index + 1; j < catRows.length; j++) {
          var cr = catRows[j]; if (!cr) continue;
          var cn = String(cr[ch.map.name] || '').trim();
          if (!cn) continue;
          var kindRaw = ch.map.kind !== undefined ? String(cr[ch.map.kind] || '').toLowerCase() : '';
          categories.push({
            name: cn,
            kind: /income|credit/.test(kindRaw) ? 'income' : 'expense',
            /* Expense Balance Amount in the file is a positive magnitude;
               it is recomputed from transactions below, never trusted. */
            fileBalanceAmount: (ch.map.balanceAmount !== undefined && !isBlank(cr[ch.map.balanceAmount])) ? parseAmount(cr[ch.map.balanceAmount]) : null
          });
        }
      }
    }
    if (!actRows) { warnings.push('ACTIVITIES sheet nahi mili.'); return finish(); }

    var th = findHeaderRow(actRows, ['date', 'amount']);
    if (!th) { warnings.push('Date aur Amount walay columns nahi mile.'); return finish(); }

    function cell(row, field) {
      return th.map[field] !== undefined ? String(row[th.map[field]] || '').trim() : '';
    }

    var pendingLegs = {}; /* pairing key -> queue of unmatched legs */
    var pairedTransfers = 0, unpairedLegs = 0;

    for (var k = th.index + 1; k < actRows.length; k++) {
      var row = actRows[k];
      if (!row || row.every(isBlank)) continue;
      var date = parseDate(row[th.map.date]);
      var rawAmount = parseAmount(row[th.map.amount]);
      if (!date || rawAmount === 0) { skipped++; continue; }
      var type = normType(th.map.type !== undefined ? row[th.map.type] : '', rawAmount);
      var accountName = cell(row, 'account');
      var toAccountName = cell(row, 'toAccount');
      var t = {
        type: type,
        date: date,
        amount: Math.abs(rawAmount),
        description: cell(row, 'description'),
        categoryName: cell(row, 'category'),
        accountName: accountName || 'Cash',
        toAccountName: '',
        direction: '',
        tags: cell(row, 'tags'),
        events: cell(row, 'events'),
        place: cell(row, 'place')
      };
      var travel = {};
      if (cell(row, 'travelRate')) travel.rate = parseAmount(row[th.map.travelRate]);
      if (cell(row, 'travelSymbol')) travel.symbol = cell(row, 'travelSymbol');
      if (cell(row, 'travelAmount')) travel.amount = parseAmount(row[th.map.travelAmount]);
      if (cell(row, 'travelLocation')) travel.location = cell(row, 'travelLocation');
      if (cell(row, 'travelDate')) travel.date = parseDate(row[th.map.travelDate]) || cell(row, 'travelDate');
      if (Object.keys(travel).length) t.travel = travel;

      if (type === 'transfer') {
        rawCounts.transferLegs++;
        if (toAccountName) {
          /* Single-row transfer with explicit destination (older/generic format) */
          t.toAccountName = toAccountName;
          t.dedupeKey = dedupeKey(t);
          transactions.push(t);
          continue;
        }
        var parts = t.accountName.split(/\s*(?:->|→|>)\s*/);
        if (parts.length === 2 && parts[0].trim() && parts[1].trim()) {
          t.accountName = parts[0].trim();
          t.toAccountName = parts[1].trim();
          t.dedupeKey = dedupeKey(t);
          transactions.push(t);
          continue;
        }
        /* Double-leg transfer: negative = out of this account,
           positive = into this account. Pair opposite legs. */
        t.direction = rawAmount < 0 ? 'out' : 'in';
        var pairKey = [t.date, t.amount.toFixed(2), t.description.toLowerCase(),
          t.tags.toLowerCase(), t.events.toLowerCase(), t.place.toLowerCase()].join('|');
        var queue = pendingLegs[pairKey] || (pendingLegs[pairKey] = []);
        var matchIdx = -1;
        for (var q = 0; q < queue.length; q++) {
          if (queue[q].direction !== t.direction) { matchIdx = q; break; }
        }
        if (matchIdx === -1) {
          queue.push(t);
        } else {
          var leg = queue.splice(matchIdx, 1)[0];
          var outLeg = leg.direction === 'out' ? leg : t;
          var inLeg = leg.direction === 'in' ? leg : t;
          var paired = {
            type: 'transfer', date: t.date, amount: t.amount,
            description: outLeg.description || inLeg.description,
            categoryName: outLeg.categoryName || inLeg.categoryName,
            accountName: outLeg.accountName, toAccountName: inLeg.accountName,
            direction: '', tags: outLeg.tags || inLeg.tags,
            events: outLeg.events || inLeg.events, place: outLeg.place || inLeg.place
          };
          if (outLeg.travel || inLeg.travel) paired.travel = outLeg.travel || inLeg.travel;
          paired.dedupeKey = dedupeKey(paired);
          transactions.push(paired);
          pairedTransfers++;
        }
        continue;
      }

      rawCounts[type]++;
      t.dedupeKey = dedupeKey(t);
      transactions.push(t);
    }

    /* Any legs left unmatched keep their direction — balances stay exact. */
    Object.keys(pendingLegs).forEach(function (pk) {
      pendingLegs[pk].forEach(function (leg) {
        leg.dedupeKey = dedupeKey(leg);
        transactions.push(leg);
        unpairedLegs++;
      });
    });
    if (unpairedLegs) warnings.push(unpairedLegs + ' transfer entries ka doosra hissa nahi mila; woh direction ke saath rakhi gayi hain taake balance theek rahe.');

    return finish();

    function finish() {
      /* Infer accounts/categories only seen inside transactions.
         Accounts missing from the ACCOUNT sheet are deleted/closed ones:
         auto-create with opening 0, archived (hidden by default),
         history intact. With no ACCOUNT sheet at all, inferred accounts
         are the real ones and stay visible. */
      var seenAcc = {}, seenCat = {};
      accounts.forEach(function (a) { seenAcc[keyOf(a.name)] = true; });
      categories.forEach(function (c) { seenCat[keyOf(c.name) + '|' + c.kind] = true; });
      var autoCreated = 0;
      transactions.forEach(function (t) {
        [t.accountName, t.toAccountName].forEach(function (n) {
          if (n && !seenAcc[keyOf(n)]) {
            seenAcc[keyOf(n)] = true;
            accounts.push({
              name: n, opening: 0, balanceAmount: null, closing: null,
              fromSheet: false, archived: hasAccountSheet,
              /* Verified against the old app: its What You Have total is the
                 sum of ACCOUNT-sheet closing balances only, so auto-created
                 archived accounts are EXCLUDED from the total by default.
                 The per-account toggle can include any of them again. */
              includeInTotal: !hasAccountSheet
            });
            autoCreated++;
          }
        });
        if (t.categoryName && t.type !== 'transfer') {
          var key = keyOf(t.categoryName) + '|' + t.type;
          if (!seenCat[key]) { seenCat[key] = true; categories.push({ name: t.categoryName, kind: t.type, fileBalanceAmount: null }); }
        }
      });

      /* Single-pass net per account name + per category (no O(A x T)). */
      var netByAcc = {}, catTotals = {};
      transactions.forEach(function (t) {
        if (t.type === 'transfer' && !t.direction) {
          netByAcc[keyOf(t.accountName)] = (netByAcc[keyOf(t.accountName)] || 0) - t.amount;
          if (t.toAccountName) netByAcc[keyOf(t.toAccountName)] = (netByAcc[keyOf(t.toAccountName)] || 0) + t.amount;
        } else {
          netByAcc[keyOf(t.accountName)] = (netByAcc[keyOf(t.accountName)] || 0) + signedForName(t, t.accountName);
        }
        if (t.type === 'income' || t.type === 'expense') {
          var ck = keyOf(t.categoryName) + '|' + t.type;
          catTotals[ck] = (catTotals[ck] || 0) + t.amount;
        }
      });

      var recon = { checked: 0, passed: 0, failed: [] };
      accounts.forEach(function (a) {
        var net = netByAcc[keyOf(a.name)] || 0;
        a.netFromTransactions = net;
        if (a.opening === null && a.closing !== null) a.opening = a.closing - net;
        if (a.opening === null) a.opening = 0;
        a.computedClosing = a.opening + net;
        if (a.fromSheet && (a.closing !== null || a.balanceAmount !== null)) {
          recon.checked++;
          var closingOk = a.closing === null || Math.abs(a.computedClosing - a.closing) < 0.5;
          var movementOk = a.balanceAmount === null || Math.abs(net - a.balanceAmount) < 0.5;
          a.reconciled = closingOk && movementOk;
          if (a.reconciled) recon.passed++;
          else recon.failed.push({ name: a.name, computedClosing: a.computedClosing, fileClosing: a.closing, net: net, fileBalanceAmount: a.balanceAmount });
        } else {
          a.reconciled = null;
        }
      });
      categories.forEach(function (c) {
        c.computedTotal = catTotals[keyOf(c.name) + '|' + c.kind] || 0;
      });

      var dates = transactions.map(function (t) { return t.date; }).sort();
      var counts = { income: 0, expense: 0, transfer: 0 };
      transactions.forEach(function (t) { counts[t.type]++; });

      return {
        accounts: accounts, categories: categories, transactions: transactions,
        skipped: skipped, warnings: warnings,
        summary: {
          counts: counts, rawCounts: rawCounts,
          pairedTransfers: pairedTransfers, unpairedLegs: unpairedLegs,
          totalRows: rawCounts.income + rawCounts.expense + rawCounts.transferLegs,
          dateFrom: dates[0] || '', dateTo: dates[dates.length - 1] || '',
          accountCount: accounts.length, autoCreatedAccounts: autoCreated,
          categoryCount: categories.length,
          reconciliation: recon
        }
      };
    }
  }

  /* ---- State maths (single pass; safe with 10k+ transactions) ---- */
  function accountBalances(state) {
    var bal = {};
    state.accounts.forEach(function (a) { bal[a.id] = a.opening || 0; });
    state.transactions.forEach(function (t) {
      if (t.type === 'income') { if (bal[t.accountId] !== undefined) bal[t.accountId] += t.amount; }
      else if (t.type === 'expense') { if (bal[t.accountId] !== undefined) bal[t.accountId] -= t.amount; }
      else if (t.type === 'transfer') {
        if (t.direction === 'in') { if (bal[t.accountId] !== undefined) bal[t.accountId] += t.amount; }
        else if (t.direction === 'out') { if (bal[t.accountId] !== undefined) bal[t.accountId] -= t.amount; }
        else {
          if (bal[t.accountId] !== undefined) bal[t.accountId] -= t.amount;
          if (t.toAccountId && bal[t.toAccountId] !== undefined) bal[t.toAccountId] += t.amount;
        }
      }
    });
    return bal;
  }
  function accountBalance(state, accountId) {
    var bal = accountBalances(state);
    return bal[accountId] || 0;
  }
  /* Hidden = band/archived (purana, import se) ya khud chhupaya hua.
     Hidden accounts Home, pickers aur What You Have total se bahar
     rehte hain; history aur balance mehfooz rehta hai. */
  function isHiddenAccount(account) {
    return !!(account && (account.archived || account.hidden));
  }
  function totalBalance(state, balances) {
    var bal = balances || accountBalances(state);
    return state.accounts.reduce(function (s, a) {
      return (a.includeInTotal === false || isHiddenAccount(a)) ? s : s + (bal[a.id] || 0);
    }, 0);
  }
  /* Delete sirf tab jab koi transaction na ho; warna hide karein taake
     history kharab na ho. */
  function canDeleteAccount(state, accountId) {
    var n = ((state && state.transactions) || []).filter(function (t) {
      return t.accountId === accountId || t.toAccountId === accountId;
    }).length;
    return { ok: n === 0, txCount: n };
  }
  function monthKey(iso) { return String(iso || '').slice(0, 7); }
  function monthTotals(state, mk) {
    var income = 0, expense = 0;
    state.transactions.forEach(function (t) {
      if (monthKey(t.date) !== mk) return;
      if (t.type === 'income') income += t.amount;
      if (t.type === 'expense') expense += t.amount;
    });
    return { income: income, expense: expense, net: income - expense };
  }
  function categoryByKind(state, mk, kind) {
    var by = {}, names = {};
    state.categories.forEach(function (c) { names[c.id] = c.name; });
    state.transactions.forEach(function (t) {
      if (t.type !== kind || monthKey(t.date) !== mk) return;
      by[t.categoryId || 'none'] = (by[t.categoryId || 'none'] || 0) + t.amount;
    });
    return Object.keys(by).map(function (id) {
      return { categoryId: id, name: names[id] || 'Other', amount: by[id] };
    }).sort(function (a, b) { return b.amount - a.amount; });
  }
  function expenseByCategory(state, mk) { return categoryByKind(state, mk, 'expense'); }
  function incomeByCategory(state, mk) { return categoryByKind(state, mk, 'income'); }

  /* Donut chart maths: items [{name, amount}] -> segments with share/pct
     and cumulative start/end fractions (0..1) for SVG stroke rendering.
     Percentages are rounded for display; shares stay exact so the ring
     always closes. Empty/zero input returns []. */
  function donutSegments(items) {
    var list = (items || []).filter(function (i) { return i && i.amount > 0; });
    var total = list.reduce(function (s, i) { return s + i.amount; }, 0);
    if (!total) return [];
    var acc = 0;
    return list.map(function (i) {
      var share = i.amount / total;
      var seg = {
        categoryId: i.categoryId || '', name: i.name, amount: i.amount,
        share: share, pct: Math.round(share * 100),
        start: acc, end: acc + share
      };
      acc += share;
      return seg;
    });
  }

  /* '2026-12' shifted by delta months -> '2027-01' etc. */
  function monthShift(mk, delta) {
    var p = String(mk || '').split('-');
    var y = +p[0], m = +p[1];
    if (!y || !m) return mk;
    var idx = (y * 12 + (m - 1)) + delta;
    var ny = Math.floor(idx / 12), nm = (idx % 12) + 1;
    return ny + '-' + String(nm).padStart(2, '0');
  }

  /* ---- Savings goals ---- */
  function goalProgress(goal) {
    var target = Math.max(0, (goal && goal.target) || 0);
    var saved = Math.max(0, (goal && goal.saved) || 0);
    return {
      target: target, saved: saved,
      left: Math.max(0, target - saved),
      pct: target ? Math.min(100, Math.round(saved / target * 100)) : 0,
      done: target > 0 && saved >= target
    };
  }
  function savingsTotals(state) {
    var goals = (state && state.savingsGoals) || [];
    return {
      count: goals.length,
      target: goals.reduce(function (s, g) { return s + Math.max(0, g.target || 0); }, 0),
      saved: goals.reduce(function (s, g) { return s + Math.max(0, g.saved || 0); }, 0)
    };
  }
  function spentByCategory(state, mk) {
    var by = {};
    state.transactions.forEach(function (t) {
      if (t.type === 'expense' && monthKey(t.date) === mk) {
        by[t.categoryId || ''] = (by[t.categoryId || ''] || 0) + t.amount;
      }
    });
    return by;
  }
  function budgetSpent(state, budget, mk) {
    return spentByCategory(state, mk)[budget.categoryId] || 0;
  }

  /* ---- Duplicate category clean-up ----
     Imported categories often duplicate the built-in defaults
     (Groceries/Grocery, Rent/Rent Paid, ...). Detection is conservative:
     exact names after case/punctuation normalisation, plus a short list of
     clear synonyms. Nothing merges without a preview + his Confirm in UI.
     "No Category" is never touched. */
  var CATEGORY_SYNONYMS = {
    grocery: ['grocery', 'groceries', 'rashan', 'grocery and rashan'],
    food: ['food', 'food and dining', 'food and drink', 'dining', 'dining out', 'restaurant', 'restaurants'],
    utilities: ['utilities', 'utility', 'bills', 'utility bills', 'bills and utilities'],
    rent: ['rent', 'rent paid', 'house rent'],
    fuel: ['fuel', 'fuel and maintenance', 'petrol', 'petrol and maintenance', 'vehicle fuel'],
    home: ['home', 'home maintenance', 'house', 'house maintenance'],
    medical: ['medical', 'health', 'healthcare', 'health care', 'medical and health'],
    transport: ['transport', 'transportation'],
    mobile: ['mobile', 'mobile and internet', 'mobile internet', 'internet', 'phone and internet'],
    clothing: ['clothing', 'clothes'],
    charity: ['charity', 'zakat', 'charity zakat', 'charity and zakat'],
    personal: ['personal', 'personal expense'],
    'other-expense': ['other', 'other expense', 'miscellaneous', 'misc'],
    loan: ['loan paid', 'loan repayment', 'loan'],
    family: ['family', 'family expense'],
    salary: ['salary', 'pay', 'monthly salary'],
    'business-income': ['business', 'business income'],
    'clinic-income': ['clinic', 'clinic income'],
    'rent-received': ['rent received', 'rental income', 'rent income'],
    'other-income': ['other income']
  };
  var CATEGORY_CANONICAL = {};
  Object.keys(CATEGORY_SYNONYMS).forEach(function (key) {
    CATEGORY_SYNONYMS[key].forEach(function (name) { CATEGORY_CANONICAL[name] = key; });
  });
  function normalizeCategoryName(name) {
    return String(name || '').toLowerCase().replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function isNoCategory(name) { return normalizeCategoryName(name) === 'no category'; }
  function categoryCanonicalKey(name) {
    var n = normalizeCategoryName(name);
    if (CATEGORY_CANONICAL[n]) return CATEGORY_CANONICAL[n];
    /* Gentle plural fold for exact-ish duplicates: Groceries->grocery is in
       the synonym list; this covers e.g. Bills/Bill, Expenses/Expense. */
    var words = n.split(' ');
    var last = words[words.length - 1];
    if (/ies$/.test(last) && last.length > 4) words[words.length - 1] = last.slice(0, -3) + 'y';
    else if (/s$/.test(last) && !/(ss|us)$/.test(last) && last.length > 4) words[words.length - 1] = last.slice(0, -1);
    var folded = words.join(' ');
    return CATEGORY_CANONICAL[folded] || folded;
  }
  function categoryTxCounts(state) {
    var counts = {};
    ((state && state.transactions) || []).forEach(function (t) {
      if (t.categoryId) counts[t.categoryId] = (counts[t.categoryId] || 0) + 1;
    });
    return counts;
  }
  /* Preview list: [{fromId, fromName, intoId, intoName, kind,
     fromTxCount, intoTxCount}]. Kept category = most transactions;
     on a tie the non-default (his imported) name is kept. */
  function findDuplicateCategoryMerges(state) {
    var counts = categoryTxCounts(state);
    var defaultNames = {};
    defaultCategories().forEach(function (c) {
      defaultNames[c.kind + '|' + normalizeCategoryName(c.name)] = true;
    });
    var groups = {};
    ((state && state.categories) || []).forEach(function (c) {
      if (isNoCategory(c.name)) return;
      var key = c.kind + '|' + categoryCanonicalKey(c.name);
      (groups[key] = groups[key] || []).push(c);
    });
    var merges = [];
    Object.keys(groups).forEach(function (key) {
      var list = groups[key];
      if (list.length < 2) return;
      var kept = list.slice().sort(function (a, b) {
        var byCount = (counts[b.id] || 0) - (counts[a.id] || 0);
        if (byCount) return byCount;
        var aDef = defaultNames[a.kind + '|' + normalizeCategoryName(a.name)] ? 1 : 0;
        var bDef = defaultNames[b.kind + '|' + normalizeCategoryName(b.name)] ? 1 : 0;
        return aDef - bDef;
      })[0];
      list.forEach(function (c) {
        if (c.id === kept.id) return;
        merges.push({
          fromId: c.id, fromName: c.name, intoId: kept.id, intoName: kept.name,
          kind: c.kind, fromTxCount: counts[c.id] || 0, intoTxCount: counts[kept.id] || 0
        });
      });
    });
    return merges.sort(function (a, b) {
      return a.kind === b.kind ? a.fromName.localeCompare(b.fromName) : (a.kind < b.kind ? -1 : 1);
    });
  }
  /* Merge one category into another (same kind). Transactions move,
     budgets remap (amounts add if both had a budget), source removed.
     Transaction dedupeKeys are deliberately NOT rewritten: they carry the
     original imported category name, so re-importing the old file still
     dedupes instead of re-adding everything. */
  function mergeCategory(state, fromId, intoId) {
    var from = null, into = null;
    (state.categories || []).forEach(function (c) {
      if (c.id === fromId) from = c;
      if (c.id === intoId) into = c;
    });
    if (!from || !into || from.id === into.id || from.kind !== into.kind ||
        isNoCategory(from.name) || isNoCategory(into.name)) {
      return { ok: false, movedTransactions: 0, mergedBudgets: 0 };
    }
    var moved = 0;
    state.transactions.forEach(function (t) {
      if (t.categoryId === from.id) { t.categoryId = into.id; moved++; }
    });
    var mergedBudgets = 0;
    var intoBudget = null;
    state.budgets.forEach(function (b) { if (b.categoryId === into.id) intoBudget = b; });
    state.budgets = state.budgets.filter(function (b) {
      if (b.categoryId !== from.id) return true;
      mergedBudgets++;
      if (intoBudget) { intoBudget.amount = (intoBudget.amount || 0) + (b.amount || 0); return false; }
      b.categoryId = into.id; intoBudget = b; return true;
    });
    state.categories = state.categories.filter(function (c) { return c.id !== from.id; });
    return { ok: true, movedTransactions: moved, mergedBudgets: mergedBudgets };
  }
  function mergeCategories(state, merges) {
    var result = { merged: 0, movedTransactions: 0, mergedBudgets: 0 };
    (merges || []).forEach(function (m) {
      var r = mergeCategory(state, m.fromId, m.intoId);
      if (r.ok) {
        result.merged++;
        result.movedTransactions += r.movedTransactions;
        result.mergedBudgets += r.mergedBudgets;
      }
    });
    return result;
  }

  /* How many of the parsed transactions are already in state (multiset). */
  function countDuplicates(state, parsed) {
    var counts = {};
    state.transactions.forEach(function (t) {
      if (t.dedupeKey) counts[t.dedupeKey] = (counts[t.dedupeKey] || 0) + 1;
    });
    var dup = 0;
    parsed.transactions.forEach(function (pt) {
      if (counts[pt.dedupeKey] > 0) { counts[pt.dedupeKey]--; dup++; }
    });
    return dup;
  }

  /* Apply a parsed import onto state. Returns counts. Multiset dedupe:
     first import keeps every legitimate duplicate row; re-import adds 0. */
  function applyImport(state, parsed) {
    var added = { accounts: 0, categories: 0, transactions: 0, duplicates: 0, droppedDefaultCategories: 0 };
    var accByName = {}, catByKey = {};
    state.accounts.forEach(function (a) { accByName[keyOf(a.name)] = a; });
    state.categories.forEach(function (c) { catByKey[keyOf(c.name) + '|' + c.kind] = c; });
    var hadTransactions = state.transactions.length > 0;

    parsed.accounts.forEach(function (pa) {
      var existing = accByName[keyOf(pa.name)];
      if (!existing) {
        var brand = matchBank(pa.name);
        var acc = {
          id: uid(), name: pa.name, opening: pa.opening || 0,
          archived: !!pa.archived, includeInTotal: pa.includeInTotal !== false,
          autoCreated: !!pa.archived && !pa.fromSheet,
          bankId: brand ? brand.id : '',
          kind: brand ? 'bank' : (/\bcash\b/i.test(pa.name || '') ? 'cash' : undefined)
        };
        if (!acc.kind) delete acc.kind;
        state.accounts.push(acc); accByName[keyOf(pa.name)] = acc; added.accounts++;
      } else if (!hadTransactions && pa.opening) {
        /* Fresh state with a seed account (e.g. Cash 0): adopt file opening
           so balances match the old app exactly. Never overwrite later. */
        existing.opening = pa.opening;
        if (pa.archived) {
          existing.archived = true;
          existing.autoCreated = !pa.fromSheet;
          if (existing.autoCreated) existing.includeInTotal = false;
        }
      }
    });
    /* Drop unused built-in default categories that near-duplicate an
       imported category (Groceries default vs imported Grocery), so the
       entry chips do not double up. Only defaults with no transactions
       and no budget are dropped; an exact-name match is reused as-is. */
    (function dropUnusedDuplicateDefaults() {
      var counts = categoryTxCounts(state);
      var budgetCats = {};
      state.budgets.forEach(function (b) { budgetCats[b.categoryId] = true; });
      var defaultNames = {};
      defaultCategories().forEach(function (c) {
        defaultNames[c.kind + '|' + normalizeCategoryName(c.name)] = true;
      });
      var importedCanonical = {}, importedExact = {};
      parsed.categories.forEach(function (pc) {
        if (isNoCategory(pc.name)) return;
        importedCanonical[pc.kind + '|' + categoryCanonicalKey(pc.name)] = true;
        importedExact[pc.kind + '|' + normalizeCategoryName(pc.name)] = true;
      });
      state.categories = state.categories.filter(function (c) {
        var drop = defaultNames[c.kind + '|' + normalizeCategoryName(c.name)] &&
          !counts[c.id] && !budgetCats[c.id] && !isNoCategory(c.name) &&
          importedCanonical[c.kind + '|' + categoryCanonicalKey(c.name)] &&
          !importedExact[c.kind + '|' + normalizeCategoryName(c.name)];
        if (drop) {
          added.droppedDefaultCategories++;
          delete catByKey[keyOf(c.name) + '|' + c.kind];
        }
        return !drop;
      });
    })();
    parsed.categories.forEach(function (pc) {
      var key = keyOf(pc.name) + '|' + pc.kind;
      if (!catByKey[key]) {
        var cat = { id: uid(), name: pc.name, kind: pc.kind };
        state.categories.push(cat); catByKey[key] = cat; added.categories++;
      }
    });

    var existingCounts = {};
    state.transactions.forEach(function (t) {
      if (t.dedupeKey) existingCounts[t.dedupeKey] = (existingCounts[t.dedupeKey] || 0) + 1;
    });
    parsed.transactions.forEach(function (pt) {
      if (existingCounts[pt.dedupeKey] > 0) {
        existingCounts[pt.dedupeKey]--;
        added.duplicates++;
        return;
      }
      var acc = accByName[keyOf(pt.accountName || 'Cash')];
      var toAcc = pt.toAccountName ? accByName[keyOf(pt.toAccountName)] : null;
      var cat = (pt.categoryName && pt.type !== 'transfer')
        ? catByKey[keyOf(pt.categoryName) + '|' + pt.type] : null;
      var tx = {
        id: uid(), seq: nextSeq(state), type: pt.type, date: pt.date, amount: pt.amount,
        description: pt.description || '', categoryId: cat ? cat.id : '',
        accountId: acc ? acc.id : '', toAccountId: toAcc ? toAcc.id : '',
        direction: pt.direction || '',
        tags: pt.tags || '', events: pt.events || '', place: pt.place || '',
        dedupeKey: pt.dedupeKey
      };
      if (pt.travel) tx.travel = pt.travel;
      state.transactions.push(tx);
      added.transactions++;
    });
    return added;
  }

  function defaultCategories() {
    var exp = ['Groceries', 'Food & Dining', 'Transport', 'Fuel', 'Utilities', 'Rent', 'Medical', 'Shopping', 'Clothing', 'Education', 'Mobile & Internet', 'Family', 'Charity / Zakat', 'Entertainment', 'Travel', 'Home Maintenance', 'Other Expense'];
    var inc = ['Salary', 'Business Income', 'Clinic Income', 'Rent Received', 'Other Income'];
    return exp.map(function (n) { return { id: uid(), name: n, kind: 'expense' }; })
      .concat(inc.map(function (n) { return { id: uid(), name: n, kind: 'income' }; }));
  }
  function emptyState() {
    return {
      version: 4, nextSeq: 0,
      accounts: [{ id: uid(), name: 'Cash', opening: 0, archived: false, includeInTotal: true, bankId: '', kind: 'cash' }],
      categories: defaultCategories(),
      transactions: [], budgets: [], savingsGoals: [],
      settings: { pinHash: '', backupReminder: 'weekly', lastBackupAt: '' }, sampleData: false
    };
  }
  /* Fill defaults on state loaded from storage/backup (older versions). */
  function normalizeState(s) {
    if (!s || !Array.isArray(s.accounts)) return emptyState();
    s.version = 4;
    s.categories = Array.isArray(s.categories) ? s.categories : defaultCategories();
    s.transactions = Array.isArray(s.transactions) ? s.transactions : [];
    s.budgets = Array.isArray(s.budgets) ? s.budgets : [];
    s.savingsGoals = Array.isArray(s.savingsGoals) ? s.savingsGoals : [];
    s.savingsGoals.forEach(function (g) {
      if (!g.id) g.id = uid();
      g.name = String(g.name || 'Goal');
      g.target = Math.max(0, +g.target || 0);
      g.saved = Math.max(0, +g.saved || 0);
    });
    s.settings = s.settings || {};
    if (s.settings.pinHash === undefined) s.settings.pinHash = '';
    if (['daily', 'weekly', 'off'].indexOf(s.settings.backupReminder) === -1) s.settings.backupReminder = 'weekly';
    if (s.settings.lastBackupAt === undefined) s.settings.lastBackupAt = '';
    s.accounts.forEach(function (a) {
      if (a.archived === undefined) a.archived = false;
      a.hidden = !!a.hidden;
      if (a.includeInTotal === undefined) a.includeInTotal = true;
      if (a.opening === undefined) a.opening = 0;
      if (['bank', 'cash', 'person'].indexOf(a.kind) === -1) delete a.kind;
      if (!a.bankId && a.kind !== 'person' && a.kind !== 'cash') {
        var brand = matchBank(a.name);
        a.bankId = brand ? brand.id : '';
      }
    });
    /* Entry sequence: older data has none — stored order is import/entry
       order, so number it once; new entries continue from nextSeq. */
    var maxSeq = s.nextSeq || 0;
    s.transactions.forEach(function (t, i) {
      if (typeof t.seq !== 'number') t.seq = i + 1;
      if (t.seq > maxSeq) maxSeq = t.seq;
    });
    s.nextSeq = maxSeq;
    return s;
  }

  /* ---- Pakistani banks / wallets / e-banks (logo-style badges) ----
     Clean brand-coloured badges with the brand short name. No trademark
     logo image files are copied into this repo. */
  var BANKS = [
    { id: 'jazzcash', logo: true, name: 'JazzCash', short: 'JazzCash', color: '#c8102e', kind: 'Wallet', aliases: ['jazzcash', 'jazz cash', 'mobilink'] },
    { id: 'easypaisa', logo: true, name: 'EasyPaisa', short: 'EasyPaisa', color: '#4caf50', kind: 'Wallet', aliases: ['easypaisa', 'easy paisa', 'telenor'] },
    { id: 'upaisa', name: 'Upaisa', short: 'Upaisa', color: '#f26522', kind: 'Wallet', aliases: ['upaisa', 'u paisa'] },
    { id: 'sadapay', logo: true, name: 'SadaPay', short: 'SadaPay', color: '#00a99d', kind: 'E-Bank', aliases: ['sadapay', 'sada pay'] },
    { id: 'nayapay', logo: true, name: 'NayaPay', short: 'NayaPay', color: '#5b2ee5', kind: 'E-Bank', aliases: ['nayapay', 'naya pay'] },
    { id: 'zindigi', logo: true, name: 'Zindigi', short: 'Zindigi', color: '#7b1fa2', kind: 'E-Bank', aliases: ['zindigi'] },
    { id: 'raqami', logo: true, name: 'Raqami Islamic Digital Bank', short: 'Raqami', color: '#00695c', kind: 'E-Bank', aliases: ['raqami'] },
    { id: 'mashreq', logo: true, name: 'Mashreq Bank Pakistan', short: 'Mashreq', color: '#e31837', kind: 'E-Bank', aliases: ['mashreq'] },
    { id: 'hugobank', name: 'HugoBank', short: 'HugoBank', color: '#111111', kind: 'E-Bank', aliases: ['hugobank', 'hugo bank'] },
    { id: 'raast', name: 'Raast', short: 'Raast', color: '#0b6e4f', kind: 'Wallet', aliases: ['raast'] },
    { id: 'hbl', logo: true, name: 'HBL (Habib Bank)', short: 'HBL', color: '#007a63', kind: 'Bank', aliases: ['hbl', 'habib bank limited', 'habib bank ltd'] },
    { id: 'mcb', logo: true, name: 'MCB Bank', short: 'MCB', color: '#00539f', kind: 'Bank', aliases: ['mcb bank', 'mcb', 'muslim commercial bank'] },
    { id: 'ubl', logo: true, name: 'UBL (United Bank)', short: 'UBL', color: '#004b8d', kind: 'Bank', aliases: ['ubl', 'united bank'] },
    { id: 'nbp', name: 'National Bank of Pakistan', short: 'NBP', color: '#006a4e', kind: 'Bank', aliases: ['nbp', 'national bank'] },
    { id: 'meezan', logo: true, name: 'Meezan Bank', short: 'Meezan', color: '#7a1f2b', kind: 'Bank', aliases: ['meezan'] },
    { id: 'bank-al-habib', logo: true, name: 'Bank AL Habib', short: 'AL Habib', color: '#8a6d1d', kind: 'Bank', aliases: ['bank al habib', 'al habib bank', 'bahl'] },
    { id: 'bank-alfalah', logo: true, name: 'Bank Alfalah', short: 'Alfalah', color: '#d22630', kind: 'Bank', aliases: ['alfalah', 'bank alfalah'] },
    { id: 'allied', logo: true, name: 'Allied Bank', short: 'Allied', color: '#f26522', kind: 'Bank', aliases: ['allied bank', 'abl'] },
    { id: 'askari', logo: true, name: 'Askari Bank', short: 'Askari', color: '#003da5', kind: 'Bank', aliases: ['askari'] },
    { id: 'faysal', logo: true, name: 'Faysal Bank', short: 'Faysal', color: '#00594f', kind: 'Bank', aliases: ['faysal'] },
    { id: 'habib-metro', logo: true, name: 'Habib Metropolitan Bank', short: 'Habib Metro', color: '#003087', kind: 'Bank', aliases: ['habib metropolitan', 'habib metro', 'hmb'] },
    { id: 'standard-chartered', logo: true, name: 'Standard Chartered', short: 'StanChart', color: '#0072aa', kind: 'Bank', aliases: ['standard chartered', 'stanchart', 'scb'] },
    { id: 'js-bank', logo: true, name: 'JS Bank', short: 'JS Bank', color: '#003366', kind: 'Bank', aliases: ['js bank', 'jsk', 'jsb', 'jahangir siddiqui'] },
    { id: 'soneri', logo: true, name: 'Soneri Bank', short: 'Soneri', color: '#a6192e', kind: 'Bank', aliases: ['soneri'] },
    { id: 'bop', logo: true, name: 'Bank of Punjab', short: 'BOP', color: '#00594f', kind: 'Bank', aliases: ['bank of punjab', 'bop'] },
    { id: 'bok', logo: true, name: 'Bank of Khyber', short: 'BOK', color: '#006341', kind: 'Bank', aliases: ['bank of khyber', 'bok'] },
    { id: 'sindh-bank', logo: true, name: 'Sindh Bank', short: 'Sindh Bank', color: '#7a1f2b', kind: 'Bank', aliases: ['sindh bank'] },
    { id: 'summit', name: 'Summit Bank', short: 'Summit', color: '#002855', kind: 'Bank', aliases: ['summit bank'] },
    { id: 'silkbank', name: 'Silkbank', short: 'Silkbank', color: '#5e2590', kind: 'Bank', aliases: ['silkbank', 'silk bank'] },
    { id: 'samba', name: 'Samba Bank', short: 'Samba', color: '#003087', kind: 'Bank', aliases: ['samba bank', 'samba'] },
    { id: 'ztbl', logo: true, name: 'Zarai Taraqiati Bank', short: 'ZTBL', color: '#2e7d32', kind: 'Bank', aliases: ['zarai taraqiati', 'ztbl'] },
    { id: 'dubai-islamic', logo: true, name: 'Dubai Islamic Bank', short: 'Dubai Islamic', color: '#006341', kind: 'Bank', aliases: ['dubai islamic', 'dib'] },
    { id: 'al-baraka', logo: true, name: 'Al Baraka Bank', short: 'Al Baraka', color: '#a6192e', kind: 'Bank', aliases: ['al baraka', 'albaraka'] },
    { id: 'bankislami', logo: true, name: 'BankIslami', short: 'BankIslami', color: '#00594f', kind: 'Bank', aliases: ['bankislami', 'bank islami'] },
    { id: 'mcb-islamic', logo: true, name: 'MCB Islamic Bank', short: 'MCB Islamic', color: '#006a4e', kind: 'Bank', aliases: ['mcb islamic'] },
    { id: 'first-women', logo: true, name: 'First Women Bank', short: 'FWBL', color: '#c2185b', kind: 'Bank', aliases: ['first women bank', 'fwbl'] },
    { id: 'sme-bank', name: 'SME Bank', short: 'SME Bank', color: '#455a64', kind: 'Bank', aliases: ['sme bank'] },
    { id: 'idbp', logo: true, name: 'Industrial Development Bank', short: 'IDBP', color: '#37474f', kind: 'Bank', aliases: ['industrial development bank', 'idbp'] },
    { id: 'khushhali', logo: true, name: 'Khushhali Microfinance Bank', short: 'Khushhali', color: '#00838f', kind: 'Microfinance', aliases: ['khushhali'] },
    { id: 'finca', name: 'FINCA Microfinance Bank', short: 'FINCA', color: '#d22630', kind: 'Microfinance', aliases: ['finca'] },
    { id: 'u-microfinance', name: 'U Microfinance Bank', short: 'U Bank', color: '#f26522', kind: 'Microfinance', aliases: ['u microfinance', 'u bank'] },
    { id: 'telenor-microfinance', name: 'Telenor Microfinance Bank', short: 'TMB', color: '#0096d6', kind: 'Microfinance', aliases: ['telenor microfinance', 'tmb'] },
    { id: 'mobilink-microfinance', logo: true, name: 'Mobilink Microfinance Bank', short: 'MMBL', color: '#c8102e', kind: 'Microfinance', aliases: ['mobilink microfinance', 'mmbl'] },
    { id: 'nrsp', name: 'NRSP Microfinance Bank', short: 'NRSP', color: '#2e7d32', kind: 'Microfinance', aliases: ['nrsp'] },
    { id: 'advans', name: 'Advans Pakistan Microfinance', short: 'Advans', color: '#6a1b9a', kind: 'Microfinance', aliases: ['advans'] },
    { id: 'apna', logo: true, name: 'APNA Microfinance Bank', short: 'APNA', color: '#00838f', kind: 'Microfinance', aliases: ['apna microfinance', 'apna bank'] },
    { id: 'pak-oman', name: 'Pak Oman Microfinance Bank', short: 'Pak Oman', color: '#455a64', kind: 'Microfinance', aliases: ['pak oman'] },
    { id: 'first-microfinance', name: 'First MicroFinanceBank', short: 'FMFB', color: '#00695c', kind: 'Microfinance', aliases: ['first microfinance', 'fmfb'] },
    { id: 'waseela', name: 'Waseela Microfinance Bank', short: 'Waseela', color: '#7b1fa2', kind: 'Microfinance', aliases: ['waseela'] }
  ];
  function normName(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  /* Match an account name to a bank/wallet brand. Distinctive aliases may
     appear anywhere ("My JazzCash"); short aliases must be a whole token
     or the start, so person names do not false-match. Longest alias wins. */
  function matchBank(name) {
    var n = normName(name);
    if (!n) return null;
    var padded = ' ' + n + ' ';
    var best = null, bestLen = 0;
    BANKS.forEach(function (b) {
      b.aliases.forEach(function (al) {
        var a = normName(al);
        var hit = a.length >= 5
          ? padded.indexOf(' ' + a + ' ') !== -1 || n === a || n.indexOf(a + ' ') === 0 || padded.indexOf(' ' + a) !== -1 && n.slice(-a.length) === a
          : padded.indexOf(' ' + a + ' ') !== -1;
        /* compact forms like "jazzcash" also match spaced "jazz cash" input
           via its own alias; single-token brands match inside compounds */
        if (!hit && a.indexOf(' ') === -1 && a.length >= 6 && n.replace(/ /g, '').indexOf(a) !== -1) hit = true;
        if (hit && a.length > bestLen) { best = b; bestLen = a.length; }
      });
    });
    return best;
  }
  function bankById(id) {
    for (var i = 0; i < BANKS.length; i++) if (BANKS[i].id === id) return BANKS[i];
    return null;
  }
  /* Original logo file (app/logos/<id>.png) sirf un banks ke liye jin ka
     logo official website se verify karke rakha gaya hai (logo:true).
     Baqi par brand-coloured badge fallback rehta hai. */
  function bankLogo(bank) {
    return bank && bank.logo ? 'logos/' + bank.id + '.png' : '';
  }
  /* 'bank' | 'cash' | 'person' for an account. A stored kind (set via
     Add a Person / Add a Bank, or corrected in Edit Account) ALWAYS wins
     over inference. Without one: bankId / matched bank-wallet / bank or
     wallet keyword = own bank account, cash keyword = own cash, anything
     else (imported person names, custom names) = person until he marks
     it Own Account in Edit Account. */
  function accountKind(account) {
    if (!account) return 'person';
    if (account.kind === 'person' || account.kind === 'cash' || account.kind === 'bank') return account.kind;
    if (account.bankId && bankById(account.bankId)) return 'bank';
    if (matchBank(account.name)) return 'bank';
    if (/\b(bank|wallet)\b/i.test(account.name || '')) return 'bank';
    if (/\bcash\b/i.test(account.name || '')) return 'cash';
    return 'person';
  }
  function isOwnAccount(account) {
    var k = accountKind(account);
    return k === 'bank' || k === 'cash';
  }
  /* Accounts for a picker. mode 'own': only his bank/cash accounts
     (Expense/Income — people never appear). mode 'all': every active
     account including people (Transfer From/To). Archived accounts are
     excluded, except keepId: the account of the transaction being edited
     stays selectable even if it is a person/archived, so an old entry is
     never silently changed. */
  function pickerAccounts(state, mode, keepId) {
    return ((state && state.accounts) || []).filter(function (a) {
      if (keepId && a.id === keepId) return true;
      if (isHiddenAccount(a)) return false;
      return mode !== 'own' || isOwnAccount(a);
    });
  }
  function accountBank(account) {
    if (!account) return null;
    if (account.kind === 'person' || account.kind === 'cash') return null;
    if (account.bankId) { var b = bankById(account.bankId); if (b) return b; }
    return matchBank(account.name);
  }

  /* ---- Recent-first ordering ----
     Newest date first; within a date, the later-entered transaction first
     (seq desc). Imported rows keep file order as their sequence, so the
     last row of the file for a date shows on top — never alphabetical. */
  function sortRecent(transactions) {
    return (transactions || []).map(function (t, i) { return { t: t, i: i }; })
      .sort(function (x, y) {
        if (x.t.date !== y.t.date) return x.t.date < y.t.date ? 1 : -1;
        var sx = typeof x.t.seq === 'number' ? x.t.seq : x.i;
        var sy = typeof y.t.seq === 'number' ? y.t.seq : y.i;
        if (sx !== sy) return sy - sx;
        return y.i - x.i;
      }).map(function (x) { return x.t; });
  }
  function nextSeq(state) {
    var max = state.nextSeq || 0;
    if (!max) state.transactions.forEach(function (t) { if ((t.seq || 0) > max) max = t.seq; });
    state.nextSeq = max + 1;
    return state.nextSeq;
  }

  /* ---- Backup reminder ---- */
  function backupDue(state, now) {
    var s = (state && state.settings) || {};
    var mode = s.backupReminder || 'weekly';
    if (mode === 'off') return false;
    if (!state.transactions || !state.transactions.length) return false;
    if (!s.lastBackupAt) return true;
    var days = mode === 'daily' ? 1 : 7;
    var last = new Date(s.lastBackupAt).getTime();
    var cur = now ? new Date(now).getTime() : Date.now();
    if (isNaN(last)) return true;
    return cur - last >= days * 24 * 60 * 60 * 1000;
  }

  var TAB_ORDER = ['home', 'money', 'add', 'insight', 'savings'];

  var api = {
    APP_NAME: APP_NAME, APP_VERSION: APP_VERSION, uid: uid, parseAmount: parseAmount, parseDate: parseDate,
    evalAmountExpression: evalAmountExpression,
    BANKS: BANKS, TAB_ORDER: TAB_ORDER, matchBank: matchBank, bankById: bankById,
    accountKind: accountKind, accountBank: accountBank, bankLogo: bankLogo,
    isHiddenAccount: isHiddenAccount, canDeleteAccount: canDeleteAccount,
    isOwnAccount: isOwnAccount, pickerAccounts: pickerAccounts,
    sortRecent: sortRecent, nextSeq: nextSeq, backupDue: backupDue,
    parseHysabWorkbook: parseHysabWorkbook, dedupeKey: dedupeKey,
    accountBalance: accountBalance, accountBalances: accountBalances,
    totalBalance: totalBalance, monthTotals: monthTotals,
    expenseByCategory: expenseByCategory, incomeByCategory: incomeByCategory,
    categoryByKind: categoryByKind, donutSegments: donutSegments,
    monthShift: monthShift, goalProgress: goalProgress, savingsTotals: savingsTotals,
    budgetSpent: budgetSpent,
    normalizeCategoryName: normalizeCategoryName, categoryCanonicalKey: categoryCanonicalKey,
    isNoCategory: isNoCategory, categoryTxCounts: categoryTxCounts,
    findDuplicateCategoryMerges: findDuplicateCategoryMerges,
    mergeCategory: mergeCategory, mergeCategories: mergeCategories,
    spentByCategory: spentByCategory, countDuplicates: countDuplicates,
    applyImport: applyImport, emptyState: emptyState, normalizeState: normalizeState,
    monthKey: monthKey
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.MeraHisabCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
