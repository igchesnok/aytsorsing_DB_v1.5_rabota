// ==== [ПОСТАВКА 028] Блок oplInfo: «№ заказа (дог.)» и «Договор» показывают
// даты в формате dd.mm.yyyy (дата заказа / дата договора); строка
// «Привязано позиций» дополнена СОСТАВОМ позиций: № чертежа, заказ ПТО
// с ШПЗ у каждого заказа (несколько заказов — через «;»; определение
// ШПЗ — как на «Деталях груза» транспортного редактора, helpers/shpz.js)
// и передел позиции из плана. Изменённые блоки помечены [ПОСТАВКА 028].
// ==== [ПОСТАВКА 015] Страница «Оплата работ»: три связанных поля сумм —
// ввод в ЛЮБОЕ из oplSumma («без НДС»), oplNdsSumma («НДС, ₽»),
// oplSummaSNds («Итого с НДС, ₽») пересчитывает остальные два.
// Изменённые блоки ниже помечены [ПОСТАВКА 015].
// ==== [ПОСТАВКА 050] БАГФИКС АВТОРАСЧЁТА распределения платежки: база —
// СТОИМОСТЬ ГОДНЫХ ГРУЗОВОЙ ПОЗИЦИИ (stoim_gpoz = ГОДНЫЕ × цена КП, где
// годные = кол-во ГРУЗОВОЙ ПОЗИЦИИ kolvo_no_br + kolvo_yes_br − не
// оплачиваемый брак: заявленный kolvo_yes_br / зарегистрированный ОТК
// brak_sht (max — не задваивается, как в 049), КРОМЕ допущенного ОТК
// «как годное» — тот оплачивается, как и в вычете [030]), а НЕ stoim_plan
// (кол-во ПО ЗАКАЗУ plan_god_kolvo × цена КП): платёжка привязывается
// именно к грузовым позициям, и когда объём партии отличается от плана
// (отправлено меньше/больше, компенсация брака), кол-во по заказу
// давало неверную базу, а брак получалось «оплатить». Изменены: модалка
// распределения (колонка «Стоимость ₽»), pozPrefill (аванс /
// окончательный расчёт), тексты подсказок (тултип кнопки «⟳
// Автозаполнение» — в payment.html). stoim_plan в таблице позиций НЕ
// тронут (кол-во по заказу × цена — как было). Сервер: stoim_gpoz —
// в oplataRabotRoutes.js GET_POZICII.
// ============================================================
// МОДУЛЬ: ОПЛАТА РАБОТ (✅ T102)
//
// Процесс: оператор выбирает транспортную операцию (фильтры «фирма /
// дата отправки / тип перевозки»), заполняет оплату (акт/УПД, сумма без
// НДС — НДС считается из договора позиций), затем привязывает оплату
// к грузовым позициям документа выбранной операции.
//
// ✅ T104:
//   • РЕЖИМЫ: заголовок таблицы оплат / кнопка «➕» — СОЗДАНИЕ новой
//     оплаты; выделение платежного документа — РЕДАКТИРОВАНИЕ;
//   • обязательные фильтры «Фирма» и «№ зак. дог.» (платежка жёстко
//     привязана к фирме и заказу) — дублируются в форме для информации;
//   • автофильтры по типу оплаты: «аванс» → № эт. = 1; иначе (окончательный
//     расчёт) → тип перевозки «Получение готовой продукции»;
//   • распределение суммы платежки по грузовым позициям ( oplata_poz ):
//     по каждой позиции указывается ЧАСТЬ суммы документа; сумма всех
//     распределений не превышает сумму документа (итого с НДС);
//     позиция может входить в несколько платежек (аванс + окончательный),
//     «Оплачено ₽» позиции — сумма всех платежек позиции.
//
// ✅ T105:
//   • сравнение «Распределено X из Y» — по сумме платежки БЕЗ НДС
//     (НДС и итого с НДС — расчётные величины, показываются рядом);
//   • предзаполнение сумм по позициям (модалка распределения):
//     «аванс» → Стоимость ₽ позиции × % аванса договора (predoplata_pr);
//     «окончательный расчёт» → Стоимость ₽ − оплачено позиции другими
//     платежками (аванс; равно колонке «Оплачено ₽»); кнопка
//     «⟳ Автозаполнение» пересчитывает все поля.
//
// ✅ T106:
//   • вместо «Распределено по позициям» — «НЕ РАСПРЕДЕЛЕНО» (форма и
//     таблица оплат): оператор распределяет свободные средства и должен
//     видеть остаток платежки, который ещё можно распределить
//     (сумма документа без НДС минус распределено);
//   • панель последовательных шагов работы с платежкой (эталон —
//     «Заказы по договорам»):
//     шаг 1 — прикрепить PDF платёжного документа;
//     шаг 2 — аванс: отправить PDF на почту из поля «Email»;
//             окончательный расчёт: дата занесения акта в 1С;
//     шаг 3 (окончательный) — распечатать реестр по шаблону (заглушка);
//     шаг 4 (окончательный) — прикрепить скан подписанного реестра (PDF).
//
// ✅ T107 (платежные документы — главная таблица страницы):
//   • таблицы ПОМЕНЯНЫ МЕСТАМИ: «Платежные документы» (бывшая «Оплаты по
//     выбранной операции») — наверху, рядом с формой (основное назначение
//     страницы — добавление и редактирование платежных документов);
//     «Транспортные операции» — внизу, рядом с грузовыми позициями;
//   • со сброшенными фильтрами таблица «Платежные документы» показывает
//     ВСЕ платежки (привязка списка к выбранной операции больше не нужна);
//   • новые колонки платежки: Фирма, № запр., № зак. дог. (по привязанным
//     позициям — списки через запятую);
//   • фильтры отбирают и платежки (по их позициям), и операции; изменение
//     любого поля фильтра перезагружает ВСЕ таблицы (onFiltersChanged);
//   • клик по заголовку любой таблицы — полный сброс состояния страницы,
//     ВКЛЮЧАЯ ФИЛЬТРЫ, + перезагрузка всех таблиц (onPageReset);
//   • выбор операции больше не сбрасывает выбранную платежку (операция
//     нужна, чтобы видеть и привязывать позиции); без выбранной операции
//     таблица позиций показывает позиции выбранной платежки (GET oplId).
// ============================================================
import { api, toast, esc } from '../common/utils.js';   // [ПОСТАВКА 052] esc — экранирование в таблице экспорта
import { state } from '../common/state.js';
import { VirtualTable } from '../common/virtual-table.js';
import { EditLock, isLocked } from '../common/websocket.js';
// ✅ [ПОСТАВКА 219] баннер блокировки формы: постановка/снятие при
// обновлении блокировок другим клиентом (как на «Запросах на КП»)
import { showLockBanner, removeLockBanner } from '../common/ui/auto-lock.js';
// ✅ [ПОСТАВКА 219] подсветка изменённых полей формы (class field-modified)
import { FormStateManager } from '../common/form-state-manager.js';
// ✅ [ПОСТАВКА 214] шаг 5: модалка предпросмотра письма инженеру — как
// «Согласование запроса технологом» (requests.js, T101)
import { showExcelPreview, buildEmailPreviewHtml } from '../common/excel-preview.js';

const TIP_OPLATY_LABELS = {
    avans: 'Предоплата (аванс)',
    okonchatelny_raschet: 'Окончательный расчёт'
};

// ✅ T104: тип перевозки автофильтра окончательного расчёта
const TIP_AUTO_GOTOVAYA = 'Получение готовой продукции';

// ✅ [ПОСТАВКА 214] тип перевозки автофильтра аванса (шаг 1 маршрута —
// отправка заготовки подрядчику; название — из справочника transport_types)
const TIP_AUTO_ZAGOTOVKA = 'Отправка заготовки';

// деньги: 1234.5 → '1 234.50' (без лишнего — просто 2 знака)
function money(v) {
    if (v === null || v === undefined || v === '') return '';
    const n = parseFloat(v);
    if (!Number.isFinite(n)) return '';
    return n.toFixed(2);
}

