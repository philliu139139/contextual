import { getSettings, saveSettings } from '../core/settings';

async function init() {
  const settings = await getSettings();
  const globalToggle = document.getElementById('globalToggle') as HTMLInputElement;
  const siteToggle = document.getElementById('siteToggle') as HTMLInputElement;
  const openOptionsBtn = document.getElementById('openOptions');

  globalToggle.checked = settings.enabled;

  let currentHostname = '';
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.url) {
      currentHostname = new URL(tabs[0].url).hostname;
      siteToggle.checked = !settings.disabledSites.includes(currentHostname);
    }
  } catch {
    siteToggle.checked = true;
  }

  globalToggle.addEventListener('change', async () => {
    await saveSettings({ enabled: globalToggle.checked });
  });

  siteToggle.addEventListener('change', async () => {
    let disabledSites = [...settings.disabledSites];
    if (siteToggle.checked) {
      disabledSites = disabledSites.filter((h) => h !== currentHostname);
    } else if (currentHostname && !disabledSites.includes(currentHostname)) {
      disabledSites.push(currentHostname);
    }
    await saveSettings({ disabledSites });
  });

  openOptionsBtn?.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });
}

init();
