// Server-authoritative spin RNG (skeleton: classic 3x3, expand later).
// All amounts are integer cents.

type Variant = "classic3" | "megaways" | "geese" | "sfx";

const SYMBOLS_CLASSIC3: { key: string; weight: number; pay: Record<number, number> }[] = [
    { key: "cherry",  weight: 20, pay: { 2: 0.42, 3: 2.1 } },
    { key: "lemon",   weight: 16, pay: {          3: 3.3 } },
    { key: "orange",  weight: 14, pay: {          3: 4.2 } },
    { key: "bell",    weight: 10, pay: {          3: 8.4 } },
    { key: "bar1",    weight:  7, pay: {          3: 16  } },
    { key: "bar2",    weight:  5, pay: {          3: 31  } },
    { key: "bar3",    weight:  3, pay: {          3: 61  } },
    { key: "diamond", weight:  3, pay: {          3: 84  } },
    { key: "seven",   weight:  2, pay: {          3: 205 } },
];
const WILD = "wild";
const WILD_WEIGHT = 1;

const PAYLINES: number[][] = [
    [1, 1, 1], [0, 0, 0], [2, 2, 2], [0, 1, 2], [2, 1, 0],
];

function pool(): string[] {
    const p: string[] = [];
    for (const s of SYMBOLS_CLASSIC3) for (let i = 0; i < s.weight; i++) p.push(s.key);
    for (let i = 0; i < WILD_WEIGHT; i++) p.push(WILD);
    return p;
}

function randInt(max: number): number {
    // crypto-grade RNG so spins cannot be biased by clock predictions.
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % max;
}

function spinGridClassic3(): string[][] {
    const p = pool();
    return Array.from({ length: 3 }, () =>
        Array.from({ length: 3 }, () => p[randInt(p.length)]),
    );
}

function evaluateClassic3(grid: string[][], betCents: number): number {
    // bet is per-spin (covers all 5 paylines)
    let total = 0;
    for (const line of PAYLINES) {
        const lineSyms = line.map((row, r) => grid[r][row]);
        const nonWild = lineSyms.filter(s => s !== WILD);
        let cand: string;
        if (nonWild.length === 0) cand = "seven";
        else if (lineSyms[0] !== WILD) cand = lineSyms[0];
        else cand = lineSyms[1] !== WILD ? lineSyms[1] : "seven";

        let count = 0;
        for (const s of lineSyms) {
            if (s === cand || s === WILD) count++;
            else break;
        }
        const sym = SYMBOLS_CLASSIC3.find(x => x.key === cand);
        if (!sym) continue;
        const mult = sym.pay[count];
        if (mult === undefined) continue;
        total += Math.round(mult * betCents);
    }
    return total;
}

export type SpinResult = {
    grid: string[][];
    payCents: number;
};

export function serverSpin(variant: Variant, betCents: number): SpinResult {
    if (betCents <= 0 || !Number.isInteger(betCents)) {
        throw new Error("invalid bet");
    }
    // Skeleton: only classic3 has full math wired up. Megaways/Geese/Sfx
    // can call the same path until real math is ported (next phase).
    const grid = spinGridClassic3();
    const pay = evaluateClassic3(grid, betCents);
    return { grid, payCents: pay };
}

export const ALLOWED_VARIANTS: ReadonlySet<Variant> =
    new Set(["classic3", "megaways", "geese", "sfx"]);
export const ALLOWED_BETS_CENTS: ReadonlyArray<number> = [10, 50, 100, 500, 2500];
