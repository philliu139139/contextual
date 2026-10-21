import { getSettings, saveSettings } from '../core/settings';

async function init() {
  const settings = await getSettings();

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

  function renderDisabledSites(sites: string[]) {
    disabledSitesList.innerHTML = '';
    sites.forEach((site) => {
      const div = document.createElement('div');
      div.style.display = 'flex';
      div.style.justifyContent = 'space-between';
      div.style.marginBottom = '4px';
      div.innerHTML = `<span>${site}</span> <button data-site="${site}">Remove</button>`;
      div.querySelector('button')?.addEventListener('click', async () => {
        const updated = sites.filter((s) => s !== site);
        await saveSettings({ disabledSites: updated });
        renderDisabledSites(updated);
      });
      disabledSitesList.appendChild(div);
    });
  }

  renderDisabledSites(settings.disabledSites);

  const update = async () => {
    await saveSettings({
      uiLang: uiLang.value,
      triggerMode: triggerMode.value as any,
      hoverDelay: Number(hoverDelay.value),
      displayMode: displayMode.value as any,
      phoneticType: phoneticType.value as any,
      toneColors: toneColors.checked
    });
  };

  uiLang.addEventListener('change', update);
  triggerMode.addEventListener('change', update);
  hoverDelay.addEventListener('change', update);
  displayMode.addEventListener('change', update);
  phoneticType.addEventListener('change', update);
  toneColors.addEventListener('change', update);

  addSiteBtn?.addEventListener('click', async () => {
    const val = newDisabledSite.value.trim();
    if (val && !settings.disabledSites.includes(val)) {
      const updated = [...settings.disabledSites, val];
      await saveSettings({ disabledSites: updated });
      settings.disabledSites = updated;
      newDisabledSite.value = '';
      renderDisabledSites(updated);
    }
  });
}

init();
