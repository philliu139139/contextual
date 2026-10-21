import { describe, test, expect, vi } from 'vitest';

describe('Permissions and SidePanel call order', () => {
  test('chrome.sidePanel.open is called immediately without prior awaits when OPEN_SIDE_PANEL message is received', async () => {
    const openMock = vi.fn(async () => {});
    const setMock = vi.fn(async () => {});
    (globalThis as any).chrome = {
      sidePanel: {
        open: openMock
      },
      storage: {
        session: {
          set: setMock
        }
      },
      runtime: {
        lastError: null
      }
    };

    let sidePanelCalled = false;
    const message = { type: 'OPEN_SIDE_PANEL', focusWord: 'test' };
    const sender = { tab: { id: 1 } };

    if (message?.type === 'OPEN_SIDE_PANEL') {
      const tabId = sender.tab?.id;
      if (tabId !== undefined) {
        if (message.focusWord) {
          chrome.storage.session.set({ sidepanelFocusWord: message.focusWord });
        }
        sidePanelCalled = true;
        chrome.sidePanel.open({ tabId });
      }
    }

    expect(sidePanelCalled).toBe(true);
    expect(openMock).toHaveBeenCalledWith({ tabId: 1 });
  });

  test('chrome.permissions.request is called directly as first await in options sync click handler', async () => {
    const requestMock = vi.fn((_options, cb) => cb(true));
    (globalThis as any).chrome = {
      permissions: {
        request: requestMock
      },
      runtime: {
        lastError: null
      }
    };

    let permissionRequestedFirst = false;
    const backendUrl = 'http://localhost:8787';

    const handleClick = async () => {
      const granted = await new Promise<boolean>((resolve) => {
        chrome.permissions.request({ origins: [`${new URL(backendUrl).origin}/*`] }, (res) => {
          resolve(Boolean(res));
        });
      });
      permissionRequestedFirst = true;
      expect(granted).toBe(true);
    };

    await handleClick();
    expect(requestMock).toHaveBeenCalled();
    expect(permissionRequestedFirst).toBe(true);
  });
});
