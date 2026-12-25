// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real app with stand-ins for its screens, any of which can be made to fail.
const screens = vi.hoisted(() => {
  const failures = new Map<string, Error>();
  return {
    failures,
    standIn: (name: string) => () => {
      const failure = failures.get(name);
      if (failure) throw failure;
      return `[${name}]`;
    },
  };
});

vi.mock('./services/supabaseClient', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  return {
    supabase: createClient('https://project.invalid', 'test-key', { auth: { autoRefreshToken: false } }),
  };
});
vi.mock('./utils/reloadPage', () => ({ reloadPage: vi.fn() }));
vi.mock('./components/AuthView', () => ({ AuthView: screens.standIn('login') }));
vi.mock('./components/CartView', () => ({ CartView: screens.standIn('cart') }));
vi.mock('./components/LabManagementModal', () => ({ LabManagementModal: screens.standIn('labs') }));
vi.mock('./components/Scanner', () => ({ default: screens.standIn('scanner') }));
vi.mock('./components/SettingsModal', () => ({ SettingsModal: screens.standIn('settings') }));
vi.mock('./components/onboarding/OnboardingMissionPanel', () => ({
  OnboardingMissionPanel: screens.standIn('onboarding'),
}));
vi.mock('./features/inventory/InventoryListView', () => ({ InventoryListView: screens.standIn('inventory') }));
vi.mock('./features/ops/OpsAnalyticsView', () => ({ OpsAnalyticsView: screens.standIn('ops-analytics') }));
vi.mock('./features/ops/OpsHomeView', () => ({ OpsHomeView: screens.standIn('ops-home') }));
vi.mock('./features/safety-center/SafetyCenterWorkspace', () => ({
  SafetyCenterWorkspace: screens.standIn('center'),
}));
vi.mock('./features/tools/ToolsRuntime', () => ({ default: screens.standIn('tool-alerts') }));

import App from './App';
import { AdaptiveViewportProvider } from './components/AdaptiveViewportProvider';
import { SAFETY_DISCLAIMER_VERSION } from './components/SafetyDisclaimer';
// The one screen here that is not a stand-in: loaded now, so opening it takes no longer.
import './features/ops/OpsConsoleView';
import i18n from './locales/i18n';

const TITLE = '화면을 표시하지 못했습니다';
const TRY_LATER = '잠시 후 다시 시도해 주세요.';
const SUGGEST = '계속되면 설정의 ‘앱 개선 제안하기’로 알려 주세요.';

const brokenDrawing = new Error('Cannot read properties of undefined');
const text = () => document.body.textContent ?? '';
const notice = () => [...document.querySelectorAll('[role="alert"], [role="dialog"]')]
  .find((element) => element.textContent?.includes(TITLE)) ?? null;
const button = (name: string) => [...document.querySelectorAll('button')]
  .find((element) => (element.getAttribute('aria-label') ?? element.textContent ?? '').startsWith(name));
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
const press = async (name: string) => {
  await act(async () => button(name)!.click());
  await settle();
};

let host: HTMLDivElement;
let root: Root;

async function open(path: string, { signedIn = true } = {}) {
  if (signedIn) {
    localStorage.setItem('sb-project-auth-token', JSON.stringify({
      access_token: 'token',
      refresh_token: 'refresh-token',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: '11111111-1111-4111-8111-111111111111', email: 'member@example.invalid' },
    }));
  }
  await act(async () => root.render(
    <AdaptiveViewportProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </AdaptiveViewportProvider>,
  ));
  await settle();
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) =>
    Response.json(String(input).includes('/rest/v1/') ? [] : {}));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  // React reports every error a boundary catches; these are raised on purpose.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear();
  localStorage.setItem('buril:safety-acknowledgement', JSON.stringify({
    version: SAFETY_DISCLAIMER_VERSION,
    acknowledgedAt: '2026-12-25T00:00:00.000Z',
  }));
  screens.failures.clear();
  await i18n.changeLanguage('ko');
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a screen that fails', () => {
  it('shows the notice beside the menu, until another screen is opened', async () => {
    screens.failures.set('inventory', brokenDrawing);
    await open('/app/inventory');

    expect(notice()?.textContent).toContain(TITLE);
    expect(notice()?.textContent).toContain(`${TRY_LATER}${SUGGEST}`);
    expect(notice()?.closest('main')).not.toBeNull();

    await press('검색');

    expect(notice()).toBeNull();
    expect(document.querySelector('input')).not.toBeNull();
  });

  it.each([
    { window: 'cart', opener: '폐액 배치', suggests: true },
    { window: 'scanner', opener: '스캔하기', suggests: true },
    { window: 'labs', opener: '연구실', suggests: true },
    // It is the settings that failed, so the notice must not send anyone there.
    { window: 'settings', opener: '설정', suggests: false },
  ])('closes the $window window that failed, with the screen still behind it', async ({ window, opener, suggests }) => {
    screens.failures.set(window, brokenDrawing);
    await open('/app');
    await press(opener);

    expect(notice()?.getAttribute('role')).toBe('dialog');
    expect(notice()?.textContent).toContain(TRY_LATER);
    expect(notice()?.textContent?.includes(SUGGEST)).toBe(suggests);
    expect(document.querySelector('main input')).not.toBeNull();

    await press('닫기');

    expect(notice()).toBeNull();
    expect(document.querySelector('main input')).not.toBeNull();
  });

  it('keeps the way back from the safety center', async () => {
    screens.failures.set('center', brokenDrawing);
    await open('/center');

    expect(notice()?.textContent).toContain(TRY_LATER);
    expect(notice()?.textContent).not.toContain(SUGGEST);
    expect(notice()?.closest('main')).not.toBeNull();

    await press('버릴랩으로 이동');

    expect(notice()).toBeNull();
    expect(document.querySelector('main input')).not.toBeNull();
  });

  it('keeps the menu of the operator console', async () => {
    screens.failures.set('ops-analytics', brokenDrawing);
    await open('/ops/analytics');

    expect(notice()?.textContent).toContain(TRY_LATER);
    expect(notice()?.textContent).not.toContain(SUGGEST);
    expect(notice()?.closest('main')).not.toBeNull();

    await press('운영 홈');

    expect(notice()).toBeNull();
    expect(text()).toContain('[ops-home]');
  });

  it('fills a page that has no menu', async () => {
    screens.failures.set('login', brokenDrawing);
    await open('/login', { signedIn: false });

    expect(notice()?.textContent).toContain(`${TITLE}${TRY_LATER}`);
    expect(notice()?.textContent).not.toContain(SUGGEST);
    expect([...document.querySelectorAll('button')].map((element) => element.textContent)).toEqual(['다시 시도']);
  });

  it('leaves out the parts that work in the background', async () => {
    await open('/app');
    expect(text()).toContain('[tool-alerts]');
    expect(text()).toContain('[onboarding]');

    await act(async () => root.unmount());
    root = createRoot(host);
    screens.failures.set('tool-alerts', brokenDrawing);
    screens.failures.set('onboarding', brokenDrawing);
    await open('/app');

    expect(notice()).toBeNull();
    expect(document.querySelector('main input')).not.toBeNull();
  });
});
