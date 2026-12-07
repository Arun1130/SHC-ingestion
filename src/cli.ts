import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { IngestionService } from './ingestion/ingestion.service';

async function main() {
    const app = await NestFactory.createApplicationContext(AppModule);
    try {
        const summary = await app.get(IngestionService).run();
        console.log(JSON.stringify(summary, null, 2));
    } catch (err) {
        console.error(err);
        process.exitCode = 1; // fatal (e.g. bad token) -> non-zero so the scheduler notices
    } finally {
        await app.close();
    }
}
main();