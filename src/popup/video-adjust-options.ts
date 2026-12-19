"use strict";

globalThis.PipCompanion.popupVideoAdjustOptions = {
  create({ storage, settings, t, showStatus }) {
    type AdjustKey = keyof VideoAdjustmentSettings;
    const controls = (
      [
        {
          key: "rotate",
          inputSelector: "#video-adjust-rotate",
          outputSelector: "#video-adjust-rotate-value",
          format: (value: number) => `${value}°`,
        },
        {
          key: "vertical",
          inputSelector: "#video-adjust-vertical",
          outputSelector: "#video-adjust-vertical-value",
          format: (value: number) => `${value}%`,
        },
        {
          key: "horizontal",
          inputSelector: "#video-adjust-horizontal",
          outputSelector: "#video-adjust-horizontal-value",
          format: (value: number) => `${value}%`,
        },
        {
          key: "scale",
          inputSelector: "#video-adjust-scale",
          outputSelector: "#video-adjust-scale-value",
          format: (value: number) => `${value}%`,
        },
      ] as const
    ).map((control) => {
      const input = document.querySelector(
        control.inputSelector,
      ) as HTMLInputElement;
      const output = document.querySelector(
        control.outputSelector,
      ) as HTMLOutputElement;
      const limits = settings.LIMITS[control.key];
      input.min = String(limits.min);
      input.max = String(limits.max);
      input.step = "1";
      input.value = String(settings.DEFAULTS[control.key]);
      return { ...control, input, output };
    });
    const resetButton = document.querySelector(
      "#video-adjust-reset",
    ) as HTMLButtonElement;
    const rotateTicks = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        "#video-adjust-rotate-ticks button[data-angle]",
      ),
    );
    const saveDelayMs = 120;
    let adjustment = settings.normalize(undefined);
    let saveTimer: number | undefined;
    let saveQueue: Promise<void> = Promise.resolve();

    function render() {
      for (const control of controls) {
        const value = adjustment[control.key];
        if (control.input.value !== String(value))
          control.input.value = String(value);
        control.output.textContent = control.format(value);
      }
    }

    function setControlsDisabled(disabled: boolean) {
      for (const control of controls) control.input.disabled = disabled;
      for (const tick of rotateTicks) tick.disabled = disabled;
      resetButton.disabled = disabled;
    }

    function saveNow() {
      const snapshot = { ...adjustment };
      const save = saveQueue.then(() =>
        storage.set({ [settings.STORAGE_KEY]: snapshot }),
      );
      saveQueue = save.catch(() => {});
      void save.then(
        () => showStatus(""),
        () => showStatus(t("popupCannotSaveVideoAdjust"), true),
      );
    }

    function scheduleSave(immediate = false) {
      if (saveTimer !== undefined) clearTimeout(saveTimer);
      if (!immediate) {
        saveTimer = window.setTimeout(() => {
          saveTimer = undefined;
          saveNow();
        }, saveDelayMs);
        return;
      }
      saveTimer = undefined;
      saveNow();
    }

    function update(key: AdjustKey, value: number, immediate = false) {
      adjustment = settings.normalize({ ...adjustment, [key]: value });
      render();
      scheduleSave(immediate);
    }

    for (const control of controls) {
      control.input.addEventListener("input", () =>
        update(control.key, Number(control.input.value)),
      );
      control.input.addEventListener("change", () => scheduleSave(true));
    }
    for (const tick of rotateTicks)
      tick.addEventListener("click", () => {
        update("rotate", Number(tick.dataset.angle), true);
      });
    resetButton.addEventListener("click", () => {
      adjustment = settings.normalize(undefined);
      render();
      scheduleSave(true);
    });

    async function load() {
      try {
        const stored = await storage.get(settings.STORAGE_KEY);
        if (saveTimer === undefined) {
          adjustment = settings.normalize(stored[settings.STORAGE_KEY]);
          render();
        }
      } catch {
        adjustment = settings.normalize(undefined);
        render();
      } finally {
        setControlsDisabled(false);
      }
    }

    function handleStorageChange(
      change: chrome.storage.StorageChange | undefined,
    ) {
      if (!change || saveTimer !== undefined) return;
      adjustment = settings.normalize(change.newValue);
      render();
    }

    render();
    return { render, setControlsDisabled, load, handleStorageChange };
  },
} satisfies PopupVideoAdjustOptionsApi;
