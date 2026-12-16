// 統計：期間（月／年）→ 摘要、分類排名（大類 → 小類 → 分類詳情）、月曆熱度、年度趨勢、標籤
import { calendarGrid, drawColumns, heatThresholds, rankedBars } from '../charts.js';
import { catIcon, groupIcon, groupOf } from '../categories.js';
import { icon } from '../icons.js';
import {
  categoryTotals, dailyNet, dataYears, expenseEffect, groupByDay, groupTotals, monthTotals, noteTotals,
  sumSeries, tagTotals, totals, txOfPeriod, yearExtras, yearSeries,
} from '../ledger.js';
import { bindRevealToggle, canHide, isHidden, MASK, money } from '../privacy.js';
import { state } from '../store.js';
import { bindSegmented } from '../ui.js';
import { addMonths, dayTitle, fmt, formatMonth, formatMonthDay, html, isValidMonthStr, setHTML, thisMonth, todayStr, weekdayName } from '../util.js';
import { openAddSheet } from './add.js';
import { bindTxRows, txRow } from './txrow.js';

const period = { mode: 'month', month: thisMonth(), year: thisMonth().slice(0, 4) };
let calDay = null; // 月曆上點選的日期
let trendPick = null; // 年度趨勢上點選的月份索引（null = 預設）
const DETAIL_MAX = 120;
let ysOpen = false; // 年度收支明細是否展開（預設收起）

const enc = encodeURIComponent;
const periodYear = () => (period.mode === 'month' ? period.month.slice(0, 4) : period.year);
const periodName = () => (period.mode === 'month' ? formatMonth(period.month) : `${period.year}年`);

let mounted = null; // 目前顯示中的統計頁 { el, sub }

/** 統計總覽（月）的月曆選了哪一天；右下角「＋」用它當日期 */
export function statsSelectedDay() {
  return location.hash === '#stats' && period.mode === 'month' ? calDay : null;
}

// 記一筆選了日期／儲存時，在統計總覽就把月曆跳到那一天（必要時切換月份）
window.addEventListener('walletlog:date', (e) => {
  const d = e.detail;
  if (location.hash !== '#stats' || !d || !mounted) return;
  period.mode = 'month';
  period.month = d.slice(0, 7);
  calDay = d;
  trendPick = null;
  renderStats(mounted.el, mounted.sub);
});

export function renderStats(el, sub = '') {
  mounted = { el, sub };
  const [kind, ...rest] = sub.split('/');
  const arg = rest.join('/');
  if (kind === 'g' && arg) groupPage(el, arg);
  else if (kind === 'c' && arg) categoryPage(el, arg);
  else if (kind === 't' && arg) tagPage(el, arg);
  else overviewPage(el);
}

// ---------- 共用：期間列 ----------
function periodBar() {
  const years = dataYears();
  return html`<div class="period-bar">
    <div class="seg mini" data-seg="mode">
      ${[['month', '月'], ['year', '年']].map(([v, t]) => html`<button type="button" data-v="${v}" class="${period.mode === v ? 'on' : ''}" aria-pressed="${String(period.mode === v)}">${t}</button>`)}
    </div>
    <div class="period-nav">
      <button type="button" class="icon-btn" data-step="-1" aria-label="上一期">${icon('chevronLeft')}</button>
      <label class="period-pick"><span>${periodName()}</span>
        ${period.mode === 'month'
          ? html`<input type="month" value="${period.month}" aria-label="選擇月份">`
          : html`<select aria-label="選擇年份">${years.map((y) => html`<option value="${y}" ${y === period.year ? 'selected' : ''}>${y}年</option>`)}</select>`}
      </label>
      <button type="button" class="icon-btn" data-step="1" aria-label="下一期">${icon('chevronRight')}</button>
    </div>
  </div>`;
}

