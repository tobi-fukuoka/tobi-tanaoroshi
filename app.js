// 東美棚卸 — オフラインで動く棚卸アプリ
'use strict';
const APP_VERSION = '1.5.0';

/* ===== 小物 ===== */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const yen = n => n == null || n === '' || isNaN(n) ? '' : Math.round(n).toLocaleString('ja-JP');
const toNum = v => { if (v == null || v === '') return null; const n = Number(String(v).replace(/[,，円¥\s]/g, '').replace(/[０-９．]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))); return isFinite(n) ? n : null; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const hhmm = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
// 検索用：全角半角・大文字小文字・ひらがなカタカナ・ローマ数字（Ⅱ→2）・空白の違いを無視する
const norm = s => String(s ?? '').replace(/[ⅠⅡⅢⅣⅤ]/g, c => '12345'['ⅠⅡⅢⅣⅤ'.indexOf(c)]).normalize('NFKC').toLowerCase()
  .replace(/[\u3041-\u3096]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60)).replace(/\s+/g, '');
const today = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
function toast(msg, ms = 2200) { const t = $('#toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => t.style.display = 'none', ms); }
function modal(html, bind) { $('#modal-body').innerHTML = html; $('#modal').classList.add('on'); if (bind) bind($('#modal-body')); }
function closeModal() { $('#modal').classList.remove('on'); $('#modal-body').innerHTML = ''; }
function confirmBox(msg, okLabel = 'OK', danger = false) {
  return new Promise(res => modal(`<h3>確認</h3><div>${msg}</div><div class="acts"><button data-x="0">やめる</button><button class="${danger ? 'danger' : 'primary'}" data-x="1">${esc(okLabel)}</button></div>`,
    el => { $('[data-x="0"]', el).onclick = () => { closeModal(); res(false); }; $('[data-x="1"]', el).onclick = () => { closeModal(); res(true); }; }));
}
function beep() { if (navigator.vibrate) navigator.vibrate(60); try { const a = new (window.AudioContext || window.webkitAudioContext)(); const o = a.createOscillator(); const g = a.createGain(); o.frequency.value = 1500; g.gain.value = .08; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + .08); setTimeout(() => a.close(), 300); } catch (e) { } }

/* ===== 保存場所（IndexedDB） ===== */
let db;
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('tobi-tanaoroshi', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('kv', { keyPath: 'k' }); d.createObjectStore('lines', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
const tx = (store, mode, fn) => new Promise((res, rej) => { const t = db.transaction(store, mode); const s = t.objectStore(store); const out = fn(s); t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out); t.onerror = () => rej(t.error); });
const kvGet = async (k, def) => { const r = await tx('kv', 'readonly', s => s.get(k)); return r ? r.v : def; };
const kvSet = (k, v) => tx('kv', 'readwrite', s => s.put({ k, v }));
const lineGetAll = () => tx('lines', 'readonly', s => s.getAll());
const linePut = l => tx('lines', 'readwrite', s => s.put(l));
const lineDel = id => tx('lines', 'readwrite', s => s.delete(id));
const lineClear = () => tx('lines', 'readwrite', s => s.clear());

/* ===== 状態 ===== */
const S = {
  page: 'input',
  set: { staff: '', device: '', session: '', url: '', pass: '', autoSend: true },
  place: '', lastManual: { kind: 'manual_jodai', supplier: '' },
  master: null, products: [], byJan: new Map(), suppliers: [], frames: new Map(),
  rates: [], supRate: new Map(), brandRate: new Map(), supFlag: new Map(), brandFlag: new Map(),
  camId: '', rollLens: {}, lines: [], sentAt: 0, changedAt: 0, sending: false,
};

/* ===== 商品マスタ・掛率 ===== */
function buildMaster() {
  S.products = []; S.byJan = new Map(); S.frames = new Map();
  const m = S.master;
  if (m && m.cols && m.rows) {
    const ci = {}; m.cols.forEach((c, i) => ci[c] = i);
    const g = (r, k) => ci[k] != null ? r[ci[k]] : null;
    m.rows.forEach((r, i) => {
      const p = { i, dept: g(r, 'dept') || '', supplier: g(r, 'supplier') || '', maker: g(r, 'maker') || '', jan: String(g(r, 'jan') || ''), code: g(r, 'code') || '', name: g(r, 'name') || '', jodai: g(r, 'jodai'), gedai: g(r, 'gedai'), rate: g(r, 'rate'), handled: !!g(r, 'handled') };
      p.hay = norm(p.code + ' ' + p.name + ' ' + p.jan + ' ' + p.supplier + ' ' + p.maker);
      S.products.push(p);
      addFrame(p);
      if (p.jan) { const k = normJan(p.jan); if (!S.byJan.has(k)) S.byJan.set(k, []); S.byJan.get(k).push(p); }
    });
  }
  buildSuppliers();
}
// 品番が「商品名｜仕上げ｜サイズ」の形の商品（同志舎の額縁など）は、品番から選べるようにまとめる
function addFrame(p) {
  const parts = String(p.code).split('｜');
  if (parts.length !== 3) return;
  const [base, finish, size] = parts.map(x => x.trim());
  const k = p.supplier + '\t' + base;
  let g = S.frames.get(k);
  if (!g) { g = { key: k, supplier: p.supplier, base, hay: norm(base), cats: [], items: [] }; S.frames.set(k, g); }
  if (p.maker && !g.cats.includes(p.maker)) g.cats.push(p.maker);
  g.items.push({ p, finish, size });
}
function buildRates() {
  S.supRate = new Map(); S.brandRate = new Map(); S.supFlag = new Map(); S.brandFlag = new Map();
  S.rates.forEach(r => {
    if (r.maker) { S.brandRate.set(r.supplier + '\t' + r.maker, r.rate); S.brandFlag.set(r.supplier + '\t' + r.maker, !!r.useRate); }
    else { S.supRate.set(r.supplier, r.rate); S.supFlag.set(r.supplier, !!r.useRate); }
  });
  buildSuppliers();
}
function buildSuppliers() {
  const set = new Set(S.rates.map(r => r.supplier));
  S.products.forEach(p => p.supplier && set.add(p.supplier));
  S.lines.forEach(l => l.supplier && set.add(l.supplier));
  S.suppliers = [...set].sort((a, b) => a.localeCompare(b, 'ja'));
}
function normJan(raw) {
  let s = String(raw || '').replace(/[^0-9]/g, '');
  if (s.length === 12) s = '0' + s; // UPC-A → EAN-13
  return s;
}
// 掛率：商品ごと → ブランド別（仕入先＋メーカー）→ 仕入先の基本
function rateFor(supplier, maker, own) {
  if (own != null) return own;
  const b = S.brandRate.get(supplier + '\t' + maker); if (b != null) return b;
  const s = S.supRate.get(supplier); return s != null ? s : null;
}
// 掛率表で「マスタの下代を使わず掛率で計算」にチェックがあるか（ブランド別 → 仕入先）
function useRateFor(supplier, maker) { const k = supplier + '\t' + maker; return S.brandFlag.has(k) ? S.brandFlag.get(k) : !!S.supFlag.get(supplier); }
// 1行の下代金額（スプレッドシート側と同じ計算）
function valueOf(l) {
  const rate = l.jodai != null ? rateFor(l.supplier, l.maker, l.rate) : null;
  const byRate = () => ({ type: '上代×掛率', rate, unit: l.jodai * rate, amount: Math.round(l.jodai * rate * l.qty) });
  if (l.kind === 'manual_gedai' && l.gedai != null) return { type: '手入力の下代', rate: null, unit: l.gedai, amount: Math.round(l.gedai * l.qty) };
  if (l.gedai != null && l.kind !== 'manual_jodai') {
    if (rate != null && !(l.fix && l.gedai !== l.mGedai) && useRateFor(l.supplier, l.maker)) return byRate();
    return { type: 'マスタの下代', rate: null, unit: l.gedai, amount: Math.round(l.gedai * l.qty) };
  }
  if (l.jodai != null) return rate != null ? byRate() : { type: '掛率未設定', rate: null, unit: null, amount: null };
  return { type: '金額なし', rate: null, unit: null, amount: null };
}
function priceLabel(x) {
  const v = valueOf({ ...x, qty: 1 });
  const j = x.jodai != null ? `上代 ¥${yen(x.jodai)}` : '上代 —';
  const g = v.unit != null ? `下代 ¥${yen(v.unit)}${v.type === '上代×掛率' ? `（×${v.rate}）` : ''}` : `<span class="badge b-warn">${v.type}</span>`;
  return j + '｜' + g + (x.fix ? '<span class="badge b-blue">価格修正</span>' : '');
}

/* ===== 価格の修正（値上げに追いついていないマスタを直す） ===== */
const pkey = x => [x.supplier, x.jan, x.code, x.name].join('\t');
// この端末で直した価格（同じ商品のいちばん新しい修正）
function fixOf(p) {
  let f = null;
  S.lines.forEach(l => { if (l.kind === 'master' && l.fix && pkey(l) === pkey(p) && (!f || l.fixAt > f.fixAt)) f = l; });
  return f;
}
// 今の価格（修正があればそれ、なければマスタ）
function effPrice(p) {
  const f = fixOf(p);
  return f ? { jodai: f.jodai, gedai: f.gedai, fix: true, fixAt: f.fixAt } : { jodai: p.jodai, gedai: p.gedai, fix: false, fixAt: 0 };
}
// 上代・下代の入力欄
function priceFieldsHtml(cur) {
  return `<div class="row" style="margin-top:12px">
      <div class="field grow"><label>上代（税抜・店頭の価格）</label><input id="pf-j" inputmode="decimal" value="${cur.jodai ?? ''}"></div>
      <div class="field grow"><label>下代</label><input id="pf-g" inputmode="decimal" value="${cur.gedai ?? ''}"></div>
    </div><div class="muted" id="pf-note" style="margin:-4px 0 4px"></div>`;
}
function bindPriceFields(el, base, cur) {
  const jEl = $('#pf-j', el), gEl = $('#pf-g', el);
  let gTouched = false;
  const note = () => {
    const j = toNum(jEl.value), g = toNum(gEl.value);
    const rate = rateFor(base.supplier, base.maker, base.rate);
    const changed = j !== base.jodai || g !== base.gedai;
    let t = '';
    if (g == null && j != null) t = rate != null ? `下代は 上代×${rate} ＝ ¥${yen(j * rate)} で計算します` : '<span class="warn">掛率がないので金額に入りません</span>';
    else if (g != null) t = (useRateFor(base.supplier, base.maker) && j != null && rate != null && !gTouched && g === base.gedai) ? `掛率表の設定で 上代×${rate} ＝ ¥${yen(j * rate)} で計算します` : '下代をそのまま使います';
    if (changed) t += `<br><span class="b-blue badge">マスタから修正</span> マスタ：上代 ¥${yen(base.jodai) || '—'}｜下代 ¥${yen(base.gedai) || '—'}`;
    $('#pf-note', el).innerHTML = t;
  };
  jEl.oninput = () => { if (!gTouched && toNum(jEl.value) !== cur.jodai) gEl.value = ''; note(); };
  gEl.oninput = () => { gTouched = true; note(); };
  jEl.onfocus = gEl.onfocus = e => e.target.select();
  note();
  return () => {
    const jodai = toNum(jEl.value), gedai = toNum(gEl.value);
    if (jodai == null && gedai == null) return { error: '上代か下代を入れてください' };
    if ((jodai != null && jodai < 0) || (gedai != null && gedai < 0)) return { error: '価格が正しくありません' };
    return { jodai, gedai, fix: jodai !== base.jodai || gedai !== base.gedai };
  };
}
// 直した価格を、この端末の同じ商品の行すべてに入れる
async function applyFix(base, price) {
  const at = Date.now();
  for (const l of S.lines) {
    if (l.kind !== 'master' || pkey(l) !== pkey(base)) continue;
    if (l.jodai === price.jodai && l.gedai === price.gedai && !!l.fix === price.fix) continue;
    l.jodai = price.jodai; l.gedai = price.gedai; l.fix = price.fix; l.fixAt = price.fix ? at : 0;
    await saveLine(l);
  }
  return at;
}

/* ===== 行の追加・変更 ===== */
async function addLine(l) {
  l.id = uid(); l.at = l.upd = Date.now(); l.place = l.place ?? S.place;
  S.lines.push(l); await linePut(l); markChanged();
}
async function saveLine(l) { l.upd = Date.now(); await linePut(l); markChanged(); }
async function removeLine(l) { S.lines = S.lines.filter(x => x.id !== l.id); await lineDel(l.id); markChanged(); }
function markChanged() { S.changedAt = Date.now(); kvSet('changedAt', S.changedAt); renderHeader(); scheduleSend(); }
const countedQty = p => Math.round(S.lines.filter(l => l.kind === 'master' && l.supplier === p.supplier && l.jan === p.jan && l.code === p.code && l.name === p.name).reduce((a, l) => a + l.qty, 0) * 100) / 100;

/* ===== 送信 ===== */
let sendTimer = null;
function scheduleSend() {
  clearTimeout(sendTimer);
  if (!S.set.autoSend || !S.set.url || !S.set.pass) return;
  sendTimer = setTimeout(() => { if (navigator.onLine) sendAll(false); }, 45000);
}
async function gas(body) {
  const r = await fetch(S.set.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...body, pass: S.set.pass }), redirect: 'follow' });
  if (!r.ok) throw new Error('通信エラー ' + r.status);
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || 'エラー');
  return j;
}
async function sendAll(manual) {
  if (S.sending) return;
  const miss = !S.set.url || !S.set.pass ? '受け口URLと合言葉' : !S.set.session ? '棚卸名' : !S.set.device ? '端末名' : !S.set.staff ? '担当者名' : '';
  if (miss) { if (manual) toast(`設定で「${miss}」を入れてください`, 3000); return; }
  if (!navigator.onLine) { if (manual) toast('インターネットにつながっていません。つながってから送ってください', 3000); return; }
  S.sending = true; renderHeader();
  const startedAt = Date.now();
  try {
    const lines = S.lines.map(l => ({ id: l.id, kind: l.kind, supplier: l.supplier, maker: l.maker, jan: l.jan, code: l.code, name: l.name, jodai: l.jodai, gedai: l.gedai, rate: l.rate, qty: l.qty, place: l.place, at: l.at, fix: !!l.fix, mJodai: l.mJodai ?? null, mGedai: l.mGedai ?? null, fixAt: l.fixAt || 0, note: l.note || '' }));
    const j = await gas({ action: 'upload', session: S.set.session, device: S.set.device, staff: S.set.staff, lines });
    S.sentAt = startedAt; await kvSet('sentAt', S.sentAt);
    if (manual) toast(`送信しました（${j.received}行）`);
  } catch (e) {
    if (manual) modal(`<h3>送信できませんでした</h3><div class="err">${esc(e.message)}</div><div class="muted" style="margin-top:8px">データはこの端末に残っています。電波のよい場所でもう一度送るか、「設定」→「CSV書き出し」で保存してください。</div><div class="acts"><button class="primary" data-x>閉じる</button></div>`, el => $('[data-x]', el).onclick = closeModal);
    else scheduleSend();
  } finally { S.sending = false; renderHeader(); if (S.page === 'list') renderList(); }
}
const unsentCount = () => S.lines.filter(l => l.upd > S.sentAt).length;
const isDirty = () => S.changedAt > S.sentAt;

