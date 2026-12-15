// ============================================================
// [ПОСТАВКА 003] public/js/common/chat-images.js
// ИЗОБРАЖЕНИЯ В ПЕРЕПИСКЕ С ТЕХНОЛОГОМ: сжатие на клиенте,
// прикрепление перетаскиванием (drag&drop) и вставкой из буфера
// (Ctrl+V), миниатюры и лайтбокс.
// Используется страницами «Переписка с технологом» (zaprosChat.js)
// и «Вопросы технологу — ответы» (zaprosChatTech.js).
//
// Принцип сжатия (хранение в приемлемом объёме):
//   * файлы ≤ 150 КБ и GIF — уходят как есть (без перекодирования,
//     GIF иначе потерял бы анимацию);
//   * остальные рисуются на canvas: максимальная сторона 1600 px,
//     JPEG (белая подложка вместо прозрачности), качество 0.78 и
//     ниже — пока не получится ≤ ~450 КБ (обычно 100–400 КБ).
// ============================================================

export const CHAT_MAX_IMAGES = 10;          // изображений на вопрос/ответ
const MAX_SIDE = 1600;                      // максимальная сторона, px
const TARGET_BYTES = 450 * 1024;            // цель сжатия
const PASSTHROUGH_BYTES = 150 * 1024;       // мельче — не перекодируем
const INPUT_MAX_BYTES = 25 * 1024 * 1024;   // защита от гигантских файлов

export function fmtBytes(n) {
    if (n == null || isNaN(n)) return '';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' МБ';
    return Math.max(1, Math.round(n / 1024)) + ' КБ';
}

export function isImageFile(f) {
    return !!f && /^image\//.test(f.type || '');
}

function readAsDataURL(file) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(new Error('не удалось прочитать файл'));
        r.readAsDataURL(file);
    });
}

async function loadBitmap(file) {
    if (window.createImageBitmap) {
        try { return await createImageBitmap(file); } catch (_) { /* ниже — через <img> */ }
    }
    return await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('браузер не смог прочитать изображение')); };
        img.src = url;
    });
}

function drawJpeg(src, w, h, quality) {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff';                    // подложка вместо прозрачности
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(src, 0, 0, w, h);
    const dataURL = cv.toDataURL('image/jpeg', quality);
    const bytes = Math.round((dataURL.length - dataURL.indexOf(',') - 1) * 3 / 4);
    return { dataURL, bytes };
}

/**
 * Сжать изображение до приемлемого для хранения объёма.
 * @param {File|Blob} file
 * @returns {Promise<{name: string, data: string, bytes: number}>}
 *   data — dataURL (image/jpeg после сжатия либо исходный dataURL
 *   для мелких файлов и GIF).
 */
export async function compressImageFile(file) {
    const name = file.name || 'изображение';
    if (file.size > INPUT_MAX_BYTES) {
        throw new Error(`«${name}» слишком большой (${fmtBytes(file.size)})`);
    }
    // Мелкие и GIF — без перекодирования
    if (file.size <= PASSTHROUGH_BYTES || /image\/gif/i.test(file.type)) {
        const data = await readAsDataURL(file);
        return { name, data, bytes: file.size };
    }
    const bmp = await loadBitmap(file);
    try {
        let scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
        let quality = 0.78;
        let out = drawJpeg(bmp,
            Math.max(1, Math.round(bmp.width * scale)),
            Math.max(1, Math.round(bmp.height * scale)), quality);
        for (let attempt = 0; attempt < 8 && out.bytes > TARGET_BYTES; attempt++) {
            if (quality > 0.5) quality = Math.max(0.5, quality - 0.14);
            else scale *= 0.75;
            out = drawJpeg(bmp,
                Math.max(1, Math.round(bmp.width * scale)),
                Math.max(1, Math.round(bmp.height * scale)), quality);
        }
        // [ПОСТАВКА 003] Если JPEG не меньше оригинала (шумные скриншоты,
        // насыщенные узоры) — оригинал выгоднее и по объёму, и по качеству
        if (out.bytes >= file.size) {
            const data = await readAsDataURL(file);
            return { name, data, bytes: file.size };
        }
        return { name: name.replace(/\.[^.]+$/, '') + '.jpg', data: out.dataURL, bytes: out.bytes };
    } finally {
        if (bmp.close) bmp.close();
    }
}

/**
 * Прикрепление перетаскиванием (dropEl) и вставкой из буфера (pasteEl).
 * onFiles(FileList-подобный массив изображений) вызывается на drop/paste.
 */
