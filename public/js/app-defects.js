// ============================================================
// public/js/app-defects.js — ✅ T57: ТОЧКА ВХОДА «РАБОТА С БРАКОМ»
// (страница технолога: принятие решения по браку)
// ============================================================
import { initCommonUI } from './common/ui/index.js';
import { connectWs, setHandlers } from './common/websocket.js';
import { initResizers, resetResizerStylesOnResize } from './common/resizer.js';

import { TehnologBraki } from './modules/tehnologBraki.js';

function getCurrentEditContext() {
  return { table: 'resheniya_tehnologa', id: TehnologBraki._selectedId };
}

document.addEventListener('DOMContentLoaded', async () => {
  connectWs();

  initCommonUI({
    contextResolver: getCurrentEditContext,
    onTabChange: () => {}
  });

  setHandlers({
    onDataChanged: (msg) => {
      if (['braki', 'resheniya_tehnologa'].includes(msg.table)) {
        TehnologBraki.onWsChange(msg);
      }
    },
    updateButtons: () => TehnologBraki.updateButtons()
  });

  await TehnologBraki.init();
  initResizers();
  resetResizerStylesOnResize();
  await TehnologBraki.loadAll();
  // ✅ Правило приложения: старт страницы — в режиме добавления
  await TehnologBraki.onHeaderClick();
});
