// ============================================================
// МОДУЛЬ: СПРАВОЧНИК КАТЕГОРИЙ И ОПЕРАЦИЙ МАРШРУТА ✅ [ПОСТАВКА 221]
// Единый источник селектов «Категория» / «Наименование операции»
// «Редактора маршрутов движения детали». Загружается из БД
// (oper_categories → oper_names), редактируется пользователем на
// странице «Категории и операции» (Справочники).
// Раньше списки были захардкожены в routeSteps.js / routeOps.js —
// теперь расширяемы без правки кода.
// ============================================================
import { api, toast } from '../common/utils.js';

export const OperDictionary = {
  // Дерево справочника: [{ id_kategorii, naimenovanie, sort, operations: [...] }]
  categories: [],
  loaded: false,

  // ===== Загрузка справочника из БД (категории + операции → дерево) =====
  async load(force = false) {
    if (OperDictionary.loaded && !force) return;
    const [cats, names] = await Promise.all([
      api('GET', '/api/oper_categories'),
      api('GET', '/api/oper_names')
    ]);
    const byId = new Map();
    (Array.isArray(cats) ? cats : [])
      .sort((a, b) => (a.sort || 0) - (b.sort || 0)
        || String(a.naimenovanie || '').localeCompare(String(b.naimenovanie || ''), 'ru'))
      .forEach(c => byId.set(c.id_kategorii, { ...c, operations: [] }));
    (Array.isArray(names) ? names : [])
      .sort((a, b) => (a.sort || 0) - (b.sort || 0)
        || String(a.naimenovanie || '').localeCompare(String(b.naimenovanie || ''), 'ru'))
      .forEach(n => {
        const cat = byId.get(n.id_kategorii);
        if (cat) cat.operations.push(n);   // осиротевшие операции (категория удалена) не показываем
      });
    OperDictionary.categories = [...byId.values()];
    OperDictionary.loaded = true;
  },

  // ===== Перезагрузка с уведомлением (после правок справочника) =====
  async reload() {
    await OperDictionary.load(true);
  },

  // ===== Заполнить селект категорий (все категории справочника) =====
  fillCategories(selectId) {
    const cmb = document.getElementById(selectId);
    if (!cmb) return;
    cmb.innerHTML = '';
    OperDictionary.categories.forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat.naimenovanie;
      opt.textContent = cat.naimenovanie;
      cmb.appendChild(opt);
    });
  },

  // ===== Заполнить селект операций по выбранной категории =====
  fillOperations(catSelectId, operSelectId) {
    const catName = document.getElementById(catSelectId)?.value;
    const cmbOper = document.getElementById(operSelectId);
    if (!cmbOper) return;
    cmbOper.innerHTML = '';

    const cat = OperDictionary.categories.find(c => c.naimenovanie === catName);
    (cat ? cat.operations : []).forEach(op => {
      const opt = document.createElement('option');
      opt.value = op.naimenovanie;
      opt.textContent = op.naimenovanie;
      cmbOper.appendChild(opt);
    });
  },

  // ===== Категория, которой принадлежит операция (по наименованию) =====
  // Операция уникальна в рамках категории; если наименование встречается
  // в нескольких категориях — берётся первая по порядку справочника.
  // Не найдено — первая категория (поведение «по умолчанию», как раньше).
  getCategoryOf(opName) {
    const name = String(opName || '').trim();
    for (const cat of OperDictionary.categories) {
      if (cat.operations.some(o => o.naimenovanie === name)) return cat.naimenovanie;
    }
    return OperDictionary.categories[0]?.naimenovanie || '';
  },

  // ===== Все наименования операций справочника (по порядку категорий) =====
  allOperationNames() {
    const names = [];
    OperDictionary.categories.forEach(cat => {
      cat.operations.forEach(op => {
        if (!names.includes(op.naimenovanie)) names.push(op.naimenovanie);
      });
    });
    return names;
  }
};
