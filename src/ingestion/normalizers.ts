export interface Patient {
    patient_id: string;
    first_name: string;
    last_name: string;
    dob: string | null;
    email: string | null;
    phone: string | null;
    account_balance: number | null;
    last_modified: string; // ISO 8601
}

const blankToNull = (v?: string): string | null => {
    const t = v?.trim();
    return t ? t : null;
};
export { blankToNull };

function buildIso(y: number, m: number, d: number): string | null {
    const dt = new Date(Date.UTC(y, m - 1, d));
    // Reject impossible dates like 31/02 (JS would silently roll them over)
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
        return null;
    }
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Rules (decided by separator, because the same string can't be disambiguated otherwise):
 *   YYYY-MM-DD  -> ISO
 *   MM/DD/YYYY  -> US   (slash)
 *   DD-MM-YYYY  -> EU   (dash)
 * If a part can only be a day (>12) we swap, so 25/04/1975 still resolves correctly.
 */
export function normalizeDob(raw?: string): string | null {
    const v = raw?.trim();
    if (!v) return null;

    let m: RegExpExecArray | null;

    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v))) {
        return buildIso(+m[1], +m[2], +m[3]);
    }
    if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v))) {
        let month = +m[1], day = +m[2];
        if (month > 12 && day <= 12) [month, day] = [day, month];
        return buildIso(+m[3], month, day);
    }
    if ((m = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(v))) {
        let day = +m[1], month = +m[2];
        if (month > 12 && day <= 12) [month, day] = [day, month];
        return buildIso(+m[3], month, day);
    }
    return null;
}

/** "$150.50" -> 150.5, "2,450.75" -> 2450.75, "$-15.00" -> -15, "(10.00)" -> -10 */
export function parseMoney(raw?: string): number | null {
    const v = raw?.trim();
    if (!v) return null;
    const negative = /^\(.*\)$/.test(v) || v.includes('-');
    const cleaned = v.replace(/[^0-9.]/g, '');
    if (!cleaned) return null;
    const n = parseFloat(cleaned);
    if (!Number.isFinite(n)) return null;
    return negative ? -n : n;
}

export function parseTimestamp(raw?: string): number | null {
    const ms = Date.parse(raw?.trim() ?? '');
    return Number.isNaN(ms) ? null : ms;
}