/* ===== 画面：ヘッダー・切り替え ===== */
function renderHeader() {
  $('#h-sess').textContent = [S.set.session || '棚卸名未設定', S.set.device].filter(Boolean).join('｜');
  const p = $('#h-sync');
  if (S.sending) { p.textContent = '送信中…'; p.className = 'pill'; }
  else if (!S.lines.length && !isDirty()) { p.textContent = '0件'; p.className = 'pill'; }
  else if (isDirty()) { const n = unsentCount(); p.textContent = n ? `未送信 ${n}` : '未送信あり'; p.className = 'pill warn'; }
  else { p.textContent = '送信済 ' + hhmm(S.sentAt); p.className = 'pill'; }
}
function go(page) {
  S.page = page;
  $$('nav button').forEach(b => b.classList.toggle('on', b.dataset.p === page));
  $$('.page').forEach(s => s.classList.toggle('on', s.id === 'p-' + page));
  ({ input: renderInput, list: renderList, sum: renderSum, set: renderSettings })[page]();
  window.scrollTo(0, 0);
}

/* ===== 画面：入力 ===== */
function renderInput() {
  const el = $('#p-input');
  const noMaster = !S.products.length;
  const recent = S.lines.slice(-5).reverse();
  el.innerHTML = `
    ${noMaster ? `<div class="card warn">商品マスタがまだ入っていません。「設定」→「マスタと掛率を更新」を押してください。（マスタなしでも手入力はできます）</div>` : ''}
    ${!S.set.staff || !S.set.session ? `<div class="card warn">「設定」で担当者名・棚卸名・端末名を入れてください。</div>` : ''}
    <div class="card">
      <div class="field"><label>売り場（任意・続けて同じ場所を使います）</label><input id="in-place" value="${esc(S.place)}" placeholder="例：2階 油絵具の棚"></div>
      <button class="primary big" id="in-scan">📷 バーコードを読む</button>
      ${S.frames.size ? `<button class="big" id="in-frame" style="margin-top:8px">🖼 額縁を品番から選ぶ</button>` : ''}
      <div class="row" style="margin-top:10px">
        <input id="in-q" class="grow" placeholder="JAN・品番・商品名で探す" enterkeyhint="search" autocomplete="off">
      </div>
      <div class="muted" style="margin-top:4px">USB・Bluetoothのバーコードリーダーは、この欄に読ませてください。</div>
      <ul class="list" id="in-res"></ul>
      <button style="width:100%;margin-top:10px" id="in-manual">＋ マスタにない商品を手入力</button>
    </div>
    ${recent.length ? `<div class="card"><h2>最近の登録</h2><ul class="list">${recent.map(l => lineLi(l)).join('')}</ul></div>` : ''}`;
  $('#in-place').onchange = e => { S.place = e.target.value.trim(); kvSet('place', S.place); };
  $('#in-scan').onclick = openScanner;
  if ($('#in-frame')) $('#in-frame').onclick = () => framePicker();
  $('#in-manual').onclick = () => manualForm({});
  const q = $('#in-q');
  let tm;
  q.oninput = () => { clearTimeout(tm); tm = setTimeout(() => showSearch(q.value), 200); };
  q.onkeydown = e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = q.value.trim();
    if (/^\d{8,14}$/.test(v)) { q.value = ''; $('#in-res').innerHTML = ''; handleCode(v, false); }
    else showSearch(v);
  };
  $$('#p-input .list li[data-id]').forEach(li => li.onclick = () => editLine(S.lines.find(l => l.id === li.dataset.id)));
}
function searchProducts(q) {
  q = q.trim().toLowerCase(); if (!q) return [];
  const jan = normJan(q);
  if (/^\d{8,14}$/.test(q) && S.byJan.has(jan)) return S.byJan.get(jan);
  const words = q.split(/\s+/).map(norm).filter(Boolean);
  const out = [];
  for (const p of S.products) {
    if (words.every(w => p.hay.includes(w))) { out.push(p); if (out.length >= 300) break; }
  }
  out.sort((a, b) => (b.handled - a.handled));
  return out.slice(0, 60);
}
function productLi(p) {
  const c = countedQty(p);
  return `<li data-pi="${p.i}"><div class="nm"><div>${esc(p.name)}${p.handled ? '<span class="badge b-ok">取扱中</span>' : ''}${c ? `<span class="badge b-blue">数えた ${c}</span>` : ''}</div>
    <div class="muted">${esc(p.supplier)}${p.maker && p.maker !== p.supplier ? '・' + esc(p.maker) : ''}｜${esc(p.code)}｜${priceLabel({ ...p, ...effPrice(p) })}</div></div></li>`;
}
function showSearch(q) {
  const res = $('#in-res'); if (!res) return;
  if (!q.trim()) { res.innerHTML = ''; return; }
  const hits = searchProducts(q);
  res.innerHTML = hits.length ? hits.map(productLi).join('') : `<li class="muted">見つかりません。「マスタにない商品を手入力」から登録できます。</li>`;
  $$('li[data-pi]', res).forEach(li => li.onclick = () => qtyForm(S.products[+li.dataset.pi]));
}
function lineLi(l) {
  const v = valueOf(l);
  const kindB = l.kind === 'manual_jodai' ? '<span class="badge">手入力・上代</span>' : l.kind === 'manual_gedai' ? '<span class="badge">手入力・下代</span>' : l.fix ? '<span class="badge b-blue">価格修正</span>' : '';
  return `<li data-id="${l.id}"><div class="nm"><div>${esc(l.name)}${kindB}${v.amount == null ? `<span class="badge b-warn">${v.type}</span>` : ''}</div>
    <div class="muted">${esc(l.supplier)}${l.code ? '｜' + esc(l.code) : ''}${l.place ? '｜' + esc(l.place) : ''}${l.upd > S.sentAt ? '｜<span class="warn">未送信</span>' : ''}</div>${l.note ? `<div class="muted">📝 ${esc(l.note)}</div>` : ''}</div>
    <div style="text-align:right"><div class="qty">${fmtQty(l.qty)}</div><div class="muted">${v.amount != null ? '¥' + yen(v.amount) : ''}</div></div></li>`;
}
function handleCode(raw, fromCamera) {
  const jan = normJan(raw);
  const hits = S.byJan.get(jan) || [];
  if (hits.length === 1) return qtyForm(hits[0], fromCamera);
  if (hits.length > 1) {
    return panel(`<h3>同じJANの商品が${hits.length}件あります</h3><div class="muted">JAN ${esc(jan)}　当てはまる商品を選んでください</div>
      <ul class="list">${hits.map(productLi).join('')}</ul>
      <div class="acts"><button data-x="0">${fromCamera ? '続けて読む' : 'やめる'}</button></div>`, fromCamera, el => {
      $('[data-x="0"]', el).onclick = () => panelDone(fromCamera);
      $$('li[data-pi]', el).forEach(li => li.onclick = () => qtyForm(S.products[+li.dataset.pi], fromCamera));
    });
  }
  panel(`<h3>マスタにないJANです</h3><div>JAN ${esc(jan || raw)}</div><div class="muted">手入力で商品名と価格を入れて登録できます。</div>
    <div class="acts"><button data-x="0">${fromCamera ? '続けて読む' : 'やめる'}</button><button class="primary" data-x="1">手入力で登録</button></div>`, fromCamera, el => {
    $('[data-x="0"]', el).onclick = () => panelDone(fromCamera);
    $('[data-x="1"]', el).onclick = () => { if (fromCamera) stopScanner(); manualForm({ jan: jan || raw }); };
  });
}

