// @vitest-environment jsdom
import { act, lazy, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What the opened tool draws, which a test can break or leave out.
const screen = vi.hoisted(() => ({ draw: (): ReactNode => "[alarms]" }));
vi.mock("./ToolScreen", () => ({ default: () => screen.draw() }));
vi.mock("../../utils/reloadPage", () => ({ reloadPage: vi.fn() }));
vi.mock("../../services/supabaseClient", () => ({ supabase: {} }));

import i18n from "../../locales/i18n";
import { reloadPage } from "../../utils/reloadPage";
import { toolById } from "./registry";
import type { ToolRecord, ToolRepository } from "./repository";
import ToolHost from "./ToolHost";

const TITLE = "이 도구를 표시하지 못했습니다";
const CHECK_CONNECTION = "인터넷 연결을 확인하고 다시 시도해 주세요.";
/** What a browser reports for a file that did not arrive. */
const MISSING_FILE =
  "Failed to fetch dynamically imported module: https://app.invalid/assets/AlarmTool-1a2b3c.js";

const record: ToolRecord = {
  doc: {
    id: "alarm-workspace",
    owner_id: "owner",
    tool_id: "alarm",
    title: "알람",
    data: { _workspace: true, alarms: [] },
    schema_version: 1,
    engine_version: "1",
    revision: 1,
    updated_at: "",
  },
  dirty: false,
  generation: 1,
  status: "synced",
};

let onLine: boolean;
let host: HTMLDivElement;
let root: Root;

const notice = () => host.querySelector('[role="alert"]');
/** The actions the notice offers, by name. */
const actions = () =>
  [...notice()!.querySelectorAll("button, a")].map((item) => item.textContent);
const press = (name: string) =>
  act(async () =>
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent === name)!
      .click()
  );
const open = () =>
  act(async () =>
    root.render(
      <MemoryRouter>
        <ToolHost
          tool={toolById("alarm")!}
          record={record}
          repo={{} as ToolRepository}
          documents={[]}
          ownerId="owner"
          catalog="/app/tools?category=General"
        />
      </MemoryRouter>
    )
  );

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // React reports every error a boundary catches; these are raised on purpose.
  vi.spyOn(console, "error").mockImplementation(() => {});
  onLine = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => onLine);
  vi.mocked(reloadPage).mockClear();
  await i18n.changeLanguage("ko");
  screen.draw = () => "[alarms]";
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a tool whose file did not arrive", () => {
  beforeEach(() => {
    // As in ToolScreen: once it has failed, it fails every time it is drawn.
    const Missing = lazy(() =>
      Promise.reject<{ default: () => null }>(new TypeError(MISSING_FILE))
    );
    screen.draw = () => <Missing />;
  });

  it("asks to check the connection instead of blaming what is saved", async () => {
    await open();
    expect(notice()!.textContent).toContain(`${TITLE}${CHECK_CONNECTION}`);
    expect(notice()!.textContent).not.toContain("저장된 내용");
    expect(actions()).toEqual(["다시 시도", "도구 목록으로"]);
    await i18n.changeLanguage("en");
    await open();
    expect(notice()!.textContent).toContain(
      "This tool could not be shownCheck your internet connection and try again."
    );
  });

  it("loads the app again on retry, but only with a connection", async () => {
    await open();
    onLine = false;
    await press("다시 시도");
    expect(reloadPage).not.toHaveBeenCalled();
    expect(notice()!.textContent).toContain(CHECK_CONNECTION);
    onLine = true;
    await press("다시 시도");
    expect(reloadPage).toHaveBeenCalledOnce();
  });
});

describe("a tool that fails while being drawn", () => {
  it("is drawn again on retry, or can be started over from its notice", async () => {
    screen.draw = () => {
      throw new Error("Cannot read properties of undefined");
    };
    await open();
    expect(notice()!.textContent).toContain(`${TITLE}다시 시도해 보세요.`);
    expect(notice()!.textContent).toContain(
      "Cannot read properties of undefined"
    );
    expect(actions()).toEqual([
      "다시 시도",
      "도구 목록으로",
      "내용 내보내기 (JSON)",
      "새로 시작",
    ]);
    screen.draw = () => "[alarms]";
    await press("다시 시도");
    expect(notice()).toBeNull();
    expect(host.textContent).toContain("[alarms]");
    expect(reloadPage).not.toHaveBeenCalled();
  });
});
