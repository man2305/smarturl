import { describe, it, expect } from 'vitest';
import { serializeUrl, serializeUser } from '../src/utils/serializers';
import { env } from '../src/config/env';

describe('serializeUrl', () => {
  it('fills defaults for optional fields and builds the short URL', () => {
    const result = serializeUrl({
      _id: 123,
      originalUrl: 'https://example.com/a/very/long/path',
      shortCode: 'abc123',
    });

    expect(result).toEqual({
      id: '123',
      originalUrl: 'https://example.com/a/very/long/path',
      shortCode: 'abc123',
      shortUrl: `${env.baseUrl}/abc123`,
      isCustom: false,
      clicks: 0,
      uniqueVisitors: 0,
      isActive: true,
      expiresAt: null,
      maxClicks: null,
      createdAt: undefined,
      updatedAt: undefined,
    });
  });

  it('keeps explicit values and renders dates as ISO strings', () => {
    const result = serializeUrl({
      _id: 'url-1',
      originalUrl: 'https://example.com',
      shortCode: 'my-link',
      isCustom: true,
      clicks: 42,
      uniqueVisitors: 7,
      isActive: false,
      expiresAt: new Date('2027-01-15T10:30:00.000Z'),
      maxClicks: 100,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: new Date('2026-12-02T09:00:00.000Z'),
    });

    expect(result.isCustom).toBe(true);
    expect(result.clicks).toBe(42);
    expect(result.uniqueVisitors).toBe(7);
    expect(result.isActive).toBe(false);
    expect(result.expiresAt).toBe('2027-01-15T10:30:00.000Z');
    expect(result.maxClicks).toBe(100);
    expect(result.createdAt).toBe('2026-12-01T08:00:00.000Z');
    expect(result.updatedAt).toBe('2026-12-02T09:00:00.000Z');
  });
});

describe('serializeUser', () => {
  it('exposes only public fields, never the password hash', () => {
    const result = serializeUser({
      _id: 'user-1',
      name: 'Manish Rai',
      email: 'manish@example.com',
      isEmailVerified: true,
      createdAt: new Date('2026-11-20T12:00:00.000Z'),
      // Extra fields on the document must not leak through the serializer.
      password: 'hashed-secret',
    } as Parameters<typeof serializeUser>[0]);

    expect(result).toEqual({
      id: 'user-1',
      name: 'Manish Rai',
      email: 'manish@example.com',
      isEmailVerified: true,
      createdAt: '2026-11-20T12:00:00.000Z',
    });
    expect(result).not.toHaveProperty('password');
  });

  it('defaults isEmailVerified to false when unset', () => {
    const result = serializeUser({ _id: 9, name: 'A', email: 'a@example.com' });

    expect(result.id).toBe('9');
    expect(result.isEmailVerified).toBe(false);
    expect(result.createdAt).toBeUndefined();
  });
});