// [ПОСТАВКА 028] 'YYYY-MM-DD' → 'DD.MM.YYYY' (регэксп, без new Date —
// без сдвига часового пояса); не-ISO значение возвращается как есть
function fmtDateRu(v) {
    const s = String(v == null ? '' : v).trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}.${m[2]}.${m[1]}` : s;
}

export const OplataRabot = {
    _opers: [],          // транспортные операции (с учётом фильтров)
    _opl: [],            // ✅ T107: все платежные документы (с учётом фильтров)
    _poz: [],            // грузовые позиции выбранной операции
    _rasp: new Map(),    // ✅ T104: распределение текущей оплаты {id_gryz_poz → summa}
    _zakDogDates: null,  // [ПОСТАВКА 028] № заказа → дата заказа (для дат в oplInfo)
    _raspCtx: null,      // ✅ T104: контекст открытой модалки распределения
    mode: null,          // ✅ T104: null | 'create' | 'edit'
    selectedOperId: null,
    selectedOplId: null,

    async init() {
        // ✅ [ПОСТАВКА 219] FormStateManager полей формы оплаты — штатный
        // механизм подсветки изменённых полей (class field-modified, как на
        // «Запросах на КП» / «Формировании плана производства»): при выборе
        // платежки fillFromRow создаёт снимок значений записи; ручное
        // изменение поля подсвечивает его до сохранения или сброса.
        // Расчётные поля (oplNdsSumma/oplSummaSNds — recomputeSums) и
        // readonly «Ставка НДС» (oplNdsRate — вычисляется по договору
        // позиций) в FSM не входят — они не редактируются пользователем.
        OplataRabot._fsm = new FormStateManager({
            fields: [
                { domId: 'oplTipOplaty',         key: 'tip_oplaty',               type: 'select' },
                { domId: 'oplDataPredDok',       key: 'data_predostavleniya_dok', type: 'date' },
                { domId: 'oplNomerAktaUpd',      key: 'nomer_akta_upd',           type: 'text' },
                { domId: 'oplNomerSchetFaktura', key: 'nomer_schet_faktura',      type: 'text' },
                { domId: 'oplSumma',             key: 'summa_k_oplate',           type: 'number' },
                { domId: 'oplPrimechanie',       key: 'primechanie',              type: 'text' },
            ],
            onDirtyChange: () => OplataRabot.updateButtons()
        });
        // Таблица транспортных операций
        // ✅ T103: «№ этапа» и «Тип перевозки» — как в «Текущем плане перевозок»
        // («План перевозок»); короткие названия, расшифровки в тултипах (tip)
        const operCols = [
            { key: 'otgruzka_data', label: 'Дата отправки', width: '100px' },
            { key: 'firma_name', label: 'Фирма', width: '160px' },
            { key: 'nom_shag', label: '№ эт.', width: '60px',
              tip: '№ этапа маршрута (по заявкам, партии которых в операции)' },
            { key: 'tip_perevozki', label: 'Тип перев.', width: '130px',
              tip: 'Тип перевозки — шаг маршрута (по заявкам, партии которых в операции)' },
            { key: 'gruz_name', label: 'Груз', width: '220px' },
            { key: 'poz_count', label: 'Позиций', width: '70px' },
            { key: 'opl_count', label: 'Оплат', width: '60px' },
            { key: 'status', label: 'Статус', width: '110px' }
        ];
        state.tables.oplOpers = new VirtualTable(
            document.getElementById('operTable'), operCols,
            {
                idKey: 'id',
                autoRefreshForm: false, // иначе setData (loadOpers) повторно звал
                                        // onSelectOper -> onHeaderOpl и стирал форму оплаты
                onSelect: r => OplataRabot.onSelectOper(r),
                // ✅ T107: клик по заголовку — сброс ВСЕГО состояния страницы
                // (выбор, форма, ФИЛЬТРЫ) + перезагрузка всех таблиц
                onHeaderClick: () => OplataRabot.onPageReset(),
                getLockInfo: (item) => isLocked('transport_oper', item.id),
                // ✅ [ПОСТАВКА 214] 1-я доработка: операции, уже прикреплённые
                // к ВЫБРАННОЙ платежке, подсвечиваются зелёным (pr_att_marker > 0)
                rowClassName: (item) => (Number(item.pr_att_marker) > 0) ? 'op-attached' : ''
            }
        );

        // ✅ T107: таблица «Платежные документы» (главная) — identification
        // колонки по привязанным позициям: Фирма / № запр. / № зак. дог.
        // ✅ T104: «Не распр. ₽» — остаток суммы документа без распределения
        const oplCols = [
            { key: 'firma_name', label: 'Фирма', width: '140px',
              tip: 'Фирма операции, в которую входят грузовые позиции платежки' },
            { key: 'n_zaprosa', label: '№ запр.', width: '70px',
              tip: '№ запроса(ов) КП грузовых позиций платежки (как в «Плане производства»)' },
            { key: 'zak_dog_list', label: '№ зак. дог.', width: '110px',
              tip: '№ заказа(ов) к договору грузовых позиций платежки' },
            { key: 'tip_oplaty', label: 'Тип оплаты', width: '150px',
              formatter: (v) => TIP_OPLATY_LABELS[v] || v || '' },
            { key: 'nomer_akta_upd', label: '№ акта/УПД', width: '110px' },
            { key: 'nomer_schet_faktura', label: '№ счёт-фактуры', width: '110px' },
            { key: 'data_predostavleniya_dok', label: 'Дата предост. док.', width: '110px' },
            { key: 'summa_k_oplate', label: 'Сумма (без НДС), ₽', width: '120px',
              formatter: (v) => money(v) },
            { key: 'summa_nds', label: 'НДС, ₽', width: '100px',
              formatter: (v) => (v === null || v === undefined) ? '—' : money(v) },
            { key: 'summa_s_nds', label: 'Итого с НДС, ₽', width: '120px',
              formatter: (v) => (v === null || v === undefined) ? '—' : money(v) },
            { key: 'ne_rasp', label: 'Не распр. ₽', width: '100px',
              formatter: (v, row) => money(v),
              tip: '✅ T106: НЕ распределено по позициям, ₽ (сумма платежки без НДС минус распределено) — остаток, который ещё можно распределить' },
            { key: 'poz_count', label: 'Позиций', width: '70px' },
            { key: 'primechanie', label: 'Примечание', width: '160px' }
        ];
        state.tables.oplZapisi = new VirtualTable(
            document.getElementById('oplTable'), oplCols,
            {
                idKey: 'id',
                autoRefreshForm: false, // иначе setData (loadOpl) при пропаже оплаты
                                        // из списка (нет позиций) сбрасывал форму через
                                        // onHeaderClick — терялась выбранная оплата
                onSelect: r => OplataRabot.onSelectOpl(r),
                // ✅ T107: клик по заголовку — сброс ВСЕГО состояния страницы
                // (выбор, форма, ФИЛЬТРЫ) + перезагрузка всех таблиц
                onHeaderClick: () => OplataRabot.onPageReset(),
                getLockInfo: (item) => isLocked('oplata_rabot', item.id),
                // ✅ [ПОСТАВКА 214] 2-я доработка: платежки, ПОЛНОСТЬЮ
                // распределённые по позициям (остаток «Не распр. ₽» ≤ 0.005 ₽
                // и есть хотя бы одна привязка), подсвечиваются зелёным
                rowClassName: (item) => {
                    const ne_rasp = parseFloat(item.ne_rasp);
                    const cnt = parseInt(item.poz_count, 10) || 0;
                    return (cnt > 0 && Number.isFinite(ne_rasp) && ne_rasp <= 0.005) ? 'opl-raspred' : '';
                }
            }
        );

        // Таблица грузовых позиции выбранной операции (multiSelect — отметка
        // позиций документа для привязки к оплате)
        // ✅ T103: короткие названия, расшифровки — в тултипах (tip);
        // ✅ T104: «К опл. ₽» — часть суммы ТЕКУЩЕЙ платежки, отнесённая позиции;
        //          «Оплачено ₽» — сумма ВСЕХ платежек позиции
        const pozCols = [
            { key: 'nomer_chertezha', label: '№ чертежа', width: '120px' },
            { key: 'naimenovanie', label: 'Наименование оснастки', width: '180px' },
            { key: 'kolvo', label: 'Кол-во', width: '60px',
              tip: 'Количество в грузовой позиции (годные + брак)' },
            { key: 'n_zaprosa', label: '№ запр.', width: '70px',
              tip: '№ запроса КП позиции (как в «Плане производства»)' },
            { key: 'zak_po_dog', label: '№ зак. дог.', width: '110px',
              tip: '№ заказа к договору (с датой; как в «Плане производства»)' },
            { key: 'kolvo_zak', label: 'Кол. зак.', width: '70px',
              tip: 'Количество по заказу (= план по позиции)' },
            { key: 'cena_kp', label: 'Цена КП', width: '90px',
              formatter: (v) => money(v),
              tip: 'Стоимость одной детали по лучшему КП, ₽ (без НДС)' },
            { key: 'stoim_plan', label: 'Стоимость ₽', width: '100px',
              formatter: (v) => (v === null || v === undefined) ? '' : money(v),
              tip: 'Стоимость планового количества, ₽ = кол-во по заказу × цена КП' },
            // [ПОСТАВКА 030] брак позиции и сколько снять по фирме за брак:
            // шт брака с решением (списать/вернуть/переделать) × цена КП;
            // «допущено как годное» в вычет не входит
            { key: 'brak_sht', label: 'Брак, шт', width: '70px',
              formatter: (v) => (parseFloat(v) > 0)
                ? { text: String(v), style: { textAlign: 'right', color: '#c62828', fontWeight: '600' } }
                : { text: '', style: { textAlign: 'right' } },
              tip: 'Сколько брака выявлено ОТК по партии позиции (все браки, включая «допущено как годное»)' },
            { key: 'vychet_brak', label: 'Вычет за брак, ₽', width: '110px',
              formatter: (v) => (v !== null && v !== undefined && parseFloat(v) > 0)
                ? { text: money(v), style: { textAlign: 'right', color: '#c62828', fontWeight: '600' } }
                : { text: '', style: { textAlign: 'right' } },
              tip: 'Сколько снять по фирме за брак, ₽ = шт брака с решением (списать / вернуть подрядчику / переделать в ПТО) × цена КП' },
            { key: 'opl_curr', label: 'К опл. ₽', width: '90px',
              formatter: (v, row) => {
                  const s = OplataRabot._rasp.get(row.id);
                  return s ? money(s) : '';
              },
              tip: '✅ T104: из текущей платежки отнесено позиции, ₽ (часть суммы документа)' },
            { key: 'oplacheno', label: 'Оплачено ₽', width: '100px',
              formatter: (v, row) => (parseFloat(v) > 0) ? money(v) : '',
              tip: 'Оплачено по позиции, ₽ (сумма частей ВСЕХ платежек, привязанных к позиции)' },
            { key: 'opl_link', label: 'Оплата (акт/УПД)', width: '150px',
              formatter: (v, row) => (row && row.opl_akty)
                ? { text: row.opl_akty, style: { color: '#1a7f37', fontWeight: '600' } }
                : '' },
            { key: 'nom_dogovor', label: 'Договор', width: '100px' }
        ];
        state.tables.oplPoz = new VirtualTable(
            document.getElementById('pozTable'), pozCols,
            {
                idKey: 'id',
                multiSelect: true,
                onSelectionChange: () => OplataRabot.updateButtons()
            }
        );

        // ✅ T108: кнопки платежных документов — правило всего приложения:
        // «➕» СОЗДАЕТ платежку (режим добавления активируется кликом по
        // заголовку таблицы «Платежные документы»), «💾» ТОЛЬКО сохраняет
        // выбранную платежку (режим редактирования — клик по записи)
        document.getElementById('btnOplAdd').onclick = () => OplataRabot.add();
        document.getElementById('btnOplSave').onclick = () => OplataRabot.save();
        document.getElementById('btnOplDel').onclick = () => OplataRabot.del();

        // Привязка позиций
        document.getElementById('btnPrivyazat').onclick = () => OplataRabot.privyazat();
        document.getElementById('btnOtvyazat').onclick = () => OplataRabot.otvyazat();

        // Обновление списка операций
        document.getElementById('btnReloadOpers').onclick = () => OplataRabot.loadOpers();

        // ✅ T107: выбор/изменение ЛЮБОГО поля фильтров перезагружает ВСЕ
        // состояния таблиц — платежные документы и транспортные операции
        // ✅ [ПОСТАВКА 217] выбор НОВОЙ фирмы — полный сброс страницы под
        //   выбранную фирму (onFirmaChanged): остальные селекты-фильтры,
        //   выбор строк во всех таблицах, позиции и форма оплаты
        document.getElementById('fltFirma').addEventListener('change', () => OplataRabot.onFirmaChanged());
        document.getElementById('fltDataOtgruzki').addEventListener('change', () => OplataRabot.onFiltersChanged());
        document.getElementById('fltTipPerevozki').addEventListener('change', () => OplataRabot.onFiltersChanged());
        // ✅ T104: фильтр «№ эт.» (аванс → № эт. = 1 ставится автоматически)
        document.getElementById('fltNomShag').addEventListener('change', () => OplataRabot.onFiltersChanged());
        document.getElementById('fltZakDog').addEventListener('change', () => OplataRabot.onFiltersChanged());
        document.getElementById('fltZakPTO').addEventListener('change', () => OplataRabot.onFiltersChanged());
        document.getElementById('btnResetFilters').onclick = () => OplataRabot.resetFilters();

        // ✅ T107: кнопка обновления таблицы платежных документов
        document.getElementById('btnReloadOpl').onclick = () => OplataRabot.loadOpl();

        // Пересчёт сумм с НДС при вводе
        document.getElementById('oplSumma').addEventListener('input', () => OplataRabot.recomputeSums());
        // [ПОСТАВКА 015] обратный пересчёт: ввод в «НДС, ₽» и «Итого с НДС, ₽»
        // пересчитывает остальные два поля (три связанных поля сумм)
        document.getElementById('oplNdsSumma').addEventListener('input', () => OplataRabot.recomputeFromNds());
        document.getElementById('oplSummaSNds').addEventListener('input', () => OplataRabot.recomputeFromTotal());

        // ✅ T104: автофильтры по типу оплаты:
        //   «аванс» → № эт. = 1; иначе (окончательный расчёт) → тип перевозки
        //   «Получение готовой продукции»; дальше оператор выбирает операцию сам
        document.getElementById('oplTipOplaty').addEventListener('change', () => OplataRabot.autoFilterByTip());

        // ✅ T104: модалка распределения суммы по позициям
        document.getElementById('raspOk').onclick = () => OplataRabot.raspOk();
        document.getElementById('raspCancel').onclick = () => OplataRabot.raspClose();
        // ✅ T105: пересчёт предзаполненных сумм по типу платежа
        document.getElementById('raspAutofill').onclick = () => OplataRabot.raspPrefill(true);

        // ✅ T106: панель шагов работы с платежкой
        document.getElementById('ost1Attach').onclick = () => document.getElementById('fileOplDoc').click();
        document.getElementById('fileOplDoc').addEventListener('change', e =>
            OplataRabot.uploadStepFile(e.target, 'doc', 'ssylka_doc'));
        document.getElementById('ost1Clear').onclick = () =>
            OplataRabot.clearStepField('ssylka_doc', 'прикреплённый PDF платёжного документа');
        // ✅ [ПОСТАВКА 215] 3-я доработка: ost2Send/ost2Email (старый шаг 2
        // аванса «Отправка документа на почту») удалены — дублировали шаг
        // уведомления; отправка идёт через sendEngineerEmail (ost5Send)
        document.getElementById('ost2Data1s').addEventListener('change', () =>
            OplataRabot.putStep({ data_vneseniya_1s: document.getElementById('ost2Data1s').value || '' }));
        // [ПОСТАВКА 052] экспорт в 1С («Занесение акта в 1С», шаг 2):
        // выбор заказов → строки формы для загрузки счетов → файл
        document.getElementById('ost2OneC').onclick = () => OplataRabot.oneCStart();
        document.getElementById('onecOk').onclick = () => OplataRabot.oneCBuild();
        document.getElementById('onecCancel').onclick = () => OplataRabot.oneCClose('onecModal');
        // [ПОСТАВКА 053] пересборка сохранённого экспорта (новый выбор заказов
        // заменит сохранённый набор)
        document.getElementById('onecRebuild').onclick = () => OplataRabot.oneCRebuild();
        document.getElementById('onecDownload').onclick = () => OplataRabot.oneCDownload();
        document.getElementById('onecClose').onclick = () => OplataRabot.oneCClose('onecResModal');
        document.getElementById('ost3Print').onclick = () => OplataRabot.reestrPrint();
        document.getElementById('ost4Attach').onclick = () => document.getElementById('fileOplReestr').click();
        document.getElementById('fileOplReestr').addEventListener('change', e =>
            OplataRabot.uploadStepFile(e.target, 'reestr', 'ssylka_scan_reestra'));
        document.getElementById('ost4Clear').onclick = () =>
            OplataRabot.clearStepField('ssylka_scan_reestra', 'прикреплённый скан подписанного реестра');
        // ✅ [ПОСТАВКА 214→215] шаг «Уведомление о проведении оплаты»
        // (у аванса — шаг 2): комбобокс Email + отправка + сброс отправки
        document.getElementById('ost5Send').onclick = () => OplataRabot.sendEngineerEmail();
        document.getElementById('ost5Clear').onclick = () => OplataRabot.clearStep5();
        OplataRabot.initStep5EmailCombo();
    },

    // ---------- справочники фильтров ----------
    async loadFilters() {
        try {
            const firmy = await api('GET', '/api/firmy');
            const selF = document.getElementById('fltFirma');
            const curF = selF.value;
            selF.innerHTML = '<option value="">— выберите фирму —</option>';
            (Array.isArray(firmy) ? firmy : []).forEach(f => {
                const opt = document.createElement('option');
                opt.value = f.id_firmy;
                opt.textContent = f.naimenovanie || f.kod || f.id_firmy;
                selF.appendChild(opt);
            });
            if (curF) selF.value = curF;

            const all = await api('GET', '/api/oplata/operatsii');
            const list = Array.isArray(all) ? all : [];

            // ✅ T103: типы перевозок — из шагов маршрута партий операций
            const tips = [...new Set(list
                .flatMap(o => String(o.tip_perevozki || '').split(','))
                .map(s => s.trim()).filter(Boolean))].sort();
            const selT = document.getElementById('fltTipPerevozki');
            const curT = selT.value;
            selT.innerHTML = '<option value="">Все типы</option>';
            tips.forEach(t => {
                const opt = document.createElement('option');
                opt.value = t;
                opt.textContent = t;
                selT.appendChild(opt);
            });
            // ✅ T104: тип автофильтра окончательного расчёта присутствует всегда
            if (!Array.from(selT.options).some(o => o.value === TIP_AUTO_GOTOVAYA)) {
                const opt = document.createElement('option');
                opt.value = TIP_AUTO_GOTOVAYA;
                opt.textContent = TIP_AUTO_GOTOVAYA;
                selT.appendChild(opt);
            }
            if (curT && (tips.includes(curT) || curT === TIP_AUTO_GOTOVAYA)) selT.value = curT;

            // ✅ T104: фильтр «№ эт.» — этапы шагов маршрута операций
            const shagi = [...new Set(list
                .flatMap(o => String(o.nom_shag || '').split(','))
                .map(s => s.trim()).filter(Boolean))]
                .sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0));
            const selS = document.getElementById('fltNomShag');
            const curS = selS.value;
            selS.innerHTML = '<option value="">Все этапы</option>';
            shagi.forEach(s => {
                const opt = document.createElement('option');
                opt.value = s;
                opt.textContent = s;
                selS.appendChild(opt);
            });
            if (curS && shagi.includes(curS)) selS.value = curS;

            // ✅ T104: фильтр «№ зак. дог.» — select по заказам позиций операций
            // [ПОСТАВКА 028] сервер отдаёт пары «№|дата заказа»: опция показывает
            // дату в формате dd.mm.yyyy (value остаётся ЧИСТЫМ номером —
            // серверный GLOB-фильтр по номеру заказа не меняется)
            OplataRabot._zakDogDates = new Map(); // № → дата (для applyOplFilters)
            const seenZ = new Set();
            const zpairs = [];
            list
                .flatMap(o => String(o.zak_dog_list || '').split(','))
                .map(s => s.trim()).filter(Boolean)
                .forEach(pair => {
                    const i = pair.indexOf('|');
                    const num = (i >= 0 ? pair.slice(0, i) : pair).trim();
                    const dat = i >= 0 ? pair.slice(i + 1).trim() : '';
                    if (!num || seenZ.has(num)) return;
                    seenZ.add(num);
                    if (dat && !OplataRabot._zakDogDates.has(num)) {
                        OplataRabot._zakDogDates.set(num, dat);
                    }
                    zpairs.push({ v: num, t: dat ? `${num} от ${fmtDateRu(dat)}` : num });
                });
            zpairs.sort((a, b) => (a.v < b.v ? -1 : 1));
            const selZ = document.getElementById('fltZakDog');
            const curZ = selZ.value;
            selZ.innerHTML = '<option value="">— выберите заказ —</option>';
            zpairs.forEach(p => {
                const opt = document.createElement('option');
                opt.value = p.v;
                opt.textContent = p.t;
                selZ.appendChild(opt);
            });
            if (curZ && seenZ.has(curZ)) selZ.value = curZ;
        } catch (e) {
            console.error('[OplataRabot.loadFilters]', e);
        }
    },

    resetFilters() {
        document.getElementById('fltFirma').value = '';
        document.getElementById('fltDataOtgruzki').value = '';
        document.getElementById('fltTipPerevozki').value = '';
        document.getElementById('fltNomShag').value = '';  // ✅ T104
        document.getElementById('fltZakDog').value = '';   // ✅ T103
        document.getElementById('fltZakPTO').value = '';   // ✅ T103
        OplataRabot.onFiltersChanged();                    // ✅ T107: все таблицы
    },

    // ✅ T107: изменение любого фильтра перезагружает ВСЕ состояния таблиц
    // (платежные документы + транспортные операции); выбранная строка,
    // пропавшая из отфильтрованного списка, сбрасывается внутри load*
    async onFiltersChanged() {
        await Promise.all([OplataRabot.loadOpl(), OplataRabot.loadOpers()]);
        OplataRabot.updateInfo();                          // дубль фильтров в форме
        OplataRabot.updateButtons();
    },

    // ✅ [ПОСТАВКА 217] выбор НОВОЙ фирмы в «Фирме» (fltFirma) — ПОЛНЫЙ
    //   сброс страницы под выбранную фирму (как onPageReset, но фирма
    //   сохраняется):
    //   • остальные селекты/фильтры очищаются — дата отгрузки, тип
    //     перевозки, № эт., № зак. дог., Заказ ПТО (их прежние значения
    //     могли относиться к другой фирме);
    //   • выбор строк во всех таблицах сбрасывается (операции, позиции,
    //     записи платежки), позиции и распределение очищаются;
    //   • форма оплаты возвращается в режим новой оплаты (onHeaderOpl);
    //   • все таблицы перезагружаются — с фильтром только по выбранной
    //     фирме; сохранённый 1С-экспорт тоже сбрасывается.
    async onFirmaChanged() {
        ['fltDataOtgruzki', 'fltTipPerevozki', 'fltNomShag', 'fltZakDog', 'fltZakPTO']
            .forEach(id => { document.getElementById(id).value = ''; });
        OplataRabot.selectedOperId = null;
        OplataRabot.selectedOplId = null;
        state.tables.oplOpers.clearSelection();
        state.tables.oplPoz.clearSelection();
        OplataRabot._poz = [];
        OplataRabot._rasp = new Map();
        OplataRabot._onecSaved = [];          // [ПОСТАВКА 053] сброс сохранённого экспорта
        OplataRabot._onecSavedAt = '';
        state.tables.oplPoz.setData([]);
        document.getElementById('infoOper').textContent = '— не выбрана —';
        OplataRabot.onHeaderOpl();            // форма — в режим новой оплаты
        await Promise.all([OplataRabot.loadOpl(), OplataRabot.loadOpers()]);
        OplataRabot.updateInfo();
        OplataRabot.updateButtons();
    },

    // ✅ T107: полный сброс страницы — клик по заголовку любой таблицы:
    // выбор строк и форма сбрасываются, ФИЛЬТРЫ ОЧИЩАЮТСЯ, все таблицы
    // перезагружаются (со сброшенными фильтрами — все платежки и операции)
    onPageReset() {
        ['fltFirma', 'fltDataOtgruzki', 'fltTipPerevozki', 'fltNomShag', 'fltZakDog', 'fltZakPTO']
            .forEach(id => { document.getElementById(id).value = ''; });
        OplataRabot.selectedOperId = null;
        OplataRabot.selectedOplId = null;
        state.tables.oplOpers.clearSelection();
        state.tables.oplPoz.clearSelection();
        OplataRabot._poz = [];
        OplataRabot._rasp = new Map();
        OplataRabot._onecSaved = [];          // [ПОСТАВКА 053] сброс сохранённого экспорта
        OplataRabot._onecSavedAt = '';
        state.tables.oplPoz.setData([]);
        document.getElementById('infoOper').textContent = '— не выбрана —';
        OplataRabot.onHeaderOpl();          // форма — в режим новой оплаты
        OplataRabot.loadOpl();              // все таблицы — со сброшенными фильтрами
        OplataRabot.loadOpers();
        OplataRabot.updateInfo();
        OplataRabot.updateButtons();
    },

    // ✅ T104: обязательные фильтры платежки — фирма и № зак. дог.
    requiredFiltersReady() {
        return !!(document.getElementById('fltFirma').value &&
                  document.getElementById('fltZakDog').value);
    },

    // ---------- транспортные операции ----------
    async loadOpers() {
        const firma = document.getElementById('fltFirma').value || '';
        const data  = document.getElementById('fltDataOtgruzki').value || '';
        const tip   = document.getElementById('fltTipPerevozki').value || '';
        const shag  = document.getElementById('fltNomShag').value || '';  // ✅ T104
        const zakdog = document.getElementById('fltZakDog').value.trim(); // ✅ T103
        const zakpto = document.getElementById('fltZakPTO').value.trim(); // ✅ T103
        // ✅ [ПОСТАВКА 214] 1-я доработка: при выбранной платежке сервер
        // фильтрует операции — остаются только операции с неприкреплёнными
        // позициями ПЛЮС прикреплённые к этой платежке (pr_att_marker > 0
        // — подсветка зелёным). Без выбранной платежки — все операции.
        // ✅ [ПОСТАВКА 216] 2-я доработка: в режиме СОЗДАНИЯ (клик по
        // заголовку таблиц, платежка не выбрана) сервер показывает только
        // операции с ≥1 неприкреплённой грузовой позицией (createMode=1) —
        // нет смысла выбирать операцию, все позиции которой уже оплачены
        const oplId = OplataRabot.selectedOplId || '';
        const createMode = !oplId ? '1' : '';
        const params = new URLSearchParams();
        if (firma) params.set('firma', firma);
        if (data)  params.set('data', data);
        if (tip)   params.set('tip', tip);
        if (shag)  params.set('nomshag', shag);   // ✅ T104
        if (zakdog) params.set('zakdog', zakdog);
        if (zakpto) params.set('zakpto', zakpto);
        if (oplId) params.set('oplId', oplId);    // ✅ [ПОСТАВКА 214]
        if (createMode) params.set('createMode', createMode); // ✅ [ПОСТАВКА 216]
        const qs = params.toString() ? ('?' + params.toString()) : '';
        const rows = await api('GET', '/api/oplata/operatsii' + qs);
        OplataRabot._opers = Array.isArray(rows) ? rows : [];

        // выбранная операция могла пропасть из-за фильтра
        // (✅ T107: выбранная платежка при этом СОХРАНЯЕТСЯ)
        const still = OplataRabot._opers.find(o => o.id === OplataRabot.selectedOperId);
        if (!still && OplataRabot.selectedOperId !== null) {
            OplataRabot.selectedOperId = null;
            document.getElementById('infoOper').textContent = '— не выбрана —';
            await OplataRabot.loadPoz();   // позиции операции больше не показываем
            if (OplataRabot.mode !== 'edit') {
                document.getElementById('oplNdsRate').value = OplataRabot.rateFromPoz() ?? '';
                OplataRabot.recomputeSums();
            }
        }
        state.tables.oplOpers.setData(OplataRabot._opers);
        OplataRabot.updateButtons();
    },

    // ✅ T107: выбор операции НЕ сбрасывает выбранную платежку — операция
    // нужна, чтобы видеть и привязывать позиции (в режиме создания она
    // определяет позиции будущей платежки и ставку НДС)
    async onSelectOper(row) {
        OplataRabot.selectedOperId = row.id;
        document.getElementById('infoOper').textContent =   // ✅ T103: тип из шага маршрута
            `${row.firma_name || '—'} · ${row.otgruzka_data || ''} · ${row.tip_perevozki || ''}`;
        await OplataRabot.loadPoz();
        if (OplataRabot.mode !== 'edit') {
            OplataRabot.mode = 'create';
            OplataRabot.setFormTitle();
            // ставка НДС для новой оплаты — после загрузки позиций (их договоры)
            document.getElementById('oplNdsRate').value = OplataRabot.rateFromPoz() ?? '';
            OplataRabot.recomputeSums();
        }
        OplataRabot.updateInfo();
        OplataRabot.updateButtons();
    },

    // ---------- платежные документы (✅ T107: ВСЕ, с учётом фильтров) ----------
    async loadOpl() {
        const firma  = document.getElementById('fltFirma').value || '';
        const data   = document.getElementById('fltDataOtgruzki').value || '';
        const tip    = document.getElementById('fltTipPerevozki').value || '';
        const shag   = document.getElementById('fltNomShag').value || '';
        const zakdog = document.getElementById('fltZakDog').value.trim();
        const zakpto = document.getElementById('fltZakPTO').value.trim();
        const params = new URLSearchParams();
        if (firma)  params.set('firma', firma);
        if (data)   params.set('data', data);
        if (tip)    params.set('tip', tip);
        if (shag)   params.set('nomshag', shag);
        if (zakdog) params.set('zakdog', zakdog);
        if (zakpto) params.set('zakpto', zakpto);
        const qs = params.toString() ? ('?' + params.toString()) : '';
        const rows = await api('GET', '/api/oplata/zapisi' + qs);
        OplataRabot._opl = Array.isArray(rows) ? rows : [];
        // выбранная платежка могла пропасть из-за фильтра или быть удалена
        // другим пользователем — форма возвращается в режим новой оплаты
        const still = OplataRabot._opl.find(o => o.id === OplataRabot.selectedOplId);
        if (!still && OplataRabot.selectedOplId !== null) {
            OplataRabot.onHeaderOpl();
        }
        state.tables.oplZapisi.setData(OplataRabot._opl);
        OplataRabot.updateButtons();
        OplataRabot.renderSteps();   // ✅ T106: шаги следуют за данными платежки
    },

    async loadPoz() {
        // ✅ T107: позиции выбранной операции; если операция не выбрана, но
        // выбрана платежка — позиции, привязанные к платежке (GET ?oplId=)
        let qs = '';
        if (OplataRabot.selectedOperId) {
            qs = '?operId=' + encodeURIComponent(OplataRabot.selectedOperId);
        } else if (OplataRabot.selectedOplId) {
            qs = '?oplId=' + encodeURIComponent(OplataRabot.selectedOplId);
        } else {
            OplataRabot._poz = [];
            state.tables.oplPoz.setData([]);
            OplataRabot.updateButtons();
            return;
        }
        const rows = await api('GET', '/api/oplata/pozicii' + qs);
        OplataRabot._poz = Array.isArray(rows) ? rows : [];
        state.tables.oplPoz.setData(OplataRabot._poz);
        OplataRabot.updateButtons();
    },

    // ✅ T104: распределение текущей оплаты по позициям (для колонки «К опл. ₽»)
    async loadRasp() {
        OplataRabot._rasp = new Map();
        if (!OplataRabot.selectedOplId) {
            state.tables.oplPoz.setData(OplataRabot._poz); // перерисовать без «К опл. ₽»
            return;
        }
        try {
            const rows = await api('GET', '/api/oplata/raspredelenie?oplId=' + encodeURIComponent(OplataRabot.selectedOplId));
            (Array.isArray(rows) ? rows : []).forEach(r => OplataRabot._rasp.set(r.id_gryz_poz, parseFloat(r.summa) || 0));
        } catch (e) {
            console.error('[OplataRabot.loadRasp]', e);
        }
        state.tables.oplPoz.setData(OplataRabot._poz); // перерисовать «К опл. ₽»
        OplataRabot.updateInfo(); // строка «Распределено по позициям»
    },

    // ============================================================
    // ✅ T108: подстановка значений колонок выбранной платежки в фильтры
    //   «Фирма» → фильтр «Фирма» (в колонке — название из GROUP_CONCAT,
    //           в фильтре — id_firmy: опция ищется по тексту);
    //   «№ зак. дог.» → фильтр «№ зак. дог.» (первый заказ из списка
    //           платежки; опция добавляется, если ее еще нет).
    // Возвращает true, если фильтры изменились — вызывающий код перезагружает
    // все таблицы (правило страницы: изменение фильтров → все таблицы).
    // ============================================================
    applyOplFilters(row) {
        let changed = false;
        // «Фирма»: кандидаты — полный список (если фирма одна) и первая до запятой
        const selF = document.getElementById('fltFirma');
        const firmaTxt = String((row && row.firma_name) || '').trim();
        if (firmaTxt && selF) {
            const cands = [firmaTxt, firmaTxt.split(',')[0].trim()];
            const opt = Array.from(selF.options).find(o => cands.includes(o.textContent.trim()));
            if (opt && selF.value !== opt.value) { selF.value = opt.value; changed = true; }
        }
        // «№ зак. дог.»: в колонке — список через запятую, фильтр — одно значение
        // [ПОСТАВКА 028] подпись добавляемой опции — с датой заказа (dd.mm.yyyy),
        // если дата известна из списка операций (OplataRabot._zakDogDates)
        const selZ = document.getElementById('fltZakDog');
        const zaks = String((row && row.zak_dog_list) || '').split(',').map(x => x.trim()).filter(Boolean);
        if (zaks.length && selZ) {
            const zak = zaks[0];
            if (!Array.from(selZ.options).some(o => o.value === zak)) {
                const zdat = OplataRabot._zakDogDates && OplataRabot._zakDogDates.get(zak);
                const opt = document.createElement('option');
                opt.value = zak;
                opt.textContent = zdat ? `${zak} от ${fmtDateRu(zdat)}` : zak;
                selZ.appendChild(opt);
            }
            if (selZ.value !== zak) { selZ.value = zak; changed = true; }
        }
        return changed;
    },

    async onSelectOpl(row) {
        OplataRabot.selectedOplId = row.id;
        document.getElementById('oplTipOplaty').value = row.tip_oplaty || '';
        // ✅ [ПОСТАВКА 216] 1-я доработка: тип оплаты созданной платежки
        // НЕ редактируется — селект заблокирован (тип определяет набор
        // фильтров, шаги и адресатов уведомлений; правка «задним числом»
        // приводила бы к несоответствие уже распределённых платежей)
        const selTip = document.getElementById('oplTipOplaty');
        selTip.disabled = true;
        selTip.title = 'Тип оплаты созданной платежки не меняется';
        document.getElementById('oplDataPredDok').value = row.data_predostavleniya_dok || '';
        document.getElementById('oplNomerAktaUpd').value = row.nomer_akta_upd || '';
        document.getElementById('oplNomerSchetFaktura').value = row.nomer_schet_faktura || '';
        document.getElementById('oplSumma').value = (row.summa_k_oplate ?? '') === '' ? '' : row.summa_k_oplate;
        document.getElementById('oplPrimechanie').value = row.primechanie || '';
        document.getElementById('oplNdsRate').value = row.nds_rate != null ? String(row.nds_rate) : '';
        document.getElementById('oplDogInfo').textContent = row.nds_nom_dogovor
            ? `Ставка НДС — из договора №${row.nds_nom_dogovor}.`
            : 'Ставка НДС не определена (у позиций нет договора).';
        OplataRabot.mode = 'edit';                  // ✅ T104: режим РЕДАКТИРОВАНИЯ
        OplataRabot.setFormTitle(row);
        OplataRabot.recomputeSums(row);
        // ✅ [ПОСТАВКА 214] 1-я доработка: при выбранной платежке фильтр
        // «Тип перевозки» применяется ПО ТИПУ ОПЛАТЫ платежки — как
        // автофильтр селекта «Тип оплаты» (autoFilterByTip): аванс →
        // «Получение заготовки» (отправка заготовки подрядчику),
        // окончательный расчёт → «Получение готовой продукции».
        // Т.е. в таблице «Транспортные операции» остаются только операции
        // нужного типа перевозки.
        OplataRabot.applyTipFilterToPerevozki(row.tip_oplaty);
        // ✅ T108: значения колонок «Фирма» и «№ зак. дог.» выбранной платежки
        // подставляются в соответствующие фильтры — все таблицы фильтруются
        // для выбранной платежки (изменение фильтров перезагружает таблицы);
        // сама платежка остается в отфильтрованном списке (ее позиции относятся
        // к подставленным фирме/заказу), выделение строки сохраняется
        const filtersChanged = OplataRabot.applyOplFilters(row);
        // ✅ [ПОСТАВКА 214] всегда перезагружаем операции: выбранная платежка
        // передаётся серверу (oplId) — остаются операции с неприкреплёнными
        // позициями + прикреплённые к этой платежке (подсветка зелёным)
        if (filtersChanged) {
            await Promise.all([OplataRabot.loadOpl(), OplataRabot.loadOpers()]);
        } else {
            await OplataRabot.loadOpers();
        }
        // ✅ T107: без выбранной операции таблица позиций показывает позиции,
        // привязанные к платежке (видно распределение, можно снять привязку);
        // при выбранной операции перезагрузка не нужна — позиции уже на экране
        if (!OplataRabot.selectedOperId) await OplataRabot.loadPoz();
        await OplataRabot.loadRasp();
        await OplataRabot.oneCLoadSaved();   // [ПОСТАВКА 053] сохранённый экспорт платёжки
        // ✅ [ПОСТАВКА 219] снимок значений записи для подсветки изменённых
        // полей (field-modified) и синхронизация блокировки формы: если
        // платёжку редактирует другой клиент — баннер + поля disabled;
        // если блокировка уже снята (другой клиент закончил) — баннер уходит
        // и поля разблокируются БЕЗ перезагрузки страницы
        if (OplataRabot._fsm) OplataRabot._fsm.fillFromRow(row);
        OplataRabot.syncFormLockState();
        OplataRabot.updateInfo();
        OplataRabot.updateButtons();
        OplataRabot.renderSteps();   // ✅ T106: шаги — по выбранной платежке
    },

    // ✅ [ПОСТАВКА 219] СИНХРОНИЗАЦИЯ БЛОКИРОВКИ ФОРМЫ ОПЛАТЫ — как
    // _syncFormLockState на «Запросах на КП» (requests.js):
    // вызывается при выборе платежки, при сбросе формы и при КАЖДОМ
    // обновлении блокировок от сервера (onLocksUpdate → locks_update).
    // Запись заблокирована другим клиентом → баннер «🔒 Запись
    // редактирует: …» + все поля формы disabled; блокировка снята
    // (другим клиентом или истекла) → баннер удаляется, поля
    // разблокируются — форма не остаётся заблокированной до перезагрузки.
    syncFormLockState() {
        const formPanel = document.querySelector('.form-panel.form-wide')
            || document.querySelector('.form-panel');
        if (!formPanel) return;

        const selectedItem = OplataRabot.selectedOplId
            ? (OplataRabot._opl || []).find(o => o.id === OplataRabot.selectedOplId)
            : null;
        if (!selectedItem) {
            // режим новой оплаты (или платежка исчезла из списка) — форма свободна
            removeLockBanner(formPanel);
            formPanel.classList.remove('editing');
            return;
        }

        const locker = isLocked('oplata_rabot', selectedItem.id);
        if (locker) {
            // Запись заблокирована ДРУГИМ пользователем
            showLockBanner(formPanel, locker);
            formPanel.classList.remove('editing');
        } else {
            // Запись свободна (или заблокирована нами)
            removeLockBanner(formPanel);
            if (EditLock.current?.table === 'oplata_rabot' && EditLock.current?.id === selectedItem.id) {
                formPanel.classList.add('editing');
            } else {
                formPanel.classList.remove('editing');
            }
        }
    },

    // ✅ T104: заголовок формы по режиму
    setFormTitle(oplRow) {
        const t = document.getElementById('oplFormTitle');
        if (OplataRabot.mode === 'create') {
            t.textContent = 'Оплата работ — СОЗДАНИЕ новой оплаты';
            t.style.color = '#1a7f37';
        } else if (OplataRabot.mode === 'edit') {
            const num = oplRow && oplRow.nomer_akta_upd ? ` № ${oplRow.nomer_akta_upd}` : '';
            t.textContent = `Оплата работ — РЕДАКТИРОВАНИЕ${num}`;
            t.style.color = '#0b5cad';
        } else {
            t.textContent = 'Оплата работ';
            t.style.color = '';
        }
    },

    // Новая оплата (внутренние сбросы формы):
    // ✅ T104: явный режим СОЗДАНИЯ — форма и выделение сбрасываются полностью
    // (✅ T107: клик по заголовку таблицы выполняет полный сброс страницы
    // onPageReset, включая фильтры;
    // ✅ T108: этот клик по заголовку «Платежных документов» и включает
    // режим добавления — создание выполняет «➕», «💾» только сохраняет
    // выбранную платежку — правило всего приложения)
    onHeaderOpl() {
        OplataRabot.selectedOplId = null;
        OplataRabot.mode = 'create';
        // ✅ [ПОСТАВКА 219] сброс FSM: снимок удаляется (режим новой записи),
        // подсветка изменённых полей очищается; последующие присваивания
        // (расчётная ставка НДС и пр.) идут поверх пустой формы
        if (OplataRabot._fsm) OplataRabot._fsm.clearForm();
        state.tables.oplZapisi.clearSelection();
        state.tables.oplPoz.clearSelection();
        // ✅ [ПОСТАВКА 216] 1-я доработка: в режиме создания тип оплаты
        // выбирается свободно — селект разблокирован
        const selTip = document.getElementById('oplTipOplaty');
        selTip.disabled = false;
        selTip.title = '';
        ['oplTipOplaty', 'oplDataPredDok', 'oplNomerAktaUpd', 'oplNomerSchetFaktura',
         'oplSumma', 'oplPrimechanie', 'oplNdsRate', 'oplNdsSumma', 'oplSummaSNds']
            .forEach(id => { document.getElementById(id).value = ''; });
        OplataRabot._rasp = new Map();
        // ✅ T107: платежка снята — без выбранной операции позиции не показываются
        if (!OplataRabot.selectedOperId) {
            OplataRabot._poz = [];
            state.tables.oplPoz.setData([]);
        }
        document.getElementById('oplNdsRate').value = OplataRabot.rateFromPoz() ?? '';
        document.getElementById('oplDogInfo').textContent = OplataRabot.selectedOperId
            ? 'Ставка НДС определяется по договору грузовых позиций выбранной операции.'
            : 'Сначала выберите транспортную операцию.';
        OplataRabot.setFormTitle();
        OplataRabot.recomputeSums();
        OplataRabot.updateInfo();
        OplataRabot.updateButtons();
        OplataRabot.renderSteps();   // ✅ T106: без сохраненной платежки шаги заблокированы
        // ✅ [ПОСТАВКА 219] форма «новая оплата» всегда свободна — на случай,
        // если баннер блокировки остался от выбранной ранее платежки
        OplataRabot.syncFormLockState();
    },

    // ✅ T104: автофильтры по типу оплаты (change «Тип оплаты» в форме):
    //   аванс → фильтр «№ эт.» = 1; иначе → тип перевозки «Получение готовой
    //   продукции»; остальные авто-фильтр сбрасывает (оператор донастраивает
    //   вручную только остальные поля)
    // ✅ [ПОСТАВКА 216] 1-я доработка: смена типа оплаты фильтрует таблицы
    // и при выбранной транспортной операции (раньше выход в режим добавления
    // через заголовок «Транспортные операции» не фильтровал таблицы): ранее
    // выбранная операция сбрасывается — она могла не пройти новый фильтр.
    // В режиме РЕДАКТИРОВАНИЯ (выбрана платежка) селект заблокирован
    // (см. onSelectOpl) — сюда код не доходит
    autoFilterByTip() {
        if (OplataRabot.selectedOplId) return;   // edit: селект заблокирован
        const tip = document.getElementById('oplTipOplaty').value;
        const selS = document.getElementById('fltNomShag');
        const selT = document.getElementById('fltTipPerevozki');
        if (tip === 'avans') {
            if (Array.from(selS.options).some(o => o.value === '1')) selS.value = '1';
            selT.value = '';
        } else if (tip === 'okonchatelny_raschet') {
            selS.value = '';
            selT.value = TIP_AUTO_GOTOVAYA;
        } else {
            return; // тип не выбран — фильтры не трогаем
        }
        // операция могла не проходить новый фильтр — сбрасываем её выделение
        // (позиции её тоже скрываются, ⚠ фильтры могут показать пустые списки)
        if (OplataRabot.selectedOperId) {
            OplataRabot.selectedOperId = null;
            state.tables.oplOpers.clearSelection();
            document.getElementById('infoOper').textContent = '— не выбрана —';
            OplataRabot._poz = [];
            state.tables.oplPoz.setData([]);
            OplataRabot.updateButtons();
        }
        OplataRabot.onFiltersChanged();     // ✅ T107: перезагрузить все таблицы
    },

    // ✅ [ПОСТАВКА 214] 1-я доработка: фильтр «Тип перевозки» по типу оплаты
    // выбранной платежки — аналогично автофильтру autoFilterByTip:
    //   аванс → тип перевозки «Отправка заготовки» (шаг 1 маршрута —
    //           отправка заготовки подрядчику);
    //   окончательный расчёт → «Получение готовой продукции» (приход ГП).
    // Ставится в селект fltTipPerevozki; перезагрузку таблиц вызывает
    // вызывающий код (onSelectOpl / autoFilterByTip).
    applyTipFilterToPerevozki(tipOplaty) {
        const selT = document.getElementById('fltTipPerevozki');
        if (!selT) return false;
        let target = '';
        if (tipOplaty === 'avans') {
            target = TIP_AUTO_ZAGOTOVKA;
        } else if (tipOplaty === 'okonchatelny_raschet') {
            target = TIP_AUTO_GOTOVAYA;
        } else {
            return false; // тип не выбран — фильтр не трогаем
        }
        // опции может не быть (типы берутся из шагов маршрута) — добавляем
        if (!Array.from(selT.options).some(o => o.value === target)) {
            const opt = document.createElement('option');
            opt.value = target;
            opt.textContent = target;
            selT.appendChild(opt);
        }
        if (selT.value !== target) { selT.value = target; return true; }
        return false;
    },

    // Ставка НДС для новой оплаты — по договору первой позиции операции
    rateFromPoz() {
        const row = OplataRabot._poz.find(p => p.hdc !== null && p.hdc !== undefined && String(p.hdc).trim() !== '');
        if (!row) return null;
        const n = parseFloat(String(row.hdc).replace(',', '.'));
        return Number.isFinite(n) ? n : null;
    },

    // [ПОСТАВКА 015] разрешение ставки НДС — общее для всех трёх направлений
    // пересчёта: приоритет — ставка выбранной платежки (baseRow при
    // редактировании), затем ставка из договора позиций выбранной операции
    resolveNdsRate(baseRow) {
        if (baseRow && baseRow.nds_rate != null) return baseRow.nds_rate;
        const sel = OplataRabot._opl.find(o => o.id === OplataRabot.selectedOplId);
        if (sel && sel.nds_rate != null) return sel.nds_rate;
        return OplataRabot.rateFromPoz();
    },

    // [ПОСТАВКА 015] число из ввода (запятая → точка); неотрицательное,
    // иначе null (пусто/нечисло/отрицательное — пересчёт не выполняется)
    parseNumVal(str) {
        const n = parseFloat(String(str).replace(',', '.'));
        return (Number.isFinite(n) && n >= 0) ? n : null;
    },

    // Живой пересчёт: Сумма НДС = Сумма × НДС% / 100; Итого = Сумма + НДС
    recomputeSums(baseRow) {
        const sEl = document.getElementById('oplSumma');
        const s = parseFloat(String(sEl.value).replace(',', '.'));
        const rate = OplataRabot.resolveNdsRate(baseRow);   // [ПОСТАВКА 015]
        const nds = (Number.isFinite(s) && rate != null) ? Math.round(s * rate) / 100 : null;
        document.getElementById('oplNdsSumma').value = nds != null ? nds.toFixed(2) : '';
        document.getElementById('oplSummaSNds').value = (nds != null && Number.isFinite(s)) ? (s + nds).toFixed(2) : '';
        const rateEl = document.getElementById('oplNdsRate');
        if (rate == null && !rateEl.value) rateEl.value = '';
        OplataRabot.updateInfo(); // ✅ T104: строка «Распределено» следует за суммой
    },

    // [ПОСТАВКА 015] обратный пересчёт из «НДС, ₽»:
    // Сумма = НДС × 100 / НДС%, Итого = Сумма + НДС (округление до копеек,
    // согласовано с прямым пересчётом recomputeSums; введённый НДС
    // сохраняется точно — Итого считается как Сумма + НДС).
    // Без ставки (договор/позиции не определены) или при ставке 0 базу
    // вывести нельзя — поля не трогаем (сохранение подскажет про сумму).
    recomputeFromNds() {
        const nds = OplataRabot.parseNumVal(document.getElementById('oplNdsSumma').value);
        if (nds == null) return;
        const rate = OplataRabot.resolveNdsRate();
        if (rate == null || rate <= 0) return;
        const base = Math.round(nds * 10000 / rate) / 100;
        document.getElementById('oplSumma').value = base.toFixed(2);
        document.getElementById('oplSummaSNds').value = (base + nds).toFixed(2);
        const rateEl = document.getElementById('oplNdsRate');
        if (!rateEl.value) rateEl.value = String(rate);
        OplataRabot.updateInfo();
    },

    // [ПОСТАВКА 015] обратный пересчёт из «Итого с НДС, ₽»:
    // Сумма = Итого × 100 / (100 + НДС%), НДС = Итого − Сумма (классический
    // расчётный метод: введённое ИТОГО сохраняется точно — НДС = разница).
    // Ставка 0 → НДС = 0 и Сумма = Итого; без ставки — поля не трогаем.
    recomputeFromTotal() {
        const total = OplataRabot.parseNumVal(document.getElementById('oplSummaSNds').value);
        if (total == null) return;
        const rate = OplataRabot.resolveNdsRate();
        if (rate == null || (100 + rate) === 0) return;
        const base = Math.round(total * 10000 / (100 + rate)) / 100;
        const nds = Math.round((total - base) * 100) / 100;
        document.getElementById('oplSumma').value = base.toFixed(2);
        document.getElementById('oplNdsSumma').value = nds.toFixed(2);
        const rateEl = document.getElementById('oplNdsRate');
        if (!rateEl.value) rateEl.value = String(rate);
        OplataRabot.updateInfo();
    },

    // ✅ T105: лимит распределения текущей оплаты — сумма платежки БЕЗ НДС
    // (НДС и итого с НДС — расчётные, в сравнении «Распределено X из Y»
    // не участвуют)
    oplLimitNow() {
        const sEl = parseFloat(String(document.getElementById('oplSumma').value).replace(',', '.'));
        return Number.isFinite(sEl) ? Math.round(sEl * 100) / 100 : 0;
    },

    updateInfo() {
        const oper = OplataRabot._opers.find(o => o.id === OplataRabot.selectedOperId);
        // [ПОСТАВКА 028] «Договор» — номер + дата договора (dd.mm.yyyy);
        // несколько договоров позиций — через запятую
        const dogMap = new Map();
        OplataRabot._poz.forEach(p => {
            const n = String(p.nom_dogovor || '').trim();
            if (n && !dogMap.has(n)) dogMap.set(n, String(p.data_dogovor || '').trim());
        });
        document.getElementById('infoDogovor').textContent = dogMap.size
            ? [...dogMap.entries()].map(([n, d]) => d ? `№ ${n} от ${fmtDateRu(d)}` : `№ ${n}`).join(', ')
            : '—';
        const linked = OplataRabot._poz.filter(p => parseFloat(p.oplacheno) > 0).length;
        document.getElementById('infoPozCount').textContent =
            OplataRabot.selectedOperId ? `${linked} из ${OplataRabot._poz.length}` : '—';

        // [ПОСТАВКА 028] состав позиций: № чертежа, заказ ПТО с ШПЗ у КАЖДОГО
        // заказа (определение ШПЗ — как на «Деталях груза» транспортного
        // редактора, helpers/shpz.js) и передел позиции из плана; «✓» —
        // позиция уже привязана к оплате (оплачено > 0)
        const pozDet = document.getElementById('infoPozDetails');
        if (pozDet) {
            // [ПОСТАВКА 053] сохранённые списания по заказам (последний
            // экспорт в 1С, oplata_onec_rows): под строкой позиции —
            // «↳ списано (экспорт в 1С): заказ (передел) — сумма ₽; …» —
            // видно, на какие заказы и по какому переделу что списано
            const savedByPoz = new Map();
            OplataRabot._onecSaved.forEach(r => {
                const k = String(r.id_gryz_poz || '');
                if (!k) return;
                if (!savedByPoz.has(k)) savedByPoz.set(k, []);
                savedByPoz.get(k).push(r);
            });
            pozDet.textContent = OplataRabot._poz.length
                ? OplataRabot._poz.map(p => {
                    const ch = String(p.nomer_chertezha || '').trim() || '—';
                    const zp = String(p.zak_pto_shpz || '').trim();
                    const per = String(p.peredel_poz || '').trim();
                    const ok = parseFloat(p.oplacheno) > 0 ? '\u2713 ' : '';
                    // [ПОСТАВКА 030] брак позиции: шт и сумма вычета по фирме
                    const bs = parseFloat(p.brak_sht) || 0;
                    const vb = parseFloat(p.vychet_brak) || 0;
                    const br = bs > 0 ? ` · БРАК: ${bs} шт${vb > 0 ? ` · снять ${money(vb)} ₽` : ''}` : '';
                    // [ПОСТАВКА 053] списание по выбранным заказам экспорта
                    const saved = savedByPoz.get(String(p.id || ''));
                    const det = saved && saved.length
                        ? `\n   ↳ списано (экспорт в 1С${OplataRabot._onecSavedAt ? ' от ' + OplataRabot._onecSavedAt : ''}): ` +
                          saved.map(r => `${r.zak_pto || '—'}${r.peredel ? ` (передел ${r.peredel})` : ''} — ${money(r.summa)} ₽`).join('; ')
                        : '';
                    return `${ok}${ch} · зак. ПТО: ${zp || '—'}${per ? ` · передел: ${per}` : ''}${br}${det}`;
                }).join('\n')
                : '';
        }

        // [ПОСТАВКА 030] сколько снять по фирме за брак — сумма по всем
        // позициям (шт с решением × цена КП); оператор видит вычет при оплате
        const brakEl = document.getElementById('infoBrak');
        if (brakEl) {
            const bs = OplataRabot._poz.reduce((s, p) => s + (parseFloat(p.brak_vychet_sht) || 0), 0);
            const vb = Math.round(OplataRabot._poz.reduce((s, p) => s + (parseFloat(p.vychet_brak) || 0), 0) * 100) / 100;
            brakEl.textContent = bs > 0 ? `${bs} шт · ${money(vb)} ₽ (без НДС)` : '—';
            brakEl.style.color = bs > 0 ? '#c62828' : '';
            brakEl.style.fontWeight = bs > 0 ? '700' : '';
        }

        // ✅ T104: обязательные фильтры дублируются в форме для информации
        const selF = document.getElementById('fltFirma');
        const firmaTxt = selF.options[selF.selectedIndex] ? selF.options[selF.selectedIndex].textContent : '';
        document.getElementById('infoFirma').textContent = selF.value ? firmaTxt : '— не выбрана —';
        // [ПОСТАВКА 028] «№ заказа (дог.)» — подпись выбранной опции фильтра
        // («№ от DD.MM.YYYY»); value остаётся чистым номером для сервера
        const selZak = document.getElementById('fltZakDog');
        const zakOpt = (selZak.value && selZak.selectedIndex >= 0)
            ? selZak.options[selZak.selectedIndex] : null;
        document.getElementById('infoZakDog').textContent = zakOpt ? zakOpt.textContent : '— не выбран —';

        // ✅ T106: НЕ РАСПРЕДЕЛЕНО — остаток платежки, который оператор ещё
        // может распределить по позициям (сумма документа без НДС минус то,
        // что уже отнесено позициям); «распределено X из Y» — рядом, для полноты
        let rasp = 0;
        OplataRabot._rasp.forEach(s => { rasp += s; });
        rasp = Math.round(rasp * 100) / 100;
        const limit = OplataRabot.oplLimitNow();
        const neRaspEl = document.getElementById('infoNeRasp');
        if (OplataRabot.mode && OplataRabot.selectedOperId) {
            const neRasp = Math.round((limit - rasp) * 100) / 100;
            neRaspEl.textContent =
                `${money(neRasp) || '0.00'} ₽ · распределено ${money(rasp) || '0.00'} из ${money(limit) || '—'} ₽ (без НДС)`;
            neRaspEl.style.color = neRasp < 0 ? '#c62828' : '';
        } else {
            neRaspEl.textContent = '—';
            neRaspEl.style.color = '';
        }
        void oper;
    },

    collectForm() {
        return {
            tip_oplaty: document.getElementById('oplTipOplaty').value,
            data_predostavleniya_dok: document.getElementById('oplDataPredDok').value || '',
            nomer_akta_upd: document.getElementById('oplNomerAktaUpd').value.trim(),
            nomer_schet_faktura: document.getElementById('oplNomerSchetFaktura').value.trim(),
            summa_k_oplate: parseFloat(String(document.getElementById('oplSumma').value).replace(',', '.')),
            primechanie: document.getElementById('oplPrimechanie').value.trim()
        };
    },

    // ✅ T104: валидация общих условий сохранения
    // (✅ T108: транспортная операция требуется только при СОЗДАНИИ —
    //  редактирование выбранной платежки выполняется без операции)
    validateCommon(d, requireOper) {
        if (!OplataRabot.requiredFiltersReady()) {
            toast('Платежка привязана к фирме и заказу: заполните обязательные фильтры «Фирма» и «№ зак. дог.»', 'warning');
            return false;
        }
        if (requireOper && !OplataRabot.selectedOperId) {
            toast('Сначала выберите транспортную операцию', 'warning');
            return false;
        }
        if (!d.tip_oplaty) { toast('Выберите тип оплаты', 'warning'); return false; }
        if (!Number.isFinite(d.summa_k_oplate) || d.summa_k_oplate < 0) {
            toast('Укажите сумму к оплате (₽, без НДС)', 'warning');
            return false;
        }
        return true;
    },

    // ✅ T108: «💾» — ТОЛЬКО сохранение выбранной платежки. Режим
    // редактирования активируется кликом по записи в таблице
    // «Платежные документы» (правило всего приложения); транспортная
    // операция для сохранения полей документа не требуется.
    async save() {
        if (!OplataRabot.selectedOplId) {
            toast('Выберите платежный документ в таблице «Платежные документы» (режим редактирования) — либо добавьте новый кнопкой «➕»', 'warning');
            return;
        }
        const d = OplataRabot.collectForm();
        if (!OplataRabot.validateCommon(d, false)) return;
        const r = await api('PUT', '/api/oplata/zapisi/' + encodeURIComponent(OplataRabot.selectedOplId), d);
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        toast('Оплата сохранена');
        state.tables.oplPoz.clearSelection();
        await Promise.all([OplataRabot.loadOpl(), OplataRabot.loadPoz(), OplataRabot.loadOpers()]);
        const again = OplataRabot._opl.find(o => o.id === OplataRabot.selectedOplId);
        if (again) {
            state.tables.oplZapisi.selectById(again.id);
            OplataRabot.onSelectOpl(again);
        }
        OplataRabot.updateButtons();
    },

    // ✅ T108: «➕» — СОЗДАНИЕ платежки (раньше было на общей кнопке
    // «Сохранить»). Режим добавления активируется кликом по заголовку
    // таблицы «Платежные документы» / кнопке «➕» (правило всего
    // приложения) и требует: обязательные фильтры, транспортную операцию
    // и отмеченные грузовые позиции, к которым привяжется платежка.
    async add() {
        if (OplataRabot.selectedOplId) {
            toast('Выбран платежный документ — добавление недоступно. Кликните по заголовку таблицы «Платежные документы», чтобы включить режим добавления', 'warning');
            return;
        }
        const d = OplataRabot.collectForm();
        if (!OplataRabot.validateCommon(d, true)) return;

        // ✅ T104: СОЗДАНИЕ — распределение суммы документа по отмеченным
        // позициям в модалке; оплата создаётся после подтверждения
        const pozIds = state.tables.oplPoz.getSelectedIds();
        if (!pozIds.length) {
            toast('Отметьте грузовые позиции документа — затем укажите, какая часть суммы платежки относится к каждой позиции', 'warning');
            return;
        }
        OplataRabot.openRasp(pozIds, {
            create: true,
            onOk: async (pozSum) => {
                const r = await api('POST', '/api/oplata/zapisi',
                    Object.assign({ id_oper: OplataRabot.selectedOperId, pozIds, pozSum }, d));
                if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
                OplataRabot.selectedOplId = r.id;
                toast('Оплата создана, сумма распределена по позициям');
                state.tables.oplPoz.clearSelection();
                await Promise.all([OplataRabot.loadOpl(), OplataRabot.loadPoz(), OplataRabot.loadOpers()]);
                const again = OplataRabot._opl.find(o => o.id === OplataRabot.selectedOplId);
                if (again) {
                    state.tables.oplZapisi.selectById(again.id);
                    OplataRabot.onSelectOpl(again);
                } else if (OplataRabot._opl.length === 0) {
                    OplataRabot.onHeaderOpl();
                }
                OplataRabot.updateButtons();
            }
        });
    },

    async del() {
        if (!OplataRabot.selectedOplId) return;
        if (!confirm('Удалить оплату? Привязка и распределение сумм по грузовым позициям будут сняты.')) return;

        if (EditLock.current?.id === OplataRabot.selectedOplId) EditLock.release();

        const r = await api('DELETE', '/api/oplata/zapisi/' + encodeURIComponent(OplataRabot.selectedOplId));
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        toast('Оплата удалена');
        OplataRabot.onHeaderOpl();
        await Promise.all([OplataRabot.loadOpl(), OplataRabot.loadPoz(), OplataRabot.loadOpers()]);
    },

    // ---------- привязка позиций ----------
    // ✅ T104: «Привязать» открывает модалку распределения: по каждой
    // отмеченной позиции указывается часть суммы платежки (существующие
    // суммы подставляются и могут быть изменены); сумма документа
    // не может быть превышена.
    async privyazat() {
        if (!OplataRabot.requiredFiltersReady()) {
            toast('Платежка привязана к фирме и заказу: заполните обязательные фильтры «Фирма» и «№ зак. дог.»', 'warning');
            return;
        }
        if (!OplataRabot.selectedOperId) { toast('Сначала выберите транспортную операцию', 'warning'); return; }
        if (!OplataRabot.selectedOplId) { toast('Сначала выберите платежный документ в таблице «Платежные документы»', 'warning'); return; }
        const pozIds = state.tables.oplPoz.getSelectedIds();
        if (!pozIds.length) { toast('Отметьте грузовые позиции для привязки', 'warning'); return; }

        OplataRabot.openRasp(pozIds, {
            create: false,
            onOk: async (pozSum) => {
                const r = await api('POST', '/api/oplata/privyazat', {
                    id_oper: OplataRabot.selectedOperId,
                    oplId: OplataRabot.selectedOplId,
                    pozIds,
                    pozSum
                });
                if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
                toast(`Привязано/обновлено позиций: ${r.count}`);
                state.tables.oplPoz.clearSelection();
                await Promise.all([OplataRabot.loadPoz(), OplataRabot.loadRasp(), OplataRabot.loadOpl(), OplataRabot.loadOpers()]);
            }
        });
    },

    // ✅ T104: снятие привязки — в контексте выбранной платежки
    // (связи других платежек позиции сохраняются)
    async otvyazat() {
        if (!OplataRabot.requiredFiltersReady()) {
            toast('Платежка привязана к фирме и заказу: заполните обязательные фильтры «Фирма» и «№ зак. дог.»', 'warning');
            return;
        }
        if (!OplataRabot.selectedOperId) { toast('Сначала выберите транспортную операцию', 'warning'); return; }
        if (!OplataRabot.selectedOplId) { toast('Сначала выберите оплату — привязка снимается в контексте конкретной платежки', 'warning'); return; }
        const pozIds = state.tables.oplPoz.getSelectedIds();
        if (!pozIds.length) { toast('Отметьте грузовые позиции для снятия привязки', 'warning'); return; }

        const r = await api('POST', '/api/oplata/otvyazat', {
            id_oper: OplataRabot.selectedOperId,
            oplId: OplataRabot.selectedOplId,
            pozIds
        });
        if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
        toast(`Снята привязка позиций: ${r.count}`);
        state.tables.oplPoz.clearSelection();
        await Promise.all([OplataRabot.loadPoz(), OplataRabot.loadRasp(), OplataRabot.loadOpl(), OplataRabot.loadOpers()]);
        if (OplataRabot.selectedOplId &&
            !OplataRabot._opl.find(o => o.id === OplataRabot.selectedOplId)) {
            toast('Оплата не привязана ни к одной позиции — отметьте позиции и нажмите «🔗 Привязать», либо удалите оплату «✖»', 'warning');
        }
    },

    // ============================================================
    // ✅ T104: МОДАЛКА РАСПРЕДЕЛЕНИЯ СУММЫ ПЛАТЕЖКИ ПО ПОЗИЦИЯМ
    // ============================================================
    openRasp(pozIds, opts) {
        const poz = pozIds
            .map(id => OplataRabot._poz.find(p => p.id === id))
            .filter(Boolean);
        if (!poz.length) { toast('Позиции не найдены', 'warning'); return; }

        // уже распределено этой платежкой по ДРУГИМ позициям
        let otherSum = 0;
        OplataRabot._rasp.forEach((s, id) => { if (!pozIds.includes(id)) otherSum += s; });
        otherSum = Math.round(otherSum * 100) / 100;

        const limit = OplataRabot.oplLimitNow();
        // ✅ T105: ставка НДС — только для расчётных величин рядом с лимитом
        const selOpl = OplataRabot._opl.find(o => o.id === OplataRabot.selectedOplId);
        const rate = (selOpl && selOpl.nds_rate != null) ? selOpl.nds_rate : OplataRabot.rateFromPoz();
        OplataRabot._raspCtx = { pozIds, limit, otherSum, rate, onOk: opts.onOk };

        document.getElementById('raspDocInfo').innerHTML =
            `Сумма платежки (без НДС) к распределению: <b>${money(limit)} ₽</b>` +
            (OplataRabot.mode === 'create' ? ' — новая оплата' : ' — редактирование платежки');
        document.getElementById('raspOtherInfo').textContent =
            otherSum > 0 ? `По другим позициям этой платежки уже распределено: ${money(otherSum)} ₽.` : '';

        const head = document.getElementById('raspRows');
        head.innerHTML = poz.map(p => {
            const curr = OplataRabot._rasp.get(p.id) || 0;
            const otherPoz = Math.round(((parseFloat(p.oplacheno) || 0) - curr) * 100) / 100;
            return `<div class="rasp-row" data-id="${p.id}">
                <div class="rasp-cell rasp-chert" title="${p.nomer_chertezha || ''}">${p.nomer_chertezha || ''}</div>
                <div class="rasp-cell rasp-naim" title="${p.naimenovanie || ''}">${p.naimenovanie || ''}</div>
                <div class="rasp-cell rasp-kolvo">${p.kolvo ?? ''}</div>
                <div class="rasp-cell rasp-stoim">${money(p.stoim_gpoz)}</div>
                <div class="rasp-cell rasp-opl">${otherPoz > 0 ? money(otherPoz) : '—'}</div>
                <div class="rasp-cell rasp-sum">
                    <input type="number" min="0" step="0.01" class="rasp-input" data-id="${p.id}"
                           value="${curr ? curr : ''}" placeholder="0.00"
                           title="Часть суммы платежки, относящаяся к этой позиции, ₽ (без НДС)">
                </div>
            </div>`;
        }).join('');

        head.querySelectorAll('.rasp-input').forEach(inp => {
            inp.addEventListener('input', () => OplataRabot.raspRecalc());
        });
        OplataRabot.raspPrefill(false); // ✅ T105: предзаполнение пустых полей
        document.getElementById('raspModal').classList.remove('hidden');
    },

    // ============================================================
    // ✅ T105: предзаполнение сумм распределения по типу платежа
    //   [ПОСТАВКА 050] база авторасчёта — СТОИМОСТЬ ГРУЗОВОЙ ПОЗИЦИИ
    //   (stoim_gpoz = кол-во грузовой позиции × цена КП), а НЕ
    //   stoim_plan (кол-во ПО ЗАКАЗУ × цена): платёжка привязывается
    //   именно к грузовым позициям, и когда объём партии отличается
    //   от плана (отправлено меньше/больше, компенсация брака),
    //   кол-во по заказу давало неверную базу распределения.
    //   «аванс» → Стоимость ₽ позиции × % аванса договора
    //             (dogovor.predoplata_pr);
    //   «окончательный расчёт» → Стоимость ₽ − оплачено позиции другими
    //             платежками (аванс; равно колонке «Оплачено ₽» модалки).
    // force=true — перезаполнить ВСЕ поля (кнопка «⟳ Автозаполнение»),
    // force=false — только пустые (при открытии модалки).
    // ============================================================
    raspPrefill(force) {
        const ctx = OplataRabot._raspCtx;
        if (!ctx) return;
        const tip = document.getElementById('oplTipOplaty').value;
        document.querySelectorAll('#raspRows .rasp-input').forEach(inp => {
            if (!force && String(inp.value).trim() !== '') return;
            const p = OplataRabot._poz.find(x => x.id === inp.dataset.id);
            const v = p ? OplataRabot.pozPrefill(p) : null;
            inp.value = (v != null && v > 0) ? String(v) : '';
        });
        const info = document.getElementById('raspPrefillInfo');
        if (tip === 'avans') {
            const noPr = ctx.pozIds.some(id => {
                const p = OplataRabot._poz.find(x => x.id === id);
                const pr = p ? parseFloat(String(p.predoplata_pr ?? '').replace(',', '.')) : NaN;
                return !Number.isFinite(pr) || pr <= 0;
            });
            info.textContent = 'Автозаполнение: Стоимость ₽ (по годным грузовой позиции — брак не оплачивается) × % аванса договора (predoplata_pr)' +
                (noPr ? ' — у части позиций % аванса в договоре не заполнен: суммы задайте вручную' : '');
        } else if (tip === 'okonchatelny_raschet') {
            info.textContent = 'Автозаполнение: Стоимость ₽ (по годным грузовой позиции — брак не оплачивается) − оплачено по позиции другими платежками (аванс, колонка «Оплачено ₽»)';
        } else {
            info.textContent = 'Тип оплаты не выбран — суммы задайте вручную';
        }
        OplataRabot.raspRecalc();
    },

    // ✅ T105: предзаполненная сумма распределения одной позиции (null — нет)
    // [ПОСТАВКА 050] база — stoim_gpoz (стоимость ГОДНЫХ ГРУЗОВОЙ ПОЗИЦИИ =
    // (кол-во позиции − неоплачиваемый брак) × цена КП; брак не оплачивается,
    // допущенный ОТК «как годное» — оплачивается), не stoim_plan
    // (кол-во по заказу × цена)
    pozPrefill(p) {
        const num = (v) => parseFloat(String(v ?? '').replace(',', '.'));
        const stoim = num(p.stoim_gpoz);
        if (!Number.isFinite(stoim)) return null;
        const tip = document.getElementById('oplTipOplaty').value;
        if (tip === 'avans') {
            const pr = num(p.predoplata_pr);
            if (!Number.isFinite(pr) || pr <= 0) return null;
            return Math.round(stoim * pr) / 100;
        }
        if (tip === 'okonchatelny_raschet') {
            // оплачено позиции ДРУГИМИ платежками (текущая исключается):
            // фактически — уплаченный аванс, равен колонке «Оплачено ₽»
            const oplach = parseFloat(p.oplacheno) || 0;
            const curr = OplataRabot._rasp.get(p.id) || 0;
            const otherPoz = Math.max(0, Math.round((oplach - curr) * 100) / 100);
            return Math.max(0, Math.round((stoim - otherPoz) * 100) / 100);
        }
        return null;
    },

    raspCollected() {
        let total = 0;
        const out = [];
        document.querySelectorAll('#raspRows .rasp-input').forEach(inp => {
            const id = inp.dataset.id; // id строки gryz_poz — TEXT ('GP_...')
            const v = parseFloat(String(inp.value).replace(',', '.'));
            const s = Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0;
            total += s;
            // сохраняем существующие связи даже с суммой 0 (можно обнулить часть)
            if (s > 0 || (OplataRabot._rasp.has(id))) out.push({ id, summa: s });
        });
        return { out, total: Math.round(total * 100) / 100 };
    },

    raspRecalc() {
        const ctx = OplataRabot._raspCtx;
        if (!ctx) return;
        const { total } = OplataRabot.raspCollected();
        const grand = Math.round((ctx.otherSum + total) * 100) / 100;
        const el = document.getElementById('raspTotal');
        const okBtn = document.getElementById('raspOk');
        const over = grand > ctx.limit + 0.011;
        // ✅ T105: сравнение — по сумме без НДС; НДС и итого с НДС — расчётные
        let vat = '';
        if (ctx.rate != null) {
            const nds = Math.round(grand * ctx.rate) / 100;
            vat = ` · НДС ${ctx.rate}%: ${money(nds)} ₽ · Итого с НДС: ${money(grand + nds)} ₽ (расчётно)`;
        }
        // ✅ T106: остаток свободных средств платежки
        const neRasp = Math.round((ctx.limit - grand) * 100) / 100;
        el.innerHTML = `Распределено: <b>${money(grand)} ₽</b> из <b>${money(ctx.limit)} ₽</b> (без НДС)` +
            ` · Не распределено: <b>${money(neRasp)} ₽</b>${vat}` +
            (over ? ' — <span style="color:#c62828; font-weight:700;">ПРЕВЫШЕНИЕ СУММЫ ПЛАТЕЖКИ</span>' : '');
        el.style.color = over ? '#c62828' : '';
        okBtn.disabled = over;
    },

    async raspOk() {
        const ctx = OplataRabot._raspCtx;
        if (!ctx) return;
        const { out, total } = OplataRabot.raspCollected();
        if (!out.length || total <= 0) {
            toast('Укажите сумму хотя бы для одной позиции — сколько из платежки относится к позиции', 'warning');
            return;
        }
        document.getElementById('raspModal').classList.add('hidden');
        const cb = ctx.onOk;
        OplataRabot._raspCtx = null;
        if (cb) await cb(out);
    },

    raspClose() {
        document.getElementById('raspModal').classList.add('hidden');
        OplataRabot._raspCtx = null;
    },

    // ============================================================
    // ✅ T106: ПАНЕЛЬ ШАГОВ РАБОТЫ С ПЛАТЕЖКОЙ
    // (эталон — панель шагов страницы «Заказы по договорам»)
    //   шаг 1 — прикрепить PDF платёжного документа;
    //   шаг 2 — аванс: отправить PDF на почту из поля «Email»;
    //           окончательный расчёт: дата занесения акта в 1С;
    //   шаг 3 (окончательный) — распечатать реестр по шаблону (заглушка);
    //   шаг 4 (окончательный) — прикрепить скан подписанного реестра (PDF).
    // ============================================================
    oplStepRow() {
        return OplataRabot._opl.find(o => o.id === OplataRabot.selectedOplId) || null;
    },

    // ============================================================
    // [ПОСТАВКА 052] ЭКСПОРТ В 1С — «Сформировать экспорт в 1С»
    // (блок «Занесение акта в 1С», шаг 2; окончательный расчёт)
    // ============================================================
    // Форма для загрузки счетов (шаблон templates/форма для загрузки
    // счетов.xls) по всем СВЯЗАННЫМ позициям платежки («К опл. ₽» > 0):
    //   • строка файла создаётся на КАЖДЫЙ выбранный заказ позиции —
    //     у позиции плана несколько заказов (plan.zak_pto через «;»),
    //     отправлена оснастка может быть только по части из них, поэтому
    //     пользователь отмечает заказы, по которым оплачивается позиция;
    //   • сумма «К опл. ₽» позиции делится поровну между выбранными
    //     заказами (остаток копеек — первой строке позиции);
    //   • статья — всегда «3D5»; ШПЗ — по заказу (helpers/shpz.js, те же
    //     правила, что при заполнении грузовых позиций);
    //   • передел — из SIPORA (запрос «получение данных по заказу»:
    //     cell[2] цех изготовитель → справочник cex_zatrat.peredel, как
    //     на странице плана); состояние заказа cell[22] ≠ «2» —
    //     предупреждение «заказ не имеет статус открытого»;
    //   • НДС — из договора позиции (dogovor.hdc).
    // Результат показывается таблицей на странице (для каждой строки —
    // заказ ПТО) с предупреждениями и кнопкой «Скачать файл» (xlsx —
    // современный формат; старый .xls (BIFF) средствами проекта
    // (exceljs) не формируется).
    _onecPoz: [],      // позиции с суммой и заказами — контекст модалки выбора
    _onecRows: [],     // строки последнего экспорта — для скачивания файла
    // [ПОСТАВКА 053] сохранённый экспорт выбранной платёжки (последний
    // сформированный набор, БД oplata_onec_rows): показывается при
    // повторном клике по кнопке БЕЗ нового экспорта и выводится в
    // infoPozDetails («на какие заказы что списано»)
    _onecSaved: [],
    _onecSavedAt: '',

    // загрузка сохранённого экспорта выбранной платёжки (вызывается при
    // выборе платёжки и перед открытием окна экспорта)
    async oneCLoadSaved() {
        OplataRabot._onecSaved = [];
        OplataRabot._onecSavedAt = '';
        const oplId = OplataRabot.selectedOplId;
        if (!oplId) return;
        try {
            const data = await api('GET', '/api/oplata/onec-export?oplId=' + encodeURIComponent(oplId));
            OplataRabot._onecSaved = Array.isArray(data.rows) ? data.rows : [];
            OplataRabot._onecSavedAt = data.saved_at || '';
        } catch (e) { /* сохранённого экспорта нет — окно работает как раньше */ }
    },

    // сбор связанных позиций с суммой «К опл. ₽» (актуальное распределение
    // платежки на экране) — общий для первичного запуска и «Сформировать заново»
    oneCCollectPozs() {
        return (OplataRabot._poz || [])
            .map(p => ({
                id: p.id,
                chertezh: String(p.nomer_chertezha || '').trim() || p.id,
                summa: OplataRabot._rasp.get(p.id) || 0,
                zaks: String(p.zak_pto || '').split(';').map(s => s.trim()).filter(Boolean)
            }))
            .filter(p => p.zaks.length && p.summa > 0);
    },

    async oneCStart() {
        const oplId = OplataRabot.selectedOplId;
        if (!oplId) {
            toast('Сначала выберите платежный документ в таблице «Платежные документы»', 'warning');
            return;
        }
        // [ПОСТАВКА 053] у платёжки уже есть сформированный экспорт —
        // показываем СОХРАНЁННЫЕ строки (посмотреть, на какие заказы
        // списаны средства) БЕЗ повторного запроса и без перезаписи;
        // пересобрать — кнопка «⟳ Сформировать заново» в окне результата
        await OplataRabot.oneCLoadSaved();
        if (OplataRabot._onecSaved.length) {
            OplataRabot._onecRows = OplataRabot._onecSaved.map(r => Object.assign({}, r));
            toast('Показан сохранённый экспорт' +
                (OplataRabot._onecSavedAt ? ' от ' + OplataRabot._onecSavedAt : '') +
                '. «⟳ Сформировать заново» — пересобрать по новым выборам.');
            OplataRabot.oneCShowResult({ rows: OplataRabot._onecRows, warnings: [] });
            return;
        }
        OplataRabot.oneCRebuild();
    },

    // пересборка экспорта: сбор позиций → окно выбора заказов (или сразу
    // формирование, когда у всех позиций по одному заказу); новый набор
    // заменяет сохранённый
    // ✅ [ПОСТАВКА 218] кнопка «⟳ Сформировать заново» находится в окне
    // результата (onecResModal); окно выбора заказов (onecModal) объявлено
    // в HTML РАНЬШЕ результата, у обоих z-index: 1000 — НЕЗАКРЫТЫЙ
    // результат остаётся ПОВЕРХ окна выбора и перекрывает его. Поэтому
    // пересборка ВСЕГДА сначала закрывает окно результата (даже при
    // однозаказных позициях — результат перейдёт в новый после формирования)
    oneCRebuild() {
        const pozs = OplataRabot.oneCCollectPozs();
        if (!pozs.length) {
            toast('Нет позиций с распределённой суммой «К опл. ₽» — заполните распределение платежки', 'warning');
            return;
        }
        OplataRabot._onecPoz = pozs;
        // выбор заказов нужен только там, где их несколько (у позиции с
        // одним заказом выбора нет — сразу формируем)
        const multi = pozs.some(p => p.zaks.length > 1);
        // ✅ [ПОСТАВКА 218] окно результата закрывается до открытия окна
        // выбора заказов (и до формирования — по завершении вернётся
        // обновлённое окно результата)
        document.getElementById('onecResModal').classList.add('hidden');
        if (multi) {
            OplataRabot.renderOneCPoz();
            document.getElementById('onecModal').classList.remove('hidden');
        } else {
            OplataRabot.oneCBuild();
        }
    },

    // модалка выбора: блок по позиции = № чертежа + сумма + чекбоксы заказов
    renderOneCPoz() {
        // ✅ [ПОСТАВКА 220] новая сборка — блок замены закрытых заказов сброшен
        OplataRabot.renderOneCZakReplace([]);
        const elDoc = document.getElementById('onecDocInfo');
        if (elDoc) {
            const opl = OplataRabot.oplStepRow();
            elDoc.textContent = 'Платежка: ' + ((opl && opl.nomer_akta_upd) || 'без номера') +
                ' — позиций к экспорту: ' + OplataRabot._onecPoz.length;
        }
        const cont = document.getElementById('onecPozRows');
        if (!cont) return;
        cont.innerHTML = '';
        OplataRabot._onecPoz.forEach((p, i) => {
            const box = document.createElement('div');
            box.className = 'onec-poz';
            const title = document.createElement('div');
            title.className = 'onec-poz-title';
            title.innerHTML = esc(p.chertezh) +
                ' <span class="onec-sum">' + money(p.summa) + ' ₽</span>';
            const zaks = document.createElement('div');
            zaks.className = 'onec-zaks';
            p.zaks.forEach(z => {
                const lab = document.createElement('label');
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = true;
                cb.dataset.poz = String(i);
                cb.value = z;
                if (p.zaks.length === 1) {
                    // единственный заказ — выбора нет, фиксирован
                    cb.disabled = true;
                    lab.className = 'onec-fixed';
                    lab.title = 'У позиции один заказ — выбирается автоматически';
                }
                lab.appendChild(cb);
                lab.appendChild(document.createTextNode(z));
                zaks.appendChild(lab);
            });
            box.appendChild(title);
            box.appendChild(zaks);
            cont.appendChild(box);
        });
    },

    // «✔ Сформировать»: сбор выбранных заказов → POST /api/oplata/onec-export
    async oneCBuild() {
        const oplId = OplataRabot.selectedOplId;
        if (!oplId) { toast('Не выбрана платежка', 'warning'); return; }

        // выбор заказов из модалки (позиции с одним заказом — фиксированы);
        // при вызове без модалки (все позиции однозаказные) берём все заказы
        const modalOpen = !document.getElementById('onecModal').classList.contains('hidden');
        const pozicii = OplataRabot._onecPoz.map((p, i) => {
            let zaks = p.zaks;
            if (modalOpen) {
                zaks = Array.from(document.querySelectorAll('#onecPozRows input[type=checkbox][data-poz="' + i + '"]'))
                    .filter(cb => cb.checked).map(cb => cb.value);
            }
            return { id_gryz_poz: p.id, summa: p.summa, zakazi: zaks };
        });
        if (modalOpen) {
            for (let i = 0; i < pozicii.length; i++) {
                if (!pozicii[i].zakazi.length) {
                    toast('Позиция ' + OplataRabot._onecPoz[i].chertezh + ': отметьте хотя бы один заказ', 'warning');
                    return;
                }
            }
        }

        const btnOk = document.getElementById('onecOk');
        if (btnOk) btnOk.disabled = true;
        try {
            const data = await api('POST', '/api/oplata/onec-export', { oplId, pozicii });
            // ✅ [ПОСТАВКА 221/222] САЙТ АВТОВАЗа НЕ ОТВЕТИЛ ДАННЫМИ для ВСЕХ
            // заказов (нет связи / портал вернул страницу «сайт недоступен» /
            // ошибка портала — классификация по СОДЕРЖИМОМУ ответа, [222]):
            // данные заказов не получены, состояния (cell[22]) определить
            // НЕВОЗМОЖНО — закрытые заказы неизвестны, ДИАЛОГ ЗАМЕНЫ НЕ
            // ПОКАЗЫВАЕТСЯ (блок замены скрыт). Уведомляем пользователя
            // (текст причины — connMsg от сервера: «Нет связи…» / «Сервер
            // АВТОВАЗа недоступен…» / «Портал вернул ошибку…»); экспорт не
            // сформирован и не сохранён (сохранённый экспорт платёжки не
            // затёрт), план не изменён и не перезаписан. Модалка остаётся
            // открытой — активна кнопка «✖ Отмена» (выйти без изменений).
            if (data.noConnection) {
                OplataRabot.renderOneCZakReplace([]);
                document.getElementById('onecModal').classList.remove('hidden');
                toast(data.connMsg ||
                    ('Нет связи с сервером АВТОВАЗа (' + (data.connError || 'нет ответа') +
                    '). Данные заказов не получены — экспорт не сформирован, данные не изменены. ' +
                    'Кнопка «✖ Отмена» — выйти без изменений.'), 'error');
                return;
            }
            // ✅ [ПОСТАВКА 220] сервер нашёл закрытые/отменённые заказы ПТО
            // (SIPORA cell[22] ≠ «2») — экспорт отложен: СНАЧАЛА диалог
            // «заменить закрытые заказы на новые». Модалка остаётся открытой
            // (или открывается — при однозаказных позициях выбор не показывался),
            // строки не формируются и не сохраняются.
            if (data.blocked && Array.isArray(data.closedZaks) && data.closedZaks.length) {
                document.getElementById('onecModal').classList.remove('hidden');
                OplataRabot.renderOneCZakReplace(data.closedZaks);
                toast('Обнаружены закрытые заказы ПТО — замените их на новые и запишите в план (или «✖ Отмена» — без изменений)', 'warning');
                return;
            }
            OplataRabot._onecRows = Array.isArray(data.rows) ? data.rows : [];
            if (modalOpen) OplataRabot.oneCClose('onecModal');
            if (!OplataRabot._onecRows.length) {
                toast('Ошибка: ' + (data.error || 'строки экспорта не сформированы'), 'error');
                return;
            }
            // [ПОСТАВКА 053] сервер сохранил строки за платёжкой — кэш и
            // infoPozDetails («на какие заказы что списано») обновляются сразу
            OplataRabot._onecSaved = OplataRabot._onecRows.map(r => Object.assign({}, r));
            OplataRabot._onecSavedAt = data.saved_at || '';
            toast('Экспорт сформирован и сохранён: строк — ' + OplataRabot._onecRows.length);
            OplataRabot.oneCShowResult(data);
            OplataRabot.updateInfo();
        } catch (e) {
            toast('Ошибка экспорта: ' + (e.message || e), 'error');
        } finally {
            if (btnOk) btnOk.disabled = false;
        }
    },

    // ✅ [ПОСТАВКА 220] ДИАЛОГ ЗАМЕНЫ закрытых заказов ПТО (модалка
    // «Экспорт в 1С», блок onecZakReplace): сервер вернул closedZaks —
    // заказы, у которых SIPORA cell[22] ≠ «2» (закрыт/отменён).
    // Для КАЖДОГО изменяемого заказа — СТРОКА: лейбл со старым № заказа +
    // инпут для нового значения + кнопка «💾 Записать» (стандартная иконка
    // сохранения). После успешной записи строка исчезает; когда все
    // закрытые заказы заменены — экспорт формируется автоматически.
    oneCZakReplaceList: [],

    renderOneCZakReplace(list) {
        OplataRabot.oneCZakReplaceList = (list || []).slice();
        const box = document.getElementById('onecZakReplace');
        const cont = document.getElementById('onecZakReplaceRows');
        if (!box || !cont) return;
        cont.innerHTML = '';
        if (!OplataRabot.oneCZakReplaceList.length) {
            box.classList.add('hidden');
            return;
        }
        box.classList.remove('hidden');
        OplataRabot.oneCZakReplaceList.forEach((z, i) => {
            const row = document.createElement('div');
            row.className = 'onec-replace-row';
            const lab = document.createElement('label');
            lab.textContent = 'Старый № заказа: ' + z.zak +
                (z.sostoyanie ? ' (состояние «' + z.sostoyanie + '»)' : '') +
                (z.chertezh ? ' — деталь ' + z.chertezh : '');
            lab.title = 'Заказ закрыт/отменён на сервере АВТОВАЗа (состояние ≠ «2»/«0») — ' +
                'введите новый ОТКРЫТЫЙ № заказа и нажмите «Записать»';
            const inp = document.createElement('input');
            inp.type = 'text';
            inp.placeholder = 'новый № заказа';
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn-success';
            btn.textContent = '💾 Записать';
            btn.title = 'Проверить новый заказ на сервере АВТОВАЗа (должен быть открыт, состояние «2» или «0») ' +
                'и записать замену в план (заказы ПТО позиции, строка через «;») ' +
                'с уведомлением всех клиентов';
            btn.addEventListener('click', () => OplataRabot.oneCReplaceZak(i, inp.value));
            row.append(lab, inp, btn);
            cont.appendChild(row);
        });
    },

    // ✅ [ПОСТАВКА 220] «💾 Записать»: проверка нового заказа на сервере
    // АВТОВАЗа и запись замены в таблицу плана (plan.zak_pto/data_zak).
    //   • НЕТ связи с сервером АВТОВАЗа → уведомление, данные НЕ изменяются
    //     и НЕ перезаписываются (диалог остаётся, «✖ Отмена» активна);
    //   • новый заказ не найден / тоже закрыт → уведомление, БД не меняется;
    //   • успех → строка заказов плана сформирована заново (замена В ТОЙ ЖЕ
    //     ПОЗИЦИИ списка, несколько заказов — через «;»), даты остальных
    //     заказов сохранены, всем клиентам отправлено стандартное
    //     уведомление об изменении данных плана (WS data_changed).
    async oneCReplaceZak(i, newZakRaw) {
        const item = OplataRabot.oneCZakReplaceList[i];
        if (!item) return;
        const newZak = String(newZakRaw || '').trim();
        if (!newZak) { toast('Введите новый № заказа', 'warning'); return; }
        try {
            const data = await api('POST', '/api/oplata/onec-replace-zak',
                { idPlan: item.idPlan, oldZak: item.zak, newZak });
            if (data && data.error) {
                // ✅ нет связи с АВТОВАЗом (503) / заказ не найден / тоже
                // закрыт (400): сервер вернул ошибку, БД НЕ изменена —
                // диалог остаётся, кнопка «✖ Отмена» активна
                toast(data.error, 'error');
                return;
            }
            // успех: план обновлён, уведомление разослано всем клиентам
            OplataRabot.oneCZakReplaceList.splice(i, 1);
            OplataRabot.renderOneCZakReplace(OplataRabot.oneCZakReplaceList);
            toast('Заказ ' + item.zak + ' → ' + newZak + ' записан в план' +
                (data.zak_pto ? ' — заказы ПТО позиции: ' + data.zak_pto : '') +
                '. Всем клиентам отправлено уведомление об изменении плана.');
            if (!OplataRabot.oneCZakReplaceList.length) {
                // все закрытые заказы заменены — экспорт формируется заново
                toast('Все закрытые заказы заменены — формирую экспорт…');
                OplataRabot.oneCBuild();
            }
        } catch (e) {
            toast('Ошибка замены заказа: ' + (e.message || e), 'error');
        }
    },

    // таблица результата: колонки файла + для каждой строки — заказ ПТО
    oneCShowResult(data) {
        const warn = document.getElementById('onecWarn');
        const list = (data && data.warnings) || [];
        if (warn) {
            if (list.length) {
                warn.textContent = 'Предупреждения:\n' + list.join('\n');
                warn.classList.remove('hidden');
            } else {
                warn.textContent = '';
                warn.classList.add('hidden');
            }
        }
        const cont = document.getElementById('onecResRows');
        if (cont) {
            cont.innerHTML = OplataRabot._onecRows.map(r =>
                '<div class="onec-row">' +
                '<div>' + esc(r.st || '') + '</div>' +
                '<div class="onec-num">' + (r.shpz === '' || r.shpz === null || r.shpz === undefined ? '' : String(r.shpz)) + '</div>' +
                '<div>' + esc(r.peredel || '') + '</div>' +
                '<div class="onec-num">' + money(r.summa) + '</div>' +
                '<div class="onec-num">' + (r.nds === '' || r.nds === null || r.nds === undefined ? '' : String(r.nds)) + '</div>' +
                '<div class="onec-zak">' + esc(r.zak_pto || '') + '</div>' +
                '</div>').join('');
        }
        const total = document.getElementById('onecTotal');
        if (total) {
            const s = OplataRabot._onecRows.reduce((acc, r) => acc + (parseFloat(r.summa) || 0), 0);
            total.textContent = 'Строк: ' + OplataRabot._onecRows.length + ' — Сумма: ' + money(Math.round(s * 100) / 100) + ' ₽';
        }
        document.getElementById('onecResModal').classList.remove('hidden');
    },

    // «💾 Скачать файл» — xlsx из сформированных строк (тот же набор,
    // что показан в таблице; сервер строит файл, токен — в заголовке)
    // [ПОСТАВКА 054] печать реестра переданных платежно-расчетных
    // документов (шаблон templates/шаблон Реестр.xlsx): сервер формирует
    // xlsx по выбранной платежке (№ реестра = id платёжки + текущая дата,
    // поставщик, договоры с заказами, счёт-фактура при иных номерах,
    // сумма «Итого с НДС, ₽») — файл скачивается в загрузки
    async reestrPrint() {
        const oplId = OplataRabot.selectedOplId;
        if (!oplId) {
            toast('Сначала выберите платежный документ в таблице «Платежные документы»', 'warning');
            return;
        }
        try {
            const token = localStorage.getItem('auth_token');
            const resp = await fetch('/api/oplata/reestr-print', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(token ? { 'Authorization': 'Bearer ' + token } : {}) },
                body: JSON.stringify({ oplId })
            });
            if (!resp.ok) {
                const j = await resp.json().catch(() => ({}));
                toast('Ошибка: ' + (j.error || ('HTTP ' + resp.status)), 'error');
                return;
            }
            const blob = await resp.blob();
            // имя файла — из Content-Disposition (filename*=UTF-8'')
            const cd = resp.headers.get('Content-Disposition') || '';
            const m = /filename\*=UTF-8''([^;]+)/.exec(cd);
            const fname = m ? decodeURIComponent(m[1]) : 'Реестр.xlsx';
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = fname;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(a.href);
            toast('Реестр сформирован: ' + fname + ' — скачан в загрузки');
        } catch (e) {
            toast('Ошибка печати реестра: ' + (e.message || e), 'error');
        }
    },

    async oneCDownload() {
        const rows = OplataRabot._onecRows || [];
        if (!rows.length) { toast('Сначала сформируйте экспорт', 'warning'); return; }
        try {
            const token = localStorage.getItem('auth_token');
            const resp = await fetch('/api/oplata/onec-export-file', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(token ? { 'Authorization': 'Bearer ' + token } : {}) },
                body: JSON.stringify({ rows })
            });
            if (!resp.ok) {
                const j = await resp.json().catch(() => ({}));
                toast('Ошибка: ' + (j.error || ('HTTP ' + resp.status)), 'error');
                return;
            }
            const blob = await resp.blob();
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = 'форма для загрузки счетов.xlsx';
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(a.href);
            toast('Файл «форма для загрузки счетов» скачан');
        } catch (e) {
            toast('Ошибка скачивания: ' + (e.message || e), 'error');
        }
    },

    oneCClose(id) {
        document.getElementById(id).classList.add('hidden');
    },

    renderSteps() {
        const el = id => document.getElementById(id);
        if (!el('ostep1')) return; // страница без панели шагов
        const z = OplataRabot.oplStepRow();
        const ctrl = ['ost1Attach', 'ost1Clear', 'ost2Data1s', 'ost2OneC', 'ost3Print',
                      'ost4Attach', 'ost4Clear', 'ost5Send', 'ost5Clear', 'ost5Email',
                      'ost5EmailToggle'];

        if (!z) {
            ['ost1File', 'ost4File'].forEach(id => OplataRabot.setFileLink(id, ''));
            ['ost2Data1s', 'ost5Data'].forEach(id => { if (el(id)) el(id).value = ''; });
            for (let i = 1; i <= 5; i++) {
                const fs = el('ostep' + i);
                if (fs) { fs.classList.add('blocked'); fs.style.display = ''; }
                const b = el('obadge' + i);
                if (b) b.className = 'step-badge';
            }
            el('ost2OneSRow').style.display = '';
            el('ostep2Title').textContent = 'Шаг 2';
            if (el('ost5Email')) el('ost5Email').value = '';
            if (el('ost5Info')) el('ost5Info').textContent = '';
            if (el('ost5EmailList')) el('ost5EmailList').hidden = true;
            ctrl.forEach(id => { if (el(id)) el(id).disabled = true; });
            OplataRabot.renderStepHints(null, { 1: false, 2: false, 3: false, 4: false, 5: false });
            return;
        }

        const avans = z.tip_oplaty === 'avans';
        const locker = isLocked('oplata_rabot', z.id);

        // ✅ [ПОСТАВКА 215] 3-я доработка: состав шагов по типу оплаты.
        // АВАНС: 1 (PDF платежки) → 2 (УВЕДОМЛЕНИЕ о проведении оплаты —
        // блок ostep5, показанный как «шаг 2»; старый шаг 2 «Отправка
        // документа на почту» удалён как дублирующий уведомление),
        // шаги 3/4 скрыты. ОКОНЧАТЕЛЬНЫЙ РАСЧЁТ: 1 (PDF) → 2 (дата в 1С) →
        // 3 (реестр) → 4 (скан реестра) → 5 (уведомление).
        // Шаг уведомления показывается под своим номером: у аванса бейдж «2»,
        // у окончательного — «5».
        const uvedStep = avans ? 2 : 5;
        for (const i of [2, 3, 4, 5]) {
            const fs = el('ostep' + i);
            if (!fs) continue;
            if (i === 5) {
                // блок уведомления: виден обоим типам; для аванса ostep2
                // (1С) скрыт, а ostep5 показывает бейдж «2»
                fs.style.display = '';
                el('obadge5').textContent = String(uvedStep);
                el('ostep5Title').textContent = 'Уведомление о проведении оплаты';
            } else if (i === 2) {
                // шаг 2: у аванса — блок 1С скрыт (уведомление = шаг 2),
                // у окончательного — «Занесение акта в 1С»
                fs.style.display = avans ? 'none' : '';
                el('ostep2Title').textContent = 'Занесение акта в 1С';
            } else {
                fs.style.display = avans ? 'none' : '';
            }
        }

        // шаг уведомления доступен, когда выполнен предыдущий шаг типа оплаты:
        // аванс — PDF платежки (шаг 1); окончательный — скан реестра (шаг 4)
        const uvedPrevDone = avans
            ? !!(z.ssylka_doc && String(z.ssylka_doc).trim())
            : !!(z.ssylka_scan_reestra && String(z.ssylka_scan_reestra).trim());
        // уведомление отправлено: data_email_otpravki (1-я доработка —
        // существующая колонка, без дубля data_email_uved)
        const uvedDone = !!(z.data_email_otpravki && String(z.data_email_otpravki).trim());

        const done = {
            1: !!(z.ssylka_doc && String(z.ssylka_doc).trim()),
            2: avans ? uvedDone : !!(z.data_vneseniya_1s && String(z.data_vneseniya_1s).trim()),
            3: false, // ✅ T106: заглушка печати реестра — состояния нет
            4: !!(z.ssylka_scan_reestra && String(z.ssylka_scan_reestra).trim()),
            5: uvedDone
        };
        // ostep5 открывается по готовности предыдущего шага ТИПА ОПЛАТЫ
        const open = { 1: true, 2: done[1], 3: done[2], 4: done[2], 5: uvedPrevDone };

        // бейджи: ostep5 нумеруется своим номером (аванс — 2), состояние —
        // done/open блока уведомления
        for (let i = 1; i <= 5; i++) {
            const badge = el('obadge' + i);
            const isUved = (i === 5);
            const d = isUved ? uvedDone : done[i];
            const o = isUved ? uvedPrevDone : open[i];
            if (d) badge.className = 'step-badge done';
            else if (o) badge.className = 'step-badge active';
            else badge.className = 'step-badge';
            const fs = el('ostep' + i);
            fs.classList.toggle('blocked', !o);
        }

        OplataRabot.setFileLink('ost1File', z.ssylka_doc);
        OplataRabot.setFileLink('ost4File', z.ssylka_scan_reestra);
        el('ost2Data1s').value = z.data_vneseniya_1s || '';
        el('ost1Attach').disabled = !!locker;
        el('ost1Clear').disabled = !done[1] || !!locker;
        el('ost2Data1s').disabled = !open[2] || !!locker;
        el('ost2OneC').disabled = !open[2] || !!locker;   // [ПОСТАВКА 052] экспорт в 1С — доступен вместе с шагом 2
        el('ost3Print').disabled = !open[3];
        el('ost4Attach').disabled = !open[4] || !!locker;
        el('ost4Clear').disabled = !done[4] || !!locker;
        OplataRabot.renderStep5(z, uvedPrevDone, uvedDone, !!locker);   // ✅ [ПОСТАВКА 215]
        OplataRabot.renderStepHints(z, open);
    },

    // ✅ [ПОСТАВКА 215] шаг «Уведомление о проведении оплаты» (блок ostep5;
    // у аванса показывается как шаг 2). Внешний вид — как шаг 1 «Отправка на
    // согласование контрагенту» страницы «Заказы по договорам»:
    //   ДАТА: readonly-поле (data_email_otpravki) + кнопка «✕» (сброс отправки);
    //   Email: комбобокс множественного выбора + кнопка «✉ ➜».
    // Список комбобокса — уникальные адреса ПО ТИПУ оплаты (аванс — свои,
    // окончательный расчёт — свои, НЕ смешиваются) + свой адрес (метка «себе»).
    renderStep5(z, isOpen, isDone, locker) {
        const el = id => document.getElementById(id);
        if (!el('ostep5')) return;
        const avans = z.tip_oplaty === 'avans';
        el('ost5Send').disabled = !isOpen || !!locker;
        el('ost5Clear').disabled = !isDone || !!locker;
        el('ost5Email').disabled = !isOpen || !!locker;
        el('ost5EmailToggle').disabled = !isOpen || !!locker;
        // ДАТА: дата последней отправки уведомления (data_email_otpravki);
        // кнопка «✕» сбрасывает отправку (email_otpravki + data_email_otpravki)
        el('ost5Data').value = z.data_email_otpravki || '';
        // поле Email — ранее отправленный список адресов через «;»
        el('ost5Email').value = z.email_otpravki || '';
        if (el('ost5EmailList')) el('ost5EmailList').hidden = true;
        // инфострока: что именно уйдёт в письме
        el('ost5Info').textContent = avans
            ? 'Письмо аванса: направляется счёт на оплату аванса (№ акта/счёта, заказ к договору, договор); вложения — PDF платёжного документа и скан подписанного заказа к договору (шаг 3 «Заказов к договорам»).'
            : 'Письмо окончательного расчёта: перечень всех позиций, прикреплённых к платежке (№ чертежа, наименование, заказы, кол-во) — работы выполнены и направлены на оплату, дата занесения акта в 1С; вложение — PDF платёжного документа.';
        if (!isOpen) {
            OplataRabot._emailOptions = [];
            return;
        }

        // 2-я доработка: список комбобокса — по типу оплаты (несмешиваем)
        OplataRabot.loadStep5EmailOptions(z).catch(e => console.error('[renderStep5]', e));
    },

    // ✅ [ПОСТАВКА 215] 2-я доработка: адреса комбобокса шага уведомления.
    // Свой адрес Igor.chesnokov@vaz.ru — ВСЕГДА первым (метка «себе»);
    // далее — уникальные адреса РАНЕЕ отправленных писем ПО ТИПУ оплаты
    // платежки (аванс — свой список, окончательный расчёт — свой, списки
    // между собой НЕ смешиваются; GET /api/oplata/engineer-emails?tip=).
    OWN_EMAIL: 'Igor.chesnokov@vaz.ru',
    _emailOptions: [],
    _renderEmailList: null,

    async loadStep5EmailOptions(z) {
        const input = document.getElementById('ost5Email');
        const lst = document.getElementById('ost5EmailList');
        if (lst) lst.hidden = true;   // список свёрнут до раскрытия
        const tip = z.tip_oplaty || '';
        OplataRabot._emailOptions = [{ email: OplataRabot.OWN_EMAIL, extra: 'себе' }];
        try {
            const qs = tip ? ('?tip=' + encodeURIComponent(tip)) : '';
            const rows = await api('GET', '/api/oplata/engineer-emails' + qs);
            (Array.isArray(rows) ? rows : []).forEach(h => {
                const em = String(h.email || '').trim();
                if (!em) return;
                if (em.toLowerCase() === OplataRabot.OWN_EMAIL.toLowerCase()) return;   // свой уже в списке
                if (OplataRabot._emailOptions.some(o => o.email.toLowerCase() === em.toLowerCase())) return;
                OplataRabot._emailOptions.push({ email: em, extra: '' });
            });
        } catch (e) {
            console.error('[loadStep5EmailOptions]', e);
        }
        // поле Email — ранее отправленный список адресов через «;»
        if (z.email_otpravki) input.value = z.email_otpravki;
    },

    // ✅ [ПОСТАВКА 215] комбобокс «Email» шага уведомления — как шаг 1
    // orders (T20): множественный выбор (клик добавляет/убирает адрес
    // через «;»), свободный ввод, фильтр по фрагменту, Esc/Enter/клик
    // мимо — закрыть.
    initStep5EmailCombo() {
        const input = document.getElementById('ost5Email');
        const list = document.getElementById('ost5EmailList');
        const toggle = document.getElementById('ost5EmailToggle');
        if (!input || !list) return;
        const setArrow = () => { if (toggle) toggle.textContent = list.hidden ? '▾' : '▴'; };
        const close = () => { list.hidden = true; setArrow(); };
        if (toggle) {
            toggle.addEventListener('mousedown', e => e.preventDefault());
            toggle.addEventListener('click', () => {
                if (list.hidden) { OplataRabot._renderEmailList(); if (!list.hidden) input.focus(); }
                else close();
            });
        }
        OplataRabot._renderEmailList = () => {
            if (!OplataRabot._emailOptions.length) { close(); return; }
            // фильтр по вводимому фрагменту (текст после последней «;»);
            // готовый адрес из списка фильтр сбрасывает (иначе фильтрует себя)
            const frag = String(input.value || '').split(';').pop().trim();
            const isExact = OplataRabot._emailOptions.some(o => o.email.toLowerCase() === frag.toLowerCase());
            const typed = isExact ? '' : frag.toLowerCase();
            const chosen = OplataRabot._emailTokens(input);
            const items = OplataRabot._emailOptions.filter(o =>
                !typed || o.email.toLowerCase().includes(typed) || String(o.extra || '').toLowerCase().includes(typed));
            if (!items.length) {
                list.innerHTML = '';
                const div = document.createElement('div');
                div.className = 'combo-empty';
                div.textContent = 'адрес не найден — он будет введён вручную';
                list.appendChild(div);
                list.hidden = false; setArrow();
                return;
            }
            list.innerHTML = '';
            items.forEach(o => {
                const isSel = chosen.some(c => c === o.email.toLowerCase());
                const div = document.createElement('div');
                div.className = 'combo-item' + (isSel ? ' selected' : '');
                const mark = document.createElement('span');
                mark.className = 'em-mark';
                mark.textContent = isSel ? '✓' : '';
                const em = document.createElement('span');
                em.textContent = o.email;
                div.appendChild(mark); div.appendChild(em);
                if (o.extra) {
                    const ex = document.createElement('span');
                    ex.className = 'em-extra';
                    ex.textContent = o.extra;
                    div.appendChild(ex);
                }
                div.addEventListener('mousedown', (e) => {
                    e.preventDefault();                 // раньше blur — фокус остаётся в поле
                    OplataRabot._toggleEmailToken(o.email);
                });
                list.appendChild(div);
            });
            list.hidden = false; setArrow();
        };
        input.addEventListener('focus', OplataRabot._renderEmailList);
        input.addEventListener('input', OplataRabot._renderEmailList);
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' || e.key === 'Enter') { close(); if (e.key === 'Enter') e.preventDefault(); }
        });
        input.addEventListener('blur', () => setTimeout(close, 150));
        document.addEventListener('click', (e) => {
            if (!e.target.closest('#ost5EmailCombo')) close();
        });
    },

    // ✅ [ПОСТАВКА 215] текущие адреса поля (нижний регистр, без пустых)
    _emailTokens(input) {
        return String(input.value || '').split(';')
            .map(s => s.trim().toLowerCase()).filter(Boolean);
    },

    // ✅ [ПОСТАВКА 215] клик по пункту: адрес есть — убрать, нет — дописать «;»
    _toggleEmailToken(email) {
        const input = document.getElementById('ost5Email');
        const key = String(email).toLowerCase();
        const parts = String(input.value || '').split(';').map(s => s.trim()).filter(Boolean);
        const kept = [];
        let removed = false;
        for (const p of parts) {
            if (p.toLowerCase() === key) { removed = true; continue; }
            kept.push(p);
        }
        if (!removed) kept.push(String(email).trim());
        input.value = kept.join(';');
        if (OplataRabot._renderEmailList) OplataRabot._renderEmailList();
    },

    renderStepHints(z, open) {
        const hints = {
            1: 'Шаги работы с платежкой доступны после её сохранения — выберите платежный документ в таблице «Платежные документы».',
            2: 'Шаг недоступен: сначала прикрепите PDF платёжного документа (шаг 1).',
            3: 'Шаг недоступен: сначала выполните шаг 2.',
            4: 'Шаг недоступен: сначала выполните шаг 2.',
            5: 'Шаг недоступен: сначала выполните шаг 2 (аванс) / шаг 4 (окончательный расчёт) — письмо о проведении оплаты отправляется по завершённой платежке.'
        };
        for (let i = 1; i <= 5; i++) {
            const h = document.getElementById('ohint' + i);
            if (!h) continue;
            const blocked = z ? !open[i] : true;
            if (blocked && hints[i]) { h.textContent = hints[i]; h.style.display = 'block'; }
            else h.style.display = 'none';
        }
    },

    setFileLink(id, p) {
        const a = document.getElementById(id);
        if (!a) return;
        if (p) {
            a.href = p;
            a.textContent = '📎 ' + decodeURIComponent(String(p).split('/').pop());
            a.classList.remove('hidden');
        } else {
            a.classList.add('hidden');
            a.removeAttribute('href');
            a.textContent = '';
        }
    },

    // прикрепление файла шага 1/4: загрузка на сервер + запись в платежку
    async uploadStepFile(input, kind, field) {
        const file = input.files && input.files[0];
        input.value = '';
        const z = OplataRabot.oplStepRow();
        if (!file || !z) return;
        if (!/\.pdf$/i.test(file.name)) { toast('Прикрепить можно только файл PDF', 'warning'); return; }
        try {
            toast('Загрузка файла...', 'warning');
            const url = `/api/oplata/upload-file?name=${encodeURIComponent(file.name)}&kind=${kind}`;
            const resp = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/octet-stream' },
                body: file
            });
            const r = await resp.json();
            if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
            toast('Файл загружен', 'success');
            await OplataRabot.putStep({ [field]: r.path });
        } catch (e) {
            toast('Ошибка загрузки: ' + e.message, 'error');
        }
    },

    async clearStepField(field, what) {
        const z = OplataRabot.oplStepRow();
        if (!z) return;
        if (!confirm(`Удалить ${what}?`)) return;
        await OplataRabot.putStep({ [field]: '' });
    },

    // запись полей шагов на сервер + обновление данных платежки
    async putStep(patch) {
        const z = OplataRabot.oplStepRow();
        if (!z) return;
        try {
            const r = await api('PUT', `/api/oplata/zapisi/${encodeURIComponent(z.id)}/step`, { patch });
            if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
            await OplataRabot.loadOpl();   // внутри — renderSteps()
        } catch (e) {
            toast('Ошибка: ' + e.message, 'error');
        }
    },

    // ✅ [ПОСТАВКА 215] 3-я доработка: старый шаг 2 (аванс) «Отправка
    // документа на почту» УДАЛЁН — его логика дублировала шаг уведомления.
    // Отправка документа на почту идёт ТОЛЬКО через sendEngineerEmail ниже.

    // ✅ [ПОСТАВКА 215] кнопка «✕» шага уведомления (как clearStep1 orders):
    // сброс отправки — очищает email_otpravki и data_email_otpravki
    async clearStep5() {
        const z = OplataRabot.oplStepRow();
        if (!z) return;
        if (!confirm('Сбросить отправку уведомления о проведении оплаты?')) return;
        await OplataRabot.putStep({ email_otpravki: '', data_email_otpravki: '' });
    },

    // ============================================================
    // ✅ [ПОСТАВКА 214→215] шаг «Уведомление о проведении оплаты» (у аванса —
    // шаг 2, у окончательного расчёта — шаг 5). Тексты разные:
    //   аванс — «направляю счёт на оплату аванса …» (фирма, заказ с датой,
    //           договор № с датой) + вложения: скан подписанного заказа
    //           к договору (шаг 3 «Заказов к договорам») + PDF платёжного
    //           документа (шаг 1);
    //   окончательный расчёт — перечень всех позиций платежки (чертёж,
    //           наименование, заказы, кол-во) — работы выполнены и направлены
    //           на оплату (дата занесения акта в 1С) + PDF платёжки.
    // Внешний вид шага — как шаг 1 «Отправка на согласование контрагенту»
    // (orders): поле ДАТА + «✕», комбобокс Email + «✉ ➜».
    // Модальное окно предпросмотра — как там же: вкладка «✉ Письмо»
    // с редактируемым текстом (showExcelPreview + buildEmailPreviewHtml).
    // 4-я доработка: копия письма (cc) — как у всех писем приложения.
    // ============================================================
    async sendEngineerEmail() {
        const z = OplataRabot.oplStepRow();
        if (!z) return;
        // адреса — из комбобокса Email шага уведомления (несколько через «;»)
        const emailRaw = document.getElementById('ost5Email').value;
        const emailList = emailRaw.split(/[;,\s]+/).map(s => s.trim()).filter(Boolean);
        if (!emailList.length) { toast('Выберите email в поле «Email»', 'warning'); return; }
        const bad = emailList.filter(s => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
        if (bad.length) { toast('Некорректный адрес: ' + bad.join(', '), 'error'); return; }
        document.getElementById('ost5Email').value = emailList.join(';');

        try {
            // серверный предпросмотр письма (тот же конструктор, что и при отправке)
            toast('Формирование письма...', 'warning');
            const pr = await api('POST', '/api/oplata/engineer-email-preview', {
                oplId: z.id, email: emailList.join(';')
            });
            if (pr.error) { toast('Ошибка: ' + pr.error, 'error'); return; }

            // модалка: вкладка «✉ Письмо» (текст редактируется — правки уйдут
            // в письмо); подпись вложений зависит от типа оплаты;
            // копия (cc) показывается как у всех писем
            const attachSub = pr.avans
                ? 'вложения: PDF платёжного документа + скан подписанного заказа к договору'
                : 'вложение: PDF платёжного документа';
            const tabs = {
                email: buildEmailPreviewHtml(
                    { subject: pr.subject, to: pr.to, cc: pr.cc || '', body: pr.body },
                    (pr.attachments || []).join(' + '),
                    attachSub
                )
            };
            const confirmed = await showExcelPreview(tabs,
                { email: { label: '✉ Письмо' } },
                {
                    title: '📧 Уведомление о проведении оплаты — предпросмотр письма',
                    confirmText: '✅ Подтвердить и отправить'
                });
            if (!confirmed) { toast('Отправка отменена пользователем', 'warning'); return; }
            const editedBody = (confirmed && confirmed.emailBodies && confirmed.emailBodies.email) || null;

            // отправка (отредактированный текст — если правили в предпросмотре)
            toast('Отправка письма...', 'warning');
            const r = await api('POST', '/api/oplata/engineer-email', {
                oplId: z.id,
                email: emailList.join(';'),
                ...(editedBody ? { body: editedBody } : {})
            });
            if (r.error) { toast('Ошибка: ' + r.error, 'error'); return; }
            toast('Уведомление отправлено: ' + r.email + ' (' + r.date + ')', 'success');
            await OplataRabot.loadOpl();   // внутри — renderSteps() (шаг отмечен)
        } catch (e) {
            toast('Ошибка: ' + e.message, 'error');
        }
    },

    updateButtons() {
        const operSel = !!OplataRabot.selectedOperId;
        const oplSel = !!OplataRabot.selectedOplId;
        const pozSel = state.tables.oplPoz ? state.tables.oplPoz.getSelectedIds().length > 0 : false;
        const reqOk = OplataRabot.requiredFiltersReady(); // ✅ T104: фирма + № зак. дог.

        // ✅ T108: правило всего приложения — «➕» СОЗДАЕТ платежку: активна
        // только в режиме добавления (платежка не выбрана) при готовых
        // обязательных фильтрах, выбранной операции и отмеченных позициях;
        // «💾» ТОЛЬКО сохраняет выбранную платежку (операция не требуется)
        const btnAdd = document.getElementById('btnOplAdd');
        const canAdd = !oplSel && reqOk && operSel && pozSel;
        btnAdd.disabled = !canAdd;
        btnAdd.title = canAdd
            ? 'Добавить платежный документ'
            : (oplSel
                ? 'Выбран платежный документ — режим добавления включается кликом по заголовку таблицы «Платежные документы»'
                : 'Заполните фильтры «Фирма» и «№ зак. дог.», выберите транспортную операцию и отметьте грузовые позиции');

        document.getElementById('btnOplSave').disabled = !(oplSel && reqOk);
        document.getElementById('btnOplDel').disabled = !oplSel;
        document.getElementById('btnPrivyazat').disabled = !(operSel && oplSel && pozSel);
        document.getElementById('btnOtvyazat').disabled = !(operSel && oplSel && pozSel);
    }
};
