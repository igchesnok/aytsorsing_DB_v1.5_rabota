// ============================================================
// public/js/app-otk.js — ✅ T57: ТОЧКА ВХОДА «ПРИЕМКА ОТК»
// ============================================================
import { initCommonUI } from './common/ui/index.js';
import { connectWs, setHandlers } from './common/websocket.js';
import { initResizers, resetResizerStylesOnResize } from './common/resizer.js';

import { Otk } from './modules/otk.js';

function getCurrentEditContext() {
  return { table: 'braki', id: Otk._selectedId };
}

document.addEventListener('DOMContentLoaded', async () => {
  connectWs();

  initCommonUI({
    contextResolver: getCurrentEditContext,
    onTabChange: () => {}
  });

  setHandlers({
    onDataChanged: (msg) => {
      if (['braki', 'gryz_poz', 'resheniya_tehnologa'].includes(msg.table)) {
        Otk.onWsChange(msg);
      }
    },
    updateButtons: () => Otk.updateButtons()
  });

  await Otk.init();
  initResizers();
  resetResizerStylesOnResize();
  await Otk.loadAll();
  // ✅ Правило приложения: старт страницы — в режиме добавления
  await Otk.onHeaderClick();
});
