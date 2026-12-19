"use strict";

globalThis.PipCompanion = globalThis.PipCompanion || ({} as PipCompanionGlobal);
globalThis.PipCompanion.subtitleClock = {
  create(options) {
    const SUBTITLE_CLOCK_MS = 100;
    let timer: number | null = null;

    const stop = () => {
      if (timer === null) return;
      window.clearInterval(timer);
      timer = null;
    };

    return {
      ensure() {
        if (timer !== null || !options.isActive()) return;
        timer = window.setInterval(() => {
          if (!options.isActive()) {
            stop();
            return;
          }
          options.sync();
        }, SUBTITLE_CLOCK_MS);
      },
      stop,
    };
  },
};