function bindPeriod(el, rerender) {
  const changed = () => {
    calDay = null;
    trendPick = null;
    rerender();
  };
  bindSegmented(el.querySelector('.period-bar'), (_, v) => {
    period.mode = v;
    if (v === 'year') period.year = period.month.slice(0, 4);
    else if (!period.month.startsWith(period.year)) period.month = `${period.year}-${period.year === thisMonth().slice(0, 4) ? thisMonth().slice(5) : '12'}`;
    changed();
  });
  el.querySelectorAll('[data-step]').forEach((b) =>
    b.addEventListener('click', () => {
      const n = Number(b.dataset.step);
      if (period.mode === 'month') period.month = addMonths(period.month, n);
      else period.year = String(Number(period.year) + n);
      changed();
    }),
  );
  el.querySelector('.period-pick input')?.addEventListener('change', (e) => {
    if (!isValidMonthStr(e.target.value)) return;
    period.month = e.target.value;
    changed();
  });
  el.querySelector('.period-pick select')?.addEventListener('change', (e) => {
    period.year = e.target.value;
    changed();
  });
}

/**
 * 期間的收支與上一期的比較。進行中的期間（本月、今年）只和上一期的「同期」比，
 * 例如 10/15 時本月和上月 1–15 日比、今年 1–10 月和去年 1–10 月比，避免拿半個月去比整個月。
 */
function periodTotals() {
  const today = todayStr();
  if (period.mode === 'month') {
    const cur = monthTotals(period.month);
    const pm = addMonths(period.month, -1);
    let prev = monthTotals(pm);
    let prevName = '上月';
    if (period.month === today.slice(0, 7) && prev?.source === 'tx') {
      const day = today.slice(8, 10);
      const t = totals(txOfPeriod({ mode: 'month', month: pm }).filter((x) => x.date.slice(8, 10) <= day));
      prev = { net: t.net, income: t.income, source: 'tx' };
      prevName = '上月同期';
    }
    return { cur, prev, prevName, summaryOnly: cur?.source === 'summary' };
  }
  const ongoing = period.year === today.slice(0, 4);
  const upto = ongoing ? Number(today.slice(5, 7)) : 12;
  const cur = sumSeries(yearSeries(period.year).slice(0, upto));
  const prev = sumSeries(yearSeries(String(Number(period.year) - 1)).slice(0, upto));
  return {
    cur: cur.months ? cur : null,
    prev: prev.months ? prev : null,
    prevName: ongoing ? `去年同期（1–${upto} 月）` : '去年',
    summaryOnly: cur.months > 0 && cur.summaryMonths === cur.months,
    partial: cur.summaryMonths > 0 && cur.summaryMonths < cur.months,
  };
}

/** 增減：箭頭＋文字，不只靠顏色；支出增加為「不好」 */
function delta(cur, prev, upIsGood) {
  if (prev == null || cur == null) return '';
  if (isHidden()) return html`<span class="delta">${MASK}</span>`;
  const d = cur - prev;
  if (d === 0) return html`<span class="delta">相同</span>`;
  const good = d > 0 === upIsGood;
  return html`<span class="delta ${good ? 'good' : 'bad'}">${d > 0 ? '▲ 多' : '▼ 少'} ${fmt(Math.abs(d))}</span>`;
}

function kpiTiles() {
  if (period.mode === 'year') return yearSummary();
  const { cur, prev, prevName } = periodTotals();
  if (!cur) return html`<div class="card empty-box"><p class="note">${periodName()}沒有資料</p></div>`;
  const bal = cur.income - cur.net;
  return html`<div class="kpi-row" data-reveal ${revealAttrs()}>
    <div class="kpi"><span class="kpi-label">日常支出</span><b class="kpi-val">${money(cur.net)}</b>${delta(cur.net, prev?.net, false)}</div>
    <div class="kpi"><span class="kpi-label">固定收入</span><b class="kpi-val">${money(cur.income)}</b>${delta(cur.income, prev?.income, true)}</div>
    <div class="kpi"><span class="kpi-label">結餘</span><b class="kpi-val">${money(bal)}</b>${prev ? delta(bal, prev.income - prev.net, true) : ''}</div>
  </div>
  ${kpiCaption(prev ? `▲▼ 與${prevName}比較` : '')}`;
}

