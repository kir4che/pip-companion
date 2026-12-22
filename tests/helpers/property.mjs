import assert from "node:assert/strict";

const DEFAULT_SEED = 0x5eed;

/** mulberry32：固定 seed 才能重現失敗案例。 */
function createRandom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (values) => values[int(0, values.length - 1)];
  const array = (min, max, create) =>
    Array.from({ length: int(min, max) }, (_, i) => create(i));
  return {
    next,
    int,
    pick,
    array,
    bool: () => next() < 0.5,
    string: (alphabet, min, max) =>
      array(min, max, () => pick(alphabet)).join(""),
  };
}

/**
 * 對隨機輸入重複驗證性質；失敗時附上 seed、輪次與輸入。
 * 以 PROPERTY_SEED / PROPERTY_RUNS 換 seed 或加大輪數。
 */
export function check(generate, verify, { runs = 300 } = {}) {
  const baseSeed = Number(process.env.PROPERTY_SEED ?? DEFAULT_SEED);
  const total = Number(process.env.PROPERTY_RUNS ?? runs);
  for (let run = 0; run < total; run++) {
    const input = generate(createRandom(baseSeed + run));
    try {
      verify(input);
    } catch (cause) {
      const shown = JSON.stringify(input, (_, value) =>
        typeof value === "bigint" ? `${value}n` : value,
      );
      throw new Error(
        `Property failed (PROPERTY_SEED=${baseSeed + run} PROPERTY_RUNS=1): ${cause.message}\ninput: ${shown?.slice(0, 2000)}`,
        { cause },
      );
    }
  }
}

/** 去掉 vm context 的 prototype，才能做 strict 比對。 */
export const plain = (value) =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));

export function assertSame(actual, expected, message) {
  assert.deepEqual(plain(actual), plain(expected), message);
}

/** 設定值可能來自舊版或損毀的 storage，什麼型別都要能吃。 */
export const arbitraryValue = (random) =>
  random.pick([
    undefined,
    null,
    true,
    false,
    "",
    " ",
    "constructor",
    "__proto__",
    "#ABCDEF",
    "#abc",
    [],
    {},
    NaN,
    Infinity,
    -Infinity,
    -0,
    random.int(-1000, 1000),
    random.next() * 1000 - 500,
    1e300,
    String(random.int(-500, 500)),
  ]);
