import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
    const app = await NestFactory.create(AppModule);
    const doc = SwaggerModule.createDocument(
        app,
        new DocumentBuilder().setTitle('SHC Ingestion').setVersion('1.0').build(),
    );
    SwaggerModule.setup('docs', app, doc);
    await app.listen(process.env.PORT ?? 3000);
}
bootstrap();