/** 帶正負號的金額（額外收入可能是負的） */
function signedMoney(n) {
  if (isHidden()) return MASK;
  return `${n < 0 ? '−' : '+'}${fmt(Math.abs(n))}`;
}

/**
 * 年度摘要：固定收入＋額外收入－日常支出－固定支出－旅費＝結餘。
 * 固定支出／額外收入／旅費只算年度（不分到月份），來源見 ledger.yearExtras。
 */
function yearSummary() {
  const { cur, prev, prevName } = periodTotals();
  const x = yearExtras(period.year);
  if (!cur && !x.fixed.length && !x.extra.length && !x.trips.length) {
    return html`<div class="card empty-box"><p class="note">${periodName()}沒有資料</p></div>`;
  }
  const income = cur?.income || 0;
  const daily = cur?.net || 0;
  const inTotal = income + x.extraTotal;
  const outTotal = daily + x.fixedTotal + x.tripTotal;
  const bal = inTotal - outTotal;
  const today = todayStr();
  const range = period.year === today.slice(0, 4) ? `1–${Number(today.slice(5, 7))} 月` : '全年';
  const rate = inTotal > 0 ? `${isHidden() ? '**' : Math.round((bal / inTotal) * 100)}%` : '—';
  const list = (arr) => arr.join(' · ') || '無';
  const T = {
    fixedIncome: { kind: 'in', sign: '＋', label: '固定收入', value: income, show: money(income), delta: delta(income, prev?.income, true), note: '薪水與每日記帳的收入' },
    extraIncome: { kind: 'in', sign: '＋', label: '額外收入', value: Math.max(0, x.extraTotal), show: signedMoney(x.extraTotal), note: list(x.extra.map((e) => `${e.name} ${signedMoney(e.amount)}`)) },
    daily: { kind: 'out', sign: '－', label: '日常支出', value: daily, show: money(daily), delta: delta(daily, prev?.net, false), note: '每日記帳（已扣抵／退款）' },
    fixed: { kind: 'out', sign: '－', label: '固定支出', value: x.fixedTotal, show: money(x.fixedTotal), note: list(x.fixed.map((f) => `${f.name} ${money(f.amount)}`)) },
    trip: { kind: 'out', sign: '－', label: '旅費', value: x.tripTotal, show: money(x.tripTotal), note: list(x.trips.map((t) => (t.back ? `${t.name}（花費 ${money(t.cost)}、收回 ${money(t.back)}）` : `${t.name} ${money(t.net)}`))) },
  };
  const max = Math.max(1, ...Object.values(T).map((t) => t.value));
  const row = (t) => html`<div class="ys-row ${t.kind}">
      <div class="ys-row-head"><span class="ys-sign">${t.sign}</span><span class="ys-label">${t.label}</span>${t.delta || ''}<b class="ys-val">${t.show}</b></div>
      <div class="ys-row-bar"><i style="width:${((t.value / max) * 100).toFixed(1)}%"></i></div>
      <span class="ys-note">${t.note}</span></div>`;
  return html`<section class="ys-hero" data-reveal ${revealAttrs()}>
      <div class="ys-hero-top"><span>${period.year} 年結餘 · ${range}</span>
        ${canHide() ? html`<span class="peek">${icon('eye')}${isHidden() ? '點一下顯示' : '點一下隱藏'}</span>` : ''}</div>
      <div class="ys-hero-num">${money(bal)}</div>
      <div class="ys-hero-sub"><span>收入 <b>${money(inTotal)}</b></span><span>支出 <b>${money(outTotal)}</b></span><span>儲蓄率 <b>${rate}</b></span></div>
    </section>
    <details class="card ys-sheet" ${ysOpen ? 'open' : ''}>
      <summary class="ys-summary"><span class="ys-summary-t">收支明細</span>
        <span class="ys-summary-n">固定收入、額外收入、日常支出、固定支出、旅費</span>${icon('chevronRight', 'ys-chev')}</summary>
      <div class="ys-sub"><span>收入</span><b>${money(inTotal)}</b></div>
      ${row(T.fixedIncome)}${row(T.extraIncome)}
      <div class="ys-sub"><span>支出</span><b>${money(outTotal)}</b></div>
      ${row(T.daily)}${row(T.fixed)}${row(T.trip)}
      <div class="ys-total"><span>＝ 結餘</span><b>${money(bal)}</b></div>
      ${prev ? html`<p class="ys-foot">▲▼ 日常收支與去年同期比較。固定支出、額外收入、旅費只計入年度，不分到月份。</p>` : html`<p class="ys-foot">固定支出、額外收入、旅費只計入年度，不分到月份。</p>`}
    </details>`;
}

