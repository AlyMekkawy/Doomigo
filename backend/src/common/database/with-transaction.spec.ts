import { NotFoundException } from '@nestjs/common';
import type { Connection } from 'mongoose';

import { withTransaction } from './with-transaction';

const labelled = (label: string) =>
  Object.assign(new Error(label), { errorLabels: [label] });

describe('withTransaction (SCHEMA §10.1)', () => {
  let active: boolean;
  const session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    inTransaction: jest.fn(),
    endSession: jest.fn(),
  };
  const connection = {
    startSession: jest.fn(),
  } as unknown as Connection & { startSession: jest.Mock };

  beforeEach(() => {
    jest.resetAllMocks();
    active = false;
    session.startTransaction.mockImplementation(() => {
      active = true;
    });
    session.commitTransaction.mockImplementation(() => {
      active = false;
      return Promise.resolve();
    });
    session.abortTransaction.mockImplementation(() => {
      active = false;
      return Promise.resolve();
    });
    session.inTransaction.mockImplementation(() => active);
    session.endSession.mockResolvedValue(undefined);
    connection.startSession.mockResolvedValue(session);
  });

  it('runs the callback with the session, commits and returns its result', async () => {
    const fn = jest.fn().mockResolvedValue('ok');

    await expect(withTransaction(connection, fn)).resolves.toBe('ok');

    expect(fn).toHaveBeenCalledWith(session);
    expect(session.commitTransaction).toHaveBeenCalledTimes(1);
    expect(session.abortTransaction).not.toHaveBeenCalled();
    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  it('aborts and rethrows a business error unchanged, without retrying', async () => {
    const error = new NotFoundException();
    const fn = jest.fn().mockRejectedValue(error);

    await expect(withTransaction(connection, fn)).rejects.toBe(error);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(session.abortTransaction).toHaveBeenCalledTimes(1);
    expect(session.commitTransaction).not.toHaveBeenCalled();
    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  it('retries the whole transaction on a TransientTransactionError', async () => {
    const fn = jest
      .fn()
      .mockRejectedValueOnce(labelled('TransientTransactionError'))
      .mockResolvedValue('ok');

    await expect(withTransaction(connection, fn)).resolves.toBe('ok');

    expect(fn).toHaveBeenCalledTimes(2);
    expect(session.abortTransaction).toHaveBeenCalledTimes(1);
    expect(session.commitTransaction).toHaveBeenCalledTimes(1);
  });

  it('keeps retrying transient errors until they stop', async () => {
    const error = labelled('TransientTransactionError');
    const fn = jest
      .fn()
      .mockRejectedValueOnce(error)
      .mockRejectedValueOnce(error)
      .mockRejectedValueOnce(error)
      .mockRejectedValueOnce(error)
      .mockRejectedValueOnce(error)
      .mockResolvedValue('ok');

    await expect(withTransaction(connection, fn)).resolves.toBe('ok');

    expect(fn).toHaveBeenCalledTimes(6);
    expect(session.commitTransaction).toHaveBeenCalledTimes(1);
  });

  it('gives up once the retry deadline has passed and rethrows the last error', async () => {
    const error = labelled('TransientTransactionError');
    const fn = jest.fn().mockRejectedValue(error);

    await expect(
      withTransaction(connection, fn, { deadlineMs: 50 }),
    ).rejects.toBe(error);

    expect(fn.mock.calls.length).toBeGreaterThan(1);
    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  it('does not retry at all with a zero deadline', async () => {
    const error = labelled('TransientTransactionError');
    const fn = jest.fn().mockRejectedValue(error);

    await expect(
      withTransaction(connection, fn, { deadlineMs: 0 }),
    ).rejects.toBe(error);

    expect(fn).toHaveBeenCalledTimes(1);
  });


  it('ends the session even when starting the transaction throws', async () => {
    session.startTransaction.mockImplementation(() => {
      throw new Error('cannot start');
    });

    await expect(withTransaction(connection, jest.fn())).rejects.toThrow(
      'cannot start',
    );
    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  it('retries the commit on UnknownTransactionCommitResult without rerunning the callback', async () => {
    session.commitTransaction
      .mockRejectedValueOnce(labelled('UnknownTransactionCommitResult'))
      .mockResolvedValue(undefined);
    const fn = jest.fn().mockResolvedValue('ok');

    await expect(withTransaction(connection, fn)).resolves.toBe('ok');

    expect(fn).toHaveBeenCalledTimes(1);
    expect(session.commitTransaction).toHaveBeenCalledTimes(2);
  });

  it('reruns the transaction when the commit fails with a transient error', async () => {
    session.commitTransaction
      .mockRejectedValueOnce(labelled('TransientTransactionError'))
      .mockResolvedValue(undefined);
    const fn = jest.fn().mockResolvedValue('ok');

    await expect(withTransaction(connection, fn)).resolves.toBe('ok');

    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('keeps the original error when aborting the transaction also fails', async () => {
    const original = new NotFoundException('gone');
    session.abortTransaction.mockRejectedValue(new Error('abort failed'));
    const fn = jest.fn().mockRejectedValue(original);

    await expect(withTransaction(connection, fn)).rejects.toBe(original);
    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  it('waits between commit retries instead of spinning', async () => {
    const timeouts = jest.spyOn(global, 'setTimeout');
    session.commitTransaction
      .mockRejectedValueOnce(labelled('UnknownTransactionCommitResult'))
      .mockRejectedValueOnce(labelled('UnknownTransactionCommitResult'))
      .mockResolvedValue(undefined);

    await expect(
      withTransaction(connection, jest.fn().mockResolvedValue('ok')),
    ).resolves.toBe('ok');

    expect(session.commitTransaction).toHaveBeenCalledTimes(3);
    expect(timeouts).toHaveBeenCalledTimes(2);
    timeouts.mockRestore();
  });

  it('uses hasErrorLabel when the driver error provides it', async () => {
    const error = Object.assign(new Error('x'), {
      hasErrorLabel: (label: string) => label === 'TransientTransactionError',
    });
    const fn = jest.fn().mockRejectedValueOnce(error).mockResolvedValue('ok');

    await expect(withTransaction(connection, fn)).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
