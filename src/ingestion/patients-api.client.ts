import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Patient } from './normalizers';
import { RateLimiter, sleep } from './rate-limiter';

export type SendResult =
    | { status: 'ok' }
    | { status: 'bad_request'; detail: string }
    | { status: 'failed'; detail: string };

@Injectable()
export class PatientsApiClient {
    private readonly logger = new Logger(PatientsApiClient.name);
    private readonly limiter: RateLimiter;
    private readonly url: string;
    private readonly token: string;
    private readonly maxRetries: number;
    private readonly baseMs: number;
    private readonly dryRun: boolean;

    constructor(cfg: ConfigService) {
        const rps = Number(cfg.get('MAX_RPS', 5));
        this.limiter = new RateLimiter(Math.ceil(1000 / rps));
        this.url = `${cfg.get('API_BASE_URL', 'https://api.mock-shc.com')}/v1/patients`;
        this.token = cfg.get('API_TOKEN', '');
        this.maxRetries = Number(cfg.get('MAX_RETRIES', 5));
        this.baseMs = Number(cfg.get('BACKOFF_BASE_MS', 500));
        this.dryRun = String(cfg.get('DRY_RUN', 'false')) === 'true';
    }

    async sendBatch(batch: Patient[]): Promise<SendResult> {
        if (this.dryRun) {
            await this.limiter.wait();
            this.logger.log(`[DRY_RUN] would POST ${batch.length} records`);
            return { status: 'ok' };
        }

        let lastDetail = '';
        for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
            await this.limiter.wait(); // every attempt, including retries, respects the rate limit

            try {
                const res = await fetch(this.url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${this.token}`,
                    },
                    body: JSON.stringify({ patients: batch }),
                    signal: AbortSignal.timeout(30_000),
                });

                if (res.ok) return { status: 'ok' };

                const body = await res.text().catch(() => '');
                lastDetail = `HTTP ${res.status}: ${body.slice(0, 500)}`;

                if (res.status === 429 || res.status >= 500) {
                    const retryAfter = Number(res.headers.get('retry-after'));
                    const delay = retryAfter > 0 ? retryAfter * 1000 : this.backoff(attempt);
                    this.logger.warn(`${lastDetail.slice(0, 80)} - retry ${attempt + 1}/${this.maxRetries} in ${delay}ms`);
                    await sleep(delay);
                    continue;
                }
                if (res.status === 400) return { status: 'bad_request', detail: lastDetail };

                // 401/403/404 etc. mean misconfiguration; retrying or continuing is pointless
                throw new Error(`Fatal API error: ${lastDetail}`);
            } catch (err) {
                if ((err as Error).message.startsWith('Fatal API error')) throw err;
                lastDetail = `Network error: ${(err as Error).message}`;
                const delay = this.backoff(attempt);
                this.logger.warn(`${lastDetail} - retry ${attempt + 1}/${this.maxRetries} in ${delay}ms`);
                await sleep(delay);
            }
        }
        return { status: 'failed', detail: `Retries exhausted. Last: ${lastDetail}` };
    }

    /** exponential backoff with jitter: base * 2^attempt + [0..250ms] */
    private backoff(attempt: number): number {
        return this.baseMs * 2 ** attempt + Math.floor(Math.random() * 250);
    }
}