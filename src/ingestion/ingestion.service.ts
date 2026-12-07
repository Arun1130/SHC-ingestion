import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdirSync, writeFileSync } from 'fs';
import { dirname } from 'path';
import { CsvParserService } from './csv-parser.service';
import { IngestionSummaryDto } from './ingestion.dto';
import { Patient } from './normalizers';
import { PatientsApiClient } from './patients-api.client';

interface FailedRecord { reason: string; detail?: string; record?: Patient; raw?: string[]; row?: number }

@Injectable()
export class IngestionService {
    private readonly logger = new Logger(IngestionService.name);

    constructor(
        private readonly cfg: ConfigService,
        private readonly parser: CsvParserService,
        private readonly api: PatientsApiClient,
    ) { }

    async run(csvContent?: string): Promise<IngestionSummaryDto> {
        const input = this.cfg.get<string>('INPUT_CSV_PATH', './data/patients.csv');
        const failedPath = this.cfg.get<string>('FAILED_RECORDS_PATH', './output/failed_records.json');
        const batchSize = Math.min(Number(this.cfg.get('BATCH_SIZE', 100)), 100);

        const { patients, rejected, stats } = csvContent
            ? this.parser.parseContent(csvContent)   // uploaded file
            : this.parser.parseFile(input);          // env path (Docker mode)
        const failed: FailedRecord[] = rejected.map((r) => ({ reason: r.reason, row: r.row, raw: r.raw }));
        const cleanedPath = this.cfg.get<string>('CLEANED_RECORDS_PATH', './output/cleaned_patients.json');
        mkdirSync(dirname(cleanedPath), { recursive: true });
        writeFileSync(cleanedPath, JSON.stringify(patients, null, 2));

        const summary = { loaded: 0, batches: 0 };

        for (let i = 0; i < patients.length; i += batchSize) {
            await this.submit(patients.slice(i, i + batchSize), summary, failed);
        }

        mkdirSync(dirname(failedPath), { recursive: true });
        writeFileSync(failedPath, JSON.stringify(failed, null, 2));

        const result: IngestionSummaryDto = {
            totalRows: stats.totalRows,
            uniquePatients: patients.length,
            duplicatesRemoved: stats.duplicatesRemoved,
            repairedRows: stats.repairedRows,
            missingEmail: stats.missingEmail,
            missingPhone: stats.missingPhone,
            invalidDob: stats.invalidDob,
            batches: summary.batches,
            loaded: summary.loaded,
            failed: failed.length,
            failedRecordsPath: failedPath,
        };
        this.logger.log(`Done: ${JSON.stringify(result)}`);
        return result;
    }

    /** On 400 we bisect the batch so one bad record doesn't sink the other 99. */
    private async submit(batch: Patient[], s: { loaded: number; batches: number }, failed: FailedRecord[]) {
        if (!batch.length) return;
        s.batches++;
        const res = await this.api.sendBatch(batch);

        if (res.status === 'ok') { s.loaded += batch.length; return; }

        if (res.status === 'bad_request' && batch.length > 1) {
            const mid = Math.ceil(batch.length / 2);
            await this.submit(batch.slice(0, mid), s, failed);
            await this.submit(batch.slice(mid), s, failed);
            return;
        }

        const reason = res.status === 'bad_request' ? '400 Bad Request' : 'Retries exhausted';
        failed.push(...batch.map((record) => ({ reason, detail: res.detail, record })));
        this.logger.error(`${reason} for ${batch.map((b) => b.patient_id).join(',')}`);
    }

    preview(csvContent: string) {
        const { patients, rejected, stats } = this.parser.parseContent(csvContent);
        return { stats, patients, rejected };
    }
}