/** 摘要卡片可點一下切換顯示金額 */
function revealAttrs() {
  if (!canHide()) return '';
  return html`role="button" tabindex="0" aria-pressed="${String(!isHidden())}" aria-label="${isHidden() ? '顯示金額' : '隱藏金額'}"`;
}

function kpiCaption(text) {
  const peek = canHide() ? html`<span class="peek-cap">${icon('eye')}${isHidden() ? '點一下顯示' : '點一下隱藏'}</span>` : '';
  return text || peek ? html`<p class="kpi-cap"><span>${text}</span>${peek}</p>` : '';
}

// ---------- 總覽 ----------
function overviewPage(el) {
  const list = txOfPeriod(period);
  const info = periodTotals();
  const groups = groupTotals(categoryTotals(list)).filter((g) => g.count > 0);
  const totalNet = groups.reduce((s, g) => s + Math.max(0, g.net), 0);
  const tags = tagTotals(list);

  setHTML(
    el,
    html`<header class="page-head"><h1 class="page-title">統計</h1></header>
      ${periodBar()}
      ${kpiTiles()}
      ${info.summaryOnly ? html`<p class="field-note">${periodName()}只有電腦版的月度彙總，沒有分類明細。</p>` : ''}
      ${info.partial ? html`<p class="field-note">${periodName()}有 ${periodTotals().cur.summaryMonths} 個月只有月度彙總，分類統計只包含有明細的月份。</p>` : ''}

      ${period.mode === 'month' && list.length ? html`<section class="card chart-card cal-card"></section>` : ''}

      ${groups.length
        ? html`<section class="card chart-card">
            <div class="chart-head"><h2>支出分類</h2><span class="note num">${money(totalNet)}</span></div>
            ${rankedBars(groups.map((g) => ({
              icon: groupIcon(state.settings, g.name), name: g.name, value: g.net,
              share: totalNet > 0 ? (Math.max(0, g.net) / totalNet) * 100 : null,
              note: `${g.cats.length} 個分類 · ${g.count} 筆`, href: `#stats/g/${enc(g.name)}`,
            })))}
          </section>`
        : ''}

      <section class="card chart-card trend-card"></section>

      ${tags.length
        ? html`<section class="card chart-card">
            <div class="chart-head"><h2>標籤</h2><span class="note">淨支出</span></div>
            ${rankedBars(tags.map((t) => ({
              name: `#${t.tag}`, value: Math.max(0, t.net), share: null,
              note: `${t.count} 筆${t.income ? ` · 收入 ${fmt(t.income)}` : ''}`, href: `#stats/t/${enc(t.tag)}`,
            })))}
          </section>`
        : ''}`,
  );
  bindPeriod(el, () => overviewPage(el));
  bindRevealToggle(el.querySelector('[data-reveal]'), () => overviewPage(el));
  el.querySelector('.ys-sheet')?.addEventListener('toggle', (e) => {
    ysOpen = e.target.open;
  });
  if (period.mode === 'month' && list.length) renderCalendar(el.querySelector('.cal-card'), list);
  renderTrend(el.querySelector('.trend-card'));
}

