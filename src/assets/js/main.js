const BASES = ['https://api.tenrai.org/v1', 'https://api.jikan.moe/v4'];
let baseIdx = 0;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const store = {
    get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { } }
};

let fav = store.get('ae_fav', {});
let list = store.get('ae_list', {});
let hist = store.get('ae_hist', []);

const S = { view: 'catalog', page: 1, q: '', genre: '', sort: 'popularity', flt: 'all' };
const STATUS = { plan: 'Запланировано', watching: 'Смотрю', done: 'Просмотрено' };
const AIR = { 'Finished Airing': 'Завершён', 'Currently Airing': 'Выходит сейчас', 'Not yet aired': 'Анонсирован' };

let items = [], pg = null, ctrl = null, timer = null, seen = {};

async function api(path, signal, retry = 1) {
    let r = null;
    for (let i = 0; i < BASES.length; i++) {
        const b = (baseIdx + i) % BASES.length;
        try {
            const res = await fetch(BASES[b] + path, { signal });
            r = res;
            if (res.status >= 500 && i < BASES.length - 1) continue; // пробуем зеркало
            baseIdx = b;
            break;
        } catch (e) {
            if (e.name === 'AbortError') throw e;
            console.warn('API недоступен:', BASES[b], e);
        }
    }
    if (!r) throw new Error('Нет соединения с API (Jikan и зеркало недоступны). Попробуйте VPN или позже.');
    if (r.status === 429 && retry) {
        await new Promise(x => setTimeout(x, 1200));
        return api(path, signal, retry - 1);
    }
    if (!r.ok) {
        throw new Error(
            r.status === 429 ? 'Слишком много запросов к API. Подождите пару секунд.' :
                r.status >= 500 ? `Сервер Jikan временно недоступен (${r.status}).` :
                    `Ошибка запроса (${r.status}).`
        );
    }
    return r.json();
}

const mini = a => ({
    id: a.mal_id,
    title: a.title,
    img: a.images?.jpg?.image_url,
    score: a.score,
    eps: a.episodes,
    genres: (a.genres || []).map(g => g.name)
});

async function load() {
    if (S.view !== 'catalog') return renderStored();
    ctrl?.abort();
    ctrl = new AbortController();
    $('#out').innerHTML = '<div class="state"><div class="spin"></div>Загрузка…</div>';
    $('#pager').innerHTML = '';

    const p = new URLSearchParams({ page: S.page, limit: 24, sfw: true });
    if (S.q) p.set('q', S.q);
    if (S.genre) p.set('genres', S.genre);
    if (S.sort === 'score') { p.set('order_by', 'score'); p.set('sort', 'desc') }
    else { p.set('order_by', 'popularity'); p.set('sort', 'asc') }

    try {
        const d = await api('/anime?' + p, ctrl.signal);
        items = d.data.map(mini);
        pg = d.pagination;
        items.forEach(i => seen[i.id] = i);
        renderGrid(items);
        renderPager();
    } catch (e) {
        if (e.name === 'AbortError') return;
        $('#out').innerHTML = `<div class="state err">⚠ ${esc(e.message)}<br><br><button id="retry">Повторить</button></div>`;
        $('#retry').onclick = load;
    }
}

async function loadGenres() {
    try {
        const d = await api('/genres/anime?filter=genres');
        $('#genre').insertAdjacentHTML('beforeend',
            d.data.sort((a, b) => a.name.localeCompare(b.name))
                .map(g => `<option value="${g.mal_id}">${esc(g.name)}</option>`).join(''));
    } catch { }
}

