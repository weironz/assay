import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Readable } from 'node:stream';
import multer from 'multer';
import {
  createAttachmentUploadOptions,
  normalizeAttachmentFileName,
} from '../src/attachments/limits';
import { AttachmentsService } from '../src/attachments/attachments.service';

test('#39 multer upload options enable utf8 filename parameter decoding over real HTTP multipart', async () => {
  const options = createAttachmentUploadOptions();
  assert.equal(options.defParamCharset, 'utf8');

  const middleware = multer(options).single('file');
  let received: Express.Multer.File | undefined;
  const server = createServer((req, res) => {
    middleware(req as any, res as any, (err?: unknown) => {
      if (err) {
        res.statusCode = 500;
        res.end(String(err));
        return;
      }
      received = (req as any).file;
      res.statusCode = 200;
      res.end('ok');
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const expectedName = 'Server Technical Support Request Form（32）-20261123-mlx5_13 网口还没好.txt';
  try {
    const form = new FormData();
    form.append('file', new Blob(['hello'], { type: 'text/plain' }), expectedName);
    const response = await fetch(`http://127.0.0.1:${address.port}/upload`, {
      method: 'POST',
      body: form,
    });
    assert.equal(response.status, 200);
    assert.equal(received?.originalname, expectedName);
  } finally {
    server.close();
    if (received?.path) await unlink(received.path).catch(() => undefined);
  }
});

test('#39 normalizeAttachmentFileName repairs latin1-decoded UTF-8 Chinese filenames without corrupting valid names', () => {
  const original = 'Server Technical Support Request Form（32）-20261123-mlx5_13 网口还没好.docx';
  const mojibake = Buffer.from(original, 'utf8').toString('latin1');
  assert.notEqual(mojibake, original);
  assert.equal(normalizeAttachmentFileName(mojibake), original);

  // Already-decoded UTF-8, ASCII, and genuine non-UTF-8 Latin-1 names stay intact.
  assert.equal(normalizeAttachmentFileName(original), original);
  assert.equal(normalizeAttachmentFileName('2d861a14cc58a5b79c151eadabc22625.jpg'), '2d861a14cc58a5b79c151eadabc22625.jpg');
  assert.equal(normalizeAttachmentFileName('caf\u00e9.txt'), 'caf\u00e9.txt');
  assert.equal(normalizeAttachmentFileName('报告\r\n.txt'), '报告.txt');
});

test('#39 AttachmentsService normalizes mojibake filenames on upload, serialize, and download', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'assay-fn-test-'));
  const filePath = join(dir, 'sample.txt');
  await writeFile(filePath, 'hello', 'utf8');

  const chinese = '故障排查报告（2026）.txt';
  const mojibake = Buffer.from(chinese, 'utf8').toString('latin1');
  let storedRow: any;

  const tx: any = {
    $queryRaw: async () => [],
    ticketUploadUsage: { aggregate: async () => ({ _count: { _all: 0 }, _sum: { fileSize: 0 } }) },
    ticketAttachment: {
      create: async ({ data }: any) => {
        storedRow = { id: 'att-1', ...data };
        return storedRow;
      },
    },
    attachmentDeletionTask: {
      createMany: async () => ({ count: 1 }),
      deleteMany: async () => ({ count: 1 }),
    },
  };
  const prisma: any = {
    ...tx,
    $transaction: async (fn: any) => fn(tx),
    attachmentDeletionTask: {
      createMany: async () => ({ count: 1 }),
      deleteMany: async () => ({ count: 1 }),
    },
    ticketAttachment: {
      findUnique: async () => ({
        id: 'att-legacy',
        ticketId: null,
        messageId: null,
        fileName: mojibake,
        objectKey: 'tickets/draft/legacy',
        fileSize: 5,
        mime: 'text/plain',
        isInline: false,
        uploaderId: 'u1',
      }),
    },
  };
  const storage: any = {
    putStream: async ({ body }: any) => {
      for await (const _chunk of body) {
        // drain stream so Windows releases the temp file handle before unlink
      }
    },
    getStream: async () => Readable.from(['hello']),
  };

  try {
    const service = new AttachmentsService(prisma, storage);
    const user: any = { id: 'u1', roles: ['requester'], permissions: ['ticket:create', 'ticket:read'] };
    const uploaded = await service.uploadDraft(user, {
      path: filePath,
      originalname: mojibake,
      size: 5,
      mimetype: 'text/plain',
    } as any);

    assert.equal(storedRow.fileName, chinese);
    assert.equal(uploaded.fileName, chinese);

    // Existing historical mojibake records are repaired on download too.
    const { rec } = await service.getForDownload(user, 'att-legacy');
    assert.equal(rec.fileName, chinese);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
