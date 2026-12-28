import { describe, it, expect } from 'vitest';
import { ApiError } from '../src/utils/ApiError';

describe('ApiError', () => {
  it('carries status code, message and operational flag, and is a real Error', () => {
    const err = new ApiError(422, 'Unprocessable entity');

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.name).toBe('ApiError');
    expect(err.statusCode).toBe(422);
    expect(err.message).toBe('Unprocessable entity');
    expect(err.isOperational).toBe(true);
    expect(err.errors).toBeUndefined();
  });

  it('keeps the structured errors payload from badRequest', () => {
    const details = [{ field: 'url', message: 'Invalid URL' }];
    const err = ApiError.badRequest('Validation failed', details);

    expect(err.statusCode).toBe(400);
    expect(err.message).toBe('Validation failed');
    expect(err.errors).toBe(details);
  });

  it('maps each factory to its HTTP status with a sensible default message', () => {
    expect(ApiError.badRequest()).toMatchObject({ statusCode: 400, message: 'Bad request' });
    expect(ApiError.unauthorized()).toMatchObject({ statusCode: 401, message: 'Unauthorized' });
    expect(ApiError.forbidden()).toMatchObject({ statusCode: 403, message: 'Forbidden' });
    expect(ApiError.notFound()).toMatchObject({ statusCode: 404, message: 'Resource not found' });
    expect(ApiError.conflict()).toMatchObject({ statusCode: 409, message: 'Conflict' });
  });

  it('marks internal errors as non-operational so the handler treats them as bugs', () => {
    const err = ApiError.internal();

    expect(err.statusCode).toBe(500);
    expect(err.message).toBe('Internal server error');
    expect(err.isOperational).toBe(false);
  });
});