export function bindDropPaste({ dropEl, pasteEl, onFiles }) {
    const emit = (files) => {
        const imgs = Array.from(files || []).filter(isImageFile);
        if (imgs.length) onFiles(imgs);
    };
    if (dropEl) {
        ['dragenter', 'dragover'].forEach(ev => dropEl.addEventListener(ev, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropEl.classList.add('chat-img-drag');
        }));
        ['dragleave', 'drop'].forEach(ev => dropEl.addEventListener(ev, (e) => {
            e.preventDefault();
            e.stopPropagation();
            dropEl.classList.remove('chat-img-drag');
            if (ev === 'drop') emit(e.dataTransfer && e.dataTransfer.files);
        }));
    }
    if (pasteEl) {
        pasteEl.addEventListener('paste', (e) => {
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            const files = [];
            for (const it of items) {
                if (it.kind === 'file' && /^image\//.test(it.type)) {
                    const f = it.getAsFile();
                    if (f) files.push(f);
                }
            }
            if (files.length) {
                e.preventDefault();               // не вставляем картинку как текст
                emit(files);
            }
        });
    }
}

/** Миниатюры НЕОТПРАВЛЕННЫХ изображений (dataURL) с кнопкой «убрать». */
export function renderNewImages(box, list, onRemove) {
    if (!box) return;
    box.innerHTML = '';
    const items = list || [];
    box.style.display = items.length ? 'flex' : 'none';
    items.forEach((im, i) => {
        const cell = document.createElement('div');
        cell.className = 'chat-img-thumb';
        const img = document.createElement('img');
        img.src = im.data;
        img.title = im.name || '';
        img.onclick = () => openLightbox(items, i, 'data');
        const del = document.createElement('span');
        del.className = 'chat-img-del';
        del.textContent = '✕';
        del.title = 'Убрать изображение';
        del.onclick = (e) => { e.stopPropagation(); onRemove(i); };
        const cap = document.createElement('div');
        cap.className = 'chat-img-cap';
        cap.textContent = fmtBytes(im.bytes);
        cell.append(img, del, cap);
        box.appendChild(cell);
    });
}

/** Миниатюры СОХРАНЁННЫХ изображений (ssylka — URL на сервере). */
export function renderSavedImages(box, list) {
    if (!box) return;
    box.innerHTML = '';
    const items = list || [];
    box.style.display = items.length ? 'flex' : 'none';
    items.forEach((im, i) => {
        const cell = document.createElement('div');
        cell.className = 'chat-img-thumb';
        const img = document.createElement('img');
        img.src = im.ssylka;
        img.title = im.imya_fayla || '';
        img.onclick = () => openLightbox(items, i, 'ssylka');
        const cap = document.createElement('div');
        cap.className = 'chat-img-cap';
        cap.textContent = fmtBytes(im.razmer);
        cell.append(img, cap);
        box.appendChild(cell);
    });
}

/**
 * Лайтбокс: полноэкранный просмотр с листанием (‹ › / стрелки / Esc,
 * клик по фону — закрыть). Элементы списка: { data } (новые) либо
 * { ssylka } (сохранённые); подпись — name / imya_fayla.
 */
export function openLightbox(list, idx, srcKey = 'data') {
    const items = list || [];
    if (!items.length) return;
    const src = (im) => im[srcKey] || im.data || im.ssylka;
    const overlay = document.createElement('div');
    overlay.className = 'chat-lightbox';
    const img = document.createElement('img');
    img.onclick = (e) => e.stopPropagation();       // по картинке не закрываем
    const cap = document.createElement('div');
    cap.className = 'chat-lightbox-cap';
    const render = () => {
        img.src = src(items[idx]);
        cap.textContent = (items[idx].name || items[idx].imya_fayla || '') +
            (items.length > 1 ? `  ·  ${idx + 1} / ${items.length}` : '');
    };
    const prev = document.createElement('button');
    prev.className = 'chat-lightbox-nav chat-lightbox-prev';
    prev.textContent = '‹';
    prev.title = 'Предыдущее (←)';
    const next = document.createElement('button');
    next.className = 'chat-lightbox-nav chat-lightbox-next';
    next.textContent = '›';
    next.title = 'Следующее (→)';
    prev.onclick = (e) => { e.stopPropagation(); idx = (idx - 1 + items.length) % items.length; render(); };
    next.onclick = (e) => { e.stopPropagation(); idx = (idx + 1) % items.length; render(); };
    if (items.length < 2) { prev.style.display = 'none'; next.style.display = 'none'; }
    const close = () => { document.removeEventListener('keydown', onKey); overlay.remove(); };
    const onKey = (e) => {
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowLeft') prev.click();
        else if (e.key === 'ArrowRight') next.click();
    };
    document.addEventListener('keydown', onKey);
    overlay.onclick = close;
    overlay.append(img, cap, prev, next);
    document.body.appendChild(overlay);
    render();
}