function card(a) {
    const st = list[a.id]?.status || '';
    return `<article class="card" data-id="${a.id}">
    <div class="poster"><img loading="lazy" src="${esc(a.img)}" alt="${esc(a.title)}">
      <button class="fav ${fav[a.id] ? 'on' : ''}" data-fav="${a.id}" title="В избранное">${fav[a.id] ? '♥' : '♡'}</button>
      <span class="score">★ ${a.score ?? '—'}</span></div>
    <div class="info"><div class="title">${esc(a.title)}</div>
      <div class="meta">${esc(a.genres.slice(0, 3).join(', ') || 'Без жанров')}</div>
      <div class="meta">Эпизодов: ${a.eps ?? '?'}</div>
      <select data-st="${a.id}"><option value="">+ В список</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === st ? 'selected' : ''}>${v}</option>`).join('')}</select>
    </div></article>`;
}

function renderGrid(arr) {
    $('#out').innerHTML = arr.length
        ? `<div class="grid">${arr.map(card).join('')}</div>`
        : '<div class="state">Ничего не найдено</div>';
}

function renderPager() {
    const el = $('#pager');
    if (!pg || pg.last_visible_page <= 1) { el.innerHTML = ''; return }
    const c = pg.current_page, last = pg.last_visible_page;
    let a = Math.max(1, c - 2), b = Math.min(last, a + 4);
    a = Math.max(1, b - 4);
    let h = `<button data-p="${c - 1}" ${c <= 1 ? 'disabled' : ''}>←</button>`;
    if (a > 1) h += `<button data-p="1">1</button>${a > 2 ? '<span>…</span>' : ''}`;
    for (let i = a; i <= b; i++) h += `<button data-p="${i}" class="${i === c ? 'on' : ''}">${i}</button>`;
    if (b < last) h += `${b < last - 1 ? '<span>…</span>' : ''}<button data-p="${last}">${last}</button>`;
    h += `<button data-p="${c + 1}" ${!pg.has_next_page ? 'disabled' : ''}>→</button>`;
    el.innerHTML = h;
}

function renderStored() {
    $('#pager').innerHTML = '';
    let arr;
    if (S.view === 'fav') arr = Object.values(fav);
    else arr = Object.values(list).filter(x => S.flt === 'all' || x.status === S.flt).map(x => x.item);
    if (!arr.length) {
        $('#out').innerHTML = `<div class="state">${S.view === 'fav' ? 'В избранном пока пусто' : 'Список пуст'}</div>`;
        return;
    }
    arr.forEach(i => seen[i.id] = i);
    renderGrid(arr);
}

function counts() {
    $('#nf').textContent = Object.keys(fav).length || '';
    $('#nl').textContent = Object.keys(list).length || '';
}

function renderHist() {
    $('#hist').innerHTML = S.view === 'catalog' && hist.length
        ? 'Недавние: ' + hist.map(h => `<button class="chip" data-h="${esc(h)}">${esc(h)}</button>`).join(' ') + ' <button class="chip" data-hc="1">очистить</button>'
        : '';
}

function renderSub() {
    const el = $('#sub');
    el.style.display = S.view === 'list' ? 'flex' : 'none';
    el.innerHTML = [['all', 'Все'], ...Object.entries(STATUS)]
        .map(([k, v]) => `<button class="chip ${S.flt === k ? 'on' : ''}" data-f="${k}">${v}</button>`).join('');
}

function refresh() {
    counts();
    if (S.view === 'catalog') renderGrid(items);
    else renderStored();
}

function toggleFav(id) {
    fav[id] ? delete fav[id] : fav[id] = seen[id];
    store.set('ae_fav', fav);
    refresh();
}

function setStatus(id, v) {
    v ? list[id] = { status: v, item: seen[id] } : delete list[id];
    store.set('ae_list', list);
    refresh();
}

async function openModal(id) {
    const dlg = $('#dlg');
    dlg.innerHTML = '<button class="x" data-close>✕</button><div class="state"><div class="spin"></div>Загрузка…</div>';
    dlg.showModal();
    try {
        const [d, c] = await Promise.all([api(`/anime/${id}/full`), api(`/anime/${id}/characters`)]);
        const a = d.data, m = mini(a);
        seen[id] = m;
        const chars = (c.data || []).sort((x, y) => y.favorites - x.favorites).slice(0, 12);
        const tr = a.trailer?.embed_url ? a.trailer.embed_url.replace('autoplay=1', 'autoplay=0') : '';
        const st = list[id]?.status || '';

        dlg.innerHTML = `<button class="x" data-close>✕</button>
    <div class="mh"><img src="${esc(a.images?.jpg?.large_image_url || m.img)}" alt="">
      <div><h2>${esc(a.title)}</h2><div class="meta">${esc(a.title_japanese || '')}</div>
      <dl><dt>Рейтинг</dt><dd>★ ${a.score ?? '—'} ${a.scored_by ? `(${a.scored_by.toLocaleString('ru')} оценок)` : ''}</dd>
      <dt>Дата выхода</dt><dd>${esc(a.aired?.string || '—')}</dd>
      <dt>Статус</dt><dd>${esc(AIR[a.status] || a.status || '—')}</dd>
      <dt>Студия</dt><dd>${esc((a.studios || []).map(s => s.name).join(', ') || '—')}</dd>
      <dt>Длительность</dt><dd>${esc(a.duration || '—')}</dd>
      <dt>Эпизодов</dt><dd>${a.episodes ?? '?'}</dd>
      <dt>Жанры</dt><dd>${esc(m.genres.join(', ') || '—')}</dd></dl>
      <div class="row"><button data-fav="${id}" id="mf">${fav[id] ? '♥ В избранном' : '♡ В избранное'}</button>
      <select id="ms"><option value="">+ В список</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === st ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div></div>
    <div class="sec"><h3>Описание</h3><p class="syn">${esc(a.synopsis || 'Описание отсутствует.')}</p></div>
    ${chars.length ? `<div class="sec"><h3>Персонажи</h3><div class="chars">${chars.map(x => `<figure><img loading="lazy" src="${esc(x.character.images?.jpg?.image_url)}" alt=""><figcaption>${esc(x.character.name)}<br><span class="meta">${esc(x.role)}</span></figcaption></figure>`).join('')}</div></div>` : ''}
    ${tr ? `<div class="sec"><h3>Трейлер</h3><iframe class="vid" src="${esc(tr)}" allowfullscreen loading="lazy"></iframe></div>` : ''}`;

        $('#ms').onchange = e => setStatus(id, e.target.value);
    } catch (e) {
        dlg.innerHTML = `<button class="x" data-close>✕</button><div class="state err">⚠ ${esc(e.message)}<br><br><button id="rm">Повторить</button></div>`;
        $('#rm').onclick = () => openModal(id);
    }
}

function search(v) {
    S.q = v.trim();
    S.page = 1;
    if (S.q.length >= 2) {
        hist = [S.q, ...hist.filter(h => h.toLowerCase() !== S.q.toLowerCase())].slice(0, 8);
        store.set('ae_hist', hist);
        renderHist();
    }
    load();
}

$('#q').addEventListener('input', e => {
    clearTimeout(timer);
    const v = e.target.value;
    timer = setTimeout(() => search(v), 500);
});
$('#q').addEventListener('keydown', e => {
    if (e.key === 'Enter') { clearTimeout(timer); search(e.target.value) }
});

$('#genre').onchange = e => { S.genre = e.target.value; S.page = 1; load() };
$('#sort').onchange = e => { S.sort = e.target.value; S.page = 1; load() };

$('#tabs').onclick = e => {
    const b = e.target.closest('.tab');
    if (!b) return;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t === b));
    S.view = b.dataset.v;
    $('#ctl').style.display = S.view === 'catalog' ? 'flex' : 'none';
    renderSub();
    renderHist();
    if (S.view === 'catalog') {
        renderGrid(items);
        renderPager();
        if (!items.length) load();
    } else renderStored();
};

$('#sub').onclick = e => {
    const b = e.target.closest('[data-f]');
    if (b) { S.flt = b.dataset.f; renderSub(); renderStored() }
};

$('#hist').onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.hc) { hist = []; store.set('ae_hist', hist); renderHist() }
    else if (b.dataset.h) { $('#q').value = b.dataset.h; search(b.dataset.h) }
};

$('#pager').onclick = e => {
    const b = e.target.closest('[data-p]');
    if (!b || b.disabled) return;
    S.page = +b.dataset.p;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    load();
};

document.addEventListener('click', e => {
    const f = e.target.closest('[data-fav]');
    if (f) {
        e.stopPropagation();
        toggleFav(+f.dataset.fav);
        const m = $('#mf');
        if (m && $('#dlg').open) m.textContent = fav[f.dataset.fav] ? '♥ В избранном' : '♡ В избранное';
        return;
    }
    if (e.target.closest('[data-close]') || e.target === $('#dlg')) { $('#dlg').close(); return }
    if (e.target.closest('[data-st]')) return;
    const c = e.target.closest('.card');
    if (c) openModal(+c.dataset.id);
});

document.addEventListener('change', e => {
    const s = e.target.closest('[data-st]');
    if (s) setStatus(+s.dataset.st, s.value);
});

$('#dlg').addEventListener('close', () => { $('#dlg').innerHTML = ''; refresh() });

counts();
renderHist();
load().then(() => setTimeout(loadGenres, 400));