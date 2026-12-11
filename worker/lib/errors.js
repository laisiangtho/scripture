/**
 * Errors the API answers with. Each carries a stable code the app can act on
 * without reading the message; nothing is swallowed.
 */

/** @typedef {'bad_request' | 'unauthorized' | 'forbidden' | 'not_found' | 'conflict' | 'rate_limited' | 'unavailable' | 'internal'} ErrorCode */

export const STATUS = Object.freeze({
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  unavailable: 503,
  internal: 500,
});

export class AppError extends Error {
  /** @param {ErrorCode} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = STATUS[code];
  }

  toJSON() {
    return { error: { code: this.code, message: this.message } };
  }
}