/* 数量入力（マスタの商品） */
function qtyForm(p, fromCamera, after) {
  const c = countedQty(p);
  const cur = effPrice(p);
  const base = { supplier: p.supplier, maker: p.maker, rate: p.rate, jodai: p.jodai, gedai: p.gedai };
  panel(`<h3 style="overflow-wrap:anywhere">${esc(p.name)}</h3>
    <div class="kv"><span>仕入先</span><span>${esc(p.supplier)}${p.maker && p.maker !== p.supplier ? '（' + esc(p.maker) + '）' : ''}</span>
      <span>品番</span><span>${esc(p.code)}</span><span>JAN</span><span>${esc(p.jan)}</span>
      ${c ? `<span>この端末で</span><span><b>${c}</b> 個 数えています（足し算されます）</span>` : ''}
      ${cur.fix ? `<span>価格</span><span><span class="badge b-blue">この端末で修正済み</span></span>` : ''}</div>
    ${priceFieldsHtml(cur)}
    <div class="field" style="margin-top:8px"><label>数量</label>${qtyBox(1)}</div>
    <div class="acts"><button data-x="0">${fromCamera ? '取り消して続ける' : 'やめる'}</button><button class="primary" data-x="1">登録</button></div>`, fromCamera, el => {
    const getPrice = bindPriceFields(el, base, cur);
    const getQ = bindQty(el, () => $('[data-x="1"]', el).click(), { rollKey: pkey(p) });
    const done = () => after ? after() : panelDone(fromCamera);
    $('[data-x="0"]', el).onclick = done;
    $('[data-x="1"]', el).onclick = async () => {
      const { qty, note } = getQ();
      if (!qty || qty < 0) { toast('数量を入れてください'); return; }
      const pr = getPrice(); if (pr.error) return toast(pr.error);
      const changed = pr.jodai !== cur.jodai || pr.gedai !== cur.gedai;
      const fixAt = changed ? await applyFix(p, pr) : cur.fixAt;
      await addLine({ kind: 'master', supplier: p.supplier, maker: p.maker, jan: p.jan, code: p.code, name: p.name, jodai: pr.jodai, gedai: pr.gedai, rate: p.rate, mJodai: p.jodai, mGedai: p.gedai, fix: pr.fix, fixAt: pr.fix ? fixAt : 0, qty, note });
      toast(`登録：${p.name.slice(0, 18)} × ${fmtQty(qty)}${changed ? '（価格を修正）' : ''}`);
      done();
    };
  });
}
// 数量：分数（1/3、2 1/3）や小数も入れられる
function toQty(v) {
  let t = String(v ?? '').trim().replace(/[０-９．／＋]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/\s+/g, ' ');
  if (!t) return null;
  let m = t.match(/^(\d+(?:\.\d+)?)?\s*\+?\s*(\d+)\/(\d+)$/);
  if (m) { const f = +m[3] ? +m[2] / +m[3] : 0; return Math.round(((m[1] ? +m[1] : 0) + f) * 10000) / 10000; }
  const n = toNum(t); return n == null ? null : Math.round(n * 10000) / 10000;
}
const fmtQty = q => q == null ? '' : String(Math.round(q * 100) / 100);
const FRACS = [['1/4', 1 / 4], ['1/3', 1 / 3], ['1/2', 1 / 2], ['2/3', 2 / 3], ['3/4', 3 / 4]];
function qtyBox(v, note = '') {
  return `<div class="qtybox"><button type="button" data-q="-1">−</button><input id="qty" inputmode="decimal" value="${fmtQty(v)}" enterkeyhint="done"><button type="button" data-q="1">＋</button></div>
    <div class="row" style="margin-top:6px;flex-wrap:wrap;gap:6px"><span class="muted">使いかけ</span>${FRACS.map(([l]) => `<button type="button" class="small" data-fr="${l}">${l}</button>`).join('')}<button type="button" class="small" id="q-lenbtn">📏 残りの長さで</button></div>
    <div id="q-len" class="hit" style="display:none;margin-top:8px">
      <div class="row"><div class="field grow"><label>未開封の数</label><input id="ql-n" inputmode="decimal" value="0"></div>
      <div class="field grow"><label>1巻の長さ（m）</label><input id="ql-roll" inputmode="decimal"></div>
      <div class="field grow"><label>残りの長さ（m）</label><input id="ql-rem" inputmode="decimal"></div></div>
      <div class="muted" id="ql-out">1巻の長さと残りの長さを入れてください</div>
    </div>
    <div class="field" style="margin-top:8px"><label>メモ（任意。使いかけの分は自動で入ります）</label><input id="qnote" value="${esc(note)}"></div>`;
}
// opts.rollKey：1巻の長さを覚えておく商品のキー
function bindQty(el, onEnter, opts = {}) {
  const q = $('#qty', el), noteEl = $('#qnote', el);
  let touched = false, autoNote = false, roll = null, exact = null;
  const setNote = t => { if (noteEl.value && !autoNote) return; noteEl.value = t; autoNote = true; };
  $$('[data-q]', el).forEach(b => b.onclick = () => { const n = (exact ?? toQty(q.value) ?? 0) + +b.dataset.q; exact = exact != null ? Math.max(0, n) : null; q.value = fmtQty(Math.max(0, n)); touched = true; if (autoNote) { noteEl.value = ''; autoNote = false; } });
  q.oninput = () => { touched = true; exact = null; if (autoNote) { noteEl.value = ''; autoNote = false; } };
  noteEl.oninput = () => { autoNote = false; };
  $$('[data-fr]', el).forEach(b => b.onclick = () => {
    const f = FRACS.find(x => x[0] === b.dataset.fr);
    const whole = touched ? Math.floor(toQty(q.value) || 0) : 0;
    exact = whole + f[1]; q.value = fmtQty(exact); touched = true;
    setNote(whole ? `${whole}個＋使いかけ${f[0]}` : `使いかけ${f[0]}`);
  });
  const lenBox = $('#q-len', el);
  const rollSaved = opts.rollKey ? S.rollLens[opts.rollKey] : null;
  if (rollSaved) $('#ql-roll', el).value = rollSaved;
  const calcLen = () => {
    const n = toQty($('#ql-n', el).value) || 0, r = toNum($('#ql-roll', el).value), m = toNum($('#ql-rem', el).value);
    if (!r || r <= 0 || m == null || m < 0) { $('#ql-out', el).textContent = '1巻の長さと残りの長さを入れてください'; return; }
    const v = Math.round((n + m / r) * 10000) / 10000; roll = r;
    exact = n + m / r; q.value = fmtQty(v); touched = true;
    $('#ql-out', el).innerHTML = `＝ <b>${fmtQty(v)}</b> 巻として登録します`;
    setNote(`${n ? `未開封${n}＋` : ''}残り${m}m（${r}m巻）`);
  };
  $('#q-lenbtn', el).onclick = () => { lenBox.style.display = lenBox.style.display === 'none' ? '' : 'none'; if (lenBox.style.display === '') setTimeout(() => { const r = $('#ql-roll', el); if (r) (r.value ? $('#ql-rem', el) : r).focus(); }, 50); };
  ['#ql-n', '#ql-roll', '#ql-rem'].forEach(id => $(id, el).oninput = calcLen);
  q.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } };
  q.onfocus = () => q.select();
  setTimeout(() => { q.focus(); q.select(); }, 50);
  return () => {
    let qty = toQty(q.value);
    if (exact != null && fmtQty(exact) === q.value.trim()) qty = Math.round(exact * 10000) / 10000; // 1/3 などは丸めずに持つ
    if (roll && opts.rollKey) { S.rollLens[opts.rollKey] = roll; kvSet('rollLens', S.rollLens); }
    return { qty, note: noteEl.value.trim() };
  };
}

