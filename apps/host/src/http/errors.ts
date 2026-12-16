import type { FastifyReply } from 'fastify';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function sendError(reply: FastifyReply, status: number, code: string, message: string, details?: unknown) {
  return reply.code(status).send({ error: { code, message, ...(details === undefined ? {} : { details }) } });
}

export function errorBody(error: unknown): { status: number; body: { error: { code: string; message: string; details?: unknown } } } {
  if (error instanceof HttpError) {
    return {
      status: error.status,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      },
    };
  }
  if (error instanceof ZodError) {
    return {
      status: 400,
      body: { error: { code: 'VALIDATION', message: 'Invalid request', details: error.issues } },
    };
  }
  const code = sqliteCode(error);
  if (code.startsWith('SQLITE_CONSTRAINT')) {
    const message = error instanceof Error ? error.message : 'That name is already used';
    const label = /tables\.label/i.test(message);
    return {
      status: 409,
      body: {
        error: {
          code: label ? 'LABEL_TAKEN' : 'CONFLICT',
          message: label ? 'That table number is already used' : 'That change conflicts with existing data',
        },
      },
    };
  }
  return { status: 500, body: { error: { code: 'INTERNAL', message: 'Internal error' } } };
}

function sqliteCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) return String((error as { code: unknown }).code);
  const message = error instanceof Error ? error.message : String(error);
  if (/UNIQUE constraint failed/i.test(message)) return 'SQLITE_CONSTRAINT_UNIQUE';
  return '';
}
