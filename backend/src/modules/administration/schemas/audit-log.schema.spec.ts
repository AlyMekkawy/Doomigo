import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Connection, Types } from 'mongoose';

import { AuditAction, AuditActorRole } from '../administration.enums';
import { AuditLog, AuditLogSchema } from './audit-log.schema';

jest.setTimeout(60_000);

const createModel = (connection: Connection) =>
  connection.model(AuditLog.name, AuditLogSchema);

// GEN-07: runs the real schema hooks against an in-memory MongoDB.
describe('AuditLogSchema (append-only)', () => {
  let mongo: MongoMemoryServer;
  let connection: Connection;
  let model: ReturnType<typeof createModel>;
  let id: Types.ObjectId;

  const rejected = /audit_logs is append-only/;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    connection = await mongoose.createConnection(mongo.getUri()).asPromise();
    model = createModel(connection);
  });

  beforeEach(async () => {
    await model.collection.deleteMany({});
    const created = await model.create({
      actorUserId: new Types.ObjectId(),
      actorRole: AuditActorRole.ADMIN,
      action: AuditAction.ACCOUNT_SUSPENDED,
      targetType: 'USER',
      targetId: new Types.ObjectId(),
    });
    id = created._id;
  });

  afterAll(async () => {
    await connection?.close();
    await mongo?.stop();
  });

  const storedAction = async () =>
    (await model.collection.findOne({ _id: id }))?.action;

  it('allows creating entries (create and insertMany)', async () => {
    await model.insertMany([
      {
        actorRole: AuditActorRole.SYSTEM,
        action: AuditAction.LATE_PAYMENT_AUTO_REFUND,
        targetType: 'BOOKING',
      },
    ]);
    expect(await model.collection.countDocuments()).toBe(2);
  });

  const blocked: [string, () => Promise<unknown>][] = [
    [
      'Model.updateOne',
      () =>
        model.updateOne({ _id: id }, { action: AuditAction.CONTENT_DELETED }),
    ],
    [
      'Model.updateMany',
      () => model.updateMany({}, { action: AuditAction.CONTENT_DELETED }),
    ],
    [
      'Model.findOneAndUpdate',
      () => model.findOneAndUpdate({ _id: id }, { targetType: 'X' }),
    ],
    [
      'Model.findByIdAndUpdate',
      () => model.findByIdAndUpdate(id, { targetType: 'X' }),
    ],
    [
      'Model.replaceOne',
      () =>
        model.replaceOne(
          { _id: id },
          {
            actorRole: AuditActorRole.ADMIN,
            action: AuditAction.CONTENT_DELETED,
            targetType: 'X',
          },
        ),
    ],
    [
      'Model.findOneAndReplace',
      () =>
        model.findOneAndReplace(
          { _id: id },
          {
            actorRole: AuditActorRole.ADMIN,
            action: AuditAction.CONTENT_DELETED,
            targetType: 'X',
          },
        ),
    ],
    ['Model.deleteOne', () => model.deleteOne({ _id: id })],
    ['Model.deleteMany', () => model.deleteMany({})],
    ['Model.findOneAndDelete', () => model.findOneAndDelete({ _id: id })],
    ['Model.findByIdAndDelete', () => model.findByIdAndDelete(id)],
    [
      'Model.bulkWrite',
      () => model.bulkWrite([{ deleteOne: { filter: { _id: id } } }]),
    ],
    [
      'Model.bulkSave with a modified entry',
      async () => {
        const doc = await model.findById(id).orFail();
        doc.action = AuditAction.CONTENT_DELETED;
        return model.bulkSave([doc]);
      },
    ],
    [
      'document.save() on an existing entry',
      async () => {
        const doc = await model.findById(id).orFail();
        doc.targetType = 'X';
        return doc.save();
      },
    ],
    [
      'document.updateOne()',
      async () =>
        (await model.findById(id).orFail()).updateOne({ targetType: 'X' }),
    ],
    [
      'document.deleteOne()',
      async () => (await model.findById(id).orFail()).deleteOne(),
    ],
  ];

  it.each(blocked)(
    'rejects %s and leaves the entry unchanged',
    async (_name, run) => {
      await expect(run()).rejects.toThrow(rejected);
      expect(await model.collection.countDocuments()).toBe(1);
      expect(await storedAction()).toBe(AuditAction.ACCOUNT_SUSPENDED);
    },
  );
});