/* 額縁を品番から選ぶ（商品名 → 仕上げ → サイズ → 数量） */
let frameQ = '';
const frameCount = g => Math.round(g.items.reduce((a, it) => a + countedQty(it.p), 0) * 100) / 100;
function framePicker() {
  modal(`<h3>額縁を品番から選ぶ</h3>
    <input id="fp-q" placeholder="品番（商品名）の一部　例：アテネ、ろーと、L型" value="${esc(frameQ)}" autocomplete="off" enterkeyhint="search">
    <div class="muted" style="margin-top:4px">ひらがな・カタカナ、Ⅱ と 2 の違いは気にしなくて大丈夫です。</div>
    <ul class="list" id="fp-res" style="margin-top:6px"></ul>
    <div class="acts"><button data-x="0">閉じる</button></div>`, el => {
    const q = $('#fp-q', el);
    const draw = () => {
      frameQ = q.value;
      const words = q.value.split(/\s+/).map(norm).filter(Boolean);
      const gs = [...S.frames.values()].filter(g => words.every(w => g.hay.includes(w) || norm(g.supplier).includes(w)))
        .sort((a, b) => (frameCount(b) > 0) - (frameCount(a) > 0) || a.base.localeCompare(b.base, 'ja'));
      $('#fp-res', el).innerHTML = gs.length ? gs.slice(0, 80).map(g => { const c = frameCount(g); return `<li data-k="${esc(g.key)}"><div class="nm"><div>${esc(g.base)}${c ? `<span class="badge b-blue">数えた ${c}</span>` : ''}</div>
        <div class="muted">${esc(g.supplier)}｜${g.cats.map(esc).join('・')}｜${g.items.length}種類</div></div><div class="muted">›</div></li>`; }).join('')
        : '<li class="muted">見つかりません</li>';
      $$('li[data-k]', el).forEach(li => li.onclick = () => frameDetail(S.frames.get(li.dataset.k)));
    };
    q.oninput = draw; draw();
    setTimeout(() => { q.focus(); q.select(); }, 60);
    $('[data-x="0"]', el).onclick = () => { closeModal(); if (S.page === 'input') renderInput(); };
  });
}
function frameDetail(g, finish) {
  const finishes = [...new Set(g.items.map(it => it.finish))];
  if (!finishes.includes(finish)) finish = finishes.length === 1 ? finishes[0] : null;
  const fCount = f => Math.round(g.items.filter(it => it.finish === f).reduce((a, it) => a + countedQty(it.p), 0) * 100) / 100;
  let sizesHtml = '<div class="muted">仕上げを選んでください</div>';
  if (finish) {
    const items = g.items.filter(it => it.finish === finish);
    const cats = [...new Set(items.map(it => it.p.maker))];
    sizesHtml = cats.map(cat => `${cats.length > 1 ? `<div class="muted" style="margin:8px 0 4px">${esc(cat || 'その他')}</div>` : ''}<div class="grid">${items.filter(it => it.p.maker === cat).map(it => {
      const c = countedQty(it.p); const pr = effPrice(it.p);
      return `<button data-pi="${it.p.i}" class="${c ? 'counted' : ''}"><b>${esc(it.size)}</b><span>${pr.jodai != null ? '¥' + yen(pr.jodai) : ''}</span>${c ? `<span class="badge b-blue">${c}</span>` : ''}</button>`;
    }).join('')}</div>`).join('');
  }
  modal(`<h3>${esc(g.base)}<span class="badge">${esc(g.supplier)}</span></h3>
    <div class="muted" style="margin-bottom:4px">仕上げ</div>
    <div class="chips">${finishes.map(f => { const c = fCount(f); return `<button data-f="${esc(f)}" class="${f === finish ? 'on' : ''}">${esc(f)}${c ? `（${c}）` : ''}</button>`; }).join('')}</div>
    <div class="muted" style="margin:12px 0 4px">サイズ（上代・税抜）</div>
    ${sizesHtml}
    <div class="acts"><button data-x="back">‹ 品番を選び直す</button><button data-x="0">閉じる</button></div>`, el => {
    $$('[data-f]', el).forEach(b => b.onclick = () => frameDetail(g, b.dataset.f));
    $$('[data-pi]', el).forEach(b => b.onclick = () => qtyForm(S.products[+b.dataset.pi], false, () => frameDetail(g, finish)));
    $('[data-x="back"]', el).onclick = () => framePicker();
    $('[data-x="0"]', el).onclick = () => { closeModal(); if (S.page === 'input') renderInput(); };
  });
}

