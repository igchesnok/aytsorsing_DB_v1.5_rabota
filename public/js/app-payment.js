// ============================================================
// ТОЧКА ВХОДА: СТРАНИЦА «ОПЛАТА РАБОТ» (✅ T102)
// ============================================================
import { api } from './common/utils.js';
import { initCommonUI } from './common/ui/index.js';
import { connectWs, EditLock, setHandlers } from './common/websocket.js';
import { initResizers, resetResizerStylesOnResize } from './common/resizer.js';
import { OplataRabot } from './modules/oplataRabot.js';
import { state } from './common/state.js';

function getCurrentEditContext() {
    return {
        table: 'oplata_rabot',
        id: OplataRabot.selectedOplId
    };
}

document.addEventListener('DOMContentLoaded', async () => {
    connectWs();

    initCommonUI({
        contextResolver: getCurrentEditContext,
        onTabChange: () => OplataRabot.updateButtons()
    });

    setHandlers({
        onDataChanged: (msg) => {
            if (EditLock.current?.table === msg.table && EditLock.current?.id === msg.id) return;
            // ✅ T107: платежные документы больше не привязаны к выбранной
            // операции — их список перезагружается при любом изменении
            if (msg.table === 'oplata_rabot' || msg.table === 'gryz_poz') {
                Promise.all([OplataRabot.loadOpl(), OplataRabot.loadPoz()]);
            }
            if (msg.table === 'transport_oper') {
                OplataRabot.loadOpers();
            }
        },
        updateButtons: () => OplataRabot.updateButtons(),
        // ✅ [ПОСТАВКА 219] обновление блокировок от сервера (locks_update):
        // другой клиент начал/закончил редактирование выбранной платёжки —
        // форма синхронизируется БЕЗ перезагрузки страницы (баннер «Запись
        // редактирует: …» ставится/снимается, поля блокируются/разблокируются)
        onLocksUpdate: () => OplataRabot.syncFormLockState()
    });

    await OplataRabot.init();

    initResizers();
    resetResizerStylesOnResize();

    await OplataRabot.loadFilters();
    // ✅ T107: обе таблицы загружаются сразу — платежные документы показывают
    // все платежки, выбор операции на старте не требуется
    await Promise.all([OplataRabot.loadOpl(), OplataRabot.loadOpers()]);
});
