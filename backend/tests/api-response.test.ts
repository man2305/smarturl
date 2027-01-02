import { describe, it, expect, vi } from 'vitest';
import type { Response } from 'express';
import { sendSuccess } from '../src/utils/ApiResponse';

function mockResponse() {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
  };
  // Express responses are chainable: status() and json() return the response.
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res as unknown as Response & typeof res;
}

describe('sendSuccess', () => {
  it('defaults to 200 with the standard success envelope', () => {
    const res = mockResponse();

    sendSuccess(res, { id: 'url-1' });

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message: undefined,
      data: { id: 'url-1' },
      meta: undefined,
    });
  });

  it('honours a custom status code, message and pagination meta', () => {
    const res = mockResponse();
    const meta = { page: 2, limit: 10, total: 25, totalPages: 3 };

    sendSuccess(res, [{ id: 'url-2' }], {
      message: 'URLs fetched',
      meta,
      statusCode: 201,
    });

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message: 'URLs fetched',
      data: [{ id: 'url-2' }],
      meta,
    });
  });

  it('returns the response object and preserves null data', () => {
    const res = mockResponse();

    const returned = sendSuccess(res, null);

    expect(returned).toBe(res);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, data: null })
    );
  });
});