/* 手入力 */
function manualForm(pre) {
  const st = { kind: pre.kind || S.lastManual.kind, rateEdited: false };
  const sup0 = pre.supplier ?? S.lastManual.supplier;
  modal(`<h3>マスタにない商品を登録</h3>
    <div class="seg" style="margin-bottom:12px"><button data-k="manual_jodai">上代で入れる</button><button data-k="manual_gedai">下代で入れる</button></div>
    <div class="field"><label>仕入先（メーカー）</label><input id="mf-sup" list="mf-sups" value="${esc(sup0)}" placeholder="選ぶか入力"><datalist id="mf-sups">${S.suppliers.map(s => `<option value="${esc(s)}">`).join('')}</datalist></div>
    <div class="field"><label>メーカー・ブランド（任意。丸善のブランドなど）</label><input id="mf-maker" value="${esc(pre.maker || '')}"></div>
    <div class="field"><label>商品名</label><input id="mf-name" value="${esc(pre.name || '')}"></div>
    <div class="row">
      <div class="field grow"><label id="mf-plabel">上代（税抜）</label><input id="mf-price" inputmode="decimal" value="${pre.price ?? ''}"></div>
      <div class="field grow" id="mf-ratebox"><label>掛率</label><input id="mf-rate" inputmode="decimal"></div>
    </div>
    <div class="muted" id="mf-ratenote" style="margin:-4px 0 10px"></div>
    <div class="row">
      <div class="field grow"><label>JAN（任意）</label><input id="mf-jan" inputmode="numeric" value="${esc(pre.jan || '')}"></div>
      <div class="field grow"><label>品番（任意）</label><input id="mf-code" value="${esc(pre.code || '')}"></div>
    </div>
    <div class="field"><label>数量</label>${qtyBox(1)}</div>
    <div class="acts"><button data-x="0">やめる</button><button class="primary" data-x="1">登録</button></div>`, el => {
    const supEl = $('#mf-sup', el), rateEl = $('#mf-rate', el), makerEl = $('#mf-maker', el);
    const autoRate = () => rateFor(supEl.value.trim(), makerEl.value.trim(), null);
    const refresh = () => {
      $$('.seg button', el).forEach(b => b.classList.toggle('on', b.dataset.k === st.kind));
      const isJ = st.kind === 'manual_jodai';
      $('#mf-plabel', el).textContent = isJ ? '上代（税抜）' : '下代';
      $('#mf-ratebox', el).style.display = isJ ? '' : 'none';
      if (!st.rateEdited) rateEl.value = autoRate() ?? '';
      const a = autoRate();
      $('#mf-ratenote', el).innerHTML = !isJ ? '下代はそのまま在庫金額になります（掛率はかけません）。' : a == null ? '<span class="warn">この仕入先の掛率が掛率表にありません。掛率を入れてください。</span>' : st.rateEdited && toNum(rateEl.value) !== a ? `この商品だけの掛率です（掛率表は ${a}）` : '掛率表の掛率です。この商品だけ変えることもできます。';
    };
    $$('.seg button', el).forEach(b => b.onclick = () => { st.kind = b.dataset.k; refresh(); });
    supEl.oninput = makerEl.oninput = refresh;
    rateEl.oninput = () => { st.rateEdited = true; refresh(); };
    refresh();
    const getQ = bindQty(el, () => $('[data-x="1"]', el).click(), { rollKey: 'manual\t' + supEl.value.trim() });
    setTimeout(() => (supEl.value ? $('#mf-name', el) : supEl).focus(), 60);
    $('[data-x="0"]', el).onclick = closeModal;
    $('[data-x="1"]', el).onclick = async () => {
      const supplier = supEl.value.trim(), name = $('#mf-name', el).value.trim(), price = toNum($('#mf-price', el).value), { qty, note } = getQ();
      if (!supplier) return toast('仕入先を入れてください');
      if (!name) return toast('商品名を入れてください');
      if (price == null) return toast(st.kind === 'manual_jodai' ? '上代を入れてください' : '下代を入れてください');
      if (!qty || qty < 0) return toast('数量を入れてください');
      const isJ = st.kind === 'manual_jodai';
      let rate = null;
      if (isJ) {
        const r = toNum(rateEl.value);
        if (r != null && (r <= 0 || r > 1.5)) return toast('掛率は 0.6 のように入れてください');
        if (r != null && r !== autoRate()) rate = r; // 掛率表と同じなら持たない（あとで掛率表を直したとき反映されるように）
      }
      await addLine({ kind: st.kind, supplier, maker: makerEl.value.trim(), jan: normJan($('#mf-jan', el).value), code: $('#mf-code', el).value.trim(), name, jodai: isJ ? price : null, gedai: isJ ? null : price, rate, qty, note });
      S.lastManual = { kind: st.kind, supplier }; kvSet('lastManual', S.lastManual); buildSuppliers();
      closeModal(); toast(`登録：${name.slice(0, 18)} × ${qty}`);
      if (S.page === 'input') renderInput(); else if (S.page === 'list') renderList();
    };
  });
}

