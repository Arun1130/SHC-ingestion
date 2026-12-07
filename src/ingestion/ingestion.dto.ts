import { ApiProperty } from '@nestjs/swagger';

export class IngestionSummaryDto {
    @ApiProperty() totalRows: number;
    @ApiProperty() uniquePatients: number;
    @ApiProperty() duplicatesRemoved: number;
    @ApiProperty() repairedRows: number;
    @ApiProperty() missingEmail: number;
    @ApiProperty() missingPhone: number;
    @ApiProperty() invalidDob: number;
    @ApiProperty() batches: number;
    @ApiProperty() loaded: number;
    @ApiProperty() failed: number;
    @ApiProperty() failedRecordsPath: string;
}