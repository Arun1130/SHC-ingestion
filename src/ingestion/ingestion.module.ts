import { Module } from '@nestjs/common';
import { CsvParserService } from './csv-parser.service';
import { IngestionController } from './ingestion.controller';
import { IngestionService } from './ingestion.service';
import { PatientsApiClient } from './patients-api.client';

@Module({
    controllers: [IngestionController],
    providers: [CsvParserService, PatientsApiClient, IngestionService],
    exports: [IngestionService],
})
export class IngestionModule { }