// ---------- 月曆熱度 ----------
function renderCalendar(card, list) {
  const month = period.month;
  const daily = dailyNet(list, month);
  const byDate = new Map();
  for (const t of state.transactions) byDate.set(t.date, (byDate.get(t.date) || 0) + expenseEffect(t));
  const end = `${month}-${String(daily.length).padStart(2, '0')}`;
  const th = heatThresholds(byDate, end < todayStr() ? end : todayStr());
  const dayItems = calDay ? list.filter((t) => t.date === calDay) : [];
  setHTML(
    card,
    html`<div class="chart-head"><h2>每日支出</h2><span class="note">${calDay ? '按＋會記在這天' : '點日期看明細'}</span></div>
      ${calendarGrid(month, daily, th, calDay)}
      ${calDay
        ? html`<div class="cal-day"><h3 class="day-h"><span>${formatMonthDay(calDay)} 週${weekdayName(calDay)}</span>
            <span class="num">${dayItems.length ? `支出 ${fmt(dayItems.reduce((s, t) => s + expenseEffect(t), 0))}` : ''}</span></h3>
            ${dayItems.length ? html`<div class="tx-list">${dayItems.map(txRow)}</div>` : html`<p class="note">這天沒有紀錄</p>`}
            <button type="button" class="btn-secondary cal-add" data-add-day>＋ 記在 ${formatMonthDay(calDay)}</button></div>`
        : ''}`,
  );
  card.querySelector('.cal-grid').addEventListener('click', (e) => {
    const d = e.target.closest('[data-date]')?.dataset.date;
    if (!d) return;
    calDay = calDay === d ? null : d;
    renderCalendar(card, list);
  });
  const dayEl = card.querySelector('.cal-day');
  if (dayEl) bindTxRows(dayEl);
  card.querySelector('[data-add-day]')?.addEventListener('click', () => openAddSheet({ date: calDay }));
}

// ---------- 年度趨勢（支出／收入分組直條） ----------
function renderTrend(card) {
  const year = periodYear();
  const series = yearSeries(year);
  const def = period.mode === 'month' ? Number(period.month.slice(5)) - 1 : -1;
  const sel = trendPick ?? def;
  const sum = sumSeries(series);
  const line = (cls, label, v) => html`<span class="rd"><i class="key ${cls}"></i>${label} <b class="num">${v == null ? '—' : money(v)}</b></span>`;
  const m = series[sel];
  setHTML(
    card,
    html`<div class="chart-head"><h2>${year} 年每月收支</h2>
        <span class="legend"><span><i class="sw s-exp"></i>日常支出</span><span><i class="sw s-inc"></i>固定收入</span></span></div>
      <div class="chart-readout">${m
        ? html`<span class="rd-title">${Number(m.month.slice(5))}月${m.source === 'summary' ? '（彙總）' : ''}</span>
            ${line('s-exp', '日常支出', m.net)}${line('s-inc', '固定收入', m.income)}
            ${m.source ? html`<span class="rd">結餘 <b class="num">${money(m.income - m.net)}</b></span>` : ''}`
        : html`<span class="rd-title">全年</span>${line('s-exp', '日常支出', sum.net)}${line('s-inc', '固定收入', sum.income)}
            <span class="rd">結餘 <b class="num">${money(sum.income - sum.net)}</b></span>`}</div>
      <div class="chart-box"></div>
      <details class="chart-table"><summary>以表格檢視</summary>
        <table><thead><tr><th>月份</th><th>日常支出</th><th>固定收入</th><th>結餘</th></tr></thead>
          <tbody>${series.filter((x) => x.source).map((x) => html`<tr><td>${Number(x.month.slice(5))}月${x.source === 'summary' ? '＊' : ''}</td>
            <td>${money(x.net)}</td><td>${money(x.income)}</td><td>${money(x.income - x.net)}</td></tr>`)}
            <tr class="total"><td>合計</td><td>${money(sum.net)}</td><td>${money(sum.income)}</td><td>${money(sum.income - sum.net)}</td></tr></tbody></table>
        ${sum.summaryMonths ? html`<p class="note">＊ 電腦版匯入的月度彙總</p>` : ''}
      </details>`,
  );
  drawColumns(card.querySelector('.chart-box'), {
    series: [{ cls: 's-exp' }, { cls: 's-inc' }],
    rows: series.map((x) => ({ label: String(Number(x.month.slice(5))), values: [x.net, x.income] })),
    selected: sel,
    hideTicks: isHidden(),
    onSelect: (i) => {
      trendPick = i;
      renderTrend(card);
    },
  });
}