/* ===== カメラ ===== */
let scan = null;
// 背面カメラの一覧（Galaxyなどは背面に複数カメラがあり、ピントの合わない広角が選ばれることがある）
async function backCameras() {
  try {
    const ds = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
    const back = ds.filter(d => !/front|user|前面|フロント/i.test(d.label));
    return back.length ? back : ds;
  } catch (e) { return []; }
}
function defaultCamera(cams) {
  const saved = cams.find(c => c.deviceId === S.camId);
  if (saved) return saved;
  // Android（Galaxyなど）は「camera2 0」がふつうの（ピントが合う）メインカメラ
  return cams.find(c => /camera2 0\b/.test(c.label)) || null;
}
async function openScanner() {
  modal(`<h3>バーコード読取</h3>
    <div style="position:relative"><video id="scanv" playsinline muted autoplay></video>
      <div id="scanfocus" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;color:#fff;font-size:13px;text-shadow:0 0 3px #000"></div></div>
    <div class="row" id="scantools" style="margin-top:8px;flex-wrap:wrap"></div>
    <div id="scanmsg" class="muted" style="margin-top:6px">バーコードをカメラに向けてください（15〜20cmくらい離すとピントが合いやすいです）</div>
    <div id="scanpanel"></div>
    <div class="acts" id="scanacts"><button class="primary" data-x="close">終わる</button></div>`, el => $('[data-x="close"]', el).onclick = stopScanner);
  scan = { paused: false, last: '', lastAt: 0 };
  await startCamera();
}
function onScanCode(code) {
  if (!scan || scan.paused) return;
  const now = Date.now(); if (code === scan.last && now - scan.lastAt < 2500) return; scan.last = code; scan.lastAt = now;
  beep(); scan.paused = true; handleCode(code, true);
}
function stopStream() {
  if (!scan) return;
  try { scan.reader?.reset(); } catch (e) { }
  scan.reader = null;
  scan.stream?.getTracks().forEach(t => t.stop());
  scan.stream = null; scan.gen = (scan.gen || 0) + 1;
}
async function startCamera(deviceId) {
  const video = $('#scanv'); if (!video || !scan) return;
  stopStream();
  const gen = scan.gen;
  // Android（標準の読み取り機能あり）は高解像度。iPhone・iPad（ZXingで読む）は重くならないよう以前と同じ解像度
  const native = 'BarcodeDetector' in window;
  const size = native ? { width: { ideal: 1920 }, height: { ideal: 1080 } } : { width: { ideal: 1280 } };
  try {
    let cams = await backCameras();
    let cam = !native ? null : deviceId ? cams.find(c => c.deviceId === deviceId) : defaultCamera(cams);
    const want = cam ? { deviceId: { exact: cam.deviceId }, ...size } : { facingMode: 'environment', ...size };
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: want, audio: false }); }
    catch (e) { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); }
    if (!scan || gen !== scan.gen) { stream.getTracks().forEach(t => t.stop()); return; }
    scan.stream = stream;
    video.srcObject = stream; await video.play();
    const track = stream.getVideoTracks()[0];
    // 許可のあとはカメラ名が読めるので、もう一度一覧を取り直す
    cams = await backCameras();
    scan.cams = cams;
    scan.camId = track.getSettings?.().deviceId || cam?.deviceId || '';
    // ピントを自動で合わせ続ける
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    scan.caps = caps; scan.track = track; scan.torch = false;
    if (native && caps.focusMode && caps.focusMode.includes('continuous')) { try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) { } }
    renderScanTools();
    // 読み取り
    if ('BarcodeDetector' in window) {
      const det = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'] });
      const loop = async () => { if (!scan || gen !== scan.gen) return; if (!scan.paused) { try { const r = await det.detect(video); if (r[0]) onScanCode(r[0].rawValue); } catch (e) { } } setTimeout(loop, 150); };
      loop();
    } else if (window.ZXing) {
      const hints = new Map(); const F = ZXing.BarcodeFormat;
      hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128]);
      const reader = new ZXing.BrowserMultiFormatReader(hints, 250);
      scan.reader = reader;
      reader.decodeFromStream(stream, video, res => { if (res && scan && gen === scan.gen) onScanCode(res.getText()); });
    } else $('#scanmsg').textContent = 'この端末ではバーコード読取が使えません';
  } catch (e) {
    const m = $('#scanmsg'); if (m) m.innerHTML = `<span class="err">カメラを起動できませんでした（${esc(e.name || e.message)}）。カメラの使用を許可してください。</span>`;
  }
}
// カメラ切替・ライト・ズーム・タップでピント合わせ
function renderScanTools() {
  const box = $('#scantools'); if (!box || !scan) return;
  const caps = scan.caps || {}, cams = scan.cams || [];
  const idx = Math.max(0, cams.findIndex(c => c.deviceId === scan.camId));
  const parts = [];
  if (cams.length > 1 && 'BarcodeDetector' in window) parts.push(`<button class="small" id="sc-cam">📷 カメラ切替（${idx + 1}/${cams.length}）</button>`);
  if (caps.torch) parts.push(`<button class="small" id="sc-torch">${scan.torch ? '💡 ライトを消す' : '💡 ライト'}</button>`);
  if (caps.zoom && caps.zoom.max > caps.zoom.min) {
    const cur = scan.track.getSettings?.().zoom ?? caps.zoom.min;
    parts.push(`<label class="row grow" style="min-width:160px;font-size:13px;color:var(--sub)">ズーム<input type="range" id="sc-zoom" min="${caps.zoom.min}" max="${Math.min(caps.zoom.max, 8)}" step="${caps.zoom.step || 0.1}" value="${cur}" style="padding:0"></label>`);
  }
  box.innerHTML = parts.join('');
  const canFocus = ('BarcodeDetector' in window) && caps.focusMode && (caps.focusMode.includes('single-shot') || caps.focusMode.includes('manual'));
  if (canFocus) $('#scanmsg').textContent = 'ぼやけるときは映像をタップするとピントを合わせ直します';
  $('#sc-cam')?.addEventListener('click', async () => {
    const next = cams[(idx + 1) % cams.length];
    S.camId = next.deviceId; kvSet('camId', S.camId);
    toast(`カメラ ${(idx + 1) % cams.length + 1} に切り替えます`);
    await startCamera(next.deviceId);
  });
  $('#sc-torch')?.addEventListener('click', async () => {
    try { scan.torch = !scan.torch; await scan.track.applyConstraints({ advanced: [{ torch: scan.torch }] }); } catch (e) { scan.torch = false; toast('ライトを使えませんでした'); }
    renderScanTools();
  });
  $('#sc-zoom')?.addEventListener('input', e => { scan.track.applyConstraints({ advanced: [{ zoom: +e.target.value }] }).catch(() => { }); });
  const video = $('#scanv');
  video.onclick = async ev => {
    if (!scan?.track || !canFocus) return;
    const r = video.getBoundingClientRect();
    const pt = { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height };
    const f = $('#scanfocus'); f.textContent = 'ピント合わせ中…';
    try {
      const adv = { focusMode: caps.focusMode.includes('single-shot') ? 'single-shot' : 'continuous' };
      if (caps.pointsOfInterest !== undefined) adv.pointsOfInterest = [pt];
      await scan.track.applyConstraints({ advanced: [adv] });
      setTimeout(() => { scan?.track?.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => { }); }, 1500);
    } catch (e) { }
    setTimeout(() => { if (f) f.textContent = ''; }, 1200);
  };
}
function stopScanner() {
  stopStream(); scan = null;
  closeModal();
  if (S.page === 'input') renderInput();
}
// カメラ中ならカメラの下に、そうでなければ画面下から出す
function panel(html, inScanner, bind) {
  if (inScanner && scan && $('#scanpanel')) {
    const p = $('#scanpanel'); p.innerHTML = `<div class="card" style="margin-top:10px">${html}</div>`;
    $('#scanacts').style.display = 'none'; $('#scanmsg').style.display = 'none';
    bind(p); p.scrollIntoView({ block: 'nearest' });
  } else modal(html, bind);
}
function panelDone(inScanner) {
  if (inScanner && scan && $('#scanpanel')) {
    $('#scanpanel').innerHTML = ''; $('#scanacts').style.display = ''; $('#scanmsg').style.display = '';
    $('#scanmsg').textContent = `続けて読めます（この端末 ${S.lines.length}行）`;
    setTimeout(() => { if (scan) scan.paused = false; }, 400);
  } else { closeModal(); if (S.page === 'input') renderInput(); else if (S.page === 'list') renderList(); }
}

