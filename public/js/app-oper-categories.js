// ============================================================
// public/js/app-oper-categories.js ✅ [ПОСТАВКА 221]
// ТОЧКА ВХОДА: СТРАНИЦА «КАТЕГОРИИ И ОПЕРАЦИИ» (Справочники)
// Master-детейл по методике MasterDetailModule (как страница Фирм):
//   мастер  — категории (oper_categories, вкладка «Категории»);
//   детейл  — операции категории (oper_names, вкладка «Операции»,
//             заблокирована до выбора категории).
// Справочник — источник селектов «Редактора маршрутов движения детали».
// ============================================================
import { MasterDetailModule } from './common/master-detail-module.js';
import { initCommonUI } from './common/ui/index.js';
import { connectWs, EditLock, setHandlers } from './common/websocket.js';
import { initResizers, resetResizerStylesOnResize } from './common/resizer.js';
import operCategoriesConfig from './configs/operCategories.config.js';
import operNamesConfig from './configs/operNames.config.js';

const OperCat = new MasterDetailModule({
    master: operCategoriesConfig,
    children: [operNamesConfig]
});

document.addEventListener('DOMContentLoaded', async () => {
    connectWs();

    // Единый резолвер контекста для авто-блокировок (auto-lock.js) и DirtyGuard
    initCommonUI({
        contextResolver: () => {
            const activeTab = document.querySelector('.tab.active');
            const tabId = activeTab?.dataset.tab;

            if (tabId === 'tabKat') {
                return { table: 'oper_categories', id: OperCat.selectedMasterId };
            }
            if (tabId === 'tabOper') {
                const child = OperCat.getChild('oper_names');
                return { table: 'oper_names', id: child?.selectedId };
            }
            return null;
        },
        onTabChange: (tabId) => {
            if (tabId === 'tabKat') OperCat.getMaster().updateButtonStates();
            if (tabId === 'tabOper') OperCat.getChild('oper_names')?.updateButtonStates();
        }
    });

    // Глобальные WebSocket-обработчики для страницы
    setHandlers({
        onDataChanged: (msg) => {
            if (EditLock.current?.table === msg.table && EditLock.current?.id === msg.id) return;

            if (msg.table === 'oper_categories') OperCat.getMaster().load();

            // Дочерние данные перезагружаем только при выбранной категории
            if (OperCat.selectedMasterId && msg.table === 'oper_names') {
                OperCat.getChild('oper_names')?.load();
            }
        },
        updateButtons: () => {
            OperCat.getMaster().updateButtonStates();
            OperCat.getChild('oper_names')?.updateButtonStates();
        },
        // Синхронизация баннеров на формах при обновлении блокировок
        onLocksUpdate: () => {
            OperCat.getMaster()._syncFormLockState();
            OperCat.getChild('oper_names')?._syncFormLockState();
        }
    });

    // Инициализация модулей (загрузка мастера, блокировка детейла)
    await OperCat.init();

    // Инициализация ресайзеров
    initResizers();
    resetResizerStylesOnResize();

    // Загрузка данных мастера (как на странице Фирм)
    await OperCat.loadMaster();
    OperCat.getMaster()._onHeaderClick();
});