/** 單一數列的每月直條（大類、分類、標籤詳情用） */
function renderMonthly(card, title, filterFn) {
  const year = periodYear();
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const vals = months.map((mo) => {
    const items = state.transactions.filter((t) => t.date.startsWith(mo) && filterFn(t));
    return items.length ? items.reduce((s, t) => s + expenseEffect(t), 0) : null;
  });
  const def = period.mode === 'month' ? Number(period.month.slice(5)) - 1 : -1;
  let sel = def;
  const draw = () => {
    const v = sel >= 0 ? vals[sel] : vals.reduce((s, x) => s + (x || 0), 0);
    setHTML(
      card,
      html`<div class="chart-head"><h2>${year} 年${title}每月支出</h2></div>
        <div class="chart-readout"><span class="rd-title">${sel >= 0 ? `${sel + 1}月` : '全年'}</span>
          <span class="rd"><i class="key s-exp"></i>支出 <b class="num">${v == null ? '—' : money(v)}</b></span></div>
        <div class="chart-box"></div>`,
    );
    drawColumns(card.querySelector('.chart-box'), {
      series: [{ cls: 's-exp' }],
      rows: months.map((mo, i) => ({ label: String(i + 1), values: [vals[i]] })),
      selected: sel,
      hideTicks: isHidden(),
      onSelect: (i) => {
        sel = i;
        draw();
      },
    });
  };
  draw();
}

// ---------- 大類 → 小類 ----------
function groupPage(el, groupName) {
  const s = state.settings;
  const list = txOfPeriod(period);
  const allCats = categoryTotals(list);
  const totalNet = allCats.reduce((sum, c) => sum + Math.max(0, c.net), 0);
  const cats = allCats.filter((c) => groupOf(s, c.name) === groupName);
  const net = cats.reduce((sum, c) => sum + c.net, 0);
  const count = cats.reduce((sum, c) => sum + c.count, 0);
  setHTML(
    el,
    html`${subHead('統計', '#stats', `${groupIcon(s, groupName)} ${groupName}`)}
      ${periodBar()}
      <div class="kpi-row" ${revealAttrs()}>
        <div class="kpi"><span class="kpi-label">支出</span><b class="kpi-val">${money(net)}</b></div>
        <div class="kpi"><span class="kpi-label">占總支出</span><b class="kpi-val">${totalNet > 0 ? Math.round((Math.max(0, net) / totalNet) * 100) : 0}%</b></div>
        <div class="kpi"><span class="kpi-label">筆數</span><b class="kpi-val">${fmt(count)}</b></div>
      </div>
      ${kpiCaption('')}
      ${cats.length
        ? html`<section class="card chart-card"><div class="chart-head"><h2>分類</h2><span class="note">占${groupName}</span></div>
            ${rankedBars(cats.map((c) => ({
              icon: catIcon(s, 'expense', c.name), name: c.name, value: c.net,
              share: net > 0 ? (Math.max(0, c.net) / net) * 100 : null,
              note: `${c.count} 筆`, href: `#stats/c/${enc(c.name)}`,
            })))}</section>`
        : html`<div class="card empty-box"><p class="note">${periodName()}沒有「${groupName}」的支出</p></div>`}
      <section class="card chart-card monthly-card"></section>`,
  );
  bindPeriod(el, () => groupPage(el, groupName));
  bindRevealToggle(el.querySelector('.kpi-row'), () => groupPage(el, groupName));
  renderMonthly(el.querySelector('.monthly-card'), groupName, (t) => t.type !== 'income' && groupOf(s, t.category) === groupName);
}