/* ===== 画面：一覧 ===== */
function renderList() {
  const el = $('#p-list');
  const total = fmtQty(S.lines.reduce((a, l) => a + l.qty, 0));
  el.innerHTML = `<div class="card">
      <div class="row"><div class="grow"><b>${S.lines.length}</b> 行・<b>${total}</b> 点</div><button class="primary" id="ls-send" ${S.sending ? 'disabled' : ''}>ドライブに送信</button></div>
      <div class="muted" style="margin-top:6px">${S.sentAt ? '最終送信 ' + hhmm(S.sentAt) : 'まだ送信していません'}${isDirty() ? '・<span class="warn">送っていない変更があります</span>' : ''}${S.set.autoSend && S.set.url ? '（ネットにつながっていれば自動で送ります）' : ''}</div>
      <input id="ls-q" style="margin-top:10px" placeholder="一覧の中を探す（商品名・仕入先・売り場）" autocomplete="off">
    </div>
    <div class="card"><ul class="list" id="ls-list"></ul></div>`;
  $('#ls-send').onclick = () => sendAll(true);
  const draw = () => {
    const q = $('#ls-q').value.trim().toLowerCase();
    let ls = S.lines.slice().reverse();
    if (q) ls = ls.filter(l => (l.name + ' ' + l.supplier + ' ' + l.place + ' ' + l.code + ' ' + l.jan).toLowerCase().includes(q));
    const more = ls.length > 300;
    $('#ls-list').innerHTML = (ls.length ? ls.slice(0, 300).map(lineLi).join('') : '<li class="muted">まだ登録がありません</li>') + (more ? `<li class="muted">ほか ${ls.length - 300} 行（検索で絞り込んでください）</li>` : '');
    $$('#ls-list li[data-id]').forEach(li => li.onclick = () => editLine(S.lines.find(l => l.id === li.dataset.id)));
  };
  $('#ls-q').oninput = draw; draw();
}
function editLine(l) {
  if (!l) return;
  const manual = l.kind !== 'master';
  const isJ = l.kind === 'manual_jodai';
  modal(`<h3>登録の修正</h3>
    ${manual ? `<div class="field"><label>仕入先</label><input id="el-sup" list="el-sups" value="${esc(l.supplier)}"><datalist id="el-sups">${S.suppliers.map(s => `<option value="${esc(s)}">`).join('')}</datalist></div>
      <div class="field"><label>商品名</label><input id="el-name" value="${esc(l.name)}"></div>
      <div class="row"><div class="field grow"><label>${isJ ? '上代（税抜）' : '下代'}</label><input id="el-price" inputmode="decimal" value="${isJ ? l.jodai ?? '' : l.gedai ?? ''}"></div>
      ${isJ ? `<div class="field grow"><label>この商品だけの掛率（空欄＝掛率表）</label><input id="el-rate" inputmode="decimal" value="${l.rate ?? ''}" placeholder="${rateFor(l.supplier, l.maker, null) ?? '未設定'}"></div>` : ''}</div>`
      : `<div style="font-weight:700;overflow-wrap:anywhere">${esc(l.name)}</div><div class="muted">${esc(l.supplier)}｜${esc(l.code)}｜JAN ${esc(l.jan)}</div>${priceFieldsHtml(l)}<div class="muted">価格を直すと、この端末の同じ商品の行もすべて直ります。</div>`}
    <div class="field" style="margin-top:10px"><label>売り場</label><input id="el-place" value="${esc(l.place || '')}"></div>
    <div class="field"><label>数量</label>${qtyBox(l.qty, l.note || '')}</div>
    <div class="muted">登録 ${hhmm(l.at)}</div>
    <div class="acts"><button class="danger" data-x="del">削除</button><span class="grow"></span><button data-x="0">やめる</button><button class="primary" data-x="1">保存</button></div>`, el => {
    const mBase = { supplier: l.supplier, maker: l.maker, rate: l.rate, jodai: l.mJodai !== undefined ? l.mJodai : l.jodai, gedai: l.mGedai !== undefined ? l.mGedai : l.gedai };
    const getPrice = manual ? null : bindPriceFields(el, mBase, l);
    const getQ = bindQty(el, () => $('[data-x="1"]', el).click(), { rollKey: manual ? 'manual\t' + l.supplier : pkey(l) });
    $('[data-x="0"]', el).onclick = closeModal;
    $('[data-x="del"]', el).onclick = async () => { if (!(await confirmBox(`「${esc(l.name)}」× ${fmtQty(l.qty)} を削除します。`, '削除', true))) return editLine(l); await removeLine(l); toast('削除しました'); refreshPage(); };
    $('[data-x="1"]', el).onclick = async () => {
      const { qty, note } = getQ();
      if (!qty || qty < 0) return toast('数量を入れてください（消すときは「削除」）');
      if (manual) {
        const name = $('#el-name', el).value.trim(), price = toNum($('#el-price', el).value), sup = $('#el-sup', el).value.trim();
        if (!name || price == null || !sup) return toast('仕入先・商品名・価格を入れてください');
        l.name = name; l.supplier = sup;
        if (isJ) { l.jodai = price; const r = toNum($('#el-rate', el).value); if (r != null && (r <= 0 || r > 1.5)) return toast('掛率は 0.6 のように入れてください'); l.rate = r; } else l.gedai = price;
      }
      if (!manual) {
        const pr = getPrice(); if (pr.error) return toast(pr.error);
        if (l.mJodai === undefined) { l.mJodai = mBase.jodai; l.mGedai = mBase.gedai; }
        if (pr.jodai !== l.jodai || pr.gedai !== l.gedai) await applyFix(l, pr);
      }
      l.qty = qty; l.note = note; l.place = $('#el-place', el).value.trim();
      await saveLine(l); closeModal(); toast('保存しました'); refreshPage();
    };
  });
}
function refreshPage() { ({ input: renderInput, list: renderList, sum: renderSum, set: renderSettings })[S.page](); }

