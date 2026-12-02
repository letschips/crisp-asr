// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

async function loadWith(language: string) {
  vi.resetModules();
  (globalThis as { __OBSIDIAN_LANGUAGE__?: string }).__OBSIDIAN_LANGUAGE__ = language;
  const i18n = await import("../src/i18n");
  const profile = await import("../src/dictation-profile");
  const provider = await import("../src/ai-provider");
  return { t: i18n.t, profile, provider };
}

afterEach(() => {
  delete (globalThis as { __OBSIDIAN_LANGUAGE__?: string }).__OBSIDIAN_LANGUAGE__;
});

describe("界面语言跟随 Obsidian", () => {
  it("英文下显示英文界面文字，数据不变", async () => {
    const { t, profile, provider } = await loadWith("en");
    expect(t("取消", "Cancel")).toBe("Cancel");
    expect(profile.DICTATION_PROFILES[0]?.name).toBe("Free dictation");
    expect(profile.DICTATION_PROFILES[0]?.context).toBe("个人自由口述，可能包含灵感、观点和待办。");
    expect(provider.providerDisplayName("custom")).toBe("Custom AI");
  });

  it("简体与繁体中文保持中文", async () => {
    for (const language of ["zh", "zh-TW"]) {
      const { t, profile } = await loadWith(language);
      expect(t("取消", "Cancel")).toBe("取消");
      expect(profile.DICTATION_PROFILES[0]?.name).toBe("自由口述");
    }
  });

  it("其他语言（如日语）回落到英文", async () => {
    const { t } = await loadWith("ja");
    expect(t("取消", "Cancel")).toBe("Cancel");
  });
});
