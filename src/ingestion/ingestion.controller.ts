import {
    BadRequestException, Controller, Get, HttpCode, Post,
    UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IngestionSummaryDto } from './ingestion.dto';
import { IngestionService } from './ingestion.service';

@ApiTags('ingestion')
@Controller()
export class IngestionController {
    constructor(private readonly svc: IngestionService) { }

    @Post('ingestion/run')
    @HttpCode(200)
    @ApiOperation({ summary: 'Run pipeline on the CSV at INPUT_CSV_PATH (server config)' })
    @ApiOkResponse({ type: IngestionSummaryDto })
    run() {
        return this.svc.run();
    }

    @Post('ingestion/upload')
    @HttpCode(200)
    @ApiOperation({ summary: 'Upload a CSV, clean it and load it into the SHC API' })
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        schema: {
            type: 'object',
            required: ['file'],
            properties: { file: { type: 'string', format: 'binary' } },
        },
    })
    @ApiOkResponse({ type: IngestionSummaryDto })
    @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
    upload(@UploadedFile() file: Express.Multer.File) {
        if (!file) throw new BadRequestException('Attach a CSV in the "file" field');
        if (!file.originalname.toLowerCase().endsWith('.csv')) {
            throw new BadRequestException('Only .csv files are accepted');
        }
        return this.svc.run(file.buffer.toString('utf8'));
    }

    @Post('ingestion/preview')
    @HttpCode(200)
    @ApiOperation({ summary: 'Upload a CSV and see the cleaned data WITHOUT sending it to the SHC API' })
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        schema: {
            type: 'object',
            required: ['file'],
            properties: { file: { type: 'string', format: 'binary' } },
        },
    })
    @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
    preview(@UploadedFile() file: Express.Multer.File) {
        if (!file) throw new BadRequestException('Attach a CSV in the "file" field');
        return this.svc.preview(file.buffer.toString('utf8'));
    }

    @Get('health')
    health() {
        return { status: 'ok' };
    }

}