// ---------- 分類／標籤詳情 ----------
function categoryPage(el, name) {
  const s = state.settings;
  const g = groupOf(s, name);
  detailPage(el, {
    back: [`${groupIcon(s, g)} ${g}`, `#stats/g/${enc(g)}`],
    title: `${catIcon(s, 'expense', name)} ${name}`,
    match: (t) => t.type !== 'income' && t.category === name,
    rerender: () => categoryPage(el, name),
    monthlyTitle: name,
  });
}

function tagPage(el, tag) {
  detailPage(el, {
    back: ['統計', '#stats'],
    title: `#${tag}`,
    match: (t) => (t.tags || []).includes(tag),
    rerender: () => tagPage(el, tag),
    monthlyTitle: `#${tag} `,
    showIncome: true,
  });
}

function detailPage(el, { back, title, match, rerender, monthlyTitle, showIncome }) {
  const list = txOfPeriod(period);
  const items = list.filter(match);
  const spend = items.filter((t) => t.type !== 'income');
  const tot = totals(items);
  const periodNet = totals(list).net;
  const tops = noteTotals(spend).slice(0, 8);
  const shown = items.slice(-DETAIL_MAX);
  setHTML(
    el,
    html`${subHead(back[0], back[1], title)}
      ${periodBar()}
      <div class="kpi-row" ${revealAttrs()}>
        <div class="kpi"><span class="kpi-label">支出</span><b class="kpi-val">${money(tot.net)}</b>
          ${tot.refund ? html`<span class="delta">已扣抵／退款 ${money(tot.refund)}</span>` : ''}</div>
        <div class="kpi"><span class="kpi-label">筆數</span><b class="kpi-val">${fmt(spend.length)}</b></div>
        <div class="kpi"><span class="kpi-label">平均每筆</span><b class="kpi-val">${spend.length ? money(Math.round(tot.net / spend.length)) : '—'}</b></div>
        <div class="kpi"><span class="kpi-label">占總支出</span><b class="kpi-val">${periodNet > 0 ? Math.round((Math.max(0, tot.net) / periodNet) * 100) : 0}%</b></div>
        ${showIncome && tot.income ? html`<div class="kpi"><span class="kpi-label">收入</span><b class="kpi-val">${money(tot.income)}</b></div>` : ''}
      </div>
      ${kpiCaption('')}
      <section class="card chart-card monthly-card"></section>
      ${tops.length
        ? html`<section class="card chart-card"><div class="chart-head"><h2>常見項目</h2><span class="note">依備註</span></div>
            ${rankedBars(tops.map((n) => ({ name: n.note, value: Math.max(0, n.net), share: null, note: `${n.count} 次 · 平均 ${fmt(Math.round(n.net / n.count))}` })))}</section>`
        : ''}
      <h2 class="sec-h"><span>明細</span><span>${items.length > DETAIL_MAX ? `最近 ${DETAIL_MAX} 筆` : `${items.length} 筆`}</span></h2>
      ${shown.length
        ? html`<div class="detail-list">${groupByDay(shown).map((d) => html`<section class="day"><h3 class="day-h"><span>${dayTitle(d.date)}</span></h3>
            <div class="tx-list">${d.items.map(txRow)}</div></section>`)}</div>`
        : html`<div class="empty-box"><p class="note">${periodName()}沒有紀錄</p></div>`}`,
  );
  bindPeriod(el, rerender);
  bindRevealToggle(el.querySelector('.kpi-row'), rerender);
  renderMonthly(el.querySelector('.monthly-card'), monthlyTitle, (t) => t.type !== 'income' && match(t));
  const dl = el.querySelector('.detail-list');
  if (dl) bindTxRows(dl);
}

function subHead(backLabel, href, title) {
  return html`<header class="sub-head">
    <a class="back" href="${href}">${icon('chevronLeft')}<span>${backLabel}</span></a>
    <h1 class="page-title">${title}</h1>
  </header>`;
}
