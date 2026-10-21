import { t, resolveUiLanguage } from '../core/i18n';
import {
  getSettings,
  hostnameMatchesSite,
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
  document.title = t('extName', lang);
}

async function init() {
  settings = await getSettings();
  const globalToggle = document.getElementById('globalToggle') as HTMLInputElement;
  const siteToggle = document.getElementById('siteToggle') as HTMLInputElement;
  const openOptionsBtn = document.getElementById('openOptions');
  const openSidebarBtn = document.getElementById('openSidebar');

  globalToggle.checked = settings.enabled;

  let currentHostname = '';
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.url) {
      currentHostname = new URL(tabs[0].url).hostname;
      siteToggle.checked = !settings.disabledSites.some((site) => hostnameMatchesSite(currentHostname, site));
      siteToggle.disabled = !currentHostname;
    }
  } catch {
    siteToggle.checked = true;
    siteToggle.disabled = true;
  }

  renderText();
  onSettingsChanged((nextSettings) => {
    settings = nextSettings;
    renderText();
    globalToggle.checked = settings.enabled;
    if (currentHostname) {
      siteToggle.checked = !settings.disabledSites.some((site) => hostnameMatchesSite(currentHostname, site));
    }
  });

  globalToggle.addEventListener('change', async () => {
    await saveSettings({ enabled: globalToggle.checked });
  });

  siteToggle.addEventListener('change', async () => {
    if (!currentHostname) return;
    const disabledSites = siteToggle.checked
      ? settings.disabledSites.filter((site) => !hostnameMatchesSite(currentHostname, site))
      : [...settings.disabledSites, currentHostname];
    settings = { ...settings, disabledSites };
    await saveSettings({ disabledSites });
  });

  openOptionsBtn?.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  openSidebarBtn?.addEventListener('click', () => {
    chrome.windows.getCurrent((window) => {
      if (window.id === undefined) return;
      void chrome.sidePanel.open({ windowId: window.id });
    });
  });
}

init();
