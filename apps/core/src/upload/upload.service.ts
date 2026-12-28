import { EdgePurgeService } from '../common/cache-manager/edge-purge.service';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { MinioService } from '../common/minio/minio.service';
import { InitUploadDto } from './dto/init-upload.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { FileStatus, ChunkStatus } from '@prisma/client';
import { KafkaService } from '../common/kafka/kafka.service';
import { ConfigService } from '@nestjs/config';
import { CacheManagerService } from '../common/cache-manager/cache-manager.service';
import { TranscodingService } from '../transcoding/transcoding.service';

@Injectable()
export class UploadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly minioService: MinioService,
    private readonly kafkaService: KafkaService,
    private readonly configService: ConfigService,
    private readonly cacheManagerService: CacheManagerService,
    private readonly transcodingService: TranscodingService,
    private readonly edges: EdgePurgeService,
  ) {}

  async initUpload(userId: string, dto: InitUploadDto) {
    const file = await this.prisma.file.create({
      data: {
        name: dto.name,
        mimeType: dto.mimeType,
        totalSize: BigInt(dto.totalSize),
        totalChunks: dto.totalChunks,
        ownerId: userId,
        status: FileStatus.PENDING,
        checksum: dto.fullFileChecksum,
      },
    });

    const chunkData = Array.from({ length: dto.totalChunks }, (_, index) => ({
      fileId: file.id,
      chunkIndex: index,
      size: 0,
      checksum: '',
      storagePath: `chunks/${file.id}/chunk-${index}`,
      status: ChunkStatus.PENDING,
    }));

    await this.prisma.fileChunk.createMany({
      data: chunkData,
    });

    return {
      fileId: file.id,
      name: file.name,
      totalChunks: file.totalChunks,
      status: file.status,
    };
  }

  async initVersionUpload(userId: string, fileId: string, dto: InitUploadDto) {
    const file = await this.prisma.file.findUnique({
      where: { id: fileId },
    });

    if (!file) {
      throw new NotFoundException('File not found');
    }

    if (file.ownerId !== userId) {
      throw new ForbiddenException('Access denied');
    }

    const updatedFile = await this.prisma.$transaction(async (tx) => {
      await tx.fileChunk.deleteMany({
        where: { fileId: file.id },
      });

      const updated = await tx.file.update({
        where: { id: file.id },
        data: {
          name: dto.name,
          mimeType: dto.mimeType,
          totalSize: BigInt(dto.totalSize),
          totalChunks: dto.totalChunks,
          uploadedChunks: 0,
          status: FileStatus.PENDING,
          checksum: dto.fullFileChecksum,
        },
      });

      const chunkData = Array.from({ length: dto.totalChunks }, (_, index) => ({
        fileId: file.id,
        chunkIndex: index,
        size: 0,
        checksum: '',
        storagePath: `chunks/${file.id}/chunk-${index}`,
        status: ChunkStatus.PENDING,
      }));

      await tx.fileChunk.createMany({
        data: chunkData,
      });

      return updated;
    });

    return {
      fileId: updatedFile.id,
      name: updatedFile.name,
      totalChunks: updatedFile.totalChunks,
      status: updatedFile.status,
    };
  }

  async uploadChunk(
    userId: string,
    fileId: string,
    chunkIndex: number,
    checksum: string,
    fileBuffer: Buffer,
  ) {
    if (!fileBuffer || fileBuffer.length === 0) {
      throw new BadRequestException('Chunk buffer cannot be empty');
    }

    const file = await this.prisma.file.findUnique({
      where: { id: fileId },
    });

    if (!file) {
      throw new NotFoundException('Upload session not found');
    }

    if (file.ownerId !== userId) {
      throw new ForbiddenException('Access denied');
    }

    if (
      file.status !== FileStatus.PENDING &&
      file.status !== FileStatus.UPLOADING
    ) {
      throw new BadRequestException(
        `Cannot upload chunks while file is in status ${file.status}`,
      );
    }

    const existingChunk = await this.prisma.fileChunk.findUnique({
      where: {
        fileId_chunkIndex: {
          fileId: file.id,
          chunkIndex: chunkIndex,
        },
      },
    });

    if (!existingChunk) {
      throw new BadRequestException(`Invalid chunk index ${chunkIndex}`);
    }

    const calculatedChecksum = crypto
      .createHash('sha256')
      .update(fileBuffer)
      .digest('hex');

    if (calculatedChecksum.toLowerCase() !== checksum.trim().toLowerCase()) {
      throw new BadRequestException(
        `Checksum mismatch for chunk ${chunkIndex}. Server calculated: ${calculatedChecksum}, received: ${checksum}`,
      );
    }

    const isNewVerification = existingChunk.status !== ChunkStatus.VERIFIED;

    const chunkStoragePath = `chunks/${file.id}/chunk-${chunkIndex}`;
    await this.minioService.uploadChunk(chunkStoragePath, fileBuffer);

    await this.prisma.$transaction([
      this.prisma.fileChunk.update({
        where: {
          fileId_chunkIndex: {
            fileId: file.id,
            chunkIndex: chunkIndex,
          },
        },
        data: {
          size: fileBuffer.length,
          checksum: calculatedChecksum,
          status: ChunkStatus.VERIFIED,
        },
      }),
      this.prisma.file.update({
        where: { id: file.id },
        data: {
          status: FileStatus.UPLOADING,
          ...(isNewVerification ? { uploadedChunks: { increment: 1 } } : {}),
        },
      }),
    ]);

    const updatedFile = await this.prisma.file.findUnique({
      where: { id: file.id },
      select: { uploadedChunks: true, totalChunks: true },
    });

    return {
      success: true,
      fileId: file.id,
      chunkIndex: chunkIndex,
      uploadedChunks: updatedFile?.uploadedChunks || 0,
      totalChunks: updatedFile?.totalChunks || chunkIndex + 1,
    };
  }

  async getUploadStatus(userId: string, fileId: string) {
    const file = await this.prisma.file.findUnique({
      where: { id: fileId },
      include: {
        chunks: {
          select: { chunkIndex: true, status: true },
          orderBy: { chunkIndex: 'asc' },
        },
      },
    });

    if (!file) {
      throw new NotFoundException('File session not found');
    }

    if (file.ownerId !== userId) {
      throw new ForbiddenException('Access denied');
    }

    const verifiedChunkIndices = file.chunks
      .filter((c) => c.status === ChunkStatus.VERIFIED)
      .map((c) => c.chunkIndex);

    return {
      fileId: file.id,
      name: file.name,
      status: file.status,
      totalChunks: file.totalChunks,
      uploadedChunks: file.uploadedChunks,
      verifiedChunks: verifiedChunkIndices,
    };
  }

  async completeUpload(userId: string, dto: CompleteUploadDto) {
    const file = await this.prisma.file.findUnique({
      where: { id: dto.fileId },
      include: {
        chunks: {
          orderBy: { chunkIndex: 'asc' },
        },
      },
    });

    if (!file) {
      throw new NotFoundException('File session not found');
    }

    if (file.ownerId !== userId) {
      throw new ForbiddenException('Access denied');
    }

    if (file.status === FileStatus.COMPLETED) {
      throw new BadRequestException('File is already marked as completed');
    }

    const verifiedChunks = file.chunks.filter(
      (c) => c.status === ChunkStatus.VERIFIED,
    );

    if (verifiedChunks.length !== file.totalChunks) {
      throw new BadRequestException(
        `Cannot complete upload: received ${verifiedChunks.length}/${file.totalChunks} chunks`,
      );
    }

    const claimed = await this.prisma.file.updateMany({
      where: {
        id: file.id,
        status: { in: [FileStatus.PENDING, FileStatus.UPLOADING] },
      },
      data: { status: FileStatus.ASSEMBLING },
    });

    if (claimed.count === 0) {
      throw new ConflictException(
        'Upload completion is already in progress or already completed',
      );
    }

    const maxVersion = await this.prisma.fileVersion.findFirst({
      where: { fileId: file.id },
      orderBy: { versionNumber: 'desc' },
      select: { versionNumber: true },
    });

    const nextVersionNumber = (maxVersion?.versionNumber || 0) + 1;
    const versionStr = `v${nextVersionNumber}`;

    const chunkKeys = file.chunks.map((c) => c.storagePath);
    const destinationKey = `files/${userId}/${file.id}/${versionStr}/${file.name}`;

    try {
      const compressibleTypes = [
        'text/plain',
        'text/html',
        'text/css',
        'text/csv',
        'application/json',
        'application/javascript',
        'application/xml',
      ];
      const isCompressible = compressibleTypes.includes(file.mimeType);

      let finalSize: bigint | number = file.totalSize;

      if (isCompressible) {
        const result = await this.minioService.assembleAndCompressChunks(
          chunkKeys,
          destinationKey,
          file.mimeType,
        );
        finalSize = result.compressedSize;
      } else {
        await this.minioService.assembleChunks(
          chunkKeys,
          destinationKey,
          file.mimeType,
        );
      }

      await this.minioService.deleteObjects(chunkKeys);

      const version = await this.prisma.fileVersion.create({
        data: {
          fileId: file.id,
          versionNumber: nextVersionNumber,
          storagePath: destinationKey,
          size: finalSize,
          checksum: file.checksum || 'unknown',
          isCompressed: isCompressible,
        },
      });

      const updatedFile = await this.prisma.file.update({
        where: { id: file.id },
        data: {
          status: FileStatus.COMPLETED,
          storagePath: destinationKey,
          currentVersionId: version.id,
        },
      });

      await this.cacheManagerService
        .setCurrentVersion(file.id, version.id)
        .catch((e: Error) => {
          console.warn(
            `Failed to update Redis pointer for ${file.id}: ${e.message}`,
          );
        });

      this.kafkaService.emitFileUploaded({
        eventId: crypto.randomUUID(),
        eventType:
          nextVersionNumber > 1 ? 'file.version_created' : 'file.uploaded',
        fileId: updatedFile.id,
        versionId: version.id,
        ownerId: updatedFile.ownerId,
        objectKey: destinationKey,
        bucket: updatedFile.bucketName,
        size: Number(finalSize),
        mimeType: updatedFile.mimeType,
        checksum: file.checksum || 'unknown',
        compression: version.isCompressed ? 'gzip' : 'none',
        schemaVersion: 1,
        uploadedAt: new Date().toISOString(),
      });

      if (nextVersionNumber > 1) {
        this.kafkaService.emitCacheInvalidate(updatedFile.id);
        await this.edges.purge(updatedFile.id);
      }

      // Queue video transcoding if the file is a video type
      await this.transcodingService.queueTranscoding(
        updatedFile.id,
        version.id,
        updatedFile.ownerId,
        destinationKey,
        updatedFile.mimeType,
        Number(finalSize),
      );

      return {
        message: 'Upload completed and file assembled successfully',
        fileId: updatedFile.id,
        name: updatedFile.name,
        storagePath: destinationKey,
        status: updatedFile.status,
      };
    } catch (err) {
      await this.prisma.file.updateMany({
        where: { id: file.id, status: FileStatus.ASSEMBLING },
        data: { status: FileStatus.FAILED },
      });
      throw err;
    }
  }
}
