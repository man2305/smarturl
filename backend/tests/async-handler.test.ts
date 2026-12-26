import { describe, it, expect, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { asyncHandler } from '../src/utils/asyncHandler';

const mockReq = { method: 'GET', originalUrl: '/x' } as Request;
const mockRes = {} as Response;

describe('asyncHandler', () => {
  it('passes req, res and next through and does not call next on success', async () => {
    const fn = vi.fn(async () => undefined);
    const next = vi.fn() as unknown as NextFunction;

    asyncHandler(fn)(mockReq, mockRes, next);
    // Let the wrapped promise settle before asserting next stayed untouched.
    await Promise.resolve();

    expect(fn).toHaveBeenCalledWith(mockReq, mockRes, next);
    expect(next).not.toHaveBeenCalled();
  });

  it('forwards a rejected promise to next with the same error', async () => {
    const err = new Error('boom');
    const next = vi.fn() as unknown as NextFunction;

    asyncHandler(async () => {
      throw err;
    })(mockReq, mockRes, next);

    await vi.waitFor(() => expect(next).toHaveBeenCalledTimes(1));
    expect(next).toHaveBeenCalledWith(err);
  });

  it('forwards non-Error rejections unchanged', async () => {
    const next = vi.fn() as unknown as NextFunction;

    asyncHandler(async () => {
      // eslint-disable-next-line no-throw-literal
      throw 'plain string failure';
    })(mockReq, mockRes, next);

    await vi.waitFor(() => expect(next).toHaveBeenCalledTimes(1));
    expect(next).toHaveBeenCalledWith('plain string failure');
  });
});
