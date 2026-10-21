import { resolveUiLanguage, t } from '../core/i18n';
import {
  getSettings,
  normalizeHostname,
  onSettingsChanged,
  saveSettings,
  type UserSettings
} from '../core/settings';

let settings: UserSettings;

function renderText() {
  const lang = resolveUiLanguage(settings.uiLang);
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((element) => {
    const key = element.dataset.i18n;
    if (key) element.textContent = t(key, lang);
  });
  document.title = t('settingsTitle', lang);
}

function renderDisabledSites(sites: string[], removeLabel: string) {
  const disabledSitesList = document.getElementById('disabledSitesList') as HTMLElement;
  disabledSitesList.innerHTML = '';
  sites.forEach((site) => {
    const div = document.createElement('div');
    div.style.display = 'flex';
    div.style.justifyContent = 'space-between';
    div.style.marginBottom = '4px';
    const siteName = document.createElement('span');
    siteName.textContent = site;
    const removeButton = document.createElement('button');
    removeButton.textContent = removeLabel;
    removeButton.addEventListener('click', async () => {
      const updated = sites.filter((item) => item !== site);
      settings = { ...settings, disabledSites: updated };
      await saveSettings({ disabledSites: updated });
    });
    div.append(siteName, removeButton);
    disabledSitesList.appendChild(div);
  });
}

async function init() {
  settings = await getSettings();

  const uiLang = document.getElementById('uiLang') as HTMLSelectElement;
  const triggerMode = document.getElementById('triggerMode') as HTMLSelectElement;
  const hoverDelay = document.getElementById('hoverDelay') as HTMLInputElement;
  const displayMode = document.getElementById('displayMode') as HTMLSelectElement;
  const phoneticType = document.getElementById('phoneticType') as HTMLSelectElement;
  const toneColors = document.getElementById('toneColors') as HTMLInputElement;
  const disabledSitesList = document.getElementById('disabledSitesList') as HTMLElement;
  const newDisabledSite = document.getElementById('newDisabledSite') as HTMLInputElement;
  const addSiteBtn = document.getElementById('addSite');

  uiLang.value = settings.uiLang;
  triggerMode.value = settings.triggerMode;
  hoverDelay.value = String(settings.hoverDelay);
  displayMode.value = settings.displayMode;
  phoneticType.value = settings.phoneticType;
  toneColors.checked = settings.toneColors;

  renderText();
  renderDisabledSites(settings.disabledSites, t('removeSite', resolveUiLanguage(settings.uiLang)));
  onSettingsChanged((nextSettings) => {
    settings = nextSettings;
    uiLang.value = settings.uiLang;
    renderText();
    renderDisabledSites(settings.disabledSites, t('removeSite', resolveUiLanguage(settings.uiLang)));
  });

  const update = async () => {
    settings = {
      ...settings,
      uiLang: uiLang.value as UserSettings['uiLang'],
      triggerMode: triggerMode.value as UserSettings['triggerMode'],
      hoverDelay: Number(hoverDelay.value),
      displayMode: displayMode.value as UserSettings['displayMode'],
      phoneticType: phoneticType.value as UserSettings['phoneticType'],
      toneColors: toneColors.checked
    };
    await saveSettings({
      uiLang: settings.uiLang,
      triggerMode: settings.triggerMode,
      hoverDelay: settings.hoverDelay,
      displayMode: settings.displayMode,
      phoneticType: settings.phoneticType,
      toneColors: toneColors.checked
    });
    renderText();
  };

  uiLang.addEventListener('change', update);
  triggerMode.addEventListener('change', update);
  hoverDelay.addEventListener('change', update);
  displayMode.addEventListener('change', update);
  phoneticType.addEventListener('change', update);
  toneColors.addEventListener('change', update);

  addSiteBtn?.addEventListener('click', async () => {
    const val = normalizeHostname(newDisabledSite.value);
    if (val && !settings.disabledSites.includes(val)) {
      const updated = [...settings.disabledSites, val];
      settings = { ...settings, disabledSites: updated };
      await saveSettings({ disabledSites: updated });
      newDisabledSite.value = '';
    }
  });
}

init();
