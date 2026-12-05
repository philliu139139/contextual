(async () => {
  if (window.top !== window) return;
  if (window.__zhextBall) {
    await window.__zhextBall.refresh();
    return;
  }
  const tr = (key, fallback, vars) => {
    const i18n = globalThis.ZX_I18N;
    if (typeof i18n?.t === 'function') return i18n.t(key, vars);
    if (!vars) return fallback;
    return String(fallback).replace(/\{(\w+)\}/g, (m, k) =>
      Object.prototype.hasOwnProperty.call(vars, k) && vars[k] != null ? String(vars[k]) : m
    );
  };

  const host = document.createElement('div');
  host.id = 'zhext-ball-root';
  host.dataset.zhextOwned = '';
  host.style.cssText =
    'all:initial!important;position:fixed!important;inset:0 auto auto 0!important;width:0!important;height:0!important;z-index:2147483647!important;';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host{all:initial;--paper:#f7faf8;--surface:#fff;--panel:#f1f6f3;--ink:#203e35;--muted:#536e63;--line:#dce7e0;--accent:#2a6856;--chip:#cde6de;--chip-ink:#173f35;--ease:cubic-bezier(.4,0,.2,1);font:14px/1.5 system-ui,sans-serif;color:var(--ink);color-scheme:light}
    @media(prefers-color-scheme:dark){:host{--paper:#13231d;--surface:#1c3028;--panel:#192b24;--ink:#e0ece5;--muted:#a4bcb0;--line:#304a3e;--accent:#8bc8b1;--chip:#315b50;--chip-ink:#edf5f1;color-scheme:dark}}
    *,*::before,*::after{box-sizing:border-box} [hidden]{display:none!important}
    button{font:inherit;color:inherit;cursor:pointer}button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
    #controls{position:fixed;right:12px;width:44px;height:44px;transform:translateY(-50%);user-select:none}
    #ball{position:absolute;inset:0;width:44px;height:44px;padding:0;border:0;border-radius:50%;display:grid;place-items:center;background:var(--accent);color:var(--paper);opacity:.7;touch-action:none;box-shadow:0 8px 32px #00000026;transition:opacity 150ms var(--ease),box-shadow 150ms var(--ease)}
    #ball.off{background:var(--panel);color:var(--muted);box-shadow:inset 0 0 0 1.5px var(--muted),0 8px 32px #00000026}
    #controls.hover #ball,#controls.open #ball,#controls.dragging #ball,#ball.pressed{opacity:1;box-shadow:0 0 0 4px var(--chip),0 8px 32px #00000026}
    #ball:focus-visible{opacity:1}svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
    .badge{position:absolute;left:-2px;top:28px;width:18px;height:18px;border:2px solid var(--paper);border-radius:50%;display:grid;place-items:center;background:var(--ink);color:var(--paper)}.badge svg{width:10px;height:10px}
    #hide{position:absolute;left:26px;top:26px;width:24px;height:24px;padding:4px;border:0;background:transparent;opacity:0;pointer-events:none;transition:opacity 150ms var(--ease)}
    #hide span{display:grid;place-items:center;width:16px;height:16px;border:1px solid var(--line);border-radius:50%;background:var(--surface);color:var(--muted);box-shadow:0 1px 2px #24232114}#hide svg{width:10px;height:10px}
    #controls.hover #hide,#controls.open:not(.touch) #hide,#hide:focus-visible,#controls:focus-within:not(.touch) #hide{opacity:1;pointer-events:auto}
    #fan{position:absolute;left:22px;top:22px;width:0;height:0}
    .item{position:absolute;right:-20px;top:-20px;height:40px;display:flex;align-items:center;gap:8px;transform-origin:calc(100% - 20px) 50%;white-space:nowrap;will-change:transform,opacity}
    .label{background:var(--ink);color:var(--paper);font:500 12px/18px system-ui,sans-serif;padding:4px 8px;border-radius:6px;pointer-events:none}
    .fan-button{position:relative;flex:none;width:40px;height:40px;border:1px solid var(--line);border-radius:50%;padding:0;display:grid;place-items:center;background:var(--surface);color:var(--ink);box-shadow:0 1px 2px #24232114;transition:background 150ms var(--ease)}
    .fan-button::before{content:'';position:absolute;inset:-2px;border-radius:50%}.fan-button:hover{background:var(--chip);color:var(--chip-ink)}
    .fan-button[aria-checked=true]{background:var(--accent);color:var(--paper)}.fan-button[aria-checked=false]{background:var(--panel);border:1.5px solid var(--muted);color:var(--muted)}
    #submenu{position:fixed;width:200px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow:auto;padding:4px;border:1px solid var(--line);border-radius:12px;background:var(--surface);box-shadow:0 8px 32px #00000026;transform-origin:right top;animation:menu-in 200ms var(--ease)}
    .menu-item{display:block;width:100%;height:40px;text-align:left;padding:0 12px;border:0;border-radius:8px;background:transparent}.menu-item:hover,.menu-item:focus-visible{background:var(--chip);color:var(--chip-ink)}
    #submenu hr{border:0;height:1px;margin:0;background:var(--line)}.caption{font-size:12px;line-height:18px;padding:4px 12px;color:var(--muted)}
    #tooltip{position:absolute;right:52px;top:9px;width:max-content;max-width:calc(100vw - 80px);pointer-events:none;display:none}#ball:focus-visible~#tooltip{display:block}#controls.open #tooltip{display:none}
    #ring{position:absolute;left:-6px;top:-6px;width:56px;height:56px;pointer-events:none;color:var(--accent);transform:rotate(-90deg)}#ring svg{width:56px;height:56px;stroke-width:3}
    #toast{position:fixed;bottom:20px;right:20px;max-width:calc(100vw - 40px);display:flex;align-items:center;gap:16px;padding:12px 16px;border:1px solid var(--line);border-radius:12px;background:var(--surface);box-shadow:0 8px 32px #00000026}#undo{border:0;background:transparent;color:var(--accent);white-space:nowrap}
    .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
    @keyframes menu-in{from{opacity:0;transform:scale(.95)}to{opacity:1;transform:none}}
    @media(prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important}}
  `;
  const element = (tag, id, text) => {
    const node = document.createElement(tag);
    if (id) node.id = id;
    if (text) node.textContent = text;
    return node;
  };
  const icons = {
    languages:
      '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12M7 2h1m14 20-5-10-5 10M14 18h6"/>',
    book: '<path d="M12 7v14m0-14C9 4 5 4 2 5v14c3-1 7-1 10 2m0-14c3-3 7-3 10-2v14c-3-1-7-1-10 2"/>',
    sparkles: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5ZM20 2v4m-2-2h4"/>',
    settings:
      '<path d="m9 3-1 3-3 1-2 3 2 2-1 3 3 2 2-1 3 2 3-2 2 1 3-2-1-3 2-2-2-3-3-1-1-3Z"/><circle cx="12" cy="11" r="3"/>',
    pause: '<path d="M9 5v14m6-14v14"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
  };
  const icon = (name) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    node.setAttribute('viewBox', '0 0 24 24');
    node.setAttribute('aria-hidden', 'true');
    node.innerHTML = icons[name];
    return node;
  };
  const controls = element('div', 'controls');
  controls.hidden = true;
  const ball = element('button', 'ball');
  ball.type = 'button';
  ball.setAttribute(
    'aria-label',
    tr('ball.ariaLabel', 'Contextual · Enter to toggle bilingual reading · Shift+F10 to open menu')
  );
  ball.setAttribute('aria-haspopup', 'menu');
  ball.setAttribute('aria-expanded', 'false');
  ball.setAttribute('aria-controls', 'fan');
  const badge = element('span');
  badge.className = 'badge';
  badge.append(icon('pause'));
  ball.append(icon('languages'), badge);
  const hide = element('button', 'hide');
  hide.type = 'button';
  hide.setAttribute('aria-label', tr('ball.hideAria', 'Hide floating button'));
  hide.setAttribute('aria-haspopup', 'menu');
  hide.setAttribute('aria-expanded', 'false');
  const closeGlyph = element('span');
  closeGlyph.append(icon('close'));
  hide.append(closeGlyph);
  const tooltip = element(
    'span',
    'tooltip',
    tr('ball.ariaLabel', 'Contextual · Enter to toggle bilingual reading · Shift+F10 to open menu')
  );
  tooltip.className = 'label';
  tooltip.setAttribute('role', 'tooltip');
  ball.setAttribute('aria-describedby', 'tooltip');
  const ring = element('div', 'ring');
  ring.hidden = true;
  ring.innerHTML =
    '<svg viewBox="0 0 56 56"><circle cx="28" cy="28" r="25" stroke-dasharray="157" stroke-dashoffset="157"/></svg>';
  const fan = element('div', 'fan');
  fan.hidden = true;
  fan.setAttribute('role', 'menu');
  fan.setAttribute('aria-label', tr('ball.menuTitle', 'Contextual'));
  const entries = [
    ['wordbook', tr('panel.wordbook', 'Wordbook'), 'book', 120],
    ['ai', tr('panel.aiTab', 'AI Explain'), 'sparkles', 160],
    ['bilingual', tr('ball.bilingualOn', 'Page translation · On'), 'languages', 200],
    ['settings', tr('ball.settingsMore', 'Settings ›'), 'settings', 240],
  ].map(([view, title, glyph, angle]) => {
    const item = element('div');
    item.className = 'item';
    const label = element('span', '', title);
    label.className = 'label';
    const button = element('button');
    button.type = 'button';
    button.className = 'fan-button';
    button.dataset.view = view;
    button.tabIndex = -1;
    button.setAttribute('role', view === 'bilingual' ? 'menuitemcheckbox' : 'menuitem');
    button.setAttribute('aria-label', title);
    if (view === 'settings') {
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
    }
    button.append(icon(glyph));
    item.append(label, button);
    fan.append(item);
    return { item, label, button, view, angle, extent: 0, opacity: 0, labelOpacity: 0 };
  });
  const submenu = element('div', 'submenu');
  submenu.hidden = true;
  submenu.setAttribute('role', 'menu');
  const live = element('span');
  live.className = 'sr-only';
  live.setAttribute('aria-live', 'polite');
  const toast = element('div', 'toast');
  toast.hidden = true;
  const toastText = element('span');
  toastText.setAttribute('role', 'status');
  const undo = element('button', 'undo', tr('common.undo', 'Undo'));
  undo.type = 'button';
  undo.hidden = true;
  toast.append(toastText, undo);
  controls.append(ball, hide, tooltip, ring, fan);
  shadow.append(style, controls, submenu, live, toast);
  document.documentElement.append(host);

  const events = new AbortController();
  const listen = (target, name, callback, options = {}) =>
    target.addEventListener(name, callback, { ...options, signal: events.signal });
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let bilingualOn = true,
    position = 0.5,
    expanded = false,
    suppressed = false,
    hover = false;
  let enterTimer, leaveTimer, settingsTimer, pressTimer, toastTimer, pressFrame, motionFrame;
  let keyboardMode = false,
    bilingualRevision = 0;
  let pointer = null,
    suppressClick = false,
    motion = null,
    menuTrigger = null,
    undoScope = null,
    stateVersion = 0,
    destroyed = false;
  const clamp = (value, lower = 0, upper = 1) => Math.max(lower, Math.min(upper, value));
  const centerY = () =>
    innerHeight < 224 ? innerHeight / 2 : clamp(position * innerHeight, 112, innerHeight - 112);
  function layout() {
    controls.style.top = `${centerY()}px`;
    entries.forEach((entry) => {
      const radius = 84 * entry.extent;
      const angle = ((180 + (entry.angle - 180) * entry.extent) * Math.PI) / 180;
      let vertical = -radius * Math.sin(angle);
      if (innerHeight < 260)
        vertical =
          clamp(centerY() + vertical - 20, 16, Math.max(16, innerHeight - 56)) + 20 - centerY();
      entry.item.style.transform = `translate(${radius * Math.cos(angle)}px,${vertical}px) scale(${0.6 + 0.4 * entry.extent})`;
      entry.item.style.opacity = String(entry.opacity);
      entry.label.style.opacity = String(entry.labelOpacity);
    });
    if (!submenu.hidden) positionMenu();
  }
  function ease(progress, coordinates) {
    const [firstX, firstY, secondX, secondY] = coordinates;
    const curve = (parameter, first, second) =>
      3 * first * parameter * (1 - parameter) ** 2 +
      3 * second * parameter ** 2 * (1 - parameter) +
      parameter ** 3;
    let low = 0,
      high = 1;
    for (let count = 0; count < 20; count++) {
      const middle = (low + high) / 2;
      if (curve(middle, firstX, secondX) < progress) low = middle;
      else high = middle;
    }
    return progress <= 0 ? 0 : progress >= 1 ? 1 : curve((low + high) / 2, firstY, secondY);
  }
  function closeMenu(restoreFocus = false) {
    submenu.hidden = true;
    clearTimeout(settingsTimer);
    hide.setAttribute('aria-expanded', 'false');
    entries[3].button.setAttribute('aria-expanded', 'false');
    if (restoreFocus) menuTrigger?.focus();
    menuTrigger = null;
  }
  function setFan(open, keyboard = false) {
    clearTimeout(enterTimer);
    clearTimeout(leaveTimer);
    if (expanded === open && !motion) {
      if (keyboard && open) focusEntry(0);
      return;
    }
    expanded = open;
    ball.setAttribute('aria-expanded', String(open));
    controls.classList.toggle('open', open);
    if (!open) closeMenu();
    cancelAnimationFrame(motionFrame);
    const initial = entries.map((entry) => ({
      extent: entry.extent,
      opacity: entry.opacity,
      labelOpacity: entry.labelOpacity,
    }));
    const started = performance.now(),
      total = open ? 360 : 250;
    fan.hidden = false;
    entries.forEach((entry, index) => {
      entry.button.disabled = !open;
      entry.button.tabIndex = open && index === 0 ? 0 : -1;
    });
    motion = { open };
    const frame = (now) => {
      const elapsed = reduced.matches ? total : now - started;
      entries.forEach((entry, index) => {
        const local = elapsed - (open ? index * 40 : (3 - index) * 30);
        const progress = clamp(local / (open ? 240 : 160));
        const amount = ease(progress, open ? [0.34, 1.36, 0.64, 1] : [0.4, 0, 1, 1]);
        const from = initial[index];
        entry.extent = from.extent + ((open ? 1 : 0) - from.extent) * amount;
        entry.opacity = open
          ? from.opacity + (1 - from.opacity) * clamp(local / 120)
          : from.opacity * (1 - clamp((local - 40) / 120));
        entry.labelOpacity = open
          ? from.labelOpacity + (1 - from.labelOpacity) * clamp((local - 80) / 160)
          : from.labelOpacity * (1 - clamp(local / 80));
      });
      layout();
      if (elapsed < total) motionFrame = requestAnimationFrame(frame);
      else {
        motion = null;
        fan.hidden = !open;
      }
    };
    frame(started);
    if (keyboard && open) focusEntry(0);
  }
  function focusEntry(index) {
    const next = (index + entries.length) % entries.length;
    entries.forEach((entry, ordinal) => {
      entry.button.tabIndex = ordinal === next ? 0 : -1;
    });
    entries[next].button.focus();
  }
  function applyBilingual(on) {
    bilingualOn = on !== false;
    document.documentElement.dataset.zhextBilingual = bilingualOn ? 'on' : 'off';
    document.documentElement.style.setProperty(
      '--zhext-translation-display',
      bilingualOn ? 'block' : 'none'
    );
    ball.classList.toggle('off', !bilingualOn);
    ball.setAttribute('aria-pressed', String(bilingualOn));
    badge.hidden = bilingualOn;
    const label = bilingualOn
      ? tr('ball.bilingualOn', 'Page translation · On')
      : tr('ball.bilingualOff', 'Page translation · Off');
    entries[2].label.textContent = label;
    entries[2].button.setAttribute('aria-label', label);
    entries[2].button.setAttribute('aria-checked', String(bilingualOn));
  }
  function notify(message, scope = null) {
    clearTimeout(toastTimer);
    toastText.textContent = message;
    toast.hidden = false;
    undo.hidden = !scope;
    undoScope = scope;
    toastTimer = setTimeout(
      () => {
        toast.hidden = true;
        undoScope = null;
      },
      scope ? 8000 : 3500
    );
  }
  function toggle() {
    if (!expanded) {
      clearTimeout(enterTimer);
      suppressed = true;
    }
    applyBilingual(!bilingualOn);
    live.textContent = bilingualOn
      ? tr('ball.bilingualEnabledToast', 'Bilingual translation enabled')
      : tr('ball.bilingualDisabledToast', 'Bilingual translation paused');
    void chrome.storage.local
      .set({ 'v5.bilingualOn': bilingualOn })
      .catch(() => notify(tr('ball.saveFailed', 'Save failed. Please try again.')));
  }
  async function refresh() {
    const version = ++stateVersion,
      revision = bilingualRevision;
    try {
      const state = await chrome.runtime.sendMessage({ type: 'BALL_STATE' });
      if (!state?.ok || version !== stateVersion || destroyed) return;
      if (revision === bilingualRevision) applyBilingual(state.bilingualOn);
      if (Number.isFinite(state.position)) position = clamp(state.position);
      controls.hidden = Boolean(state.hidden);
      if (state.hidden) setFan(false);
      layout();
    } catch (err) {
      const runtime = chrome.runtime;
      const msg = String(err?.message || err || '');
      const invalidated =
        /context invalidated|extension context/i.test(msg) ||
        (runtime && Object.prototype.hasOwnProperty.call(runtime, 'id') && !runtime.id);
      if (invalidated) return;
      notify(tr('ball.disconnected', 'Extension connection lost. Please refresh the page.'));
    }
  }
  function positionMenu() {
    const height = menuTrigger === hide ? 154 : 195;
    const left =
      menuTrigger === hide
        ? innerWidth - 56 - 8 - 200
        : Math.min(...entries.slice(2).map((entry) => entry.item.getBoundingClientRect().left)) -
          208;
    submenu.style.left = `${clamp(left, 8, Math.max(8, innerWidth - 208))}px`;
    submenu.style.top = `${clamp(centerY() + (menuTrigger === hide ? -22 : 52.7), 8, Math.max(8, innerHeight - height - 8))}px`;
  }
  async function hideBall(scope) {
    try {
      const reply = await chrome.runtime.sendMessage({
        type: 'BALL_VISIBILITY',
        scope,
        hidden: true,
      });
      if (!reply?.ok) throw Error('hide');
      stateVersion++;
      setFan(false);
      controls.hidden = true;
      const prefix =
        scope === 'site'
          ? tr('ball.hiddenSite', 'Floating button hidden on this site')
          : scope === 'global'
            ? tr('ball.hiddenForever', 'Floating button hidden permanently')
            : tr('ball.hiddenTab', 'Floating button hidden on this tab');
      notify(
        tr(
          'ball.hiddenRestoreHint',
          '{prefix} · Right-click → Contextual → Show floating button to restore',
          { prefix }
        ),
        scope
      );
    } catch {
      notify(tr('ball.hideFailed', 'Hide failed. Please try again.'));
    }
  }
  function openPanel(view) {
    const reply = chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', view });
    setFan(false);
    void reply
      .then((result) => {
        if (!result?.ok)
          notify(tr('ball.panelOpenFailed', 'Could not open side panel. Please try again.'));
      })
      .catch(() =>
        notify(tr('ball.panelOpenFailed', 'Could not open side panel. Please try again.'))
      );
  }
  function openMenu(trigger, keyboard = false) {
    clearTimeout(enterTimer);
    clearTimeout(leaveTimer);
    keyboardMode = keyboard;
    if (trigger === hide) setFan(false);
    closeMenu();
    menuTrigger = trigger;
    trigger.setAttribute('aria-expanded', 'true');
    submenu.replaceChildren();
    submenu.setAttribute(
      'aria-label',
      trigger === hide ? tr('ball.hideOptions', 'Hide options') : tr('common.settings', 'Settings')
    );
    const actions = [
      ['session', tr('ball.hideOnce', 'Hide for this tab')],
      ['site', tr('ball.hideSite', 'Hide on this site')],
      ['global', tr('ball.hideForever', 'Hide permanently')],
    ];
    if (trigger !== hide)
      actions.push(['settings', tr('ball.openFullSettings', 'Open full settings')]);
    actions.forEach(([scope, title], index) => {
      if (scope === 'settings') submenu.append(element('hr'));
      const button = element('button', '', title);
      button.type = 'button';
      button.className = 'menu-item';
      button.tabIndex = index === 0 ? 0 : -1;
      button.setAttribute('role', 'menuitem');
      listen(button, 'click', () => {
        if (scope === 'settings') openPanel('settings');
        else void hideBall(scope);
      });
      submenu.append(button);
    });
    const caption = element('div', '', tr('ball.restoreInSettings', 'Restore anytime in Settings'));
    caption.className = 'caption';
    submenu.append(caption);
    submenu.hidden = false;
    positionMenu();
    if (keyboard) submenu.querySelector('button').focus();
  }
  const scheduleEnter = () => {
    clearTimeout(leaveTimer);
    if (controls.hidden || pointer || suppressed || !submenu.hidden || expanded) return;
    if (motion && !motion.open) {
      setFan(true);
      return;
    }
    clearTimeout(enterTimer);
    enterTimer = setTimeout(() => setFan(true), 300);
  };
  const leave = () => {
    clearTimeout(enterTimer);
    suppressed = false;
    hover = false;
    controls.classList.remove('hover');
    if (keyboardMode && shadow.activeElement && expanded) return;
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => {
      setFan(false);
      closeMenu();
    }, 300);
  };
  listen(ball, 'pointerenter', (event) => {
    if (event.pointerType !== 'mouse') return;
    controls.classList.remove('touch');
    keyboardMode = false;
    hover = true;
    controls.classList.add('hover');
    scheduleEnter();
  });
  listen(ball, 'pointerleave', (event) => {
    if (event.pointerType === 'mouse' && !pointer) leave();
  });
  listen(
    document,
    'pointermove',
    (event) => {
      if (event.pointerType !== 'mouse' || pointer || controls.hidden) return;
      const horizontal = event.clientX - (innerWidth - 34),
        vertical = event.clientY - centerY();
      const angle = ((Math.atan2(-vertical, horizontal) * 180) / Math.PI + 360) % 360;
      const path = event.composedPath();
      const rectangle = submenu.getBoundingClientRect();
      const nearMenu =
        !submenu.hidden &&
        event.clientX >= rectangle.left - 8 &&
        event.clientX <= rectangle.right + 8 &&
        event.clientY >= rectangle.top - 8 &&
        event.clientY <= rectangle.bottom + 8;
      const inside =
        Math.hypot(horizontal, vertical) <= 26 ||
        path.includes(hide) ||
        nearMenu ||
        entries.some((entry) => path.includes(entry.item)) ||
        ((expanded || motion) &&
          Math.hypot(horizontal, vertical) <= 116 &&
          angle >= 114 &&
          angle <= 246);
      if (inside) {
        hover = true;
        controls.classList.add('hover');
        clearTimeout(leaveTimer);
        if (motion && !motion.open && submenu.hidden) setFan(true);
      } else if (hover) leave();
    },
    { passive: true }
  );
  listen(ball, 'click', (event) => {
    if (suppressClick && event.detail !== 0) {
      suppressClick = false;
      return;
    }
    toggle();
  });
  listen(hide, 'click', (event) => openMenu(hide, event.detail === 0));
  entries.forEach((entry) => {
    listen(entry.button, 'click', (event) => {
      if (entry.view === 'bilingual') toggle();
      else if (entry.view === 'settings') openMenu(entry.button, event.detail === 0);
      else openPanel(entry.view);
    });
    if (entry.view === 'settings') {
      listen(entry.button, 'pointerenter', (event) => {
        if (event.pointerType === 'mouse')
          settingsTimer = setTimeout(() => {
            if (expanded && submenu.hidden) openMenu(entry.button);
          }, 150);
      });
      listen(entry.button, 'pointerleave', () => clearTimeout(settingsTimer));
    }
  });
  listen(ball, 'keydown', (event) => {
    if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      event.preventDefault();
      controls.classList.remove('touch');
      keyboardMode = true;
      setFan(true, true);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setFan(false);
    }
  });
  listen(shadow, 'keydown', (event) => {
    keyboardMode = true;
    const active = shadow.activeElement;
    const menuItems = submenu.hidden ? [] : [...submenu.querySelectorAll('button')];
    const group = menuItems.includes(active) ? menuItems : entries.map((entry) => entry.button);
    const index = group.indexOf(active);
    if (index < 0) return;
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? group.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : group.length - 1)) % group.length;
      group.forEach((button, ordinal) => {
        button.tabIndex = ordinal === next ? 0 : -1;
      });
      group[next].focus();
    } else if (event.key === 'ArrowRight' && active === entries[3].button) {
      event.preventDefault();
      openMenu(active, true);
    } else if (event.key === 'Escape' || (event.key === 'ArrowLeft' && !submenu.hidden)) {
      event.preventDefault();
      event.stopPropagation();
      if (!submenu.hidden) closeMenu(true);
      else {
        setFan(false);
        ball.focus();
      }
    }
  });
  listen(shadow, 'focusout', () => {
    setTimeout(() => {
      if (!shadow.activeElement) {
        closeMenu();
        setFan(false);
      }
    }, 0);
  });
  listen(
    document,
    'pointerdown',
    (event) => {
      keyboardMode = false;
      if (!event.composedPath().includes(host)) {
        closeMenu();
        setFan(false);
      }
    },
    { passive: true }
  );
  listen(ball, 'pointerdown', (event) => {
    if (event.button !== 0 || pointer) return;
    suppressClick = false;
    pointer = {
      id: event.pointerId,
      horizontal: event.clientX,
      vertical: event.clientY,
      center: centerY(),
      at: performance.now(),
      dragged: false,
      long: false,
    };
    ball.setPointerCapture(event.pointerId);
    clearTimeout(enterTimer);
    controls.classList.toggle('touch', event.pointerType !== 'mouse');
    if (event.pointerType === 'mouse') return;
    ball.classList.add('pressed');
    const drawRing = () => {
      if (!pointer || pointer.dragged || pointer.long) return;
      const elapsed = performance.now() - pointer.at;
      ring.hidden = reduced.matches || elapsed < 300;
      const circle = ring.querySelector('circle');
      circle?.setAttribute('stroke-dashoffset', String(157 * (1 - clamp(elapsed / 500))));
      pressFrame = requestAnimationFrame(drawRing);
    };
    pressFrame = requestAnimationFrame(drawRing);
    pressTimer = setTimeout(() => {
      if (!pointer || pointer.dragged) return;
      pointer.long = true;
      suppressClick = true;
      ring.hidden = true;
      ball.classList.remove('pressed');
      cancelAnimationFrame(pressFrame);
      setFan(true);
    }, 500);
  });
  listen(ball, 'pointermove', (event) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const delta = event.clientY - pointer.vertical;
    if (!pointer.dragged && Math.hypot(event.clientX - pointer.horizontal, delta) >= 6) {
      pointer.dragged = true;
      suppressClick = true;
      suppressed = true;
      clearTimeout(pressTimer);
      cancelAnimationFrame(pressFrame);
      ring.hidden = true;
      ball.classList.remove('pressed');
      controls.classList.add('dragging');
      setFan(false);
    }
    if (pointer.dragged) {
      position =
        (innerHeight < 224
          ? innerHeight / 2
          : clamp(pointer.center + delta, 112, innerHeight - 112)) / innerHeight;
      layout();
    }
  });
  function endPointer(event, cancelled = false) {
    if (!pointer || pointer.id !== event.pointerId) return;
    const previous = pointer;
    pointer = null;
    clearTimeout(pressTimer);
    cancelAnimationFrame(pressFrame);
    ring.hidden = true;
    controls.classList.remove('dragging');
    ball.classList.remove('pressed');
    suppressClick = cancelled || previous.dragged || previous.long;
    try {
      ball.releasePointerCapture(event.pointerId);
    } catch {}
    if (previous.dragged && !cancelled)
      void chrome.storage.local
        .set({ 'v5.ballPosition': position })
        .catch(() =>
          notify(tr('ball.positionSaveFailed', 'Could not save position. Please try again.'))
        );
  }
  listen(ball, 'pointerup', (event) => endPointer(event));
  listen(ball, 'pointercancel', (event) => endPointer(event, true));
  listen(ball, 'lostpointercapture', (event) => endPointer(event, true));
  listen(ball, 'contextmenu', (event) => event.preventDefault());
  listen(window, 'resize', layout);
  listen(window, 'zhext:card-open', () => {
    suppressed = true;
    setFan(false);
  });
  listen(undo, 'click', () => {
    if (!undoScope) return;
    const scope = undoScope;
    void (async () => {
      try {
        const reply = await chrome.runtime.sendMessage({
          type: 'BALL_VISIBILITY',
          scope,
          hidden: false,
        });
        if (!reply?.ok) throw Error('restore');
        controls.hidden = Boolean(reply.hidden);
        toast.hidden = true;
        undoScope = null;
        ball.focus();
      } catch {
        notify(tr('ball.restoreFailed', 'Restore failed. Please try again.'), scope);
      }
    })();
  });
  function onStorageChange(changes, area) {
    if (area !== 'local') return;
    if (changes['v5.bilingualOn']) {
      bilingualRevision++;
      applyBilingual(changes['v5.bilingualOn'].newValue);
    }
    if (changes['v5.ballPosition']) {
      position = changes['v5.ballPosition'].newValue ?? 0.5;
      layout();
    }
    if (changes['v5.ballHiddenSites'] || changes['v5.ballDisabled']) void refresh();
  }
  function onMessage(message) {
    if (message.type === 'SHOW_BALL') {
      void refresh();
      notify(tr('ball.restoredToast', 'Floating button restored'));
    }
    if (message.type === 'PANEL_WORD' || message.type === 'PANEL_OPENED') {
      suppressed = true;
      setFan(false);
    }
  }
  chrome.storage.onChanged.addListener(onStorageChange);
  chrome.runtime.onMessage.addListener(onMessage);
  window.__zhextBall = {
    close() {
      suppressed = true;
      setFan(false);
    },
    refresh,
    destroy() {
      destroyed = true;
      stateVersion++;
      events.abort();
      for (const timer of [enterTimer, leaveTimer, settingsTimer, pressTimer, toastTimer])
        clearTimeout(timer);
      cancelAnimationFrame(motionFrame);
      cancelAnimationFrame(pressFrame);
      chrome.storage.onChanged.removeListener(onStorageChange);
      chrome.runtime.onMessage.removeListener(onMessage);
      host.remove();
      delete window.__zhextBall;
    },
  };
  applyBilingual(true);
  layout();
  await refresh();
})();
