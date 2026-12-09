/**
 * The id date code (tomAi_generateIdPrefix, tools/id-prefix-tools.ts): four letters from the local date — year, month,
 * day of month, hour. Pure; shared by the tool and the code that files todos itself (a process item's wrapper,
 * services/queuedProcessService.ts).
 */

// ===========================================================================
// Alphabets
// ===========================================================================

/** Year letters — one per year starting at {@link ID_PREFIX_FIRST_YEAR}. */
const YEAR_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** Month letters — January … December. */
const MONTH_LETTERS = 'abcdefghijkl';

/**
 * Day letters — 1…31. The five extended letters cover the days past `z`;
 * each is a single UTF-16 code unit, which is what keeps the code exactly
 * four characters long and safe to index positionally.
 */
const DAY_LETTERS = 'abcdefghijklmnopqrstuvwxyzäñößü';

/** Hour letters — 0…23 on the 24-hour clock. */
const HOUR_LETTERS = 'abcdefghijklmnopqrstuvwx';

/** First year the encoding can represent (maps to `a`). */
export const ID_PREFIX_FIRST_YEAR = 2026;

/** Last year the encoding can represent (maps to `z`). */
export const ID_PREFIX_LAST_YEAR = ID_PREFIX_FIRST_YEAR + YEAR_LETTERS.length - 1;

// ===========================================================================
// Pure encoder
// ===========================================================================

/** The calendar fields behind a code, plus the letter each one produced. */
export interface IdPrefixParts {
    /** Full year, e.g. 2026. */
    year: number;
    /** Month, 1-based (1 = January) — the human-readable form, not `getMonth()`. */
    month: number;
    /** Day of month, 1–31. */
    day: number;
    /** Hour on the 24-hour clock, 0–23. */
    hour: number;
    yearLetter: string;
    monthLetter: string;
    dayLetter: string;
    hourLetter: string;
}

/**
 * Throw unless `date` is a usable Date. Without this an invalid Date would
 * index every alphabet with `NaN` and quietly yield `"undefinedundefined…"`.
 */
function assertUsableDate(date: Date): void {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
        throw new Error('buildIdPrefix requires a valid Date.');
    }
    const year = date.getFullYear();
    if (year < ID_PREFIX_FIRST_YEAR || year > ID_PREFIX_LAST_YEAR) {
        throw new Error(
            `Year ${year} is outside the representable range ` +
            `${ID_PREFIX_FIRST_YEAR}–${ID_PREFIX_LAST_YEAR} (single letter a–z).`,
        );
    }
}

/**
 * Encode `date` as the 4-letter id prefix. Same hour → same code.
 *
 * @throws if the date is invalid or its year falls outside a–z.
 */
export function buildIdPrefix(date: Date): string {
    assertUsableDate(date);
    return (
        YEAR_LETTERS[date.getFullYear() - ID_PREFIX_FIRST_YEAR] +
        MONTH_LETTERS[date.getMonth()] +
        DAY_LETTERS[date.getDate() - 1] +
        HOUR_LETTERS[date.getHours()]
    );
}

/** Break `date` down into the fields and letters that make up its code. */
export function describeIdPrefixParts(date: Date): IdPrefixParts {
    assertUsableDate(date);
    return {
        year: date.getFullYear(),
        month: date.getMonth() + 1,
        day: date.getDate(),
        hour: date.getHours(),
        yearLetter: YEAR_LETTERS[date.getFullYear() - ID_PREFIX_FIRST_YEAR],
        monthLetter: MONTH_LETTERS[date.getMonth()],
        dayLetter: DAY_LETTERS[date.getDate() - 1],
        hourLetter: HOUR_LETTERS[date.getHours()],
    };
}
