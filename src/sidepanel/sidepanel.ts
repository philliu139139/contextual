import { resolveUiLanguage, t } from '../core/i18n';
import { getSettings, onSettingsChanged } from '../core/settings';

function render(uiLang?: string) {
  const lang = resolveUiLanguage(uiLang);
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((element) => {
    const key = element.dataset.i18n;
    if (key) element.textContent = t(key, lang);
  });
  document.title = t('sidebarTitle', lang);
}

void getSettings().then((settings) => render(settings.uiLang));
onSettingsChanged((settings) => render(settings.uiLang));
