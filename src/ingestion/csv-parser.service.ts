import { Injectable, Logger } from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { readFileSync } from 'fs';
import {
    Patient, blankToNull, normalizeDob, parseMoney, parseTimestamp,
} from './normalizers';

export interface RejectedRow { row: number; reason: string; raw: string[] }
export interface ParseResult {
    patients: Patient[];
    rejected: RejectedRow[];
    stats: {
        totalRows: number; duplicatesRemoved: number; repairedRows: number;
        missingEmail: number; missingPhone: number; invalidDob: number;
    };
}

const EXPECTED_COLS = 8;

@Injectable()
export class CsvParserService {
    private readonly logger = new Logger(CsvParserService.name);

    parseFile(path: string): ParseResult {
        return this.parseContent(readFileSync(path, 'utf8'));
    }

    parseContent(raw: string): ParseResult {
        const content = raw.replace(/^\uFEFF/, '');
        const rows: string[][] = parse(content, {
            relax_column_count: true,
            skip_empty_lines: true,
            trim: true,
        });
        rows.shift(); // header

        const stats = {
            totalRows: rows.length, duplicatesRemoved: 0, repairedRows: 0,
            missingEmail: 0, missingPhone: 0, invalidDob: 0,
        };
        const rejected: RejectedRow[] = [];
        const latest = new Map<string, { p: Patient; ts: number }>();

        rows.forEach((raw, i) => {
            const rowNum = i + 2; // +1 header, +1 for 1-based
            let cols = raw;

            // Repair: unquoted thousands separator ("1,250.00") produced extra columns.
            // Everything between phone (idx 5) and the last column belongs to the balance.
            if (cols.length > EXPECTED_COLS) {
                cols = [...cols.slice(0, 6), cols.slice(6, cols.length - 1).join(','), cols[cols.length - 1]];
                stats.repairedRows++;
            }
            if (cols.length < EXPECTED_COLS) {
                rejected.push({ row: rowNum, reason: 'too few columns', raw });
                return;
            }

            const [id, first, last, dobRaw, email, phone, balance, modified] = cols;
            const ts = parseTimestamp(modified);
            if (!id) { rejected.push({ row: rowNum, reason: 'missing patient_id', raw }); return; }
            if (ts === null) { rejected.push({ row: rowNum, reason: 'invalid last_modified', raw }); return; }

            const dob = normalizeDob(dobRaw);
            if (dobRaw && !dob) stats.invalidDob++;
            const e = blankToNull(email), ph = blankToNull(phone);
            if (!e) stats.missingEmail++;
            if (!ph) stats.missingPhone++;

            const p: Patient = {
                patient_id: id, first_name: first, last_name: last, dob,
                email: e, phone: ph,
                account_balance: parseMoney(balance),
                last_modified: new Date(ts).toISOString(),
            };

            const existing = latest.get(id);
            if (existing) {
                stats.duplicatesRemoved++;
                if (ts >= existing.ts) latest.set(id, { p, ts }); // tie -> later row wins
            } else {
                latest.set(id, { p, ts });
            }
        });

        this.logger.log(`Parsed ${stats.totalRows} rows -> ${latest.size} unique patients`);
        return { patients: [...latest.values()].map((v) => v.p), rejected, stats };
    }
}