/* ===== 画面：集計（この端末） ===== */
function summarize(lines) {
  const t = { m: 0, r: 0, h: 0, ng: [], qty: 0 }; const by = new Map();
  const key = { 'マスタの下代': 'm', '上代×掛率': 'r', '手入力の下代': 'h' };
  lines.forEach(l => {
    const v = valueOf(l); t.qty += l.qty;
    const s = by.get(l.supplier) || { sum: 0, ng: 0, qty: 0 }; s.qty += l.qty;
    if (key[v.type]) { t[key[v.type]] += v.amount; s.sum += v.amount; } else { t.ng.push(l); s.ng += l.qty; }
    by.set(l.supplier, s);
  });
  return { t, by: [...by.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ja')) };
}
function renderSum() {
  const { t, by } = summarize(S.lines);
  $('#p-sum').innerHTML = `<div class="card">
      <h2>この端末の集計</h2>
      <div class="muted">在庫金額（下代合計）</div><div class="total">¥${yen(t.m + t.r + t.h)}</div>
      <div class="kv" style="font-size:14px;margin-top:4px"><span>内訳：下代（マスタ・修正）</span><span>¥${yen(t.m)}</span><span>内訳：上代×掛率</span><span>¥${yen(t.r)}</span><span>内訳：手入力の下代</span><span>¥${yen(t.h)}</span></div>
      <div class="muted">${S.lines.length}行・${fmtQty(t.qty)}点</div>
      ${t.ng.length ? `<div class="warn" style="margin-top:8px">掛率がない・金額がない行が ${t.ng.length} 行あり、金額に入っていません。<button class="small" id="sm-ng">見る</button></div>` : ''}
      <div class="muted" style="margin-top:10px">全部の端末を合わせた金額は、Googleドライブのスプレッドシート「集計」シートで見られます（各端末が送信すると自動で作り直されます）。</div>
    </div>
    <div class="card"><h2>仕入先ごと</h2>
      <table><tr><th>仕入先</th><th class="num">数量</th><th class="num">下代合計</th></tr>
      ${by.map(([sup, s]) => `<tr><td>${esc(sup)}${s.ng ? ' <span class="badge b-warn">未設定' + fmtQty(s.ng) + '</span>' : ''}<div class="muted">掛率 ${rateFor(sup, '', null) ?? '—'}${S.supFlag.get(sup) ? '（マスタの下代を使わない）' : ''}</div></td><td class="num">${fmtQty(s.qty)}</td><td class="num"><b>${yen(s.sum)}</b></td></tr>`).join('') || '<tr><td colspan="3" class="muted">まだ登録がありません</td></tr>'}
      </table></div>`;
  const b = $('#sm-ng'); if (b) b.onclick = () => modal(`<h3>金額に入っていない行</h3><ul class="list">${t.ng.map(lineLi).join('')}</ul><div class="muted">仕入先の掛率は、スプレッドシートの「掛率表」で追加・変更できます（変更後「設定」→「マスタと掛率を更新」）。</div><div class="acts"><button class="primary" data-x>閉じる</button></div>`, el => {
    $('[data-x]', el).onclick = closeModal;
    $$('li[data-id]', el).forEach(li => li.onclick = () => editLine(S.lines.find(l => l.id === li.dataset.id)));
  });
}

/* ===== 画面：設定 ===== */
function renderSettings() {
  const m = S.master;
  $('#p-set').innerHTML = `<div class="card"><h2>この端末</h2>
      <div class="field"><label>担当者名</label><input id="st-staff" value="${esc(S.set.staff)}" placeholder="例：山上"></div>
      <div class="field"><label>端末名（端末ごとに違う名前にしてください）</label><input id="st-device" value="${esc(S.set.device)}" placeholder="例：iPad-1、山上iPhone"></div>
      <div class="field"><label>棚卸名（全端末で同じ名前にしてください）</label><input id="st-session" value="${esc(S.set.session)}" placeholder="例：2026年12月棚卸"></div>
    </div>
    <div class="card"><h2>Googleドライブの受け口</h2>
      <div class="field"><label>受け口のURL</label><input id="st-url" value="${esc(S.set.url)}" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off" autocapitalize="off"></div>
      <div class="field"><label>合言葉</label><input id="st-pass" type="password" value="${esc(S.set.pass)}" autocomplete="off" autocapitalize="off"></div>
      <label class="row" style="margin-bottom:10px"><input type="checkbox" id="st-auto" style="width:auto" ${S.set.autoSend ? 'checked' : ''}> ネットにつながっていたら自動で送信する</label>
      <button id="st-ping">つながるか試す</button>
    </div>
    <div class="card"><h2>商品マスタと掛率</h2>
      <div class="muted">${m ? `マスタ：${esc(m.name || '')} ${S.products.length.toLocaleString()}件（${hhmm(m.at)} 読込）` : 'マスタ：まだありません'}<br>掛率表：${S.rates.length}行</div>
      <div class="row" style="margin-top:10px;flex-wrap:wrap"><button class="primary" id="st-master">マスタと掛率を更新</button><button id="st-csv">CSVファイルから読込</button><button id="st-rates">掛率表を見る</button></div>
      <input type="file" id="st-file" accept=".csv,text/csv" style="display:none">
      <div class="muted" style="margin-top:6px">マスタは、発注アプリで「CSV出力」したファイルをドライブの「棚卸マスタ」フォルダに入れると、ここから読めます。</div>
    </div>
    <div class="card"><h2>この端末の棚卸データ</h2>
      <div class="muted">${S.lines.length}行</div>
      <div class="row" style="margin-top:10px;flex-wrap:wrap"><button id="st-export">CSV書き出し</button><button class="danger" id="st-clear">新しい棚卸を始める（データを消す）</button></div>
    </div>
    <div class="muted" style="text-align:center">東美棚卸 v${APP_VERSION}</div>`;
  const bind = (id, key, trim = true) => $(id).onchange = e => { S.set[key] = trim ? e.target.value.trim() : e.target.value; kvSet('settings', S.set); renderHeader(); };
  bind('#st-staff', 'staff'); bind('#st-device', 'device'); bind('#st-session', 'session'); bind('#st-url', 'url'); bind('#st-pass', 'pass', false);
  $('#st-auto').onchange = e => { S.set.autoSend = e.target.checked; kvSet('settings', S.set); };
  $('#st-ping').onclick = async () => {
    if (!S.set.url || !S.set.pass) return toast('URLと合言葉を入れてください');
    try { await gas({ action: 'ping' }); toast('つながりました'); } catch (e) { toast('つながりません：' + e.message, 4000); }
  };
  $('#st-master').onclick = updateFromDrive;
  $('#st-csv').onclick = () => $('#st-file').click();
  $('#st-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importMasterCSV(f); };
  $('#st-rates').onclick = () => modal(`<h3>掛率表</h3><div class="muted">変更はスプレッドシートの「掛率表」シートで行い、そのあと「マスタと掛率を更新」を押してください。</div>
    <table style="margin-top:8px"><tr><th>仕入先</th><th>メーカー</th><th class="num">掛率</th><th>下代</th></tr>${S.rates.map(r => `<tr><td>${esc(r.supplier)}</td><td>${esc(r.maker)}</td><td class="num">${r.rate ?? '<span class="warn">未設定</span>'}</td><td>${r.useRate ? '<span class="badge b-blue">掛率で計算</span>' : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">まだ読み込んでいません</td></tr>'}</table>
    <div class="acts"><button class="primary" data-x>閉じる</button></div>`, el => $('[data-x]', el).onclick = closeModal);
  $('#st-export').onclick = exportCSV;
  $('#st-clear').onclick = async () => {
    const warn = isDirty() ? '<div class="err" style="margin-top:6px">まだ送信していない変更があります。先に送信するか、CSV書き出しをしてください。</div>' : '';
    if (!(await confirmBox(`この端末の棚卸データ ${S.lines.length}行 を消して、新しい棚卸を始めます。スプレッドシートに送ったデータは消えません。${warn}`, '消す', true))) return;
    await lineClear(); S.lines = []; S.sentAt = 0; S.changedAt = 0; await kvSet('sentAt', 0); await kvSet('changedAt', 0);
    toast('消しました。棚卸名を新しくしてください'); renderSettings(); renderHeader();
  };
}
async function updateFromDrive() {
  if (!S.set.url || !S.set.pass) return toast('先に受け口のURLと合言葉を入れてください', 3000);
  if (!navigator.onLine) return toast('インターネットにつながっていません');
  modal('<h3>読み込み中…</h3><div class="muted">初めてのときは30秒〜1分ほどかかることがあります。</div>');
  try {
    const r = await gas({ action: 'rates' });
    S.rates = r.rates; await kvSet('rates', S.rates); buildRates();
    const m = await gas({ action: 'master', version: S.master?.version || '' });
    if (!m.same) { S.master = { version: m.version, name: m.name, at: Date.now(), ...m.data }; await kvSet('master', S.master); buildMaster(); }
    closeModal(); toast(m.same ? `掛率を更新しました（マスタは最新です）` : `更新しました（商品 ${S.products.length.toLocaleString()}件・掛率 ${S.rates.length}行）`, 3000);
  } catch (e) { closeModal(); toast('読み込めませんでした：' + e.message, 4000); }
  renderSettings();
}

/* ===== CSV ===== */
function parseCSV(t) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
async function readText(file) {
  const buf = await file.arrayBuffer();
  let t = new TextDecoder('utf-8').decode(buf);
  if (t.includes('�')) { try { t = new TextDecoder('shift_jis').decode(buf); } catch (e) { } }
  return t.replace(/^﻿/, '');
}
const MASTER_COLS = [['部門', 'dept'], ['仕入先', 'supplier'], ['メーカー', 'maker'], ['JAN', 'jan'], ['品番', 'code'], ['商品名', 'name'], ['上代', 'jodai'], ['下代', 'gedai'], ['掛率', 'rate'], ['取扱中', 'handled']];
async function importMasterCSV(file) {
  modal('<h3>読み込み中…</h3>');
  try {
    const rows = parseCSV(await readText(file));
    const head = rows[0].map(h => h.trim());
    const idx = MASTER_COLS.map(([jp]) => head.indexOf(jp));
    if (idx[5] < 0) throw new Error('「商品名」の列がありません');
    const list = [];
    for (const r of rows.slice(1)) {
      if (!String(r[idx[5]] || '').trim()) continue;
      list.push(MASTER_COLS.map(([, k], j) => { const v = idx[j] >= 0 ? r[idx[j]] : ''; if (k === 'jodai' || k === 'gedai' || k === 'rate') return toNum(v); if (k === 'handled') return String(v).trim() === '○' ? 1 : 0; return String(v ?? '').trim(); }));
    }
    S.master = { version: 'file:' + file.name + ':' + file.lastModified, name: file.name, at: Date.now(), cols: MASTER_COLS.map(c => c[1]), rows: list };
    await kvSet('master', S.master); buildMaster();
    closeModal(); toast(`商品 ${list.length.toLocaleString()}件 を読み込みました`, 3000);
  } catch (e) { closeModal(); toast('読み込めませんでした：' + e.message, 4000); }
  renderSettings();
}
function csvCell(v) { v = String(v ?? ''); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
async function exportCSV() {
  const kindName = { master: 'マスタ', manual_jodai: '手入力・上代', manual_gedai: '手入力・下代' };
  const head = ['棚卸名', '端末', '担当者', '入力方法', '仕入先', 'メーカー', 'JAN', '品番', '商品名', '上代', '下代', '掛率', '数量', '売り場', '計算方法', '下代金額', '登録日時', '価格修正', 'マスタの上代', 'マスタの下代', 'メモ'];
  const lines = [head.join(',')].concat(S.lines.map(l => { const v = valueOf(l); return [S.set.session, S.set.device, S.set.staff, kindName[l.kind], l.supplier, l.maker, l.jan, l.code, l.name, l.jodai, l.gedai, v.rate, l.qty, l.place, v.type, v.amount, new Date(l.at).toLocaleString('ja-JP'), l.fix ? '○' : '', l.fix ? l.mJodai : '', l.fix ? l.mGedai : '', l.note || ''].map(csvCell).join(','); }));
  const file = new File(['﻿' + lines.join('\r\n')], `棚卸_${S.set.device || '端末'}_${today()}.csv`, { type: 'text/csv' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: file.name }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/* ===== 起動 ===== */
(async function init() {
  db = await openDB();
  S.set = { ...S.set, ...(await kvGet('settings', {})) };
  S.place = await kvGet('place', '');
  S.lastManual = await kvGet('lastManual', S.lastManual);
  S.sentAt = await kvGet('sentAt', 0);
  S.camId = await kvGet('camId', '');
  S.rollLens = await kvGet('rollLens', {});
  S.changedAt = await kvGet('changedAt', 0);
  S.rates = await kvGet('rates', []);
  S.master = await kvGet('master', null);
  S.lines = (await lineGetAll()).sort((a, b) => a.at - b.at);
  buildMaster(); buildRates();
  $$('nav button').forEach(b => b.onclick = () => go(b.dataset.p));
  $('#modal').onclick = e => { if (e.target.id === 'modal' && !scan) closeModal(); };
  window.addEventListener('online', () => { if (isDirty()) scheduleSend(); });
  renderHeader();
  go(S.set.staff && S.set.session && S.set.device ? 'input' : 'set');
  if (navigator.storage?.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
})();
